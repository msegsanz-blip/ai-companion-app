// E2E (SIMULADO) de «Identidad» y selección de voz: creación con identidad obligatoria, edición con tarjetas de voz,
// muestras estáticas (sin llamadas a Venice), una sola muestra a la vez, parejas anteriores sin identidad y móvil 320/390.
// App real + Supabase simulado (tests/fakes/fake-supabase.mjs) + Venice simulado (fake-venice-mod.mjs). Sin coste.
// Uso: node tests/e2e/identity-voice-e2e.js [shotsDir] [app] [supabase-fake] [venice-fake]
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const SHOTS = process.argv[2];
const BASE = process.argv[3] ?? "http://localhost:3100";
const SB = process.argv[4] ?? "http://127.0.0.1:3904";
const VEN = process.argv[5] ?? "http://127.0.0.1:3903/api/v1";
const PORTRAIT = process.env.PORTRAIT;
const ORIGIN = { Origin: new URL(BASE).origin };
const post = async (base, p, body) => (await fetch(base + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) })).json();
const get = async (base, p) => (await fetch(base + p)).json();
const row = (id) => post(SB, "/__character-set", { id, patch: {} });
// Proveedor de voz con el que se compiló la app (NEXT_PUBLIC_VOICE_TTS_PROVIDER): cambia solo qué muestras se piden.
const XAI = process.env.NEXT_PUBLIC_VOICE_TTS_PROVIDER === "xai";
const ELEVEN = process.env.NEXT_PUBLIC_VOICE_TTS_PROVIDER === "elevenlabs";
const ELEVEN_IDS = ["KDG2CWzkFgcZz4Vqbu8m", "1eHrpOW5l98cxiSRjbzJ", "Ir1QNHvhaJXbAGhT50w3", "9EU0h6CVtEDS6vriwwq5", "W5JElH3dK1UYYAiHH7uh", "1MxuWc12WPRxDkgfT3kj", "o0SveC0zgHFuCsEO3vHR", "htFfPSZGJwjBv1CL0aMD"];
const SAMPLE_NAMES = ELEVEN ? ELEVEN_IDS : XAI ? ["carina", "iris", "eve", "luna", "altair", "zenith", "rigel", "helios"] : ["achird", "algieba", "puck", "charon", "autonoe", "vindemiatrix", "gacrux", "sulafat"];
const DEEP_SAMPLE = ELEVEN ? "elevenlabs/Ir1QNHvhaJXbAGhT50w3.mp3" : XAI ? "xai/eve.mp3" : "gacrux.mp3";
const WARM_SAMPLE = ELEVEN ? "elevenlabs/KDG2CWzkFgcZz4Vqbu8m.mp3" : XAI ? "xai/luna.mp3" : "sulafat.mp3";
// Etiquetas visibles de Mujer según el proveedor (con xAI, el adjetivo aprobado de cada voz).
// Con ElevenLabs, solo la descripción aprobada (orden del selector: Dulce, Alegre, Sensual, Latina; ids f-calida y f-serena = Dulce y Latina).
const WOMAN_LABELS = ELEVEN ? ["Dulce", "Latina", "Alegre", "Sensual"] : XAI ? ["Cálida", "Dulce", "Alegre", "Sensual"] : ["Cálida", "Serena", "Alegre", "Profunda"];
const L = { calida: WOMAN_LABELS[0], serena: WOMAN_LABELS[1] };
let pass = 0,
  fail = 0;
