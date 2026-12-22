// E2E del bloque C con SUPABASE REAL + Venice SIMULADO (tests/fakes/fake-venice-mod.mjs). Ninguna llamada real a Venice.
// Cuenta temporal creada aquí y borrada al final (con sus archivos). Los créditos son movimientos internos de prueba.
// Cubre: cuota de notas de Premium por cuenta y ciclo (no por pareja), créditos solo con autorización, nota de formato
// único (0025: sin «audio_long»; una respuesta larga se acorta a ≤ 20 s y cuesta 1 crédito),
// reintento y duplicados simultáneos sin doble cobro, fallo del TTS sin cobro, revocación, renovación, aislamiento
// entre parejas, foto anotada y cobrada una vez, y caducidad de reservas con/sin evidencia de entrega (0022).
// ATENCIÓN: escribe en el Supabase indicado. NO ejecutar contra el Supabase real sin autorización expresa (F3: solo se
// actualizó a las reglas de 0025, no se ejecutó). Requiere 0025 aplicada.
// Requiere: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY. Uso: node tests/e2e/billing-c-real-e2e.js [app] [fake-venice]
const { request } = require("playwright");
const crypto = require("crypto");
const BASE = process.argv[2] ?? "http://localhost:3100";
const FAKE = process.argv[3] ?? "http://127.0.0.1:3903";
const SB = process.env.SUPABASE_URL;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SB || !SERVICE) throw new Error("faltan variables");

const admin = (path, init = {}) => fetch(SB + path, { ...init, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });
const rpc = async (fn, body) => { const r = await admin(`/rest/v1/rpc/${fn}`, { method: "POST", body: JSON.stringify(body) }); const t = await r.text(); if (!r.ok) throw new Error(`${fn} ${r.status} ${t.slice(0, 160)}`); return t ? JSON.parse(t) : null; };
const fake = async (p) => (await fetch(`${FAKE}${p}`)).json();
let pass = 0, fail = 0, defects = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const ANON = process.env.SUPABASE_ANON_KEY;

