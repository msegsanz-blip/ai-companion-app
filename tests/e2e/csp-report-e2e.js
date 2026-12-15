// Comprueba en navegador (Chromium, móvil emulado) que la CSP en modo «solo informe» no avisaría de nada en el uso
// normal: páginas principales, chat con foto y vídeo, imágenes privadas de Storage. Si hubiera avisos, la CSP no se
// puede aplicar todavía. App real + Supabase simulado + Venice simulado. Sin coste.
// Uso: node tests/e2e/csp-report-e2e.js [app] [supabase-fake]
const { chromium, devices } = require("playwright");
const crypto = require("crypto");
const BASE = process.argv[2] ?? "http://localhost:3100";
const SB = process.argv[3] ?? "http://127.0.0.1:3904";
const ORIGIN = new URL(BASE).origin;
const sb = async (path) => (await fetch(SB + path)).json();
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };

(async () => {
  const b = await chromium.launch();
  for (const [name, device] of [["Android (Pixel 7)", devices["Pixel 7"]], ["iPhone 13 (emulado en Chromium)", devices["iPhone 13"]]]) {
    const ctx = await b.newContext({ ...device, extraHTTPHeaders: { Origin: ORIGIN } });
    const p = await ctx.newPage();
    const reports = [], errors = [];
    p.on("console", (m) => { if (/Content.Security.Policy|Content-Security-Policy|Refused to/i.test(m.text())) reports.push(m.text().slice(0, 200)); });
    p.on("pageerror", (e) => errors.push(e.message.slice(0, 160)));
    await p.goto(BASE + "/verificar-edad");
    for (const [l, v] of [["Día", "1"], ["Mes", "5"], ["Año", "1990"]]) await p.selectOption(`select[aria-label=${l}]`, v);
    for (const c of await p.$$("input[type=checkbox]")) await c.check();
    await p.click("button[type=submit]");
    await p.waitForURL(BASE + "/");
    const email = `csp-${crypto.randomBytes(3).toString("hex")}@test.local`;
    await p.request.post(BASE + "/api/auth/otp", { data: { email, acceptTerms: true } });
    const code = (await sb("/__state")).codes[email];
    await p.request.post(BASE + "/api/auth/verify", { data: { email, code, acceptTerms: true } });
    const uid = (await sb("/__state")).users.find((u) => u.email === email).id;
    const character = { name: "Lucy", appearance: "Mujer morena de pelo ondulado y ojos verdes, complexión atlética", age: 30, identity: "woman" };
    const gen = await (await p.request.post(BASE + "/api/companion/portrait", { data: character })).json();
    const cj = await (await p.request.post(BASE + "/api/companion", { data: { ...character, portrait: gen.image, token: gen.token, voiceId: gen.voice?.id } })).json();
    await fetch(`${SB}/__credits?user=${uid}&n=30`);
    await p.request.post(BASE + "/api/chat/photo", { data: { partnerId: cj.partnerId, request: "una foto en la cocina", fromChat: false, idempotencyKey: crypto.randomUUID(), confirmCredits: true } });
    const visited = [];
    for (const path of ["/", "/crear", "/chat", "/parejas", "/planes", "/cuenta", "/legal/terminos"]) {
      // «load» + margen y no «networkidle»: desde la fase 2 la landing es ISR (cacheLife «hours») y Chromium deja abierta
      // la revalidación en segundo plano de su precarga (/?_rsc), así que la red nunca queda «inactiva».
      const r = await p.goto(BASE + path, { waitUntil: "load" });
      await p.waitForTimeout(1200);
      visited.push(`${path}:${r?.status()}`);
    }
    await p.goto(`${BASE}/chat?p=${cj.partnerId}`, { waitUntil: "load" });
    await p.waitForTimeout(1500);
    const imgs = await p.$$eval("img", (list) => list.map((i) => ({ src: i.currentSrc, ok: i.complete && i.naturalWidth > 0 })));
    const storageImgs = imgs.filter((i) => i.src.startsWith(SB) || i.src.includes("/api/media/"));
    check(`${name}: páginas visitadas`, visited.every((v) => /:(200|304)$/.test(v)), visited.join(" "));
    check(`${name}: retrato y foto privados se cargan desde Storage`, storageImgs.length >= 1 && storageImgs.every((i) => i.ok), JSON.stringify(storageImgs.map((i) => i.ok)));
    check(`${name}: la CSP (solo informe) no avisa de nada`, reports.length === 0, reports.slice(0, 3).join(" | "));
    check(`${name}: sin errores de JavaScript`, errors.length === 0, errors.slice(0, 2).join(" | "));
    await ctx.close();
  }
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log("FAIL excepción:", String(e.message).split("\n")[0]); process.exit(1); });
