// E2E del ciclo de vida del vídeo (SIMULADO, sin coste): app real (next build + next start) con Supabase y Venice
// simulados (tests/fakes). Reproduce el aviso rojo «Algo ha fallado por nuestra parte… Código de soporte» que aparecía
// mientras el vídeo seguía generándose (ref. 6eaca238) y comprueba que ya no ocurre, sin cobros ni vídeos duplicados.
// Navegador: Chromium con emulación de iPhone 13 (no es Safari/WebKit real).
// Uso: node tests/e2e/video-lifecycle-e2e.js [app] [supabase-simulado] [venice-simulado] [--long]
//   --long incluye la generación de más de 2 minutos (≈2,5 min más).
const { chromium, devices } = require("playwright");
const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const BASE = args[0] ?? "http://localhost:3100";
const SB = args[1] ?? "http://127.0.0.1:3904";
const VEN = (args[2] ?? "http://127.0.0.1:3903") + "/api/v1";
const LONG = process.argv.includes("--long");
const ORIGIN = { Origin: new URL(BASE).origin };
const PRICE = 5; // créditos del vídeo de 5 s en el catálogo simulado
const START = 30;
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const j = async (url) => (await fetch(url)).json();
const INTERNAL = /venice|supabase|postgres|proveedor|error \d{3}|terminated|TypeError/i;

async function signup(ctx, email) {
  const api = ctx.request;
  await api.post(`${BASE}/api/verificar-edad`, { headers: ORIGIN, data: { birthdate: "1990-05-01", declareAdult: true, acceptTerms: true, acceptRules: true } });
  await api.post(`${BASE}/api/auth/otp`, { headers: ORIGIN, data: { email, acceptTerms: true } });
  const code = (await j(`${SB}/__state`)).codes[email];
  await api.post(`${BASE}/api/auth/verify`, { headers: ORIGIN, data: { email, code, acceptTerms: true } });
  return (await j(`${SB}/__state`)).users.find((u) => u.email === email).id;
}

/** Usuario de prueba con una pareja y 30 créditos. */
async function newUser(browser) {
  const ctx = await browser.newContext({ ...devices["iPhone 13"] });
  let uid;
  for (let i = 0; i < 20 && !uid; i++) {
    try { uid = await signup(ctx, `video${Date.now()}${Math.random().toString(36).slice(2, 6)}@example.com`); } catch { await wait(4000); }
  }
  const data = { name: "Irene", appearance: "Mujer de unos 35 años, pelo rizado castaño, ojos marrones", age: 35, identity: "woman" };
  const pj = await (await ctx.request.post(`${BASE}/api/companion/portrait`, { headers: ORIGIN, data })).json();
  const cr = await (await ctx.request.post(`${BASE}/api/companion`, { headers: ORIGIN, data: { ...data, portrait: pj.image, token: pj.token, voiceId: pj.voice?.id } })).json();
  await fetch(`${SB}/__credits?user=${uid}&n=${START}`);
  return { ctx, uid, partnerId: cr.partnerId };
}

/** Observa la página: cualquier aviso rojo, código de soporte, tarjeta «Generando…», vídeos y textos internos. */
function watch(page) {
  const seen = { notices: [], codes: [], generating: false, internal: [] };
  const timer = setInterval(async () => {
    try {
      const s = await page.evaluate(() => ({
        notice: document.querySelector('[data-notice="error"]')?.innerText.replace(/\s+/g, " ") ?? null,
        code: [...document.querySelectorAll('[data-testid="support-code"]')].map((e) => e.innerText),
        generating: /Generando su vídeo/.test(document.body.innerText),
        text: document.querySelector("main")?.innerText ?? "",
      }));
      if (s.notice && !seen.notices.includes(s.notice)) seen.notices.push(s.notice);
      for (const c of s.code) if (!seen.codes.includes(c)) seen.codes.push(c);
      if (s.generating) seen.generating = true;
      const bad = s.text.match(INTERNAL);
      if (bad && !seen.internal.includes(bad[0])) seen.internal.push(bad[0]);
    } catch { /* navegación en curso */ }
  }, 400);
  return { seen, stop: () => clearInterval(timer) };
}