let userId = null;
(async () => {
  try {
    const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: new URL(BASE).origin }, timeout: 70000 });
    await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
    const email = `kascai-e2e+bloquec-${crypto.randomBytes(4).toString("hex")}@example.com`;
    const link = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
    userId = link.id ?? link.user?.id;
    await api.post("/api/auth/verify", { data: { email, code: link.email_otp ?? link.properties?.email_otp, acceptTerms: true } });
    const newPartner = async (name, appearance) => {
      const pr = await (await api.post("/api/companion/portrait", { data: { name, appearance, age: 30, identity: "woman" } })).json();
      const r = await api.post("/api/companion", { data: { name, appearance, age: 30, identity: "woman", portrait: pr.image, token: pr.token, voiceId: pr.voice?.id } });
      return { status: r.status(), id: (await r.json()).partnerId };
    };
    const A = await newPartner("Lucy", "Mujer morena de pelo ondulado y ojos verdes, sonrisa cálida");
    check("cuenta temporal y primera pareja creadas", A.status === 200 && !!userId && !!A.id, String(A.status));

    const wallet = async () => { const w = (await (await admin(`/rest/v1/wallets?user_id=eq.${userId}&select=balance,reserved,voice_auto_credits`)).json())[0]; return `${w.balance}/${w.reserved}`; };
    const holds = async () => (await admin(`/rest/v1/generation_holds?user_id=eq.${userId}&select=id,kind,source,status,credits,message_id,pending_message_id,idempotency_key,settle_reason&order=created_at`)).json();
    const ledger = async (holdId) => (await admin(`/rest/v1/wallet_ledger?hold_id=eq.${holdId}&select=entry_type,balance_delta,reserved_delta`)).json();
    const counter = async (kind) => (await admin(`/rest/v1/usage_counters?user_id=eq.${userId}&kind=eq.${kind}&select=period_start,used&order=period_start`)).json();
    const send = (pid, content, id = crypto.randomUUID()) => api.post("/api/chat", { data: { partnerId: pid, message: { id, content } } });
    const bal = async () => (await (await admin(`/rest/v1/wallets?user_id=eq.${userId}&select=balance,reserved`)).json())[0];
    // Cambio de saldo de UN paso, medido de forma independiente: [Δsaldo, reservado al terminar].
    const step = async (fn) => { const a = await bal(); const out = await fn(); const b = await bal(); return { out, d: b.balance - a.balance, reserved: b.reserved }; };
    const net = async (holdId) => (await ledger(holdId)).reduce((x, m) => [x[0] + m.balance_delta, x[1] + m.reserved_delta], [0, 0]);
    const credit = (n) => rpc("billing_log", { p_user: userId, p_type: "adjustment", p_bal: n, p_res: 0, p_desc: "e2e bloque C: saldo de prueba" });

    // ── 1. Caducidad de reservas de foto con y sin evidencia de entrega (funciones reales de 0022) ──
    await admin(`/rest/v1/trial_state?user_id=eq.${userId}`, { method: "PATCH", body: JSON.stringify({ visible_photos_used: 1, blurred_photos_used: 3 }) });
    await credit(3);
    const t1 = await (await send(A.id, "Hola Lucy, ¿qué tal el día?")).json();
    const assistantMsg = t1.messages?.find((m) => m.role === "assistant")?.id;
    const userMsg = t1.messages?.find((m) => m.role === "user")?.id;
    const hs = [];
    for (const k of ["e2e-exp-nomsg", "e2e-exp-deliv", "e2e-exp-usermsg"]) hs.push((await rpc("billing_reserve", { p_user: userId, p_kind: "photo", p_idempotency_key: `${k}-${userId.slice(0, 8)}`, p_confirm_credits: true }))[0]);
    check("tres fotos reservadas con créditos (3/3)", hs.every((h) => h.outcome === "reserved" && h.source === "credits") && (await wallet()) === "3/3", `${hs.map((h) => h.outcome + ":" + h.source)} ${await wallet()}`);
    await rpc("billing_bind_message", { p_user: userId, p_hold: hs[0].hold_id, p_message: crypto.randomUUID() });
    await rpc("billing_bind_message", { p_user: userId, p_hold: hs[1].hold_id, p_message: assistantMsg });
    await rpc("billing_bind_message", { p_user: userId, p_hold: hs[2].hold_id, p_message: userMsg });
    await admin(`/rest/v1/generation_holds?id=in.(${hs.map((h) => h.hold_id).join(",")})`, { method: "PATCH", body: JSON.stringify({ expires_at: new Date(Date.now() - 60e3).toISOString() }) });
    const ex = await rpc("billing_expire_holds", { p_user: userId, p_limit: 20 });
    const st = Object.fromEntries((await holds()).map((h) => [h.id, h]));
    check("caducada con mensaje inexistente: se libera", st[hs[0].hold_id].status === "released" && st[hs[0].hold_id].settle_reason === "expired", st[hs[0].hold_id].status);
    check("caducada con mensaje entregado de la pareja: se cobra con su mensaje", st[hs[1].hold_id].status === "captured" && st[hs[1].hold_id].message_id === assistantMsg, `${st[hs[1].hold_id].status} ${st[hs[1].hold_id].message_id === assistantMsg}`);
    check("caducada con un mensaje del usuario (no de la pareja): se libera", st[hs[2].hold_id].status === "released", st[hs[2].hold_id].status);
    check("solo la entregada cuesta: 3 → 2, nada retenido", (await wallet()) === "2/0" && ex.length === 3, `${await wallet()} ${ex.length}`);
    await rpc("billing_expire_holds", { p_user: userId, p_limit: 20 });
    const again = [await rpc("billing_capture", { p_user: userId, p_hold: hs[1].hold_id, p_media: null, p_message: assistantMsg }), await rpc("billing_release", { p_user: userId, p_hold: hs[0].hold_id, p_reason: "failed" }), await rpc("billing_capture", { p_user: userId, p_hold: hs[2].hold_id, p_media: null, p_message: userMsg })];
    const capEntries = (await ledger(hs[1].hold_id)).filter((l) => l.balance_delta < 0);
    check("repetir caducidad, cobro y liberación no cambia nada: 2/0 y un único cobro", (await wallet()) === "2/0" && capEntries.length === 1 && JSON.stringify(again) === JSON.stringify(["captured", "released", "released"]), `${await wallet()} cobros=${capEntries.length} ${JSON.stringify(again)}`);
    // Reserva de otra cuenta (punto 5): rechazo controlado y sin detalles internos.
    const nb = await admin("/rest/v1/rpc/billing_bind_message", { method: "POST", body: JSON.stringify({ p_user: crypto.randomUUID(), p_hold: hs[1].hold_id, p_message: assistantMsg }) });
    const nbBody = await nb.text();
    check("servidor: anotar la reserva de otra cuenta se rechaza (hold_not_found) sin devolver datos de la reserva",
      nb.status >= 400 && /hold_not_found/.test(nbBody) && !nbBody.includes(hs[1].hold_id) && !nbBody.includes(userId) && (await holds()).find((h) => h.id === hs[1].hold_id).pending_message_id === assistantMsg, `${nb.status} ${nbBody.slice(0, 120)}`);
    if (ANON) {
      const l2 = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
      const tok = await (await fetch(`${SB}/auth/v1/verify`, { method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" }, body: JSON.stringify({ type: "magiclink", email, token: l2.email_otp ?? l2.properties?.email_otp }) })).json();
      const asUser = (fn, body) => fetch(`${SB}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: ANON, Authorization: `Bearer ${tok.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const w0 = await bal();
      const rs = await Promise.all([
        asUser("billing_bind_message", { p_user: userId, p_hold: hs[1].hold_id, p_message: userMsg }),
        asUser("billing_capture", { p_user: userId, p_hold: hs[0].hold_id, p_media: null, p_message: null }),
        asUser("billing_set_voice_auto", { p_user: userId, p_enabled: true }),
        asUser("billing_set_auto_credits", { p_user: userId, p_enabled: true }),
        asUser("billing_reserve_media", { p_user: userId, p_kind: "photo", p_idempotency_key: crypto.randomUUID(), p_confirm_credits: true }),
        asUser("billing_reserve_voice", { p_user: userId, p_chars: 10, p_idempotency_key: "e2e-direct-0001", p_message: null }),
      ]);
      const bodies = await Promise.all(rs.map((r) => r.text()));
      check("navegador con su propia sesión: las funciones de cobro de 0022 no se pueden llamar (permiso denegado)", !!tok.access_token && rs.every((r) => r.status === 401 || r.status === 403 || r.status === 404) && bodies.every((b) => !b.includes(hs[1].hold_id)), `${rs.map((r) => r.status)}`);
      const w1 = await bal(); const hh = (await holds()).find((h) => h.id === hs[1].hold_id);
      check("   y nada cambia: saldo, autorización y reserva intactos", w1.balance === w0.balance && w1.reserved === w0.reserved && hh.pending_message_id === assistantMsg && (await (await admin(`/rest/v1/wallets?user_id=eq.${userId}&select=voice_auto_credits`)).json())[0].voice_auto_credits === false);
    } else check("SUPABASE_ANON_KEY presente para probar el acceso directo", false);

    // ── 2. Premium: cuota de notas por CUENTA y CICLO (no por pareja) ──
    const p0 = new Date(Date.now() - 86400e3).toISOString(), p1 = new Date(Date.now() + 29 * 86400e3).toISOString();
    await rpc("billing_sync_subscription", { p_user: userId, p_provider: "stripe", p_ref: `sub_e2e_c_${userId.slice(0, 8)}`, p_plan: "premium", p_status: "active", p_start: p0, p_end: p1, p_cancel_at_period_end: false });
    const B = await newPartner("Vera", "Mujer pelirroja de pelo liso y ojos azules, mirada tranquila");
    check("Premium: segunda pareja creada", B.status === 200 && !!B.id, String(B.status));
    const sub = (await (await admin(`/rest/v1/subscriptions?user_id=eq.${userId}&select=current_period_start`)).json())[0];
    await admin("/rest/v1/usage_counters", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ user_id: userId, period_start: sub.current_period_start, kind: "audio", used: 28 }) });
    await fake("/__reset");
    let r = await send(A.id, "Mándame un audio [[reply_emoji]]"), j = await r.json();
    check("nota con la pareja 1: cuota 29/30, sin tocar los créditos", r.status() === 200 && j.audio?.status === "ok" && (await counter("audio"))[0]?.used === 29 && (await wallet()) === "2/0", `${r.status()} ${j.audio?.status} ${JSON.stringify(await counter("audio"))} ${await wallet()}`);
    r = await send(B.id, "Mándame un audio [[reply_emoji]]"); j = await r.json();
    check("nota con la pareja 2: la MISMA cuota de la cuenta llega a 30/30", r.status() === 200 && j.audio?.status === "ok" && (await counter("audio"))[0]?.used === 30 && (await wallet()) === "2/0", `${JSON.stringify(await counter("audio"))} ${await wallet()}`);
    await fake("/__reset");
    const id31 = crypto.randomUUID();
    r = await send(A.id, "Mándame un audio [[reply_emoji]]", id31); j = await r.json();
    check("nota 31 sin autorización: respuesta escrita, 0 TTS, aviso needs_activation y créditos intactos", r.status() === 200 && !j.audio && j.voice?.reason === "needs_activation" && (await fake("/__state")).speech.length === 0 && (await wallet()) === "2/0", `${JSON.stringify(j.voice)} ${await wallet()}`);
    const turn = await (await admin(`/rest/v1/messages?or=(id.eq.${id31},id.eq.${j.messages?.at(-1)?.id})&select=role,content`)).json();
    check("el aviso no se guarda como mensaje de la pareja", turn.length === 2 && !turn.some((m) => /Activar notas de voz|créditos|Respuesta por escrito/i.test(m.content ?? "")), JSON.stringify(turn.map((m) => m.role)));
    check("autorización desactivada por defecto en el servidor", (await (await admin(`/rest/v1/wallets?user_id=eq.${userId}&select=voice_auto_credits`)).json())[0].voice_auto_credits === false);

    // ── 3. Créditos solo con autorización; sin doble cobro ──
    const au = await api.post("/api/account/auto-credits", { data: { enabled: true } });
    check("autorización única guardada en el servidor", au.status() === 200 && (await (await admin(`/rest/v1/wallets?user_id=eq.${userId}&select=voice_auto_credits`)).json())[0].voice_auto_credits === true);
    await fake("/__reset");
    const idA = crypto.randomUUID();
    let x = await step(async () => { const q = await send(A.id, "Mándame un audio [[reply_emoji]]", idA); return { s: q.status(), j: await q.json() }; });
    const hA = (await holds()).find((h) => h.idempotency_key === `voice-${idA}`);
    check("con autorización: nota entregada por exactamente 1 crédito, sin confirmar cada nota", x.out.s === 200 && x.out.j.audio?.status === "ok" && x.d === -1 && x.reserved === 0 && hA?.status === "captured" && hA?.source === "credits" && (await fake("/__state")).speech.length === 1, `Δ${x.d} ${hA?.status}`);
    x = await step(async () => (await send(A.id, "Mándame un audio [[reply_emoji]]", idA)).status());
    check("reintento del mismo mensaje: sin TTS nuevo ni cobro (Δ0)", x.out === 200 && x.d === 0 && (await fake("/__state")).speech.length === 1 && JSON.stringify(await net(hA.id)) === "[-1,0]", `Δ${x.d}`);

    // Defecto C-9 (corregido): dos envíos SIMULTÁNEOS del mismo mensaje de voz. Se reproduce la carrera (TTS lento).
    await credit(5); await fake("/__reset");
    const idD = crypto.randomUUID();
    x = await step(async () => { const rs = await Promise.all([send(A.id, "Mándame un audio [[tts_slow]]", idD), new Promise((ok) => setTimeout(ok, 150)).then(() => send(A.id, "Mándame un audio [[tts_slow]]", idD))]); return Promise.all(rs.map(async (q) => ({ s: q.status(), j: await q.json().catch(() => ({})) }))); });
    const dHolds = (await holds()).filter((h) => h.idempotency_key === `voice-${idD}`);
    const tts = (await fake("/__state")).speech.length;
    const delivered = x.out.filter((o) => o.j.audio?.status === "ok").length;
    const stored = await (await admin(`/rest/v1/messages?id=eq.${idD}&select=id`)).json();
    console.log(`  · simultáneos: estados ${x.out.map((o) => o.s)}, TTS=${tts}, audios entregados=${delivered}, Δsaldo=${x.d}, reservas=${dHolds.map((h) => h.status)}`);
    check("simultáneos: nunca cobro doble ni cobro sin entrega (una reserva, nada retenido)", x.d >= -1 && x.reserved === 0 && dHolds.length === 1 && (x.d === 0 || delivered >= 1), `Δ${x.d} entregados=${delivered}`);
    check("simultáneos: el mensaje del usuario se guarda una sola vez", stored.length === 1);
    const urlsD = x.out.map((o) => o.j.audio?.url ?? o.j.messages?.find((m) => m.role === "assistant")?.audioUrl);
    check("simultáneos (C-9): ninguna respuesta 500, las dos 200", x.out.every((o) => o.s === 200), `${x.out.map((o) => o.s)}`);
    check("simultáneos (C-9): un solo audio pagado, entregado a las dos respuestas y cobrado una vez (Δ−1)", tts === 1 && urlsD[0] && urlsD[0] === urlsD[1] && x.d === -1 && dHolds[0]?.status === "captured", `TTS=${tts} Δ${x.d} ${urlsD}`);

    // Dos mensajes DISTINTOS casi a la vez: no se confunden ni se bloquean (dos audios, dos cobros).
    await fake("/__reset");
    const id1 = crypto.randomUUID(), id2 = crypto.randomUUID();
    x = await step(async () => { const rs = await Promise.all([send(A.id, "Mándame un audio [[tts_slow]]", id1), new Promise((ok) => setTimeout(ok, 100)).then(() => send(B.id, "Mándame otro audio [[reply_emoji]]", id2))]); return Promise.all(rs.map(async (q) => ({ s: q.status(), j: await q.json().catch(() => ({})) }))); });
    check("dos mensajes distintos a la vez: los dos 200, cada uno con su respuesta y su audio, dos cobros (Δ−2)",
      x.out.every((o) => o.s === 200 && !o.j.replay && o.j.audio?.status === "ok") && x.out[0].j.messages?.[0]?.id === id1 && x.out[1].j.messages?.[0]?.id === id2 && x.out[0].j.audio.url !== x.out[1].j.audio.url && (await fake("/__state")).speech.length === 2 && x.d === -2 && x.reserved === 0,
      `${x.out.map((o) => o.s)} TTS=${(await fake("/__state")).speech.length} Δ${x.d}`);
    // Petición original que nunca guarda (reserva de la misma clave sin terminar): 409 controlado, sin audio ni créditos.
    const idO = crypto.randomUUID();
    const orphan = (await rpc("billing_reserve_voice", { p_user: userId, p_chars: 30, p_idempotency_key: `voice-${idO}`, p_message: null }))[0];
    await fake("/__reset");
    const tO = Date.now();
    x = await step(async () => { const q = await send(A.id, "Mándame un audio [[reply_emoji]]", idO); return { s: q.status(), j: await q.json().catch(() => ({})) }; });
    check("original sin terminar: 409 controlado tras la espera (~50 s), sin detalles internos, 0 TTS y sin cobro",
      orphan?.outcome === "reserved" && x.out.s === 409 && x.out.j.code === "in_progress" && !/23505|duplicate|stack|P0001/i.test(JSON.stringify(x.out.j)) && Date.now() - tO >= 45000 && (await fake("/__state")).speech.length === 0 && x.d === 0,
      `${orphan?.outcome} ${x.out.s} ${x.out.j.code} ${((Date.now() - tO) / 1000).toFixed(0)}s Δ${x.d}`);
    await rpc("billing_release", { p_user: userId, p_hold: orphan.hold_id, p_reason: "failed" });
    check("   la reserva huérfana se libera sin coste (movimientos netos 0)", JSON.stringify(await net(orphan.hold_id)) === "[0,0]" && (await bal()).reserved === 0);
    x = await step(async () => { const q = await send(A.id, "Mándame un audio largo [[reply_long]]"); return { s: q.status(), j: await q.json() }; });
    const longHold = (await holds()).filter((h) => h.kind === "audio").at(-1);
    check("respuesta larga: nota de formato único (audio), exactamente 1 crédito y cobrada una vez; ninguna reserva «audio_long»",
      x.out.s === 200 && x.out.j.audio?.status === "ok" && longHold?.status === "captured" && longHold?.credits === 1 && x.d === -1 && x.reserved === 0
        && JSON.stringify(await net(longHold.id)) === "[-1,0]" && !(await holds()).some((h) => h.kind === "audio_long"),
      `Δ${x.d} ${longHold?.status} ${longHold?.credits}`);
    for (const m of ["[[tts_500]]", "[[tts_timeout]]"]) {
      x = await step(async () => (await send(A.id, `Mándame un audio ${m}`)).status());
      const h = (await holds()).at(-1);
      check(`fallo del TTS ${m}: Δ0, reserva devuelta y movimientos netos 0`, x.out === 200 && x.d === 0 && x.reserved === 0 && h.status === "released" && JSON.stringify(await net(h.id)) === "[0,0]", `${x.out} Δ${x.d} ${h.status}`);
    }
    await api.post("/api/account/auto-credits", { data: { enabled: false } });
    await fake("/__reset");
    x = await step(async () => (await send(B.id, "Mándame un audio [[reply_emoji]]")).json());
    check("revocada desde Cuenta: Δ0, sin TTS y vuelve el aviso", !x.out.audio && x.out.voice?.reason === "needs_activation" && x.d === 0 && (await fake("/__state")).speech.length === 0, `${JSON.stringify(x.out.voice)} Δ${x.d}`);

    // ── 4. Renovación: nuevo ciclo con su cuota; créditos intactos ──
    await rpc("billing_sync_subscription", { p_user: userId, p_provider: "stripe", p_ref: `sub_e2e_c_${userId.slice(0, 8)}`, p_plan: "premium", p_status: "active", p_start: new Date(Date.now() - 60e3).toISOString(), p_end: new Date(Date.now() + 30 * 86400e3).toISOString(), p_cancel_at_period_end: false });
    x = await step(async () => (await send(B.id, "Mándame un audio [[reply_emoji]]")).json());
    const cs = await counter("audio");
    check("renovación: el nuevo ciclo usa su cuota (1/30), el anterior queda en 30 y Δ0 créditos", x.out.audio?.status === "ok" && cs.length === 2 && cs[1].used === 1 && cs[0].used === 30 && x.d === 0, `${JSON.stringify(cs)} Δ${x.d}`);

    // ── 5. Foto de Premium: reserva anotada con su mensaje y cobrada una vez ──
    const ph = await api.post("/api/chat/photo", { data: { partnerId: A.id, request: "una foto en la cocina", fromChat: false, idempotencyKey: crypto.randomUUID(), confirmCredits: true } });
    const pj = await ph.json();
    const photoMsg = pj.messages?.find((m) => m.kind === "image");
    const photoHold = (await holds()).filter((h) => h.kind === "photo").at(-1);
    check("foto entregada: reserva cobrada una vez, anotada y ligada a su mensaje", ph.status() === 200 && photoHold?.status === "captured" && photoHold?.message_id === photoMsg?.id && photoHold?.pending_message_id === photoMsg?.id, `${ph.status()} ${photoHold?.status} ${photoHold?.source}`);

    // ── 6. Aislamiento entre parejas ──
    const sa = (await (await api.get(`/api/companion?partner=${A.id}`)).json()).state?.messages ?? [];
    const sb = (await (await api.get(`/api/companion?partner=${B.id}`)).json()).state?.messages ?? [];
    const ida = new Set(sa.map((m) => m.id));
    check("cada pareja ve solo su conversación", sa.length > 0 && sb.length > 0 && !sb.some((m) => ida.has(m.id)), `${sa.length}/${sb.length}`);
    check("sin reservas abiertas al terminar y nada retenido", (await holds()).every((h) => h.status !== "reserved") && (await bal()).reserved === 0, await wallet());
  } catch (e) {
    console.log("FAIL excepción:", String(e.message).split("\n")[0].slice(0, 200));
    fail++;
  } finally {
    if (userId) {
      for (const bucket of ["media", "locked"]) {
        const list = await (await admin(`/storage/v1/object/list/${bucket}`, { method: "POST", body: JSON.stringify({ prefix: userId, limit: 1000 }) })).json().catch(() => []);
        const paths = [];
        for (const entry of Array.isArray(list) ? list : []) {
          if (entry.id) paths.push(`${userId}/${entry.name}`);
          else for (const s of await (await admin(`/storage/v1/object/list/${bucket}`, { method: "POST", body: JSON.stringify({ prefix: `${userId}/${entry.name}`, limit: 1000 }) })).json().catch(() => [])) paths.push(`${userId}/${entry.name}/${s.name}`);
        }
        if (paths.length) await admin(`/storage/v1/object/${bucket}`, { method: "DELETE", body: JSON.stringify({ prefixes: paths }) });
      }
      await admin(`/auth/v1/admin/users/${userId}`, { method: "DELETE" });
    }
    console.log(`limpieza: usuario de prueba ${userId ? "eliminado" : "no creado"}`);
    console.log(`\n${pass} passed, ${fail} failed, ${defects} defectos`);
    process.exit(fail || defects ? 1 : 0);
  }
})();
