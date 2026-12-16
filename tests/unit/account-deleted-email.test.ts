/**
 * Correo de confirmación de eliminación de cuenta, de extremo a extremo y sin red: borrado de cuenta (deleteAccount) →
 * cola (modelo en memoria de email_outbox con las reglas de las funciones SQL de 0026/0028) → despacho real
 * (processBatch + sendWithResend) → Resend simulado con Idempotency-Key como el real → webhook de entrega.
 * Comprueba que cada eliminación produce como máximo UN correo entregado, sin pérdidas ante errores temporales.
 * No usa cuentas reales ni envía correos.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { deleteAccount } from "../../src/lib/account/deletion.ts";
import { emailConfig } from "../../src/lib/email/config.ts";
import { LEASE_MARGIN_SECONDS, LEASE_SECONDS, MAX_ATTEMPTS, backoffSeconds, processBatch, type DispatchDeps, type OutboxRow, type OutboxStore } from "../../src/lib/email/outbox.ts";
import { sendWithResend } from "../../src/lib/email/resend.ts";
import { renderEmail } from "../../src/lib/email/templates.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const USER = "a7a7a7a7-a7a7-4a7a-8a7a-a7a7a7a7a7a7";
const EMAIL = "titular@example.test";
const quiet = () => undefined;
const tick = () => new Promise((r) => setTimeout(r, 1));

/* ----------------------------------------------------------------------- Reloj controlable (sin esperas reales) */

function clock(start = Date.parse("2027-01-01T10:00:00Z")) {
  let t = start;
  return { now: () => new Date(t), ms: () => t, advance: (s: number) => (t += s * 1000) };
}

/* -------------------------------------------------- email_outbox en memoria, con la semántica de las funciones SQL */

type Row = OutboxRow & { status: string; next_attempt_at: number; locked_until: number | null; provider_message_id: string | null; last_error: string | null };

function memoryOutbox(c: ReturnType<typeof clock>, opts: { failCompleteOnce?: boolean } = {}) {
  const rows: Row[] = [];
  let failComplete = opts.failCompleteOnce ?? false;
  let seq = 0;
  const store: OutboxStore & { enqueue: (kind: string, user: string | null, key: string, payload: any, recipient: string | null) => Promise<string>; providerEvent: (id: string, ev: string) => string; rows: Row[] } = {
    rows,
    // email_enqueue: dedupe_key único → un segundo alta con la misma clave no crea nada.
    enqueue: async (kind, user, key, payload, recipient) => {
      await tick();
      if (rows.some((r) => r.dedupe_key === key)) return "duplicate";
      rows.push({ id: `e${++seq}`, kind: kind as any, user_id: user, dedupe_key: key, payload, recipient, attempts: 0, status: "pending", next_attempt_at: c.ms(), locked_until: null, provider_message_id: null, last_error: null });
      return "queued";
    },
    // email_claim: pendientes vencidos o en proceso con la reserva caducada; la reserva es atómica (SKIP LOCKED).
    claim: async (limit, lease) => {
      await tick();
      const now = c.ms();
      const ready = rows.filter((r) => (r.status === "pending" && r.next_attempt_at <= now) || (r.status === "processing" && (r.locked_until ?? 0) < now)).slice(0, limit);
      for (const r of ready) Object.assign(r, { status: "processing", locked_until: now + lease * 1000, attempts: r.attempts + 1 });
      return ready.map((r) => ({ ...r, payload: r.payload ? structuredClone(r.payload) : null }));
    },
    // email_complete: estado final borra el destinatario; retry vuelve a pendiente con su hora.
    complete: async (id, status, args = {}) => {
      await tick();
      if (failComplete) {
        failComplete = false;
        throw new Error("base de datos no disponible");
      }
      const r = rows.find((x) => x.id === id)!;
      const final = status !== "retry";
      Object.assign(r, {
        status: status === "retry" ? "pending" : status,
        provider_message_id: args.messageId ?? r.provider_message_id,
        last_error: args.error ?? null,
        next_attempt_at: status === "retry" ? Date.parse(args.retryAt!) : r.next_attempt_at,
        payload: args.payload ?? r.payload,
        recipient: final ? null : r.recipient,
        locked_until: null,
      });
      return "updated";
    },
    // email_provider_event (0028).
    providerEvent: (messageId, ev) => {
      let found = false;
      for (const r of rows) {
        if (r.provider_message_id !== messageId || !["accepted", "delivered", "bounced"].includes(r.status)) continue;
        if (ev === "delivered" && r.status === "bounced") continue;
        if (ev === "complained" && r.status === "bounced") continue;
        r.status = ev === "bounced" ? "bounced" : ev === "delivered" ? "delivered" : r.status;
        if (ev !== "delivered") r.last_error = ev;
        found = true;
      }
      return found ? "updated" : "not_found";
    },
  };
  return store;
}

