// E2E contra el SUPABASE REAL de Kascai (Auth, Postgres con RLS, Storage) con la app real en local y Venice SIMULADO
// (tests/fakes/fake-venice-mod.mjs: ningún crédito de Venice). Crea usuarios de prueba kascai-e2e+…@example.com y los
// elimina al terminar (solo datos creados por esta prueba).
// Requiere: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY y SUPABASE_ANON_KEY en el entorno (nunca se imprimen).
// Uso: node tests/e2e/real-supabase-e2e.js [http://localhost:3100]
const { request, chromium } = require("playwright");
const crypto = require("crypto");
const BASE = process.argv[2] ?? "http://localhost:3100";
const SB = process.env.SUPABASE_URL;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ANON = process.env.SUPABASE_ANON_KEY;
if (!SB || !SERVICE || !ANON) throw new Error("faltan variables de Supabase");
const admin = (path, init = {}) => fetch(SB + path, { ...init, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });
const asUser = (token, path, init = {}) => fetch(SB + path, { ...init, headers: { apikey: ANON, Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
let pass = 0, fail = 0;
let PID; // pareja con la que se habla (desde 0019 se indica siempre)
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const created = [];

/** Código de 6 dígitos real de Supabase Auth sin enviar correo (API de administración). */
async function otpFor(email) {
  const r = await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) });
  const d = await r.json();
  if (!d.email_otp && !d.properties?.email_otp) throw new Error(`generate_link: ${r.status} ${JSON.stringify(d).slice(0, 120)}`);
  return d.email_otp ?? d.properties.email_otp;
}
async function appSession(label) {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: new URL(BASE).origin } });
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  const email = `kascai-e2e+${label}-${crypto.randomBytes(4).toString("hex")}@example.com`;
  return { api, email };
}
/** Sigue la redirección a la URL firmada de Storage con fetch (usa el proxy de red), no con el cliente de Playwright. */
async function mediaBytes(api, path) {
  const r = await api.get(path, { maxRedirects: 0 });
  if (r.status() !== 302) return { status: r.status(), bytes: Buffer.alloc(0) };
  const res = await fetch(r.headers().location);
  return { status: res.status, bytes: Buffer.from(await res.arrayBuffer()) };
}
const accessToken = async (api) => {
  const c = (await api.storageState()).cookies.filter((x) => /^sb-.*-auth-token(\.\d+)?$/.test(x.name)).sort((a, b) => a.name.localeCompare(b.name));
  let raw = c.map((x) => x.value).join("");
  if (raw.startsWith("base64-")) raw = Buffer.from(raw.slice(7), "base64").toString();
  return JSON.parse(raw).access_token;
};

