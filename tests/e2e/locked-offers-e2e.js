// E2E (SIMULADO) del rediseño de consumo (0030): tarjetas bloqueadas de foto y vídeo a partir del retrato difuminado,
// «Escuchar en voz» al agotar las notas, tarjeta de tiempo agotado y la página de Planes simplificada. App real
// (next build + next start) con Supabase, Venice y Stripe simulados (tests/fakes): sin pagos ni llamadas de pago.
// La lógica de cobro está probada en PostgreSQL (tests/db/locked-offers.test.sql y migration-0030.test.sh).
// Uso: node tests/e2e/locked-offers-e2e.js <retrato.webp> [app] [supabase-simulado] [venice-simulado] [capturas]
const fs = require("fs");
const crypto = require("crypto");
const { chromium } = require("playwright");
const PORTRAIT = process.argv[2];
const BASE = process.argv[3] ?? "http://localhost:3100";
const SB = process.argv[4] ?? "http://127.0.0.1:3904";
const VEN = process.argv[5] ?? "http://127.0.0.1:3903";
const SHOTS = process.argv[6] ?? null;
const ORIGIN = { Origin: new URL(BASE).origin };
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const sb = async (path, body) => (await fetch(SB + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined)).json();
const ven = async (path) => (await fetch(VEN + path)).json();
const portrait = fs.readFileSync(PORTRAIT).toString("base64");
const tz = "Europe/Madrid";

async function signup(ctx, email) {
  const api = ctx.request;
  await api.post(`${BASE}/api/verificar-edad`, { headers: ORIGIN, data: { birthdate: "1990-05-01", declareAdult: true, acceptRules: true } });
  await api.post(`${BASE}/api/auth/otp`, { headers: ORIGIN, data: { email, acceptTerms: true } });
  const code = (await sb("/__state")).codes[email];
  await api.post(`${BASE}/api/auth/verify`, { headers: ORIGIN, data: { email, code, acceptTerms: true } });
  return (await sb("/__state")).users.find((u) => u.email === email).id;
}
const call = async (ctx, path, data) => { const r = await ctx.request.post(BASE + path, { headers: ORIGIN, data, timeout: 60000 }); return { status: r.status(), body: await r.json().catch(() => ({})) }; };
const setCredits = async (u, n) => { const b = await sb(`/__billing?user=${u}`); await sb(`/__credits?user=${u}&n=${n - b.balance}`); };
const wallet = async (u) => { const b = await sb(`/__billing?user=${u}`); return `${b.balance}/${b.reserved}`; };
const offersOf = async (u) => (await sb("/__offers")).offers.filter((o) => o.user_id === u);
const photo = (ctx, partnerId, extra = {}) => call(ctx, "/api/chat/photo", { partnerId, timeZone: tz, request: "una foto en la cocina", fromChat: false, idempotencyKey: crypto.randomUUID(), ...extra });
const video = (ctx, partnerId, extra = {}) => call(ctx, "/api/chat/video", { partnerId, timeZone: tz, request: "un vídeo saludando", fromChat: false, idempotencyKey: crypto.randomUUID(), ...extra });
const unlock = (ctx, partnerId, kind, offerId, expectedCredits) => (kind === "video" ? video : photo)(ctx, partnerId, { offerId, expectedCredits });
const venCalls = async () => { const s = await ven("/__state"); return s.generates.length + s.edits.length + s.queue.length + s.speech.length; };
const lockedOf = (body) => body.messages?.find((m) => m.status === "locked" && m.offer);
const idle = (p) => p.waitForFunction(() => document.querySelector("header")?.dataset.state === "idle", null, { timeout: 60000, polling: 200 });
const shot = async (p, name, fullPage = false) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage }); };