/* ---------------------------------------------------------- Resend simulado (POST /emails con Idempotency-Key) */

/**
 * Como la API real: misma clave y mismo contenido → la respuesta original (mismo id) sin enviar otro correo; misma clave
 * con otro contenido → 409 invalid_idempotent_request; misma clave mientras la primera sigue en curso → 409
 * concurrent_idempotent_requests. `script` decide, por intento, si responde lento (la respuesta llega tarde), con error
 * 5xx antes de aceptar, o normal.
 */
function fakeResend(script: ("ok" | "slow" | "500" | "reset_after_accept")[] = []) {
  const byKey = new Map<string, { hash: string; id: string; done: boolean }>();
  const delivered: { id: string; to: string; subject: string; html: string; text: string }[] = [];
  let calls = 0;
  const f = (async (_url: string, init: any) => {
    const mode = script[calls++] ?? "ok";
    if (mode === "500") return new Response(JSON.stringify({ name: "internal_server_error" }), { status: 500 });
    const key = init.headers["Idempotency-Key"];
    const body = JSON.parse(init.body);
    const hash = JSON.stringify(body);
    const prev = byKey.get(key);
    if (prev && !prev.done) return new Response(JSON.stringify({ name: "concurrent_idempotent_requests" }), { status: 409 });
    if (prev && prev.hash !== hash) return new Response(JSON.stringify({ name: "invalid_idempotent_request" }), { status: 409 });
    let id = prev?.id;
    if (!prev) {
      id = `re_${delivered.length + 1}`;
      const entry = { hash, id, done: false };
      byKey.set(key, entry);
      delivered.push({ id, to: body.to[0], subject: body.subject, html: body.html, text: body.text });
      // Aceptado en Resend; la respuesta puede no llegar nunca a la aplicación.
      if (mode === "slow") {
        await new Promise((resolve, reject) => {
          const t = setTimeout(resolve, 200);
          init.signal?.addEventListener("abort", () => (clearTimeout(t), (entry.done = true), reject(init.signal.reason)));
        });
      }
      entry.done = true;
      if (mode === "reset_after_accept") throw new TypeError("fetch failed: socket hang up");
    }
    return new Response(JSON.stringify({ id }), { status: 200 });
  }) as unknown as typeof fetch;
  return { f, delivered, get calls() { return calls; } };
}

function dispatcher(c: ReturnType<typeof clock>, store: OutboxStore, resend: ReturnType<typeof fakeResend>, timeoutMs = 50): DispatchDeps {
  return {
    cfg: emailConfig({ EMAIL_NOTIFICATIONS: "on", RESEND_API_KEY: "re_test_fake", APP_BASE_URL: "https://kascai.com", EMAIL_ALLOWLIST: EMAIL }),
    store,
    resolve: async () => ({ data: {} as any }),
    recipientOf: async (r) => r.recipient, // la cuenta ya no existe: la dirección viaja en la cola
    send: (input) => sendWithResend({ apiKey: "re_test_fake", apiBase: "http://resend.invalid" }, input, resend.f, timeoutMs),
    log: quiet,
    now: c.now,
  };
}

/** Vacía la cola como lo harían el despacho inmediato y el planificador (cada minuto), avanzando el reloj. */
async function drain(c: ReturnType<typeof clock>, deps: DispatchDeps, store: ReturnType<typeof memoryOutbox>, maxMinutes = 60 * 24) {
  for (let m = 0; m < maxMinutes && store.rows.some((r) => r.status === "pending" || r.status === "processing"); m++) {
    await processBatch(deps).catch(() => undefined);
    c.advance(60);
  }
}

