// E2E de fotos bloqueadas y desbloqueo (SIMULADO): app real + Supabase simulado (tests/fakes/fake-supabase.mjs)
// + Venice simulado (tests/fakes/fake-venice-mod.mjs). La lógica real de créditos está probada en PostgreSQL (tests/db).
// Uso: node tests/e2e/locked-photo-e2e.js <portrait.webp> [app] [supabase-fake]
const { chromium, devices } = require("playwright");
const fs = require("fs");
const crypto = require("crypto");
const PORTRAIT = process.argv[2];
const BASE = process.argv[3] ?? "http://localhost:3100";
const SB = process.argv[4] ?? "http://127.0.0.1:3904";
const sb = async (path) => (await fetch(SB + path)).json();
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };

const chatPath = async (req, base = "") => `/chat?p=${(await (await req.get(base + "/api/partners")).json()).partners[0].id}`; // con cuenta, el chat se abre con su enlace directo
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices["Pixel 7"], extraHTTPHeaders: { Origin: new URL(BASE).origin } });
  const p = await ctx.newPage();
  const errs = [];
  p.on("pageerror", (e) => errs.push(e.message));
  const dialogs = [];
  p.on("dialog", (d) => { dialogs.push(d.message()); d.accept(); });

  // Acceso con código (API) y pareja ya creada.
  await p.goto(BASE + "/verificar-edad");
  for (const [l, v] of [["Día", "1"], ["Mes", "5"], ["Año", "1990"]]) await p.selectOption(`select[aria-label=${l}]`, v);
  for (const c of await p.$$("input[type=checkbox]")) await c.check();
  await p.click("button[type=submit]");
  await p.waitForURL(BASE + "/");
  await p.request.post(BASE + "/api/auth/otp", { data: { email: "fotos@test.local", acceptTerms: true } });
  const code = (await sb("/__state")).codes["fotos@test.local"];
  await p.request.post(BASE + "/api/auth/verify", { data: { email: "fotos@test.local", code, acceptTerms: true } });
  const user = (await sb("/__state")).users.find((u) => u.email === "fotos@test.local");
  const seeded = await fetch(`${SB}/__seed`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ user: user.id, portrait: fs.readFileSync(PORTRAIT).toString("base64") }) });
  if (!seeded.ok) throw new Error(`seed failed: ${seeded.status}`);
  await p.goto(BASE + (await chatPath(p.request, BASE)));
  await p.waitForSelector("textarea[aria-label^='Mensaje para']");
  const idle = () => p.waitForFunction(() => { const h = document.querySelector("header"); return h?.dataset.state ? h.dataset.state === "idle" : /en línea/.test(h?.innerText ?? ""); }, null, { timeout: 30000, polling: 200 });
  const askPhoto = async () => { await p.click("text=Pedir foto"); await idle(); await p.waitForTimeout(300); };

  // 1. Primera foto: gratuita y visible
  await askPhoto();
  check("1.ª foto: gratuita y visible", (await p.locator("main img[alt='Foto']").count()) === 1 && (await p.locator("text=Foto bloqueada").count()) === 0);

  // 2. Segunda foto: generada y mostrada difuminada (vista previa del servidor)
  await askPhoto();
  check("2.ª foto: bloqueada con vista previa difuminada", (await p.locator("text=Foto bloqueada").count()) === 1);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });
  const src = await p.locator("img[alt='Foto bloqueada']").getAttribute("src");
  const item = src.split("/").pop();
  const objects = await sb("/__objects");
  const original = objects.find((k) => k.startsWith("locked/"));
  const shown = await p.request.get(BASE + src);
  const shownSha = sha(await shown.body());
  const originalSha = (await sb(`/__object?key=${encodeURIComponent(original)}`)).sha;
  check("el navegador recibe la vista previa, NUNCA el original", shownSha !== originalSha && original.startsWith("locked/"));
  const direct = await fetch(`${SB}/storage/v1/object/${original}`, { headers: { Authorization: `Bearer ${(await ctx.cookies()).length ? "token-usuario" : ""}` } });
  check("el original no se puede descargar directamente del almacenamiento", direct.status >= 400);

  // 3. Desbloquear sin créditos: se informa en el diálogo de Kascai (sin cobrar nada). Fase 4 UX: sin window.confirm.
  const sheet = p.getByTestId("credit-sheet");
  const feat = p.getByTestId("feature-sheet");
  await p.locator("main button", { hasText: /^Desbloquear/ }).click();
  await feat.waitFor();
  check("desbloquear sin créditos: ventana «Fotos» con coste, lo que falta y «Comprar créditos»", /Te faltan\s*1 crédito/.test(await feat.innerText()) && (await feat.getByRole("link", { name: "Comprar créditos" }).count()) === 1 && (await sb(`/__billing?user=${user.id}`)).balance === 0);
  await feat.getByRole("button", { name: "Cerrar" }).click();

  // 4. Con créditos: confirmar coste → se muestra el original exacto
  await fetch(`${SB}/__credits?user=${user.id}&n=2`);
  await p.locator("main button", { hasText: /^Desbloquear/ }).click();
  await sheet.waitFor();
  const asked = await sheet.innerText();
  await sheet.getByRole("button", { name: "Usar 1 crédito" }).click();
  await p.waitForFunction(() => !document.body.innerText.includes("Foto bloqueada"), null, { timeout: 10000 });
  const after = await p.locator(`main img[src*='${item}']`).getAttribute("src");
  const unlockedSha = sha(await (await p.request.get(BASE + after)).body());
  const bill = await sb(`/__billing?user=${user.id}`);
  check("se pide confirmar el coste antes de desbloquear (con saldo 2 → 1)", /Coste\s*1 crédito/.test(asked) && /2 → 1 crédito/.test(asked), asked.replace(/\n/g, " / "));
  check("desbloqueada: se ve EXACTAMENTE el original (no se regenera)", unlockedSha === originalSha);
  check("se cobra 1 crédito", bill.balance === 1);
  const again = await p.request.post(BASE + "/api/media/unlock", { data: { mediaItemId: item, confirm: true } });
  check("desbloquear de nuevo no vuelve a cobrar", again.status() === 200 && (await sb(`/__billing?user=${user.id}`)).balance === 1);

  // 5. Con 1 crédito, la siguiente foto pide confirmación y es visible
  await p.click("text=Pedir foto");
  await sheet.waitFor();
  const askedPhoto = await sheet.innerText();
  await sheet.getByRole("button", { name: "Usar 1 crédito" }).click();
  await idle();
  await p.waitForTimeout(300);
  check("con créditos: se confirma el coste y la foto es visible", /1 → 0 créditos/.test(askedPhoto) && (await sb(`/__billing?user=${user.id}`)).balance === 0);

  // 6. Sin créditos: 2 difuminadas más (3 en total) y después límite sin generar nada
  await askPhoto();
  await askPhoto();
  const blurred = (await sb(`/__billing?user=${user.id}`)).blurred;
  const generatedBefore = (await sb("/__objects")).length;
  await askPhoto();
  check("tras 3 difuminadas: límite alcanzado, aviso y NINGUNA generación más", blurred === 3 && (await p.getByTestId("feature-sheet").locator("text=Has usado las fotos de la prueba gratuita").count()) === 1 && (await sb("/__objects")).length === generatedBefore);

  // 7. Persistencia: tras recargar, las bloqueadas siguen bloqueadas y la desbloqueada visible
  await p.reload();
  await p.waitForSelector("textarea[aria-label^='Mensaje para']");
  await p.waitForTimeout(600);
  check("tras recargar: estado de bloqueo conservado", (await p.locator("text=Foto bloqueada").count()) === 2 && (await p.locator(`main img[src*='${item}']`).count()) === 1);

  // 8. Aislamiento: otro usuario no puede ver ni desbloquear esa foto
  const ctx2 = await b.newContext({ extraHTTPHeaders: { Origin: new URL(BASE).origin } });
  const p2 = await ctx2.newPage();
  await p2.goto(BASE + "/verificar-edad");
  for (const [l, v] of [["Día", "1"], ["Mes", "5"], ["Año", "1990"]]) await p2.selectOption(`select[aria-label=${l}]`, v);
  for (const c of await p2.$$("input[type=checkbox]")) await c.check();
  await p2.click("button[type=submit]");
  await p2.waitForURL(BASE + "/");
  await p2.request.post(BASE + "/api/auth/otp", { data: { email: "otro@test.local", acceptTerms: true } });
  await p2.request.post(BASE + "/api/auth/verify", { data: { email: "otro@test.local", code: (await sb("/__state")).codes["otro@test.local"], acceptTerms: true } });
  const steal = await p2.request.get(`${BASE}/api/media/item/${item}`, { maxRedirects: 0 });
  const stealUnlock = await p2.request.post(BASE + "/api/media/unlock", { data: { mediaItemId: item, confirm: true } });
  check("otro usuario: no ve ni desbloquea la foto ajena", steal.status() === 404 && stealUnlock.status() === 404, `${steal.status()} / ${stealUnlock.status()}`);

  // 0020: todas las subidas a Storage las hace el servidor con la clave de servicio, siempre en la carpeta del usuario.
  const ups = await sb("/__uploads");
  check("Storage: todas las subidas las hace el servidor (clave de servicio)", ups.length > 0 && ups.every((u) => u.admin), ups.map((u) => `${u.key.split("/").slice(-1)[0]}:${u.admin ? "servicio" : "usuario"}`).join(", "));
  check("Storage: ninguna subida fuera de la carpeta de su usuario", ups.every((u) => /^(media|locked)\/[0-9a-f-]{36}\//.test(u.key)));

  check("ningún diálogo nativo del navegador", dialogs.length === 0, dialogs.join(" | "));
  check("sin errores de JavaScript", errs.length === 0, errs.join(" | "));
  console.log(`\n${pass} passed, ${fail} failed`);
  await b.close();
  process.exit(fail ? 1 : 0);
})();
