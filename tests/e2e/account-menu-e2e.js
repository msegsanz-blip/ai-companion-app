// E2E (SIMULADO) del menú de la cuenta (icono de perfil de la cabecera): debe quedar por delante de las tarjetas,
// fotos y botones de la página, dentro de la pantalla, con todas sus opciones pulsables, y cerrarse al pulsar fuera o
// al elegir una opción. Regresión del fallo de «Mis parejas» en iPhone (menú por detrás de la foto de la pareja).
// Supabase y Venice simulados; ninguna llamada de pago. Uso: PORTRAIT=<webp> node tests/e2e/account-menu-e2e.js [capturas]
const { request, chromium, devices } = require("playwright");
const fs = require("fs");
const SHOTS = process.argv[2];
const BASE = process.env.BASE ?? "http://localhost:3100";
const SB = "http://127.0.0.1:3904";
const ORIGIN = new URL(BASE).origin;
const PORTRAIT = fs.readFileSync(process.env.PORTRAIT).toString("base64");
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const sb = async (path, body) => (await fetch(SB + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {})).json();

async function account() {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: ORIGIN, "x-forwarded-for": "10.87.0.1" } });
  const email = `menu-${Date.now()}@test.local`;
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  await api.post("/api/auth/verify", { data: { email, code: (await sb("/__state")).codes[email], acceptTerms: true } });
  const uid = (await sb("/__state")).users.find((u) => u.email === email).id;
  for (const name of ["Lucía", "Marta", "Inés"]) await sb(`/__seed?user=${uid}`, { user: uid, name, portrait: PORTRAIT });
  await sb(`/__plan?user=${uid}&id=premium`);
  return api;
}

/** Cada opción del menú es el elemento que recibe la pulsación en su centro (nada la tapa) y cabe en la pantalla. */
async function menuChecks(page, label) {
  await page.getByRole("button", { name: "Tu cuenta" }).click();
  const menu = page.getByRole("menu", { name: "Tu cuenta" });
  await menu.waitFor();
  const r = await menu.evaluate((m) => {
    const vw = document.documentElement.clientWidth;
    const box = m.getBoundingClientRect();
    const items = [...m.querySelectorAll('[role="menuitem"]')].map((el) => {
      const b = el.getBoundingClientRect();
      const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      return { text: el.textContent.trim(), covered: !(top && el.contains(top)) , by: top && !el.contains(top) ? `${top.tagName}.${String(top.className).slice(0, 40)}` : "" };
    });
    // El propio panel: esquinas y centro sin nada encima.
    const pts = [[box.left + 8, box.top + 8], [box.right - 8, box.top + 8], [box.left + 8, box.bottom - 8], [box.right - 8, box.bottom - 8], [box.left + box.width / 2, box.top + box.height / 2]];
    const panelCovered = pts.filter(([x, y]) => { const t = document.elementFromPoint(x, y); return !(t && m.contains(t)); }).length;
    return { left: box.left, right: box.right, vw, items, panelCovered, scroll: document.documentElement.scrollWidth > window.innerWidth };
  });
  check(`${label}: el menú está por delante de todo (ninguna opción ni parte del panel tapada)`, r.items.length === 4 && r.items.every((i) => !i.covered) && r.panelCovered === 0,
    r.items.filter((i) => i.covered).map((i) => `${i.text} ← ${i.by}`).join(" | ") + (r.panelCovered ? ` panel tapado en ${r.panelCovered} puntos` : ""));
  check(`${label}: el menú cabe en la pantalla (sin salirse ni desbordar)`, r.left >= 0 && r.right <= r.vw && !r.scroll, `${Math.round(r.left)}–${Math.round(r.right)} de ${r.vw}`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/menu-${label.replace(/[^a-z0-9]+/gi, "-")}.png` });
  // Pulsar fuera lo cierra.
  await page.mouse.click(10, Math.round((await page.viewportSize()).height * 0.8));
  check(`${label}: se cierra al pulsar fuera`, (await menu.count()) === 0);
}

(async () => {
  const api = await account();
  const cookies = (await api.storageState()).cookies;
  const b = await chromium.launch();
  for (const [w, dev] of [["iPhone", devices["iPhone 13"]], ["320", { ...devices["iPhone SE"], viewport: { width: 320, height: 640 } }], ["escritorio", { viewport: { width: 1280, height: 900 } }]]) {
    const ctx = await b.newContext({ ...dev, baseURL: BASE });
    await ctx.addCookies(cookies);
    const page = await ctx.newPage();
    for (const path of ["/parejas", "/planes", "/cuenta", "/crear", "/chat"]) {
      await page.goto(path);
      await page.getByRole("button", { name: "Tu cuenta" }).waitFor();
      if (path === "/parejas") await page.getByText("Lucía").first().waitFor();
      if (path === "/planes") await page.getByTestId("current-plan").waitFor();
      await menuChecks(page, `${w} ${path}`);
    }
    // Elegir una opción navega (y el menú desaparece).
    await page.goto("/parejas");
    await page.getByText("Lucía").first().waitFor();
    await page.getByRole("button", { name: "Tu cuenta" }).click();
    await page.getByRole("menuitem", { name: "Planes y créditos" }).click();
    await page.waitForURL("**/planes");
    check(`${w}: elegir «Planes y créditos» en el menú navega a /planes`, new URL(page.url()).pathname === "/planes" && (await page.getByRole("menu", { name: "Tu cuenta" }).count()) === 0);
    await ctx.close();
  }
  await b.close();
  console.log(`\n${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