/* ------------------------------------------------------------------------- Supabase simulado para el borrado */

function deletionDb(opts: { failStorageOnce?: boolean } = {}) {
  let authExists = true;
  let failStorage = opts.failStorageOnce ?? false;
  let row: any = null;
  let n = 0;
  const db: any = {
    get authExists() {
      return authExists;
    },
    storage: { from: () => ({ list: async () => (await tick(), failStorage ? ((failStorage = false), { data: null, error: { message: "storage caído" } }) : { data: [], error: null }), remove: async () => ({ data: [], error: null }) }) },
    auth: {
      admin: {
        getUserById: async (id: string) => (await tick(), authExists ? { data: { user: { id, email: EMAIL } }, error: null } : { data: { user: null }, error: { status: 404, message: "User not found" } }),
        deleteUser: async () => (await tick(), (authExists = false), { error: null }),
      },
    },
    from: () => {
      const q: any = { select: () => q, eq: async () => ({ data: [], error: null }) };
      return q;
    },
    // account_deletion_*: una sola eliminación en curso por usuario, con reserva (0018).
    rpc: async (fn: string, args: any) => {
      await tick();
      if (fn === "account_deletion_begin") {
        if (row && row.status === "in_progress" && row.lease) return { data: [], error: null };
        if (!row || row.status !== "in_progress") row = { id: `del-${++n}`, user_id: args.p_user, step: "started", stripe_customers: [], attempts: 0, status: "in_progress" };
        row.attempts++;
        row.lease = true;
        return { data: [{ ...row }], error: null };
      }
      if (fn === "account_deletion_step") {
        row.step = args.p_step;
        if (args.p_error) row.lease = false;
        return { data: null, error: null };
      }
      if (fn === "account_deletion_finish") {
        row.status = "completed";
        row.lease = false;
        return { data: authExists ? "residue" : "completed", error: null };
      }
      throw new Error(`rpc inesperada ${fn}`);
    },
  };
  return db;
}

/** La misma llamada que hace la ruta /api/account/delete: clave `account_deleted:<id de la eliminación>`. */
const notifier = (store: ReturnType<typeof memoryOutbox>) => (deletionId: string, email: string) => store.enqueue("account_deleted", null, `account_deleted:${deletionId}`, {}, email);

/* ------------------------------------------------------------------------------------------------------ Pruebas */

test("eliminación normal: un correo, aceptado, entregado y asociado a su id; sin dirección guardada al terminar", async () => {
  const c = clock();
  const store = memoryOutbox(c);
  const resend = fakeResend();
  assert.deepEqual(await deleteAccount({ db: deletionDb(), stripe: null, log: quiet, notifyDeleted: notifier(store) }, USER), { status: "completed" });
  await drain(c, dispatcher(c, store, resend), store);
  assert.equal(resend.delivered.length, 1);
  assert.equal(resend.delivered[0].to, EMAIL);
  assert.equal(resend.delivered[0].subject, "Confirmación de eliminación de tu cuenta de Kascai");
  const [row] = store.rows;
  assert.equal(row.status, "accepted");
  assert.equal(row.provider_message_id, resend.delivered[0].id);
  assert.equal(row.recipient, null, "la dirección se borra al completar");
  assert.equal(store.providerEvent(row.provider_message_id!, "delivered"), "updated");
  assert.equal(row.status, "delivered");
});