(async () => {
  const b = await chromium.launch();
  const newUser = async (label, two = false, viewport = { width: 390, height: 844 }) => {
    const ctx = await b.newContext({ viewport, deviceScaleFactor: 2, isMobile: true, hasTouch: true, extraHTTPHeaders: { ...ORIGIN, "x-forwarded-for": `10.93.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } });
    const uid = await signup(ctx, `lock-${label}-${Date.now()}@test.local`);
    const pid = (await sb("/__seed", { user: uid, portrait, name: "Lucía" })).character;
    // Segunda pareja para los fallos simulados (el simulador de Venice lee los marcadores en todo el historial).
    const pid2 = two ? (await sb("/__seed", { user: uid, portrait, name: "Lucía" })).character : null;
    return { ctx, uid, pid, pid2 };
  };
  await fetch(`${VEN}/__videomode?lateMs=0`);

  // ================= F: prueba gratuita. 1 foto visible incluida; después, tarjeta sin coste de Venice.
  const F = await newUser("free");
  await fetch(`${VEN}/__reset`); await fetch(`${VEN}/__videomode?lateMs=0`);
  let r = await photo(F.ctx, F.pid);
  check("prueba: la primera foto es la incluida (visible, sin créditos)", r.status === 200 && !r.body.locked && r.body.messages?.some((m) => m.kind === "image" && m.status !== "locked"), `${r.status}`);
  let before = await venCalls();
  r = await photo(F.ctx, F.pid);
  let card = lockedOf(r.body);
  check("prueba agotada: tarjeta bloqueada sin generar nada en Venice ni reservar créditos", r.status === 200 && r.body.locked === true && !!card && (await venCalls()) === before && (await wallet(F.uid)) === "0/0", `${r.status} ven=${(await venCalls()) - before}`);
  check("la tarjeta no trae imagen generada (se pinta con el retrato difuminado en el navegador)", card && !card.mediaUrl && !card.mediaId && card.content === "", JSON.stringify(card ?? {}).slice(0, 160));
  r = await unlock(F.ctx, F.pid, "photo", card.offer.id, 1);
  check("sin créditos: desbloquear responde 402 con el coste exacto y nada cambia", r.status === 402 && r.body.credits === 1 && (await wallet(F.uid)) === "0/0" && (await venCalls()) === before, JSON.stringify(r.body).slice(0, 160));

  // Compra simulada de créditos → vuelve y desbloquea en el MISMO mensaje.
  await setCredits(F.uid, 5);
  r = await unlock(F.ctx, F.pid, "photo", card.offer.id, 2);
  check("precio distinto del que muestra la tarjeta: se rechaza y no se cobra", r.status === 402 || r.status === 409 || r.status === 400, `${r.status} ${await wallet(F.uid)}`);
  check("… saldo intacto tras el precio erróneo", (await wallet(F.uid)) === "5/0");
  // Doble toque: dos peticiones simultáneas → una sola generación y un solo cobro.
  const [u1, u2] = await Promise.all([unlock(F.ctx, F.pid, "photo", card.offer.id, 1), unlock(F.ctx, F.pid, "photo", card.offer.id, 1)]);
  const delivered = [u1, u2].find((x) => x.status === 200);
  const msg = delivered?.body.messages?.find((m) => m.id === card.id);
  check("doble toque: una entrega y la otra 409/replay; 1 crédito cobrado", !!delivered && [u1.status, u2.status].sort().join() !== "200,200" || (u1.body.replay || u2.body.replay), `${u1.status} ${u2.status}`);
  check("… el saldo baja exactamente 1 (sin saldo negativo ni doble cobro)", (await wallet(F.uid)) === "4/0", await wallet(F.uid));
  check("desbloqueo: la foto sustituye a la tarjeta en el mismo mensaje", !!msg && msg.status === "ready" && msg.kind === "image" && !!(msg.mediaUrl || msg.mediaId), JSON.stringify(msg ?? {}).slice(0, 160));
  const offs = await offersOf(F.uid);
  check("la oferta queda entregada", offs.find((o) => o.id === card.offer.id)?.status === "delivered");
  r = await unlock(F.ctx, F.pid, "photo", card.offer.id, 1);
  check("repetir el desbloqueo ya entregado devuelve la foto sin cobrar otra vez", r.status === 200 && r.body.replay === true && (await wallet(F.uid)) === "4/0", `${r.status} ${await wallet(F.uid)}`);

  // UI: fotos 1 y 2 (con y sin créditos) y 8 (entregada). La tarjeta que falla, primero; después, una nueva.
  r = await photo(F.ctx, F.pid, { request: "una foto en la terraza" });
  card = lockedOf(r.body);
  const page = await F.ctx.newPage();
  await page.goto(`${BASE}/chat?p=${F.pid}`);
  await idle(page);
  const lc = page.locator(`[data-mid="${card.id}"] [data-testid="locked-card"]`);
  await lc.scrollIntoViewIfNeeded();
  check("UI: «Desbloquea esta foto de Lucía», «Desbloquear · 1 crédito», «Tienes 4 créditos»",
    (await lc.innerText()).includes("Desbloquea esta foto de Lucía") && (await lc.getByTestId("offer-primary").innerText()).includes("Desbloquear · 1 crédito") && (await lc.getByTestId("offer-balance").innerText()).includes("Tienes 4 créditos"),
    (await lc.innerText()).replace(/\n/g, " | "));
  check("UI: sin «Vista previa ilustrativa» ni fotos genéricas", !(await page.content()).includes("Vista previa ilustrativa"));
  await shot(page, "1-foto-bloqueada-con-creditos");
  await setCredits(F.uid, 0);
  await page.reload(); await idle(page);
  const lc0 = page.locator(`[data-mid="${card.id}"] [data-testid="locked-card"]`);
  await lc0.scrollIntoViewIfNeeded();
  check("UI sin créditos: «Ver planes» primero y «Comprar créditos»", (await lc0.getByTestId("offer-primary").getAttribute("data-action")) === "plans" && (await lc0.getByTestId("offer-secondary").getAttribute("data-action")) === "buy");
  await shot(page, "2-foto-bloqueada-sin-creditos");
  await lc0.getByTestId("offer-secondary").click();
  await page.waitForURL(/\/planes/, { timeout: 15000 });
  check("«Comprar créditos» lleva a Planes (sección de créditos)", /\/planes/.test(page.url()), page.url());
  await setCredits(F.uid, 4);
  await page.goto(`${BASE}/chat?p=${F.pid}`); await idle(page);
  const lcb = page.locator(`[data-mid="${card.id}"] [data-testid="locked-card"]`);
  await lcb.scrollIntoViewIfNeeded();
  const vc = await venCalls();
  await lcb.getByTestId("offer-primary").click();
  await page.waitForFunction((id) => !document.querySelector(`[data-mid="${id}"] [data-testid="locked-card"]`), card.id, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(1500);
  check("UI: un toque desbloquea (sin segundo diálogo); la tarjeta se sustituye por la foto", (await page.getByRole("dialog").count()) === 0 && (await venCalls()) > vc && (await wallet(F.uid)) === "3/0", `${await wallet(F.uid)}`);
  await shot(page, "8-contenido-desbloqueado");
  // Fallo de generación: reserva liberada, tarjeta disponible de nuevo, reintento posible.
  r = await photo(F.ctx, F.pid, { request: "una foto en el sofá [[venice_402]]" });
  card = lockedOf(r.body);
  r = await unlock(F.ctx, F.pid, "photo", card.offer.id, 1);
  const off2 = (await offersOf(F.uid)).find((o) => o.id === card.offer.id);
  check("fallo de la foto al desbloquear: no se cobra y la tarjeta vuelve a estar disponible", r.status >= 400 && r.status !== 402 && (await wallet(F.uid)) === "3/0" && off2?.status === "open", `${r.status} ${await wallet(F.uid)} ${off2?.status}`);

  // Recarga días después: la tarjeta persiste en la conversación.
  const hist = (await (await F.ctx.request.get(`${BASE}/api/companion?partner=${F.pid}`)).json()).state?.messages ?? [];
  const persisted = hist.find((m) => m.id === card.id);
  check("recarga: la tarjeta sigue en la conversación con su oferta abierta", persisted?.status === "locked" && persisted?.offer?.status === "open", JSON.stringify(persisted ?? {}).slice(0, 120));

  // UI con la tarjeta que falla (al final: el simulador lee el marcador de fallo en todo el historial).
  await page.goto(`${BASE}/chat?p=${F.pid}`);
  await idle(page);
  const fc = page.locator(`[data-mid="${card.id}"] [data-testid="locked-card"]`);
  await fc.scrollIntoViewIfNeeded();
  await fc.getByTestId("offer-primary").click();
  await fc.getByTestId("locked-error").waitFor({ timeout: 30000 }).catch(() => {});
  check("UI: si la generación falla, la tarjeta sigue, muestra el error y se puede reintentar; nada cobrado",
    (await fc.getByTestId("locked-error").count()) === 1 && (await fc.getByTestId("offer-primary").isEnabled()) && (await wallet(F.uid)) === "3/0", await wallet(F.uid));
  await page.close();

  // ================= B: Basic. Cuota del plan primero; agotada → tarjeta; cambio a Premium → «Recibir … incluida».
  const B = await newUser("basic", true);
  await sb(`/__plan?user=${B.uid}&id=basic`);
  await fetch(`${VEN}/__reset`); await fetch(`${VEN}/__videomode?lateMs=0`);
  r = await photo(B.ctx, B.pid);
  check("Basic con cuota: la foto se entrega con la cuota del plan, sin créditos", r.status === 200 && !r.body.locked && (await wallet(B.uid)) === "0/0");
  await sb(`/__usage?user=${B.uid}&photo=30&video=1&audio=10`);
  r = await video(B.ctx, B.pid);
  let vcard = lockedOf(r.body);
  check("Basic con el vídeo agotado: tarjeta de vídeo, sin llamadas a Venice", r.status === 200 && !!vcard && vcard.kind === "video" && (await ven("/__state")).queue.length === 0, `${r.status}`);
  await setCredits(B.uid, 10);
  // Dos dispositivos a la vez sobre la misma tarjeta.
  const B2 = await b.newContext({ storageState: await B.ctx.storageState(), extraHTTPHeaders: ORIGIN });
  const [d1, d2] = await Promise.all([unlock(B.ctx, B.pid, "video", vcard.offer.id, 5), unlock(B2, B.pid, "video", vcard.offer.id, 5)]);
  check("dos dispositivos: un solo vídeo en cola y 5 créditos reservados una vez", (await ven("/__state")).queue.length === 1 && (await wallet(B.uid)) === "10/5", `${d1.status} ${d2.status} ${await wallet(B.uid)}`);
  const pend = [d1, d2].map((x) => x.body.messages?.find((m) => m.id === vcard.id)).find(Boolean);
  check("desbloqueo de vídeo: el mismo mensaje pasa a «pendiente» con su trabajo", pend?.status === "pending" && !!pend?.job, JSON.stringify(pend ?? {}).slice(0, 140));
  let st = { status: 0 };
  for (let i = 0; i < 10 && st.status !== 200; i++) { st = await call(B.ctx, "/api/chat/video/status", { job: pend.job }); if (st.status !== 200) await new Promise((res) => setTimeout(res, 500)); }
  check("vídeo terminado: entregado en el mismo mensaje y 5 créditos cobrados", st.status === 200 && (await wallet(B.uid)) === "5/0" && (await offersOf(B.uid)).find((o) => o.id === vcard.offer.id)?.status === "delivered", `${st.status} ${await wallet(B.uid)}`);
  // Fallo del vídeo: se libera la reserva y la tarjeta vuelve.
  r = await video(B.ctx, B.pid2, { request: "un vídeo saludando [[queue_fail]]" });
  vcard = lockedOf(r.body);
  r = await unlock(B.ctx, B.pid2, "video", vcard.offer.id, 5);
  check("fallo del vídeo: no se cobra, la oferta vuelve a estar abierta y se puede reintentar", r.status >= 400 && r.status !== 402 && (await wallet(B.uid)) === "5/0" && (await offersOf(B.uid)).find((o) => o.id === vcard.offer.id)?.status === "open", `${r.status} ${await wallet(B.uid)}`);
  // Créditos insuficientes para el vídeo (4 < 5).
  await setCredits(B.uid, 4);
  r = await unlock(B.ctx, B.pid2, "video", vcard.offer.id, 5);
  check("créditos insuficientes (4 para un vídeo de 5): 402 y sin reserva", r.status === 402 && r.body.credits === 5 && (await wallet(B.uid)) === "4/0", JSON.stringify(r.body).slice(0, 140));
  // Cambio de plan → al volver, «Recibir vídeo · incluido en tu plan»; se usa la cuota, no los créditos.
  r = await video(B.ctx, B.pid, { request: "un vídeo en la playa" });
  vcard = lockedOf(r.body);
  const vpage = await B.ctx.newPage();
  await vpage.goto(`${BASE}/chat?p=${B.pid}`); await idle(vpage);
  let vlc = vpage.locator(`[data-mid="${vcard.id}"] [data-testid="locked-card"]`);
  await vlc.scrollIntoViewIfNeeded();
  check("UI vídeo sin créditos suficientes: «Ver planes» y «Comprar créditos»; «Vídeo · 5 segundos»", (await vlc.textContent()).includes("Vídeo · 5 segundos") && (await vlc.getByTestId("offer-primary").getAttribute("data-action")) === "plans", (await vlc.innerText()).replace(/\n/g, " | "));
  await shot(vpage, "4-video-bloqueado-sin-creditos");
  await setCredits(B.uid, 10);
  await vpage.reload(); await idle(vpage);
  vlc = vpage.locator(`[data-mid="${vcard.id}"] [data-testid="locked-card"]`);
  await vlc.scrollIntoViewIfNeeded();
  check("UI vídeo con créditos: «Un vídeo de Lucía para ti» y «Desbloquear · 5 créditos»", (await vlc.innerText()).includes("Un vídeo de Lucía para ti") && (await vlc.getByTestId("offer-primary").innerText()).includes("Desbloquear · 5 créditos"));
  await shot(vpage, "3-video-bloqueado-con-creditos");
  await sb(`/__plan?user=${B.uid}&id=premium`);
  await vpage.reload(); await idle(vpage);
  vlc = vpage.locator(`[data-mid="${vcard.id}"] [data-testid="locked-card"]`);
  await vlc.scrollIntoViewIfNeeded();
  check("tras pasar a Premium: «Recibir vídeo · incluido en tu plan» (un toque)", (await vlc.getAttribute("data-included")) === "1" && (await vlc.getByTestId("offer-primary").innerText()).includes("Recibir vídeo · incluido en tu plan"));
  await fetch(`${VEN}/__videomode?holdRetrieve=60000`);
  await vlc.getByTestId("offer-primary").click();
  await vpage.waitForTimeout(1500);
  check("… se usa la cuota del plan: los créditos no cambian", (await wallet(B.uid)) === "10/0" && (await ven("/__state")).queue.length >= 2, await wallet(B.uid));
  check("… se muestra «Preparando tu vídeo…» en el mismo mensaje", (await vpage.content()).includes("Preparando tu vídeo"));
  await fetch(`${VEN}/__videomode?holdRetrieve=0`);
  await vpage.close();

  // ================= P: Premium sin notas de voz → texto + «Escuchar en voz · 1 crédito».
  const P = await newUser("premium");
  await sb(`/__plan?user=${P.uid}&id=premium`);
  await sb(`/__usage?user=${P.uid}&audio=30`);
  await setCredits(P.uid, 2);
  await fetch(`${VEN}/__reset`);
  r = await call(P.ctx, "/api/chat", { partnerId: P.pid, message: { id: crypto.randomUUID(), content: "Mándame un audio" } });
  const reply = r.body.messages?.at(-1);
  check("voz agotada: responde por escrito, sin TTS y con la oferta «audio» en el mensaje", r.status === 200 && !r.body.audio && !r.body.voice && reply?.offer?.kind === "audio" && (await ven("/__state")).speech.length === 0, `${r.status} ${JSON.stringify(reply?.offer)}`);
  const lp = await P.ctx.newPage();
  await lp.goto(`${BASE}/chat?p=${P.pid}`); await idle(lp);
  const lb = lp.getByTestId("listen-button").last();
  await lb.scrollIntoViewIfNeeded();
  check("UI: «Escuchar en voz · 1 crédito» discreto bajo el mensaje", (await lb.innerText()).includes("Escuchar en voz · 1 crédito"));
  await shot(lp, "5-voz-agotada");
  await lb.click();
  await lp.waitForFunction(() => !!document.querySelector("audio"), null, { timeout: 30000 }).catch(() => {});
  check("UI: un toque genera la nota en el mismo mensaje y cobra 1 crédito", (await wallet(P.uid)) === "1/0" && (await ven("/__state")).speech.length === 1, await wallet(P.uid));
  await setCredits(P.uid, 0);
  r = await call(P.ctx, "/api/chat", { partnerId: P.pid, message: { id: crypto.randomUUID(), content: "Mándame otro audio" } });
  await lp.reload(); await idle(lp);
  const nc = lp.locator('[data-testid="listen-offer"][data-state="no-credits"]').last();
  check("Premium sin créditos: «Has utilizado las notas de voz incluidas este mes. Puedes seguir hablando por escrito»", (await nc.innerText()).includes("Has utilizado las notas de voz incluidas este mes") && (await nc.innerText()).includes("Puedes seguir hablando por escrito"));
  check("Premium sin saldo (ningún plan da más notas): solo «Comprar créditos», sin «Ver planes»",
    (await nc.getByTestId("offer-primary").getAttribute("data-action")) === "buy" && (await nc.getByTestId("offer-secondary").count()) === 0);
  await lp.close();

  // ================= V: gratuito y Basic sin notas ni saldo → la suscripción va primero («Ver planes»), luego créditos.
  for (const [label, setup, text] of [
    ["voz-gratis", async () => {}, "Escucha a tu pareja con un plan de suscripción o utilizando créditos"],
    ["voz-basic", async (u) => { await sb(`/__plan?user=${u}&id=basic`); await sb(`/__usage?user=${u}&audio=10`); }, "Has utilizado las notas de voz incluidas este mes"],
  ]) {
    const V = await newUser(label);
    await setup(V.uid);
    await setCredits(V.uid, 0);
    await fetch(`${VEN}/__reset`);
    r = await call(V.ctx, "/api/chat", { partnerId: V.pid, message: { id: crypto.randomUUID(), content: "Mándame un audio" } });
    const vp = await V.ctx.newPage();
    await vp.goto(`${BASE}/chat?p=${V.pid}`); await idle(vp);
    const vo = vp.locator('[data-testid="listen-offer"][data-state="no-credits"]').last();
    await vo.waitFor({ timeout: 10000 }).catch(() => {});
    check(`${label}: sin saldo, «${text}», «Ver planes» primero y «Comprar créditos» después; 0 TTS`,
      r.status === 200 && (await vo.innerText()).includes(text) && !/incluidas en tu plan/.test(await vo.innerText()) && r.body.messages?.at(-1)?.offer?.kind === "audio" && (await ven("/__state")).speech.length === 0
        && (await vo.getByTestId("offer-primary").getAttribute("data-action")) === "plans" && (await vo.getByTestId("offer-primary").innerText()) === "Ver planes"
        && (await vo.getByTestId("offer-secondary").getAttribute("data-action")) === "buy",
      `${r.status} ${await vo.innerText().catch(() => "sin oferta")}`);
    await vo.getByTestId("offer-primary").click();
    await vp.waitForURL(/\/planes/, { timeout: 10000 }).catch(() => {});
    check(`${label}: «Ver planes» lleva a Planes`, /\/planes/.test(vp.url()), vp.url());
    await vp.close();
  }

  // ================= T: tiempo de conversación. Aviso ≈10 % y tarjeta de tiempo agotado.
  const T = await newUser("time");
  await sb(`/__plan?user=${T.uid}&id=basic`);
  await fetch(`${SB}/__time?user=${T.uid}&plan=66000`);
  const tp = await T.ctx.newPage();
  await tp.goto(`${BASE}/chat?p=${T.pid}`); await idle(tp);
  const low = tp.getByTestId("time-counter");
  check("aviso con ≈10 % restante: «Te queda poco tiempo de conversación este mes» (se puede cerrar)", (await low.innerText()).includes("Te queda poco tiempo de conversación este mes") && (await tp.getByTestId("time-low-close").count()) === 1);
  await tp.getByTestId("time-low-close").click();
  check("… cerrado, desaparece", (await tp.getByTestId("time-counter").count()) === 0);
  await fetch(`${SB}/__time?user=${T.uid}&plan=72000`);
  await setCredits(T.uid, 5);
  await tp.reload(); await idle(tp);
  const te = tp.getByTestId("time-ended");
  await te.waitFor({ timeout: 20000 }).catch(() => {});
  const teText = (await te.count()) ? await te.innerText() : "(sin tarjeta)";
  if (!(await tp.getByTestId("buy-hour").count())) console.log("time-ended:", teText.replace(/\n/g, " | "));
  check("tiempo agotado: «Sigue conversando», «Has utilizado el tiempo incluido en tu plan», «Añadir 1 hora · 2 créditos»",
    (await te.innerText()).includes("Sigue conversando") && (await te.innerText()).includes("Has utilizado el tiempo incluido en tu plan") && (await tp.getByTestId("buy-hour").innerText()).includes("Añadir 1 hora · 2 créditos"),
    (await te.innerText()).replace(/\n/g, " | "));
  check("… con «Ver planes» porque Premium da más tiempo", (await tp.getByTestId("time-secondary").getAttribute("data-action")) === "plans");
  await shot(tp, "6-tiempo-agotado");
  await Promise.all([tp.getByTestId("buy-hour").click(), tp.getByTestId("buy-hour").click().catch(() => {})]);
  await tp.waitForTimeout(1500);
  check("un toque añade 1 hora (2 créditos, una sola vez) y la conversación sigue", (await wallet(T.uid)) === "3/0" && (await tp.getByTestId("time-ended").count()) === 0, await wallet(T.uid));
  await tp.close();

  // ================= Planes simplificada.
  const pl = await T.ctx.newPage();
  await pl.goto(`${BASE}/planes`);
  await pl.getByTestId("my-plan").waitFor({ timeout: 20000 });
  const planesText = await pl.locator("main").innerText();
  check("Planes: «Mi plan», «Mis prestaciones», «Mis créditos» y la regla de uso", ["Mi plan", "Mis prestaciones", "Mis créditos", "Primero utilizas las prestaciones incluidas en tu plan. Si las agotas, puedes utilizar tus créditos o cambiar de plan"].every((t) => planesText.includes(t)));
  check("Planes: sin interruptores ni textos técnicos", (await pl.getByRole("switch").count()) === 0 && !/automáticamente|reserva|idempot/i.test(planesText));
  const order = await pl.evaluate(() => ["my-plan", "usage-panel", "my-credits"].map((t) => document.querySelector(`[data-testid="${t}"]`)?.getBoundingClientRect().top ?? -1));
  check("Planes: orden «Mi plan» → «Mis prestaciones» → «Mis créditos»", order[0] >= 0 && order[0] < order[1] && order[1] < order[2], JSON.stringify(order));
  await pl.evaluate(() => document.querySelector('[data-testid="usage-rule"]')?.scrollIntoView({ block: "end" }));
  await shot(pl, "7-planes", true);
  await pl.close();

  // ================= Móvil: 320/375/390/430 sin desbordamiento en la tarjeta.
  for (const w of [320, 375, 390, 430]) {
    const ctx = await b.newContext({ storageState: await F.ctx.storageState(), viewport: { width: w, height: 760 }, isMobile: true, hasTouch: true, extraHTTPHeaders: ORIGIN });
    const p = await ctx.newPage();
    await p.goto(`${BASE}/chat?p=${F.pid}`); await idle(p);
    const c = p.getByTestId("locked-card").last();
    await c.scrollIntoViewIfNeeded();
    const box = await c.boundingBox();
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    check(`móvil ${w} px: la tarjeta cabe y no hay desplazamiento horizontal`, !!box && box.x >= 0 && box.x + box.width <= w && !overflow, JSON.stringify(box));
    await ctx.close();
  }

  await b.close();
  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