async function openChat(page, partnerId) {
  await page.goto(`${BASE}/chat?p=${partnerId}`);
  await page.waitForSelector("textarea");
}
async function askVideo(page, text) {
  await page.fill("textarea", text);
  await page.evaluate(() => document.activeElement?.blur()); // en táctil, los accesos rápidos se ocultan al escribir
  await wait(400);
  await page.getByRole("button", { name: "Pedir vídeo" }).first().click();
  const confirm = page.locator('[role="dialog"] [data-autofocus]');
  await confirm.waitFor({ timeout: 8000 });
  await wait(600);
  await confirm.click();
}
const videoShown = (page, ms) => page.waitForSelector("main video", { timeout: ms }).then(() => true, () => false);

/** Estado del servidor para un usuario: saldo, reservas, vídeos guardados y llamadas al proveedor simulado. */
async function server(uid) {
  const bill = await j(`${SB}/__billing?user=${uid}`);
  const objects = (await j(`${SB}/__objects`)).filter((k) => k.includes(`/${uid}/`) && k.endsWith(".mp4"));
  const ven = await j(`${VEN}/__state`);
  return { balance: bill.balance, reserved: bill.reserved, holds: bill.holds.map((h) => h.status), mp4: objects.length, queued: ven.queue.length, completes: (ven.completes ?? []).length };
}
/** Un solo cobro, una sola generación, un solo archivo y nada reservado. */
function oneCharge(label, st) {
  check(`${label}: una sola generación encolada`, st.queued === 1, `encolados=${st.queued}`);
  check(`${label}: un solo cobro (${PRICE} créditos) y nada reservado`, st.balance === START - PRICE && st.reserved === 0 && st.holds.join() === "captured", JSON.stringify(st));
  check(`${label}: un solo vídeo guardado (sin duplicados ni huérfanos)`, st.mp4 === 1, `mp4=${st.mp4}`);
}
const noFalseError = (label, seen) => {
  check(`${label}: sin aviso rojo ni código de soporte`, seen.notices.length === 0 && seen.codes.length === 0, JSON.stringify(seen.notices.concat(seen.codes)));
  check(`${label}: sin detalles técnicos ni proveedores a la vista`, seen.internal.length === 0, seen.internal.join());
};
const venice = (q) => fetch(`${VEN}/__videomode?${q}`);
const reset = async () => { await fetch(`${VEN}/__reset`); };

async function scenario(browser, label, fn) {
  await reset();
  const u = await newUser(browser);
  const page = await u.ctx.newPage();
  const w = watch(page);
  try {
    await fn({ ...u, page, w });
  } catch (e) {
    check(`${label}: sin excepciones en la prueba`, false, e.message.split("\n")[0]);
  } finally {
    w.stop();
    await u.ctx.close();
  }
}