(async () => {
  try {
    // 0. Configuración y envío REAL del código por correo (SMTP de Supabase) a la dirección de pruebas de Resend,
    //    que acepta el mensaje sin entregarlo a nadie.
    const S = await appSession("s");
    const status = await (await S.api.get("/api/status")).json();
    check("configuración: la URL y la clave pública son del mismo proyecto", status.supabaseConfig?.ok === true, JSON.stringify(status.supabaseConfig));
    const sinkEmail = `delivered+kascai-${crypto.randomBytes(4).toString("hex")}@resend.dev`;
    const sent = await S.api.post("/api/auth/otp", { data: { email: sinkEmail, acceptTerms: true } });
    check("envío real del código de 6 dígitos desde /api/auth/otp (Supabase + SMTP)", sent.status() === 200 && (await sent.json()).ok === true, String(sent.status()));
    const resend = await S.api.post("/api/auth/otp", { data: { email: sinkEmail, acceptTerms: true } });
    check("reenvío inmediato limitado (espera entre códigos)", resend.status() === 429);
    const sinkLink = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email: sinkEmail }) })).json();
    const sinkId = sinkLink.id ?? sinkLink.user?.id;
    if (sinkId) created.push(sinkId);
    const sv = await S.api.post("/api/auth/verify", { data: { email: sinkEmail, code: sinkLink.email_otp ?? sinkLink.properties?.email_otp, acceptTerms: true } });
    check("la cuenta creada por el envío real se verifica con su código → /crear", sv.status() === 200 && (await sv.json()).next === "/crear");

    // 1. Registro con correo y código (usuario nuevo) → /crear
    const A = await appSession("a");
    // Usuario nuevo: el código lo emite Supabase al crear la cuenta (generate_link crea el usuario si no existe).
    const codeA = await otpFor(A.email);
    const wrong = await A.api.post("/api/auth/verify", { data: { email: A.email, code: codeA === "000000" ? "111111" : "000000", acceptTerms: true } });
    check("código incorrecto rechazado por Supabase Auth real", wrong.status() === 400 && (await wrong.json()).error.includes("no es correcto"));
    const v = await A.api.post("/api/auth/verify", { data: { email: A.email, code: codeA, acceptTerms: true } });
    const vj = await v.json();
    check("registro con código de 6 dígitos (Supabase Auth real) → /crear", v.status() === 200 && vj.next === "/crear", JSON.stringify(vj));
    const tokenA = await accessToken(A.api);
    const meA = await (await asUser(tokenA, "/auth/v1/user")).json();
    created.push(meA.id);
    const prof = await (await admin(`/rest/v1/profiles?id=eq.${meA.id}&select=email,auth_providers,age_verified_at`)).json();
    check("perfil creado con correo, proveedor y edad verificada ligada a la cuenta", prof[0]?.email === A.email && prof[0]?.auth_providers.includes("email") && !!prof[0]?.age_verified_at);
    const legal = await (await admin(`/rest/v1/legal_acceptances?user_id=eq.${meA.id}&select=document,version`)).json();
    check("términos, privacidad y política de adultos aceptados con versión", legal.length === 3 && legal.every((l) => l.version === "2026-12-18-borrador"));
    const reused = await A.api.post("/api/auth/verify", { data: { email: A.email, code: codeA, acceptTerms: true } });
    check("el mismo código no se puede reutilizar", reused.status() === 400);

    // 2. Crear pareja (Venice simulado; Supabase real: Storage + tablas)
    const portrait = await A.api.post("/api/companion/portrait", { data: { name: "Lucy", appearance: "Mujer morena de pelo ondulado y ojos verdes, sonrisa cálida", age: 30, identity: "woman" } });
    const pj = await portrait.json();
    check("retrato generado (Venice simulado) y contado en el límite real de la cuenta", portrait.status() === 200 && !!pj.token);
    const save = await A.api.post("/api/companion", { data: { name: "Lucy", appearance: "Mujer morena de pelo ondulado y ojos verdes, sonrisa cálida", age: 30, identity: "woman", portrait: pj.image, token: pj.token, voiceId: pj.voice?.id } });
    PID = (await save.json()).partnerId;
    check("pareja guardada en Supabase (tabla + retrato en Storage privado)", save.status() === 200 && !!PID, String(save.status()));
    const again = await A.api.post("/api/companion/portrait", { data: { name: "Otra", appearance: "Mujer rubia de ojos azules y pelo corto", age: 31, identity: "woman" } });
    check("prueba gratuita: 1 pareja; la segunda se rechaza antes de generar el retrato (sin coste)", again.status() === 409 && (await again.json()).code === "plan_limit", String(again.status()));
    const cont = await A.api.get("/auth/continue", { maxRedirects: 0 });
    check("con pareja: el servidor lleva a /chat", cont.headers().location?.endsWith("/chat"));

    // 3. Conversación persistente
    const m1 = await A.api.post("/api/chat", { data: { partnerId: PID, message: { id: crypto.randomUUID(), content: "Hola Lucy, ¿qué tal el día?" } } });
    check("mensaje y respuesta guardados en Supabase", m1.status() === 200 && (await m1.json()).messages?.length === 2);
    const trial = await (await admin(`/rest/v1/trial_state?user_id=eq.${meA.id}&select=chat_messages_used,portrait_generations`)).json();
    check("prueba gratuita real: 1 mensaje contado; retratos a 0 tras crear la pareja (5 por pareja nueva)", trial[0]?.chat_messages_used === 1 && trial[0]?.portrait_generations === 0, JSON.stringify(trial[0]));
    const dupId = crypto.randomUUID();
    const d1 = await A.api.post("/api/chat", { data: { partnerId: PID, message: { id: dupId, content: "Mensaje con reintento" } } });
    const d2 = await A.api.post("/api/chat", { data: { partnerId: PID, message: { id: dupId, content: "Mensaje con reintento" } } });
    const dupRows = await (await admin(`/rest/v1/messages?id=eq.${dupId}&select=id`)).json();
    const d2j = await d2.json();
    const trial2 = (await (await admin(`/rest/v1/trial_state?user_id=eq.${meA.id}&select=chat_messages_used`)).json())[0];
    check("reintento del mismo mensaje: sin duplicados, misma respuesta y sin contarlo dos veces", d1.status() === 200 && d2.status() === 200 && d2j.replay === true && dupRows.length === 1 && trial2.chat_messages_used === 2, `${d1.status()}/${d2.status()} usados=${trial2.chat_messages_used}`);

    // 4. Fotos: 1.ª gratis visible, 2.ª bloqueada (original en `locked`)
    const ph1 = await A.api.post("/api/chat/photo", { data: { partnerId: PID, request: "una foto en el sofá", fromChat: false, idempotencyKey: crypto.randomUUID() } });
    const ph1j = await ph1.json();
    check("1.ª foto gratuita y visible (reserva real → captura)", ph1.status() === 200 && !ph1j.messages.at(-1).locked);
    const ph2 = await A.api.post("/api/chat/photo", { data: { partnerId: PID, request: "otra foto en el balcón", fromChat: false, idempotencyKey: crypto.randomUUID() } });
    const ph2j = await ph2.json();
    const locked = ph2j.messages?.at(-1);
    check("2.ª foto bloqueada con vista difuminada", ph2.status() === 200 && locked?.locked === true && !!locked.mediaItemId, String(ph2.status()));
    const item = (await (await admin(`/rest/v1/media_items?id=eq.${locked.mediaItemId}&select=original_path,original_bucket,preview_path,locked`)).json())[0];
    const original = await (await admin(`/storage/v1/object/${item.original_bucket}/${item.original_path}`)).arrayBuffer();
    const shown = (await mediaBytes(A.api, `/api/media/item/${locked.mediaItemId}`)).bytes;
    check("el navegador recibe la vista previa, no el original", sha(Buffer.from(shown)) !== sha(Buffer.from(original)) && item.original_bucket === "locked");
    const direct = await asUser(tokenA, `/storage/v1/object/locked/${item.original_path}`);
    const signTry = await asUser(tokenA, `/storage/v1/object/sign/locked/${item.original_path}`, { method: "POST", body: JSON.stringify({ expiresIn: 60 }) });
    check("Storage real: el dueño NO puede descargar ni firmar el original bloqueado", direct.status >= 400 && signTry.status >= 400, `${direct.status}/${signTry.status}`);
    const selfUnlock = await asUser(tokenA, `/rest/v1/media_items?id=eq.${locked.mediaItemId}`, { method: "PATCH", body: JSON.stringify({ locked: false }), headers: { Prefer: "return=representation" } });
    const selfBody = await selfUnlock.json().catch(() => null);
    const stillLocked = (await (await admin(`/rest/v1/media_items?id=eq.${locked.mediaItemId}&select=locked`)).json())[0]?.locked;
    check("RLS real: el usuario no puede desbloquearla escribiendo en la tabla", (selfUnlock.status >= 400 || (Array.isArray(selfBody) && selfBody.length === 0)) && stillLocked === true, `HTTP ${selfUnlock.status}, sigue bloqueada: ${stillLocked}`);
    const noCredits = await A.api.post("/api/media/unlock", { data: { mediaItemId: locked.mediaItemId, confirm: true } });
    check("desbloquear sin créditos: 402 con el coste", noCredits.status() === 402);

    // 5. Créditos: compra simulada en sandbox (función real), confirmación y desbloqueo del original exacto
    const grant = await admin("/rest/v1/rpc/billing_grant_purchase", { method: "POST", body: JSON.stringify({ p_user: meA.id, p_provider: "sandbox-e2e", p_ref: `e2e-${crypto.randomUUID()}`, p_pack: "pack_10", p_amount_cents: 1000, p_currency: "EUR" }) });
    check("compra de créditos (sandbox, sin pago real): +50", (await grant.json()) === "granted");
    const ask = await A.api.post("/api/media/unlock", { data: { mediaItemId: locked.mediaItemId, confirm: false } });
    check("desbloquear pide confirmar el coste", ask.status() === 402 && (await ask.json()).code === "confirmation_required");
    const un = await A.api.post("/api/media/unlock", { data: { mediaItemId: locked.mediaItemId, confirm: true } });
    const after = (await mediaBytes(A.api, `/api/media/item/${locked.mediaItemId}`)).bytes;
    const wallet = (await (await admin(`/rest/v1/wallets?user_id=eq.${meA.id}&select=balance,reserved`)).json())[0];
    check("desbloqueada: se entrega EXACTAMENTE el original y cuesta 1 crédito", un.status() === 200 && sha(Buffer.from(after)) === sha(Buffer.from(original)) && wallet.balance === 49 && wallet.reserved === 0, JSON.stringify(wallet));
    const un2 = await A.api.post("/api/media/unlock", { data: { mediaItemId: locked.mediaItemId, confirm: true } });
    const wallet2 = (await (await admin(`/rest/v1/wallets?user_id=eq.${meA.id}&select=balance`)).json())[0];
    check("desbloquear otra vez no vuelve a cobrar", un2.status() === 200 && wallet2.balance === 49);
    const askPaid = await A.api.post("/api/chat/photo", { data: { partnerId: PID, request: "una foto en la cocina", fromChat: false, idempotencyKey: "e2e-key-" + crypto.randomUUID() } });
    check("con créditos, la siguiente foto pide confirmación antes de cobrar", askPaid.status() === 402 && (await askPaid.json()).code === "confirm_credits");
    const ledger = await (await admin(`/rest/v1/wallet_ledger?user_id=eq.${meA.id}&select=entry_type,balance_delta`)).json();
    check("libro de movimientos: compra y desbloqueo registrados", ledger.some((l) => l.entry_type === "purchase") && ledger.some((l) => l.entry_type === "unlock"));

    // 5b. Créditos y fallos (ref. 1c490fd0): ningún fallo de composición o moderación cobra; los reintentos no cobran dos veces.
    const walletA = async () => (await (await admin(`/rest/v1/wallets?user_id=eq.${meA.id}&select=balance,reserved`)).json())[0];
    const holdOf = async (key) => (await (await admin(`/rest/v1/generation_holds?user_id=eq.${meA.id}&idempotency_key=eq.${encodeURIComponent(key)}&select=id,status,source,credits`)).json());
    const paidPhoto = async (request, key) => { const r = await A.api.post("/api/chat/photo", { data: { partnerId: PID, request, fromChat: false, idempotencyKey: key, confirmCredits: true } }); return { status: r.status(), data: await r.json().catch(() => ({})) }; };
    const base = await walletA();
    const failures = [
      ["negativa del compositor", "una foto en la cama [[composer_refuse]]", (r) => r.data.stage === "composition" && r.data.rule === "composer_refusal_scene"],
      ["negativa del compositor (texto plano)", "una foto en la cama [[composer_refuse_raw]]", (r) => r.data.stage === "composition" && r.data.rule === "composer_refusal_raw"],
      ["bloqueo de reglas locales (petición)", "una foto sin su consentimiento", (r) => r.data.layer === "local_rules"],
      ["bloqueo de reglas locales (escena)", "una foto en la cama [[scene_block]]", (r) => r.data.layer === "local_rules" && /^La escena/.test(r.data.error)],
      ["bloqueo del clasificador", "una foto en el sofá [[minor]]", (r) => r.data.layer === "ai_text"],
    ];
    for (const [label, req, ok] of failures) {
      const key = "e2e-fail-" + crypto.randomUUID();
      const r = await paidPhoto(req, key);
      const w = await walletA();
      // Bloque C: la reserva se crea ANTES de componer (sin derecho no se llama a Venice) y se libera al bloquearse.
      // Se comprueba: saldo final igual, nada retenido, a lo sumo una reserva y liberada, y movimientos con suma cero.
      const hs = await holdOf(key);
      const mov = hs.length ? await (await admin(`/rest/v1/wallet_ledger?hold_id=eq.${hs[0].id}&select=balance_delta,reserved_delta`)).json() : [];
      const net = mov.reduce((a, m) => [a[0] + m.balance_delta, a[1] + m.reserved_delta], [0, 0]);
      check(`${label}: 422, sin cobro, reserva liberada y movimientos netos 0`,
        r.status === 422 && ok(r) && w.balance === base.balance && w.reserved === 0 && hs.length <= 1 && hs.every((h) => h.status === "released") && net[0] === 0 && net[1] === 0,
        `${r.status} ${r.data.stage}/${r.data.rule} saldo ${base.balance}->${w.balance} reservado ${w.reserved} reservas=${hs.map((h) => h.status)} neto=${net} movimientos=${mov.length}`);
    }
    const rejKey = "e2e-rej-" + crypto.randomUUID();
    const rej = await paidPhoto("una foto en el sofá [[provider_reject]]", rejKey);
    const wRej = await walletA();
    const hRej = await holdOf(rejKey);
    check("rechazo de Venice tras reservar: reserva liberada, sin cobro", rej.status === 422 && wRej.balance === base.balance && wRej.reserved === 0 && hRej[0]?.status === "released", `${rej.status} saldo ${wRej.balance} ${JSON.stringify(hRej)}`);
    const okKey = "e2e-ok-" + crypto.randomUUID();
    const ok1 = await paidPhoto("una foto en la cocina", okKey);
    const wOk = await walletA();
    check("foto autorizada con créditos: se cobra exactamente 1 crédito", ok1.status === 200 && wOk.balance === base.balance - 1 && wOk.reserved === 0 && (await holdOf(okKey))[0]?.status === "captured", `saldo ${base.balance}->${wOk.balance}`);
    const ok2 = await paidPhoto("una foto en la cocina", okKey);
    const wOk2 = await walletA();
    const captures = (await (await admin(`/rest/v1/wallet_ledger?user_id=eq.${meA.id}&entry_type=eq.capture&select=balance_delta`)).json()).length;
    check("reintento con la misma clave: sin segundo cobro", ok2.status === 200 && wOk2.balance === wOk.balance && wOk2.reserved === 0, `saldo ${wOk.balance}->${wOk2.balance}, capturas en el libro ${captures}`);
    const dblKey = "e2e-dbl-" + crypto.randomUUID();
    const [d1x, d2x] = await Promise.all([paidPhoto("una foto en el balcón", dblKey), paidPhoto("una foto en el balcón", dblKey)]);
    const wDbl = await walletA();
    check("doble clic simultáneo (misma clave): un solo cobro", wDbl.balance === wOk2.balance - 1 && wDbl.reserved === 0 && (await holdOf(dblKey)).length === 1, `${d1x.status}/${d2x.status} saldo ${wOk2.balance}->${wDbl.balance}`);
    const capturesAfter = (await (await admin(`/rest/v1/wallet_ledger?user_id=eq.${meA.id}&entry_type=eq.capture&select=balance_delta`)).json());
    check("libro: exactamente 2 consumos de foto (autorizada + doble clic) y ninguno por fallos", capturesAfter.length === 2 && capturesAfter.every((l) => l.balance_delta === -1), JSON.stringify(capturesAfter));

    // 5c. Claves de un solo uso (M-4): una clave usada nunca genera otra foto; la entregada se recupera de la conversación.
    const FAKE = "http://127.0.0.1:3903/api/v1";
    const fakeState = async () => (await fetch(`${FAKE}/__state`)).json();
    let edits0 = (await fakeState()).edits.length;
    const replayed = await paidPhoto("una foto en la cocina", okKey);
    const wAgain = await walletA();
    check("clave ya cobrada: se recupera la MISMA foto de la conversación, sin generar ni cobrar", replayed.status === 200 && replayed.data.replay === true && replayed.data.messages?.[0]?.id && ok1.data.messages.some((m) => m.id === replayed.data.messages[0].id) && (await fakeState()).edits.length === edits0 && wAgain.balance === wDbl.balance, `${replayed.status} replay=${replayed.data.replay} saldo ${wAgain.balance}`);
    const relKey = await paidPhoto("una foto en el sofá", rejKey);
    check("clave de una petición fallida (liberada): 409, sin generar ni cobrar", relKey.status === 409 && relKey.data.code === "released" && (await fakeState()).edits.length === edits0 && (await walletA()).balance === wDbl.balance, `${relKey.status} ${relKey.data.code}`);
    const fresh = await paidPhoto("una foto en el sofá", "e2e-new-" + crypto.randomUUID());
    check("con una clave nueva se puede volver a pedir (y se cobra 1)", fresh.status === 200 && (await walletA()).balance === wDbl.balance - 1);
    edits0 = (await fakeState()).edits.length;
    const dbl2 = "e2e-dbl2-" + crypto.randomUUID();
    const [e1, e2] = await Promise.all([paidPhoto("una foto en el jardín", dbl2), paidPhoto("una foto en el jardín", dbl2)]);
    const gens = (await fakeState()).edits.length - edits0;
    check("doble clic simultáneo: UNA sola generación (la otra petición recibe 409 o la foto ya entregada)", gens === 1 && [e1, e2].filter((x) => x.status === 200).length >= 1 && [e1, e2].every((x) => x.status === 200 || (x.status === 409 && x.data.code === "in_progress")), `${e1.status}/${e2.status} generaciones ${gens}`);

    // 5d. Vídeos con cobro (M-5): 5 créditos con confirmación; Premium usa primero sus vídeos incluidos; devolución si falla.
    const video = async (request, key, confirm = true) => { const r = await A.api.post("/api/chat/video", { data: { partnerId: PID, request, fromChat: false, idempotencyKey: key, confirmCredits: confirm } }); return { status: r.status(), data: await r.json().catch(() => ({})) }; };
    const poll = async (job) => { const r = await A.api.post("/api/chat/video/status", { data: { job } }); return { status: r.status(), data: await r.json().catch(() => ({})) }; };
    const vBase = await walletA();
    let q0 = (await fakeState()).queue.length;
    const vk1 = "e2e-video-" + crypto.randomUUID();
    const ask5 = await video("sonríe y saluda", vk1, false);
    check("vídeo con créditos: pide confirmar 5 créditos antes de generar nada", ask5.status === 402 && ask5.data.code === "confirm_credits" && ask5.data.credits === 5 && (await fakeState()).queue.length === q0, `${ask5.status} ${ask5.data.code} ${ask5.data.credits}`);
    const v1 = await video("sonríe y saluda", vk1);
    const vMsg = v1.data.messages?.find((m) => m.kind === "video");
    const wV1 = await walletA();
    check("confirmado: vídeo en cola y 5 créditos reservados (aún no cobrados)", v1.status === 200 && !!vMsg?.job && wV1.balance === vBase.balance && wV1.reserved === 5 && (await holdOf(vk1))[0]?.status === "reserved", `${v1.status} saldo ${wV1.balance}/${wV1.reserved}`);
    const v1b = await video("sonríe y saluda", vk1);
    check("misma clave mientras se genera: 409 y ningún vídeo nuevo en cola", v1b.status === 409 && v1b.data.code === "in_progress" && (await fakeState()).queue.length === q0 + 1, `${v1b.status} ${v1b.data.code}`);
    const st1 = await poll(vMsg.job);
    const wV2 = await walletA();
    check("vídeo listo: se cobran exactamente 5 créditos", st1.status === 200 && st1.data.status === "completed" && wV2.balance === vBase.balance - 5 && wV2.reserved === 0 && (await holdOf(vk1))[0]?.status === "captured", `${st1.data.status} saldo ${wV2.balance}/${wV2.reserved}`);
    const st1b = await poll(vMsg.job);
    check("consultar otra vez el vídeo terminado no vuelve a cobrar", (await walletA()).balance === wV2.balance, String(st1b.status));
    const v1c = await video("sonríe y saluda", vk1);
    check("misma clave con el vídeo ya entregado: se recupera de la conversación, sin generar ni cobrar", v1c.status === 200 && v1c.data.replay === true && v1c.data.messages?.[0]?.id === vMsg.id && (await fakeState()).queue.length === q0 + 1 && (await walletA()).balance === wV2.balance, `${v1c.status} replay=${v1c.data.replay}`);
    const vk2 = "e2e-video-rej-" + crypto.randomUUID();
    const v2 = await video("sonríe y saluda [[video_reject]]", vk2);
    const st2 = await poll(v2.data.messages?.find((m) => m.kind === "video")?.job);
    const wV3 = await walletA();
    check("Venice rechaza el vídeo: reserva liberada, 0 créditos cobrados, aviso sin cobro", st2.data.status === "failed" && /No se han descontado créditos/.test(st2.data.error) && wV3.balance === wV2.balance && wV3.reserved === 0 && (await holdOf(vk2))[0]?.status === "released", `${st2.data.status} saldo ${wV3.balance}/${wV3.reserved}`);
    const v2b = await video("sonríe y saluda [[video_reject]]", vk2);
    check("clave del vídeo fallido: 409, no genera otro gratis", v2b.status === 409 && v2b.data.code === "released");
    const vk3 = "e2e-video-qf-" + crypto.randomUUID();
    const v3 = await video("sonríe y saluda [[queue_fail]]", vk3);
    const wV4 = await walletA();
    check("Venice no acepta la cola: reserva liberada, sin cobro", v3.status >= 500 && wV4.balance === wV2.balance && wV4.reserved === 0 && (await holdOf(vk3))[0]?.status === "released", `${v3.status} saldo ${wV4.balance}/${wV4.reserved}`);
    const vk4 = "e2e-video-mod-" + crypto.randomUUID();
    q0 = (await fakeState()).queue.length;
    const v4 = await video("muévete sin su consentimiento", vk4);
    check("vídeo bloqueado por moderación: sin reserva, sin cobro y nada en cola", v4.status === 422 && (await holdOf(vk4)).length === 0 && (await fakeState()).queue.length === q0 && (await walletA()).reserved === 0, `${v4.status} ${v4.data.rule}`);
    const vk5 = "e2e-video-plan-" + crypto.randomUUID();
    const v5 = await video("sonríe y saluda [[plan_refuse]]", vk5);
    check("negativa del planificador de vídeo: sin reserva ni cobro", v5.status === 422 && v5.data.stage === "composition" && (await holdOf(vk5)).length === 0);
    // Premium: primero los vídeos incluidos, sin tocar los créditos.
    await admin("/rest/v1/subscriptions", { method: "POST", body: JSON.stringify({ user_id: meA.id, plan_id: "premium", status: "active", current_period_start: new Date(Date.now() - 86400000).toISOString(), current_period_end: new Date(Date.now() + 29 * 86400000).toISOString() }) });
    const wP0 = await walletA();
    const vk6 = "e2e-video-prem-" + crypto.randomUUID();
    const v6 = await video("sonríe y saluda", vk6, false);
    const h6 = (await holdOf(vk6))[0];
    check("Premium: el vídeo usa un vídeo incluido del mes (sin pedir créditos ni tocarlos)", v6.status === 200 && h6?.source === "plan" && h6?.credits === 0 && (await walletA()).balance === wP0.balance, `${v6.status} ${JSON.stringify(h6)}`);
    const st6 = await poll(v6.data.messages?.find((m) => m.kind === "video")?.job);
    const counters = await (await admin(`/rest/v1/usage_counters?user_id=eq.${meA.id}&kind=eq.video&select=used,period_start`)).json();
    const used = counters.reduce((n, c) => n + c.used, 0);
    check("Premium: el vídeo entregado cuenta 1 de los 5 incluidos y los créditos quedan intactos", used === 1 && (await holdOf(vk6))[0]?.status === "captured" && (await walletA()).balance === wP0.balance, `usados ${used} ${JSON.stringify(counters)} poll ${st6.status}/${st6.data.status} hold ${(await holdOf(vk6))[0]?.status}`);
    await admin(`/rest/v1/subscriptions?user_id=eq.${meA.id}`, { method: "DELETE" });

    // 5e. Reservas de vídeo abandonadas (M-6, migración 0016). Solo el usuario de prueba; la caducidad se simula
    // retrasando las fechas de SU reserva (nunca se toca otra cuenta ni se llama a la limpieza global con secreto).
    const holdFull = async (key) => (await (await admin(`/rest/v1/generation_holds?user_id=eq.${meA.id}&idempotency_key=eq.${encodeURIComponent(key)}&select=id,status,credits,created_at,expires_at,settle_reason,settled_at`)).json())[0];
    const age = async (key) => {
      const h = await holdFull(key);
      const back = (iso) => new Date(new Date(iso).getTime() - 2 * 3600000).toISOString();
      await admin(`/rest/v1/generation_holds?id=eq.${h.id}`, { method: "PATCH", body: JSON.stringify({ created_at: back(h.created_at), expires_at: back(h.expires_at) }) });
    };
    const summary = async () => { const r = await A.api.get("/api/billing/summary"); return { status: r.status(), data: await r.json().catch(() => ({})) }; };
    const wE0 = await walletA();
    const vk7 = "e2e-video-abandon-" + crypto.randomUUID();
    const v7 = await video("sonríe y saluda", vk7);
    const job7 = v7.data.messages?.find((m) => m.kind === "video")?.job;
    const h7 = await holdFull(vk7);
    const ttl = (new Date(h7.expires_at) - new Date(h7.created_at)) / 60000;
    check("vídeo con créditos: la reserva caduca a los 75 min si nadie consulta el vídeo", v7.status === 200 && Math.round(ttl) === 75 && h7.status === "reserved", `${v7.status} ttl ${ttl}`);
    const s1 = await summary();
    check("reserva vigente: consultar el saldo NO la libera (5 créditos retenidos)", s1.status === 200 && s1.data.wallet?.reserved === 5 && (await holdFull(vk7)).status === "reserved", JSON.stringify(s1.data.wallet));
    await age(vk7);
    const s2 = await summary();
    const h7b = await holdFull(vk7);
    check("vídeo abandonado y caducado: al consultar el saldo se devuelven los 5 créditos", s2.data.wallet?.reserved === 0 && s2.data.wallet?.balance === wE0.balance && h7b.status === "released" && h7b.settle_reason === "expired" && !!h7b.settled_at, `${JSON.stringify(s2.data.wallet)} ${h7b.status}/${h7b.settle_reason}`);
    const led = await (await admin(`/rest/v1/wallet_ledger?hold_id=eq.${h7.id}&entry_type=eq.release&select=balance_delta,reserved_delta,description`)).json();
    check("libro de la cartera: un único movimiento «Reserva caducada: liberada»", led.length === 1 && led[0].reserved_delta === -5 && led[0].balance_delta === 0 && led[0].description === "Reserva caducada: liberada", JSON.stringify(led));
    await summary();
    check("consultar otra vez no devuelve dos veces", (await walletA()).reserved === 0 && (await (await admin(`/rest/v1/wallet_ledger?hold_id=eq.${h7.id}&entry_type=eq.release&select=id`)).json()).length === 1);
    // 0017: el vídeo llega después de caducar la reserva → nuevo cobro de los 5 créditos confirmados ANTES de entregar.
    const late = await poll(job7);
    const wE1 = await walletA();
    const h7c = await holdFull(vk7);
    check("el vídeo llega después de caducar la reserva: se cobran los 5 créditos confirmados y solo entonces se entrega", late.data.status === "completed" && late.data.message?.status === "ready" && wE1.balance === wE0.balance - 5 && wE1.reserved === 0 && h7c.status === "captured" && h7c.settle_reason === "delivered_late", `${late.data.status} saldo ${wE1.balance}/${wE1.reserved} ${h7c.status}/${h7c.settle_reason}`);
    const late2 = await poll(job7);
    check("consultar otra vez el vídeo entregado tarde: no vuelve a cobrar", late2.data.status === "completed" && (await walletA()).balance === wE1.balance);
    const v7b = await video("sonríe y saluda", vk7);
    check("la misma petición recupera el vídeo ya pagado (sin generar ni cobrar)", v7b.status === 200 && v7b.data.replay === true && (await walletA()).balance === wE1.balance, `${v7b.status} ${v7b.data.code ?? ""}`);
    const vk8 = "e2e-video-abandon2-" + crypto.randomUUID();
    await video("sonríe y saluda", vk8);
    await age(vk8);
    const wE2 = await walletA();
    const afterReserve = await paidPhoto("una foto en el sofá", "e2e-after-expiry-" + crypto.randomUUID());
    const wE3 = await walletA();
    check("al pedir otro contenido se liberan antes las reservas caducadas (y se cobra solo lo nuevo)", wE2.reserved === 5 && afterReserve.status === 200 && wE3.reserved === 0 && wE3.balance === wE2.balance - 1 && (await holdFull(vk8)).settle_reason === "expired", `antes ${wE2.balance}/${wE2.reserved} después ${wE3.balance}/${wE3.reserved}`);
    // Caducada y sin créditos suficientes cuando el vídeo llega: NO se entrega ni se cobra.
    const vk10 = "e2e-video-nocredit-" + crypto.randomUUID();
    const v10 = await video("sonríe y saluda", vk10);
    const job10 = v10.data.messages?.find((m) => m.kind === "video")?.job;
    await age(vk10);
    await summary();
    const keepBalance = (await walletA()).balance;
    await admin(`/rest/v1/wallets?user_id=eq.${meA.id}`, { method: "PATCH", body: JSON.stringify({ balance: 3 }) }); // solo el usuario de prueba
    const nc = await poll(job10);
    const h10 = await holdFull(vk10);
    check("caducada y con solo 3 créditos cuando el vídeo llega: NO se entrega, no se cobra y se explica", nc.status === 402 && nc.data.status === "failed" && nc.data.code === "insufficient_credits" && nc.data.message?.status === "failed" && !nc.data.message?.mediaUrl && h10.status === "released" && (await walletA()).balance === 3, `${nc.status} ${nc.data.code} ${h10.status}`);
    const nc2 = await poll(job10);
    check("consultar otra vez el vídeo no entregado: sigue sin entregarse ni cobrarse", nc2.data.status === "failed" && (await walletA()).balance === 3 && (await holdFull(vk10)).status === "released", String(nc2.status));
    await admin(`/rest/v1/wallets?user_id=eq.${meA.id}`, { method: "PATCH", body: JSON.stringify({ balance: keepBalance }) });
    // Generación activa (sigue en proceso): cada consulta prolonga la reserva y la limpieza no la libera.
    const vk11 = "e2e-video-slow-" + crypto.randomUUID();
    const v11 = await video("sonríe y saluda [[video_slow]]", vk11);
    const job11 = v11.data.messages?.find((m) => m.kind === "video")?.job;
    const h11 = await holdFull(vk11);
    await admin(`/rest/v1/generation_holds?id=eq.${h11.id}`, { method: "PATCH", body: JSON.stringify({ expires_at: new Date(Date.now() + 60000).toISOString() }) });
    const p11 = await poll(job11);
    await summary();
    const h11b = await holdFull(vk11);
    check("vídeo todavía en proceso y consultado: la reserva se prolonga (≥ 29 min) y la limpieza no la libera", p11.data.status === "processing" && h11b.status === "reserved" && new Date(h11b.expires_at) - Date.now() > 29 * 60000 && (await walletA()).reserved === 5, `${p11.data.status} ${h11b.status} ${h11b.expires_at}`);
    // Plazo de la generación (3 h): se reconstruye el trabajo con la clave local de pruebas del runner (AGE_GATE_SECRET).
    const localSecret = process.env.E2E_LOCAL_SIGNING_SECRET;
    if (localSecret) {
      const sign = (payload) => crypto.createHmac("sha256", localSecret).update(`job:${payload}`).digest("base64url");
      const payload = JSON.parse(Buffer.from(job11.split(".")[0], "base64url").toString());
      const old = Buffer.from(JSON.stringify({ ...payload, issuedAt: Date.now() - 181 * 60000 })).toString("base64url");
      const forgedBad = await poll(`${old}.${job11.split(".")[1]}`);
      check("trabajo con fecha alterada y firma antigua: rechazado (410) sin tocar la reserva", forgedBad.status === 410 && (await holdFull(vk11)).status === "reserved");
      const dl = await poll(`${old}.${sign(old)}`);
      const h11c = await holdFull(vk11);
      check("pasadas 3 h y Venice sigue procesando: fallido, reserva devuelta una vez (motivo «failed») y aviso sin cobro", dl.status === 410 && dl.data.message?.status === "failed" && /No se han descontado créditos/.test(dl.data.error) && h11c.status === "released" && h11c.settle_reason === "failed" && (await walletA()).reserved === 0, `${dl.status} ${h11c.status}/${h11c.settle_reason}`);
      const dl2 = await poll(job11);
      check("después, el vídeo fallido no se cobra ni se entrega aunque se vuelva a consultar", dl2.data.status === "failed" && (await (await admin(`/rest/v1/wallet_ledger?hold_id=eq.${h11c.id}&select=entry_type`)).json()).filter((x) => x.entry_type !== "reserve").length === 1);
    }
    const cronNo = await fetch(`${BASE}/api/billing/expire-holds`);
    const cronBad = await fetch(`${BASE}/api/billing/expire-holds`, { headers: { Authorization: "Bearer incorrecto" } });
    check("limpieza global: sin secreto o con secreto incorrecto se rechaza", [401, 404].includes(cronNo.status) && [401, 404].includes(cronBad.status), `${cronNo.status}/${cronBad.status}`);

    // 6. Persistencia entre dispositivos y cierre de sesión
    const B = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: new URL(BASE).origin }, storageState: await A.api.storageState() });
    const state = await (await B.get("/api/companion")).json();
    check("otro dispositivo con la misma cuenta: misma pareja y conversación", state.mode === "supabase" && state.state?.character?.name === "Lucy" && state.state.messages.length >= 6, `${state.state?.messages?.length} mensajes`);
    check("la foto desbloqueada sigue desbloqueada al recuperar la conversación", state.state.messages.some((m) => m.mediaItemId === locked.mediaItemId && m.locked === false));
    await B.dispose();

    // 6b. Cerrar sesión desde el menú de la cuenta (navegador real): sin borrar la cuenta ni la pareja.
    const before = await A.api.storageState();
    const authCookie = (cs) => cs.filter((x) => /^sb-.*-auth-token(\.\d+)?$/.test(x.name));
    let raw = authCookie(before.cookies).sort((a, b) => a.name.localeCompare(b.name)).map((x) => x.value).join("");
    if (raw.startsWith("base64-")) raw = Buffer.from(raw.slice(7), "base64").toString();
    const refreshToken = JSON.parse(raw).refresh_token;
    const charsBefore = (await (await admin(`/rest/v1/characters?user_id=eq.${meA.id}&select=id`)).json()).length;
    const msgsBefore = (await (await admin(`/rest/v1/messages?select=id,conversations!inner(user_id)&conversations.user_id=eq.${meA.id}`)).json()).length;
    const browser = await chromium.launch();
    try {
      const ctx = await browser.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: new URL(BASE).origin }, storageState: before, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
      const page = await ctx.newPage();
      await page.goto("/chat");
      await page.getByRole("button", { name: "Tu cuenta" }).click();
      const menu = page.getByRole("menu", { name: "Tu cuenta" });
      await menu.waitFor();
      const shots = process.env.E2E_SCREENSHOTS; // carpeta opcional para capturas de revisión visual
      if (shots) await page.waitForTimeout(600).then(() => page.screenshot({ path: `${shots}/menu-cuenta.png` }));
      check("menú de la cuenta en el chat: correo y «Cerrar sesión»", (await menu.textContent()).includes(A.email) && (await menu.getByRole("menuitem", { name: "Cerrar sesión" }).count()) === 1);
      await menu.getByRole("menuitem", { name: "Cerrar sesión" }).click();
      await page.waitForURL(/\/acceder\?sesion=cerrada$/, { timeout: 15000 });
      check("tras «Cerrar sesión»: redirige a /acceder con aviso", await page.getByText("Has cerrado sesión").waitFor({ timeout: 10000 }).then(() => true, () => false));
      if (shots) await page.waitForTimeout(600).then(() => page.screenshot({ path: `${shots}/sesion-cerrada.png` }));
      check("cookies de sesión de Supabase eliminadas del navegador", authCookie(await ctx.cookies()).length === 0);
      const refresh = await fetch(`${SB}/auth/v1/token?grant_type=refresh_token`, { method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" }, body: JSON.stringify({ refresh_token: refreshToken }) });
      check("sesión revocada en Supabase (signOut): el token de renovación ya no sirve", refresh.status >= 400, String(refresh.status));
      const charsAfter = (await (await admin(`/rest/v1/characters?user_id=eq.${meA.id}&select=id`)).json()).length;
      const msgsAfter = (await (await admin(`/rest/v1/messages?select=id,conversations!inner(user_id)&conversations.user_id=eq.${meA.id}`)).json()).length;
      const { status: userStatus } = await admin(`/auth/v1/admin/users/${meA.id}`);
      check("cerrar sesión no borra la cuenta, la pareja ni la conversación", userStatus === 200 && charsAfter === charsBefore && charsAfter === 1 && msgsAfter === msgsBefore, `${charsBefore}->${charsAfter} parejas, ${msgsBefore}->${msgsAfter} mensajes`);
      const priv = {};
      for (const path of ["/api/companion", "/api/auth/me", "/api/chat", "/api/chat/photo", "/api/media/unlock"]) {
        priv[path] = (path === "/api/companion" || path === "/api/auth/me" ? await ctx.request.get(path) : await ctx.request.post(path, { data: {} })).status();
      }
      check("tras cerrar sesión, las APIs privadas exigen sesión (401)", Object.values(priv).every((c) => c === 401), JSON.stringify(priv));
      for (const path of ["/chat", "/crear"]) {
        await page.goto(path);
        check(`tras cerrar sesión, ${path} lleva a /acceder`, new URL(page.url()).pathname === "/acceder" && new URL(page.url()).searchParams.get("next") === path, page.url());
      }
      const back = await page.goto("/acceder?sesion=cerrada");
      const offers = await page.getByText("Continuar con correo electrónico").waitFor({ timeout: 10000 }).then(() => true, () => false);
      check("/acceder ofrece de nuevo correo y Google", back.status() === 200 && offers && (await page.getByText("Continuar con Google").count()) > 0);
      const g = await ctx.request.get("/api/auth/google?terms=1", { maxRedirects: 0 });
      const gLoc = new URL(g.headers().location ?? "http://x/");
      check("«Continuar con Google» tras cerrar sesión inicia el flujo OAuth en Supabase", g.status() === 307 && gLoc.origin === SB && gLoc.pathname === "/auth/v1/authorize" && gLoc.searchParams.get("provider") === "google", `${g.status()} ${gLoc.origin}${gLoc.pathname}`);
      await ctx.close();
    } finally {
      await browser.close();
    }
    const relog = await A.api.post("/api/auth/verify", { data: { email: A.email, code: await otpFor(A.email), acceptTerms: false } });
    check("volver a entrar con correo: directo al chat con la misma pareja", (await relog.json()).next === "/chat");
    const again2 = await (await A.api.get("/api/companion")).json();
    check("tras volver a entrar: misma pareja y conversación", again2.state?.character?.name === "Lucy" && again2.state.messages.length === msgsBefore, `${again2.state?.messages?.length} mensajes`);

    // 7. Separación entre usuarios (RLS real)
    const C = await appSession("c");
    await C.api.post("/api/auth/verify", { data: { email: C.email, code: await otpFor(C.email), acceptTerms: true } });
    const tokenC = await accessToken(C.api);
    const meC = await (await asUser(tokenC, "/auth/v1/user")).json();
    created.push(meC.id);
    const leakTables = {};
    for (const t of ["characters", "conversations", "messages", "media_items", "wallets", "wallet_ledger", "profiles", "legal_acceptances"]) {
      leakTables[t] = (await (await asUser(tokenC, `/rest/v1/${t}?select=*&user_id=eq.${meA.id}`)).json()).length ?? 0;
    }
    leakTables.profiles = (await (await asUser(tokenC, `/rest/v1/profiles?select=id&id=eq.${meA.id}`)).json()).length;
    check("RLS real: otro usuario no ve NADA de la cuenta ajena", Object.values(leakTables).every((n) => n === 0), JSON.stringify(leakTables));
    const otherMedia = await C.api.get(`/api/media/item/${locked.mediaItemId}`, { maxRedirects: 0 });
    const otherUnlock = await C.api.post("/api/media/unlock", { data: { mediaItemId: locked.mediaItemId, confirm: true } });
    check("otro usuario no puede ver ni desbloquear la foto ajena", otherMedia.status() === 404 && otherUnlock.status() === 404);
    const otherPortrait = await asUser(tokenC, `/storage/v1/object/media/${meA.id}/`, { method: "GET" });
    check("Storage real: otro usuario no accede a la carpeta ajena", otherPortrait.status >= 400, String(otherPortrait.status));
    const rpcAsUser = await asUser(tokenC, "/rest/v1/rpc/billing_grant_purchase", { method: "POST", body: JSON.stringify({ p_user: meC.id, p_provider: "x", p_ref: "hack", p_pack: "pack_50", p_amount_cents: 5000, p_currency: "EUR" }) });
    check("un usuario no puede regalarse créditos llamando a las funciones", rpcAsUser.status >= 400, String(rpcAsUser.status));
    const forge = await asUser(tokenC, "/rest/v1/messages", { method: "POST", body: JSON.stringify({ conversation_id: crypto.randomUUID(), role: "assistant", content: "inyectado" }) });
    check("un usuario no puede insertar mensajes saltándose el servidor", forge.status >= 400, String(forge.status));
  } catch (e) {
    fail++;
    // Solo la primera línea: nunca se imprimen trazas con cookies o tokens.
    console.log("FAIL excepción:", String(e.message).split("\n")[0].slice(0, 200));
  } finally {
    // Limpieza: solo los usuarios y archivos creados por esta prueba.
    for (const id of created) {
      for (const bucket of ["media", "locked"]) {
        const list = await (await admin(`/storage/v1/object/list/${bucket}`, { method: "POST", body: JSON.stringify({ prefix: id, limit: 1000 }) })).json().catch(() => []);
        const nested = [];
        for (const entry of Array.isArray(list) ? list : []) {
          if (entry.id) nested.push(`${id}/${entry.name}`);
          else {
            const sub = await (await admin(`/storage/v1/object/list/${bucket}`, { method: "POST", body: JSON.stringify({ prefix: `${id}/${entry.name}`, limit: 1000 }) })).json().catch(() => []);
            for (const s of Array.isArray(sub) ? sub : []) nested.push(`${id}/${entry.name}/${s.name}`);
          }
        }
        if (nested.length) await admin(`/storage/v1/object/${bucket}`, { method: "DELETE", body: JSON.stringify({ prefixes: nested }) });
      }
      // Los pagos se conservan sin usuario al borrar una cuenta (migración 0018): los de prueba se borran después,
      // cuando el borrado en cascada ya ha eliminado los movimientos que los referencian.
      const payIds = (await (await admin(`/rest/v1/payments?user_id=eq.${id}&select=id`)).json().catch(() => [])).map((x) => x.id);
      await admin(`/auth/v1/admin/users/${id}`, { method: "DELETE" });
      if (payIds.length) await admin(`/rest/v1/payments?id=in.(${payIds.join(",")})`, { method: "DELETE" });
    }
    console.log(`limpieza: ${created.length} usuarios de prueba eliminados con sus archivos`);
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
