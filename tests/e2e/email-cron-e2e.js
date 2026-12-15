// E2E (SIMULADO) del planificador de recuperación (0027): un correo cuyo envío falla queda pendiente y se recupera SIN
// ninguna actividad de usuarios: PostgreSQL real ejecuta la tarea de pg_cron (public.email_dispatch_tick), que decide
// si hay correos vencidos y llama con pg_net (imitado: curl de verdad, ver tests/db/supabase-stub.sql) a
// /api/email/dispatch con el secreto de Vault; la app reintenta y Resend (simulado) lo acepta. Una sola vez.
//
// Limitación del entorno local: la app usa el Supabase SIMULADO (tests/fakes) y el planificador un PostgreSQL real, así
// que la prueba refleja en PostgreSQL el estado del correo pendiente (misma hora de reintento). En Supabase ambos son la
// misma base. pg_cron se simula ejecutando el comando registrado en cron.job cada 5 s.
// Requisitos: app como en email-e2e.js (EMAIL_NOTIFICATIONS=on, CRON_SECRET=cron-fake-local, fakes en 3904-3906),
// PostgreSQL local (sudo -u postgres) y curl.
const { execFileSync } = require("child_process");
const { request } = require("playwright");
const path = require("path");
const BASE = process.env.BASE ?? "http://localhost:3100";
const ORIGIN = new URL(BASE).origin;
const SB = "http://127.0.0.1:3904", RS = "http://127.0.0.1:3906";
const DB = "kascai_cron_e2e";
const ROOT = path.resolve(__dirname, "../..");
let pass = 0, fail = 0;
const check = (l, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${l}${d ? `  [${String(d).slice(0, 300)}]` : ""}`); };
const getj = async (u) => (await fetch(u)).json();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pg = (sql) => execFileSync("sudo", ["-u", "postgres", "psql", "-X", "-q", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-d", DB, "-c", sql], { encoding: "utf8" }).trim();
const outbox = async () => getj(SB + "/__outbox");

(async () => {
  // Base real con todas las migraciones (incluida 0027) y pg_net «real» (curl) activado.
  execFileSync("sudo", ["-u", "postgres", "bash", "-c", `cd ${ROOT} && tests/db/run-migrations.sh ${DB}`], { stdio: "ignore" });
  execFileSync("sudo", ["-u", "postgres", "psql", "-X", "-q", "-d", "postgres", "-c", `alter database ${DB} set kascai.http_stub_exec = 'on'`]);
  pg(`select vault.create_secret('${BASE.replace("localhost", "127.0.0.1")}/api/email/dispatch', 'kascai_email_dispatch_url')`);
  pg(`select vault.create_secret('cron-fake-local', 'kascai_cron_secret')`);
  const job = pg("select command from cron.job where jobname = 'kascai-email-dispatch'");
  check("tarea registrada en pg_cron", job === "select public.email_dispatch_tick()", job);
  const tick = () => pg(job);

  await fetch(`${RS}/__reset`);
  // Evento: alta de una cuenta (bienvenida). Resend falla 2 veces: primer intento inmediato y el seguimiento de 15 s.
  await fetch(`${RS}/__fail?status=503&times=2`);
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": "10.88.0.1" } });
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  const email = `cron-${Date.now()}@test.local`;
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  await api.post("/api/auth/verify", { data: { email, code: (await getj(SB + "/__state")).codes[email], acceptTerms: true } });
  await api.dispose(); // a partir de aquí, ninguna petición de usuario a la app
  const uid = (await getj(SB + "/__state")).users.find((u) => u.email === email).id;
  let row;
  for (let i = 0; i < 60; i++) { row = (await outbox()).find((r) => r.user_id === uid); if (row?.attempts === 2 && row.status === "pending") break; await sleep(500); }
  check("tras el primer intento y el seguimiento (15 s): pendiente con 2 intentos y reintento programado", row?.status === "pending" && row.attempts === 2, JSON.stringify({ st: row?.status, at: row?.attempts, next: row?.next_attempt_at }));

  // Reflejo en PostgreSQL del pendiente (en Supabase es la misma fila).
  pg(`insert into auth.users (id, email) values ('${uid}', 'x@test.local')`);
  pg(`select public.email_enqueue('welcome', '${uid}', '${row.dedupe_key}')`);
  pg(`update public.email_outbox set attempts = 2, next_attempt_at = '${row.next_attempt_at}' where dedupe_key = '${row.dedupe_key}'`);

  // pg_cron simulado: el comando de la tarea cada 5 s, sin ninguna otra actividad.
  const outcomes = [];
  const t0 = Date.now();
  let done;
  while (Date.now() - t0 < 120000) {
    outcomes.push(tick());
    await sleep(1500);
    done = (await outbox()).find((r) => r.id === row.id);
    if (done?.status === "accepted") {
      pg(`update public.email_outbox set status = 'accepted' where dedupe_key = '${row.dedupe_key}'`);
      break;
    }
    await sleep(3500);
  }
  const fired = outcomes.filter((o) => o === "fired").length;
  check("el planificador no llama mientras el reintento no vence (idle) y llama al vencer (fired)", outcomes[0] === "idle" && fired >= 1 && outcomes.indexOf("fired") > 0, outcomes.join(","));
  check("correo pendiente recuperado sin actividad de usuarios: aceptado al tercer intento", done?.status === "accepted" && done.attempts === 3, JSON.stringify({ st: done?.status, at: done?.attempts }));
  const sends = (await getj(RS + "/__state")).sends.filter((s) => s.key === row.dedupe_key);
  check("un solo envío real (sin duplicados)", sends.length === 1, sends.length);
  check("una sola llamada del planificador hasta recuperarlo (sin ejecuciones superpuestas)", fired === 1, outcomes.join(","));
  await sleep(5000);
  check("cola recuperada: las pasadas siguientes no llaman a nada", tick() === "idle" && tick() === "idle");
  const st = JSON.parse(pg("select public.email_dispatch_status()"));
  check("estado del planificador consultable y sin secretos", st.fired_count === fired && st.configured === true && !JSON.stringify(st).includes("cron-fake-local"), JSON.stringify(st));

  execFileSync("sudo", ["-u", "postgres", "psql", "-X", "-q", "-d", "postgres", "-c", `drop database ${DB}`]);
  console.log(`\n${pass} PASS, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