(async () => {
  const browser = await chromium.launch();

  await scenario(browser, "1. rápido", async ({ page, partnerId, uid, w }) => {
    await openChat(page, partnerId);
    await askVideo(page, "un vídeo saludando");
    check("1. rápido: el vídeo aparece", await videoShown(page, 20000));
    noFalseError("1. rápido", w.seen);
    oneCharge("1. rápido", await server(uid));
  });

  await scenario(browser, "2. error transitorio al terminar (descarga cortada, como 6eaca238)", async ({ page, partnerId, uid, w }) => {
    await venice("lateMs=15000");
    await openChat(page, partnerId);
    const t0 = Date.now();
    await askVideo(page, "un vídeo bailando [[video_late]]");
    await wait(Math.max(0, 14000 - (Date.now() - t0)));
    await venice("fail=1&kind=reset");
    check("2. descarga cortada: el vídeo aparece tras reintentar", await videoShown(page, 60000));
    check("2. descarga cortada: la tarjeta «Generando…» se mostró mientras tanto", w.seen.generating);
    noFalseError("2. descarga cortada", w.seen);
    oneCharge("2. descarga cortada", await server(uid));
  });

  await scenario(browser, "3. errores transitorios de consulta", async ({ page, partnerId, uid, w }) => {
    await venice("lateMs=25000");
    await openChat(page, partnerId);
    await askVideo(page, "un vídeo en la playa [[video_late]]");
    await wait(3000);
    await venice("fail=2&kind=500");
    await wait(14000);
    await venice("fail=2&kind=nonjson");
    await wait(14000);
    await venice("fail=1&kind=429");
    check("3. 500 / no JSON / 429: el vídeo aparece", await videoShown(page, 90000));
    const fails = (await j(`${VEN}/__state`)).retrieveFailures ?? [];
    check("3. el proveedor simulado falló de verdad (500, no JSON y 429)", ["500", "nonjson", "429"].every((k) => fails.includes(k)), fails.join());
    noFalseError("3. transitorios", w.seen);
    oneCharge("3. transitorios", await server(uid));
  });

  await scenario(browser, "4. tiempo agotado / red caída en el navegador", async ({ page, partnerId, uid, w }) => {
    await venice("lateMs=20000");
    let n = 0;
    await page.route("**/api/chat/video/status", async (route) => {
      n++;
      if (n <= 2) return route.abort("timedout"); // la consulta no llega: el servidor sigue generando
      if (n === 3) return route.fulfill({ status: 504, contentType: "text/plain", body: "An error occurred with your deployment\n\nFUNCTION_INVOCATION_TIMEOUT" });
      return route.continue();
    });
    await openChat(page, partnerId);
    await askVideo(page, "un vídeo en el parque [[video_late]]");
    check("4. sin respuesta / 504: el vídeo aparece", await videoShown(page, 120000), `consultas=${n}`);
    noFalseError("4. red/504", w.seen);
    oneCharge("4. red/504", await server(uid));
  });

  await scenario(browser, "5. recargar y volver al chat", async ({ page, partnerId, uid, w }) => {
    await venice("lateMs=30000");
    await openChat(page, partnerId);
    await askVideo(page, "un vídeo en la cocina [[video_late]]");
    await wait(4000);
    await page.reload();
    await page.waitForSelector("textarea");
    await wait(1500);
    check("5. tras recargar, la tarjeta «Generando…» se recupera del servidor", /Generando su vídeo/.test(await page.innerText("main")));
    await page.goto(`${BASE}/parejas`);
    await wait(2500);
    await openChat(page, partnerId);
    await wait(1500);
    check("5. al volver al chat, la tarjeta sigue", /Generando su vídeo/.test(await page.innerText("main")));
    check("5. el vídeo aparece sin intervención", await videoShown(page, 60000));
    // Volver más tarde (nueva pestaña, vídeo ya terminado): se muestra listo desde el servidor.
    const later = await page.context().newPage();
    await openChat(later, partnerId);
    check("5. al volver más tarde, el vídeo listo está en la conversación", await videoShown(later, 15000));
    noFalseError("5. recarga", w.seen);
    oneCharge("5. recarga", await server(uid));
  });

  await scenario(browser, "6. fallo definitivo", async ({ page, partnerId, uid, w }) => {
    await openChat(page, partnerId);
    await askVideo(page, "un vídeo [[video_reject]]");
    const shown = await page.waitForSelector("text=No se ha podido crear este vídeo", { timeout: 30000 }).then(() => true, () => false);
    check("6. fallo definitivo: mensaje claro en la conversación", shown);
    const text = await page.innerText("main");
    check("6. fallo definitivo: indica que no se han descontado créditos", /No se han descontado créditos/.test(text));
    check("6. fallo definitivo: la tarjeta «Generando…» desaparece", !/Generando su vídeo/.test(text));
    check("6. fallo definitivo: se puede volver a pedir (botón disponible)", await page.getByRole("button", { name: "Pedir vídeo" }).first().isEnabled());
    noFalseError("6. definitivo", w.seen);
    const st = await server(uid);
    check("6. fallo definitivo: reserva devuelta y saldo intacto", st.balance === START && st.reserved === 0 && st.holds.join() === "released", JSON.stringify(st));
    check("6. fallo definitivo: ningún vídeo guardado", st.mp4 === 0);
  });

  await scenario(browser, "7. concurrencia (dos pestañas, consultas repetidas, descarga lenta)", async ({ page, partnerId, uid, w, ctx }) => {
    await venice("lateMs=12000&slowBody=9000");
    let job;
    page.on("response", async (r) => {
      if (r.url().endsWith("/api/chat/video") && r.request().method() === "POST") job = ((await r.json().catch(() => ({}))).messages ?? []).find((m) => m.kind === "video")?.job;
    });
    await openChat(page, partnerId);
    await askVideo(page, "un vídeo en el sofá [[video_late]]");
    const second = await ctx.newPage();
    const w2 = watch(second);
    await openChat(second, partnerId);
    await wait(11000);
    // Además de las dos pestañas, 4 consultas simultáneas del mismo trabajo justo cuando termina.
    const burst = await Promise.all([0, 1, 2, 3].map(() => ctx.request.post(`${BASE}/api/chat/video/status`, { headers: ORIGIN, data: { job } }).then(async (r) => (await r.json()).status)));
    check("7. ninguna consulta simultánea responde «fallido»", !burst.includes("failed"), burst.join());
    check("7. pestaña 1: el vídeo aparece", await videoShown(page, 60000));
    check("7. pestaña 2: el vídeo aparece", await videoShown(second, 60000));
    w2.stop();
    noFalseError("7. pestaña 1", w.seen);
    noFalseError("7. pestaña 2", w2.seen);
    oneCharge("7. concurrencia", await server(uid));
  });

  await scenario(browser, "8. carrera: consulta tardía tras la entrega", async ({ page, partnerId, uid, ctx }) => {
    // B lee el mensaje pendiente, A entrega y borra el vídeo del proveedor, y la consulta de B recibe 404 (ya borrado).
    // Antes: B sobrescribía el vídeo entregado (y cobrado) como «fallido».
    await venice("lateMs=600000");
    let job;
    page.on("response", async (r) => {
      if (r.url().endsWith("/api/chat/video") && r.request().method() === "POST") job = ((await r.json().catch(() => ({}))).messages ?? []).find((m) => m.kind === "video")?.job;
    });
    await openChat(page, partnerId);
    await askVideo(page, "un vídeo en el jardín [[video_late]]");
    for (let i = 0; i < 40 && !job; i++) await wait(250);
    await page.close();
    await venice("lateMs=0&holdRetrieve=1500");
    const post = () => ctx.request.post(`${BASE}/api/chat/video/status`, { headers: ORIGIN, data: { job } }).then(async (r) => (await r.json()).status);
    const B = post();
    await wait(300);
    const [b, a] = await Promise.all([B, post()]);
    check("8. carrera: A entrega el vídeo", a === "completed", a);
    check("8. carrera: B no lo sobrescribe como fallido", b === "completed", b);
    check("8. carrera: consultas posteriores siguen viendo el vídeo listo", (await post()) === "completed");
    oneCharge("8. carrera", await server(uid));
  });

  if (LONG) {
    await scenario(browser, "9. más de 2 minutos", async ({ page, partnerId, uid, w }) => {
      await venice("lateMs=130000");
      let polls = 0;
      page.on("request", (r) => r.url().endsWith("/api/chat/video/status") && polls++);
      await openChat(page, partnerId);
      const t0 = Date.now();
      await askVideo(page, "un vídeo largo [[video_late]]");
      await wait(125000 - (Date.now() - t0));
      check("9. a los 2 min 5 s la tarjeta «Generando…» sigue", /Generando su vídeo/.test(await page.innerText("main")));
      check("9. el vídeo aparece pasados los 2 minutos", await videoShown(page, 60000), `${Math.round((Date.now() - t0) / 1000)} s, ${polls} consultas`);
      noFalseError("9. largo", w.seen);
      oneCharge("9. largo", await server(uid));
    });
  }

  await browser.close();
  console.log(`\n${pass} PASS, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