test("dos solicitudes de eliminación simultáneas: una sola eliminación y un solo correo", async () => {
  const c = clock();
  const store = memoryOutbox(c);
  const resend = fakeResend();
  const db = deletionDb();
  const deps = { db, stripe: null, log: quiet, notifyDeleted: notifier(store) };
  const results = await Promise.allSettled([deleteAccount(deps, USER), deleteAccount(deps, USER)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
  assert.equal(rejected.reason.status, 409, "la segunda recibe «ya en curso»");
  await drain(c, dispatcher(c, store, resend), store);
  assert.equal(store.rows.length, 1);
  assert.equal(resend.delivered.length, 1);
});

test("reintentos de la solicitud: el fallo antes de borrar no avisa; el reintento avisa una vez; repetir después no avisa", async () => {
  const c = clock();
  const store = memoryOutbox(c);
  const resend = fakeResend();
  const db = deletionDb({ failStorageOnce: true });
  const deps = { db, stripe: null, log: quiet, notifyDeleted: notifier(store) };
  await assert.rejects(deleteAccount(deps, USER), (e: any) => e.status === 503);
  assert.equal(store.rows.length, 0, "la cuenta sigue: no hay confirmación");
  assert.deepEqual(await deleteAccount(deps, USER), { status: "completed" });
  // Un tercer intento (doble clic tardío, reanudación) ya no encuentra la cuenta: no lee dirección ni avisa.
  await deleteAccount(deps, USER).catch(() => undefined);
  // Y el mismo aviso encolado dos veces (reintento de la cola) se descarta por la clave única.
  assert.equal(await notifier(store)("del-1", EMAIL), "duplicate");
  await drain(c, dispatcher(c, store, resend), store);
  assert.equal(store.rows.length, 1);
  assert.equal(resend.delivered.length, 1);
});

test("planificador concurrente: varios despachos a la vez sobre la misma cola envían una sola vez", async () => {
  const c = clock();
  const store = memoryOutbox(c);
  const resend = fakeResend();
  await notifier(store)("del-c", EMAIL);
  const deps = dispatcher(c, store, resend);
  const runs = await Promise.all([processBatch(deps), processBatch(deps), processBatch(deps), processBatch(deps)]);
  assert.equal(runs.reduce((n, r) => n + r.claimed, 0), 1, "solo uno reserva el registro");
  assert.equal(resend.delivered.length, 1);
  assert.equal(resend.calls, 1);
});

test("Resend lento: se agota el tiempo tras aceptar; el reintento recupera el MISMO id y no hay segundo correo", async () => {
  const c = clock();
  const store = memoryOutbox(c);
  const resend = fakeResend(["slow"]);
  await notifier(store)("del-s", EMAIL);
  await drain(c, dispatcher(c, store, resend, 20), store);
  assert.equal(resend.calls, 2, "un intento agotado y un reintento");
  assert.equal(resend.delivered.length, 1, "Resend solo envió uno");
  const [row] = store.rows;
  assert.equal(row.status, "accepted");
  assert.equal(row.provider_message_id, resend.delivered[0].id, "el id queda asociado aunque la primera respuesta se perdiera");
  assert.equal(store.providerEvent(resend.delivered[0].id, "delivered"), "updated");
});

test("Resend falla (5xx) y luego acepta: un correo, sin pérdida", async () => {
  const c = clock();
  const store = memoryOutbox(c);
  const resend = fakeResend(["500", "500", "ok"]);
  await notifier(store)("del-f", EMAIL);
  await drain(c, dispatcher(c, store, resend), store);
  assert.equal(resend.calls, 3);
  assert.equal(resend.delivered.length, 1);
  assert.equal(store.rows[0].status, "accepted");
});

test("Resend acepta pero la conexión se corta antes de responder: reintento con la misma clave, un correo", async () => {
  const c = clock();
  const store = memoryOutbox(c);
  const resend = fakeResend(["reset_after_accept"]);
  await notifier(store)("del-r", EMAIL);
  await drain(c, dispatcher(c, store, resend), store);
  assert.equal(resend.delivered.length, 1);
  assert.equal(store.rows[0].provider_message_id, resend.delivered[0].id);
});

test("Resend acepta pero falla guardar el resultado: al vencer la reserva se reintenta y Resend no repite el envío", async () => {
  const c = clock();
  const store = memoryOutbox(c, { failCompleteOnce: true });
  const resend = fakeResend();
  await notifier(store)("del-x", EMAIL);
  const deps = dispatcher(c, store, resend);
  await processBatch(deps); // envía; el guardado falla y el registro queda «processing»
  assert.equal(store.rows[0].status, "processing");
  await processBatch(deps); // la reserva no ha vencido: nadie lo toca
  assert.equal(resend.calls, 1);
  c.advance(LEASE_SECONDS + 1);
  await processBatch(deps);
  assert.equal(resend.calls, 2);
  assert.equal(resend.delivered.length, 1, "un solo correo real");
  assert.equal(store.rows[0].status, "accepted");
  assert.equal(store.rows[0].provider_message_id, resend.delivered[0].id);
});

test("todos los reintentos caben en la ventana de idempotencia de Resend (24 h)", () => {
  let total = 0;
  for (let a = 1; a < MAX_ATTEMPTS; a++) total += backoffSeconds(a);
  total += MAX_ATTEMPTS * LEASE_SECONDS; // y cada reserva vencida, en el peor caso
  assert.ok(total < 24 * 3600, `suma de esperas ${total} s`);
});

test("lote alargado: no empieza envíos cuya reserva pueda vencer; los deja para el siguiente despacho", async () => {
  const c = clock();
  const store = memoryOutbox(c);
  const resend = fakeResend();
  await notifier(store)("del-l1", EMAIL);
  await notifier(store)("del-l2", EMAIL);
  const deps = dispatcher(c, store, resend);
  // El primer envío «tarda» más de lo que admite la reserva.
  const slow: DispatchDeps = { ...deps, send: async (i) => { const r = await deps.send(i); c.advance(LEASE_SECONDS - LEASE_MARGIN_SECONDS + 1); return r; } };
  const r = await processBatch(slow);
  assert.equal(r.claimed, 2);
  assert.equal(r.accepted, 1);
  assert.equal(r.deferred, 1);
  assert.equal(resend.calls, 1);
  c.advance(LEASE_SECONDS);
  await processBatch(deps);
  assert.equal(resend.delivered.length, 2);
  assert.ok(store.rows.every((x) => x.status === "accepted"));
});

test("eventos de webhook duplicados o desordenados: idempotentes y asociados al correo correcto", async () => {
  const c = clock();
  const store = memoryOutbox(c);
  const resend = fakeResend();
  await notifier(store)("del-w1", EMAIL);
  await notifier(store)("del-w2", EMAIL);
  await drain(c, dispatcher(c, store, resend), store);
  const [a, b] = store.rows;
  assert.notEqual(a.provider_message_id, b.provider_message_id);
  assert.equal(store.providerEvent(a.provider_message_id!, "delivered"), "updated");
  assert.equal(store.providerEvent(a.provider_message_id!, "delivered"), "updated"); // repetido: sin efecto nuevo
  assert.equal(a.status, "delivered");
  assert.equal(b.status, "accepted", "el evento de otro correo no lo toca");
  assert.equal(store.providerEvent(b.provider_message_id!, "bounced"), "updated");
  assert.equal(store.providerEvent(b.provider_message_id!, "delivered"), "not_found"); // tardío: no deshace el rebote
  assert.equal(b.status, "bounced");
  assert.equal(store.providerEvent(a.provider_message_id!, "complained"), "updated");
  assert.equal(a.status, "delivered", "una queja conserva la entrega");
  assert.equal(store.providerEvent("re_desconocido", "delivered"), "not_found");
});

test("contenido: HTML completo y texto equivalente no vacío, sin datos de la cuenta; idéntico entre envíos", () => {
  const ctx = { baseUrl: "https://kascai.com", assetBaseUrl: "https://kascai.com", replyTo: "help@kascai.com" };
  const r1 = renderEmail("account_deleted", {} as any, ctx);
  const r2 = renderEmail("account_deleted", {} as any, ctx);
  assert.equal(r1.subject, "Confirmación de eliminación de tu cuenta de Kascai");
  assert.match(r1.html, /^<!DOCTYPE html>/i);
  assert.match(r1.html, /<\/html>\s*$/i);
  assert.match(r1.text, /Hemos eliminado tu cuenta/);
  assert.match(r1.html, /Hemos eliminado tu cuenta/);
  assert.ok(r1.text.trim().length > 200, "el texto plano no está vacío");
  assert.ok(!r1.html.includes("undefined") && !r1.text.includes("undefined") && !r1.html.includes("null"));
  assert.ok(!r1.html.includes(EMAIL) && !r1.text.includes(EMAIL), "no repite la dirección");
  assert.deepEqual(r1, r2, "el mismo aviso siempre produce el mismo contenido (necesario para la idempotencia de Resend)");
});