const check = (label, ok, detail = "") => {
  ok ? pass++ : fail++;
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`);
};
const shot = async (page, name) => {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
};
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const paidCalls = (s) => s.chat.length + s.classifier.length + s.composer.length + s.edits.length + s.generates.length + s.speech.length + s.transcriptions;

// Registro de las reproducciones: cuántos elementos de audio suenan a la vez y qué fuentes se piden.
const AUDIO_PROBE = () => {
  window.__audio = { plays: [], maxConcurrent: 0, els: new Set() };
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    window.__audio.els.add(this);
    window.__audio.plays.push(this.src);
    const p = play.call(this);
    const tick = () => {
      const n = [...window.__audio.els].filter((e) => !e.paused).length;
      window.__audio.maxConcurrent = Math.max(window.__audio.maxConcurrent, n);
    };
    this.addEventListener("playing", tick);
    return p;
  };
};

async function account(browser, label, viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, isMobile: true, hasTouch: true, extraHTTPHeaders: { "x-forwarded-for": `10.88.0.${label}` } });
  await ctx.addInitScript(AUDIO_PROBE);
  const api = ctx.request;
  const email = `identity-${label}-${Date.now()}@test.local`;
  await api.post(`${BASE}/api/verificar-edad`, { headers: ORIGIN, data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post(`${BASE}/api/auth/otp`, { headers: ORIGIN, data: { email, acceptTerms: true } });
  const code = (await get(SB, "/__state")).codes[email];
  await api.post(`${BASE}/api/auth/verify`, { headers: ORIGIN, data: { email, code, acceptTerms: true } });
  const uid = (await get(SB, "/__state")).users.find((u) => u.email === email).id;
  return { ctx, api, uid, page: await ctx.newPage() };
}

(async () => {
  const browser = await chromium.launch();
  try {
    // 1. API: la identidad es obligatoria y solo admite los tres valores.
    const A = await account(browser, 1, { width: 390, height: 844 });
    const character = { name: "Alex", appearance: "Persona de pelo corto castaño, ojos grises y sonrisa tranquila", age: 30 };
    let r = await A.api.post(`${BASE}/api/companion/portrait`, { headers: ORIGIN, data: character });
    check("retrato sin identidad → 400 identity_required", r.status() === 400 && (await r.json()).code === "identity_required", String(r.status()));
    r = await A.api.post(`${BASE}/api/companion/portrait`, { headers: ORIGIN, data: { ...character, identity: "female" } });
    check("retrato con identidad no válida → 400", r.status() === 400);
    await fetch(`${VEN}/__reset`);

    // 2. Crear (390 px): campo «Identidad» obligatorio, sin «Género», sin muestras ni selector de voz.
    const p = A.page;
    await p.goto(`${BASE}/crear`);
    await p.waitForSelector("text=¿Cómo es?");
    const main = () => p.locator("main").innerText();
    const radios = await p.getByRole("radio").evaluateAll((els) => els.map((e) => e.closest("label").innerText.trim()));
    check("crear: muestra «Identidad» con Mujer, Hombre y No binario, ninguna marcada", (await p.locator("fieldset legend", { hasText: "Identidad" }).count()) === 1 && radios.join(",") === "Mujer,Hombre,No binario" && (await p.getByRole("radio", { checked: true }).count()) === 0, radios.join(","));
    check("crear: nunca dice «Género» y no ofrece muestras ni selección de voz", !/g[ée]nero/i.test(await main()) && (await p.getByRole("button", { name: /Escuchar/ }).count()) === 0);
    await p.fill('input[placeholder="Ej. Nora"]', "Alex");
    await p.selectOption("select", "30");
    await p.fill("textarea", character.appearance);
    const gen = p.getByRole("button", { name: "Generar retrato" });
    check("crear: sin identidad no se puede generar el retrato", await gen.isDisabled());
    await shot(p, "crear-390-sin-identidad");
    await p.getByRole("radio", { name: "Mujer" }).check({ force: true });
    check("crear: con identidad se puede generar", await gen.isEnabled());
    await gen.click();
    await p.waitForSelector("text=/Confirmar y hablar/", { timeout: 60000 });
    const voiceText = async () => (await p.locator("text=/^Su voz:/").innerText()).replace("Su voz: ", "").trim();
    const womanVoice = await voiceText();
    check("crear: voz inicial entre las cuatro de «Mujer», sin texto de género", WOMAN_LABELS.includes(womanVoice) && !/femenina|masculina/.test(await main()), womanVoice);
    // Cambiar la identidad tras el retrato: la voz pasa al grupo nuevo (mismo tono) sin regenerar.
    // Antes, esperar a que termine el desplazamiento suave hasta el retrato (si no, el clic cae donde estaba la opción).
    await p.waitForFunction(() => new Promise((ok) => { const y = scrollY; setTimeout(() => ok(scrollY === y), 250); }), null, { timeout: 5000 }).catch(() => {});
    await p.getByRole("radio", { name: "No binario" }).check({ force: true });
    const nbVoice = await voiceText();
    check("crear: al cambiar a «No binario» la voz pasa a su grupo sin regenerar", ["Claro", "Suave", "Cercano", "Sereno"].includes(nbVoice) && (await p.getByRole("button", { name: /Confirmar y hablar/ }).isEnabled()), `${womanVoice} → ${nbVoice}`);
    await shot(p, "crear-390-retrato");
    check("crear: sin desbordamiento horizontal a 390 px", await noOverflow(p));
    await p.getByRole("button", { name: /Confirmar y hablar/ }).click();
    await p.waitForURL(/\/chat\?p=/, { timeout: 20000 });
    const pidA = new URL(p.url()).searchParams.get("p");
    let rowA = await row(pidA);
    check("crear: la identidad elegida se guarda (persistente)", rowA.identity === "nonbinary", rowA.identity);
    check("crear: la voz guardada pertenece a «No binario»", /^nb-/.test(rowA.voice_id), rowA.voice_id);
    check("crear: ninguna llamada de voz (TTS) al crear", (await get(VEN, "/__state")).speech.length === 0);

    // 3. Editar: identidad actual, cuatro tarjetas de su grupo, voz actual seleccionada, sin reproducción automática.
    await p.goto(`${BASE}/parejas`);
    await p.getByRole("button", { name: "Editar" }).click();
    await p.waitForSelector("text=Escucha las muestras");
    check("editar: la identidad actual aparece marcada", await p.getByRole("radio", { name: "No binario" }).isChecked());
    const cards = () => p.locator("li[data-voice]");
    const ids = async () => cards().evaluateAll((els) => els.map((e) => e.getAttribute("data-voice")));
    check("editar: cuatro tarjetas de voz de «No binario»", JSON.stringify(await ids()) === JSON.stringify(["nb-claro", "nb-suave", "nb-cercano", "nb-sereno"]), (await ids()).join(","));
    check("editar: sin desplegable de voz", (await p.locator("main select").count()) === 0);
    check("editar: la voz actual aparece seleccionada", await p.locator(`li[data-voice="${rowA.voice_id}"] input[type=radio]`).isChecked());
    const labels = await p.getByRole("button", { name: /la muestra de la voz/ }).evaluateAll((b) => b.map((x) => x.getAttribute("aria-label")));
    check("editar: cada botón de reproducción tiene un nombre accesible distinto", labels.length === 4 && new Set(labels).size === 4, labels.join(" | "));
    const probe = () => p.evaluate(() => ({ plays: window.__audio.plays, max: window.__audio.maxConcurrent }));
    check("editar: no hay reproducción automática ni descarga de muestras al abrir", (await probe()).plays.length === 0);
    await shot(p, "editar-390-nobinario");
    check("editar: sin desbordamiento horizontal a 390 px", await noOverflow(p));

    // Teclado: las flechas cambian la identidad dentro del grupo de radio.
    await p.getByRole("radio", { name: "No binario" }).focus();
    await p.keyboard.press("ArrowLeft");
    check("editar: con el teclado (flechas) se cambia la identidad", await p.getByRole("radio", { name: "Hombre" }).isChecked());
    check("editar: al cambiar a «Hombre» aparecen sus cuatro voces", (await ids()).every((id) => id.startsWith("m-")) && (await ids()).length === 4);
    // Cambiar de identidad no cambia la voz guardada: hay que elegir una del grupo antes de guardar.
    const save = p.getByRole("button", { name: "Guardar cambios" });
    check("editar: la voz anterior no es del grupo → aviso y «Guardar cambios» bloqueado", (await p.getByTestId("voice-required").count()) === 1 && (await save.isDisabled()));
    rowA = await row(pidA);
    check("editar: nada se guarda sin pulsar «Guardar cambios»", rowA.identity === "nonbinary" && /^nb-/.test(rowA.voice_id));

    // 4. Reproducción (Mujer · Cálida tiene muestra; el resto aún no): estados, pausa, una sola a la vez, sin Venice.
    await p.getByRole("radio", { name: "Mujer" }).check({ force: true });
    const venBefore = paidCalls(await get(VEN, "/__state"));
    const listenReqs = [];
    const onReq = (r) => listenReqs.push(r.url());
    p.on("request", onReq);
    const btnFor = (id) => p.locator(`li[data-voice="${id}"] button`);
    await btnFor("f-calida").click();
    await p.waitForFunction(() => document.querySelector('li[data-voice="f-calida"] button')?.getAttribute("aria-label")?.startsWith("Pausar"), null, { timeout: 10000 });
    await p.waitForFunction(() => window.__audio.maxConcurrent >= 1, null, { timeout: 10000 }).catch(() => {});
    check("muestra: «Escuchar» reproduce la muestra (estado reproduciendo)", (await btnFor("f-calida").getAttribute("aria-label")) === `Pausar la muestra de la voz ${L.calida}`);
    check("muestra: anuncio para lectores de pantalla", /Reproduciendo|Cargando/.test(await p.locator("[aria-live=polite]").last().innerText()));
    await shot(p, "editar-390-reproduciendo");
    await btnFor("f-calida").click();
    await p.waitForFunction(() => document.querySelector('li[data-voice="f-calida"] button')?.getAttribute("aria-label")?.startsWith("Reanudar"), null, { timeout: 5000 }).catch(() => {});
    check("muestra: se puede pausar (estado en pausa)", (await btnFor("f-calida").getAttribute("aria-label")) === `Reanudar la muestra de la voz ${L.calida}`);
    await btnFor("f-calida").click();
    await p.waitForFunction(() => document.querySelector('li[data-voice="f-calida"] button')?.getAttribute("aria-label")?.startsWith("Pausar"), null, { timeout: 5000 }).catch(() => {});
    check("muestra: y reanudar", (await btnFor("f-calida").getAttribute("aria-label")) === `Pausar la muestra de la voz ${L.calida}`);
    // Otra voz: detiene la anterior y suena.
    await btnFor("f-serena").click();
    await p.waitForFunction(() => document.querySelector('li[data-voice="f-serena"] button')?.getAttribute("aria-label")?.startsWith("Pausar"), null, { timeout: 10000 }).catch(() => {});
    check("muestra: empezar otra detiene la anterior", (await btnFor("f-calida").getAttribute("aria-label")) === `Escuchar la muestra de la voz ${L.calida}`);
    check("muestra: la segunda voz se reproduce", (await btnFor("f-serena").getAttribute("aria-label")) === `Pausar la muestra de la voz ${L.serena}`);
    // Las 12 tarjetas (3 identidades × 4) reproducen su muestra sin errores.
    const played = [];
    for (const idn of ["Hombre", "No binario", "Mujer"]) {
      await p.getByRole("radio", { name: idn }).check({ force: true });
      for (const id of await ids()) {
        await btnFor(id).click();
        const ok = await p
          .waitForFunction((v) => document.querySelector(`li[data-voice="${v}"] button`)?.getAttribute("aria-label")?.startsWith("Pausar"), id, { timeout: 10000 })
          .then(() => p.waitForFunction(() => [...window.__audio.els].some((e) => !e.paused && e.currentTime > 0.2), null, { timeout: 10000 }))
          .then(() => true)
          .catch(() => false);
        played.push(`${id}:${ok ? "ok" : "NO"}`);
      }
    }
    check("muestra: las 12 voces reproducen su archivo (avanza el audio)", played.length === 12 && played.every((x) => x.endsWith(":ok")), played.join(" "));
    check("muestra: ninguna tarjeta en estado de error", (await p.locator("text=Muestra no disponible").count()) === 0);
    const srcs = await p.evaluate(() => window.__audio.plays.map((s) => s.split("/").pop()));
    check(`muestra: cada perfil pide la muestra de su voz de ${ELEVEN ? "ElevenLabs" : XAI ? "xAI" : "Gemini"}`, SAMPLE_NAMES.every((g) => srcs.includes(`${g}.mp3`)), [...new Set(srcs)].join(","));
    // Estado de error: si el archivo no llega (simulado), se avisa sin romper la pantalla.
    await p.route(`**/voices/${DEEP_SAMPLE}`, (route) => route.fulfill({ status: 404, body: "" }));
    await btnFor("f-calida").click(); // «Profunda» era la última en sonar: se empieza otra para que el clic la cargue de nuevo
    await p.waitForTimeout(300);
    await btnFor("f-profunda").click();
    await p.waitForSelector('li[data-voice="f-profunda"] >> text=Muestra no disponible', { timeout: 10000 }).catch(() => {});
    check("muestra: si falta el archivo se muestra el estado de error", (await p.locator('li[data-voice="f-profunda"]', { hasText: "Muestra no disponible" }).count()) === 1);
    await p.unroute(`**/voices/${DEEP_SAMPLE}`);
    p.off("request", onReq);
    const apiReqs = listenReqs.filter((u) => u.includes("/api/"));
    check("muestra: escuchar no hace ninguna petición a la API de Kascai (ni créditos ni TTS)", apiReqs.length === 0 && listenReqs.some((u) => u.includes("/voices/")), `${listenReqs.length} peticiones, ${apiReqs.length} a /api/`);
    const pr = await probe();
    check("muestra: nunca suenan dos a la vez (un único elemento de audio)", pr.max <= 1, `max=${pr.max}`);
    check("muestra: solo se piden archivos estáticos /voices/*.mp3", pr.plays.length >= 14 && pr.plays.every((s) => (ELEVEN ? /\/voices\/elevenlabs\/[A-Za-z0-9]{20}\.mp3$/ : XAI ? /\/voices\/xai\/[a-z]+\.mp3$/ : /\/voices\/[a-z]+\.mp3$/).test(s)), `${pr.plays.length} reproducciones`);
    check("muestra: escuchar no llama a Venice (0 llamadas de pago)", paidCalls(await get(VEN, "/__state")) === venBefore);
    const sample = await A.api.get(`${BASE}/voices/${WARM_SAMPLE}`);
    check("muestra: el archivo se sirve como audio/mpeg", sample.status() === 200 && /audio\/mpeg/.test(sample.headers()["content-type"] ?? ""), `${sample.status()} ${sample.headers()["content-type"]}`);
    const anon = await (await browser.newContext()).request.get(`${BASE}/voices/${WARM_SAMPLE}`, { maxRedirects: 0 });
    check("muestra: sin la puerta de edad no se sirve", anon.status() !== 200, String(anon.status()));

    // 5. Elegir y guardar.
    await p.locator('li[data-voice="f-calida"] label').click();
    check("editar: al elegir una voz del grupo se puede guardar", (await p.getByTestId("voice-required").count()) === 0 && (await save.isEnabled()));
    check("editar: indicador de selección en la tarjeta elegida", await p.locator('li[data-voice="f-calida"] input[type=radio]').isChecked());
    await save.click();
    await p.waitForSelector("text=/Se han guardado los cambios/", { timeout: 10000 });
    rowA = await row(pidA);
    check("guardar: identidad y voz nuevas persistidas", rowA.identity === "woman" && rowA.voice_id === "f-calida", `${rowA.identity} ${rowA.voice_id}`);
    check("guardar: el retrato no cambia", typeof rowA.portrait_path === "string" && rowA.portrait_path.endsWith("portrait.webp"));
    await p.getByRole("button", { name: "Editar" }).click();
    await p.waitForSelector("text=Escucha las muestras");
    check("editar de nuevo: aparece la identidad y la voz guardadas", (await p.getByRole("radio", { name: "Mujer" }).isChecked()) && (await p.locator('li[data-voice="f-calida"] input[type=radio]').isChecked()));
    // Al cerrar la edición se detiene cualquier muestra.
    await btnFor("f-calida").click();
    await p.waitForTimeout(400);
    await p.getByRole("button", { name: "Editar" }).click();
    await p.waitForTimeout(300);
    check("cerrar la edición detiene la muestra", await p.evaluate(() => [...window.__audio.els].every((e) => e.paused)));

    // API: incoherencias rechazadas.
    r = await A.api.patch(`${BASE}/api/partners/${pidA}`, { headers: ORIGIN, data: { identity: "man" } });
    check("API: cambiar la identidad sin una voz de su grupo → 400 voice_identity_mismatch", r.status() === 400 && (await r.json()).code === "voice_identity_mismatch");
    r = await A.api.patch(`${BASE}/api/partners/${pidA}`, { headers: ORIGIN, data: { voiceId: "m-grave" } });
    check("API: voz de otra identidad → 400", r.status() === 400);
    r = await A.api.patch(`${BASE}/api/partners/${pidA}`, { headers: ORIGIN, data: { identity: "otro" } });
    check("API: identidad no válida → 400", r.status() === 400);
    rowA = await row(pidA);
    check("API: tras los rechazos no cambia nada", rowA.identity === "woman" && rowA.voice_id === "f-calida");

    // 6. Pareja anterior a 0024 (sin identidad, 320 px): conserva voz y chat; puede completar la identidad.
    const B = await account(browser, 2, { width: 320, height: 568 });
    const legacy = (await post(SB, "/__seed", { user: B.uid, portrait: fs.readFileSync(PORTRAIT).toString("base64"), name: "Lucía" })).character;
    const before = await row(legacy);
    check("antigua: sin identidad y con su voz", (before.identity ?? null) === null && before.voice_id === "f-calida");
    const q = B.page;
    await q.goto(`${BASE}/chat?p=${legacy}`);
    check("antigua: el chat funciona sin identidad", await q.waitForSelector('textarea[aria-label^="Mensaje para"]', { timeout: 15000 }).then(() => true).catch(() => false));
    await q.goto(`${BASE}/parejas`);
    await q.getByRole("button", { name: "Editar" }).click();
    await q.waitForSelector("text=Sin indicar");
    check("antigua: identidad sin marcar y aviso de que el chat sigue funcionando", (await q.getByRole("radio", { checked: true }).count()) === 0 && /chat funciona con normalidad/.test(await q.locator("main").innerText()));
    check("antigua: muestra su voz actual sin tarjetas hasta elegir identidad", new RegExp(`Voz actual: ${L.calida}`).test(await q.locator("main").innerText()) && (await q.locator("li[data-voice]").count()) === 0);
    await shot(q, "editar-320-antigua");
    check("antigua: sin desbordamiento horizontal a 320 px", await noOverflow(q));
    // Guardar solo el nombre no exige identidad.
    await q.locator("main input:not([type=radio])").first().fill("Lucía M.");
    await q.getByRole("button", { name: "Guardar cambios" }).click();
    await q.waitForSelector("text=/Se han guardado los cambios/", { timeout: 10000 });
    let rowB = await row(legacy);
    check("antigua: editar solo el nombre conserva voz y deja la identidad sin indicar", rowB.name === "Lucía M." && rowB.voice_id === "f-calida" && (rowB.identity ?? null) === null);
    // Completar la identidad: «Mujer» conserva su voz (ya es del grupo) y se puede guardar sin elegir otra.
    await q.getByRole("button", { name: "Editar" }).click();
    await q.getByRole("radio", { name: "Mujer" }).check({ force: true });
    check("antigua: al elegir «Mujer» su voz actual aparece seleccionada", await q.locator('li[data-voice="f-calida"] input[type=radio]').isChecked());
    await q.getByRole("radio", { name: "Hombre" }).check({ force: true });
    check("antigua: con «Hombre» hay que elegir voz antes de guardar", await q.getByRole("button", { name: "Guardar cambios" }).isDisabled());
    await shot(q, "editar-320-hombre");
    check("editar: sin desbordamiento horizontal a 320 px con tarjetas", await noOverflow(q));
    await q.locator('li[data-voice="m-grave"] label').click();
    await q.getByRole("button", { name: "Guardar cambios" }).click();
    // El aviso «Se han guardado los cambios» ya está visible por el guardado anterior: se espera al dato guardado.
    for (let i = 0; i < 40; i++) { rowB = await row(legacy); if (rowB.identity === "man") break; await q.waitForTimeout(250); }
    check("antigua: identidad completada y nueva voz guardadas; retrato intacto", rowB.identity === "man" && rowB.voice_id === "m-grave" && rowB.portrait_path === before.portrait_path, `${rowB.identity} ${rowB.voice_id}`);
    const conv = await (await B.api.get(`${BASE}/api/companion?partner=${legacy}`)).json();
    check("antigua: la conversación sigue disponible tras editar", Array.isArray(conv.state?.messages));
  } catch (e) {
    fail++;
    console.log("FAIL excepción:", e.message);
  } finally {
    await browser.close();
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
