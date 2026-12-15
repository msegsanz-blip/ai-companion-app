// E2E del acceso (SIMULADO): app real (next start) + Supabase simulado (tests/fakes/fake-supabase.mjs).
// Comprueba el recorrido completo y los errores. No valida un proyecto Supabase real.
// Uso: node tests/e2e/auth-e2e.js [http://localhost:3100] [http://127.0.0.1:3904]
const { chromium, devices } = require("playwright");
const BASE = process.argv[2] ?? "http://localhost:3100";
const FAKE = process.argv[3] ?? "http://127.0.0.1:3904";
const fake = async (path) => (await fetch(FAKE + path)).json();
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };

async function passAgeGate(p) {
  for (const [l, v] of [["Día", "1"], ["Mes", "5"], ["Año", "1990"]]) await p.selectOption(`select[aria-label=${l}]`, v);
  for (const c of await p.$$("input[type=checkbox]")) await c.check();
  await p.click("button[type=submit]");
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices["Pixel 7"], extraHTTPHeaders: { Origin: new URL(BASE).origin } });
  const p = await ctx.newPage();
  const errs = [];
  p.on("pageerror", (e) => errs.push(e.message));

  // 1. Landing → «Registrarse» (cabecera) → edad → registro
  await p.goto(BASE + "/");
  await p.click("header >> text=Registrarse");
  await p.waitForURL(/verificar-edad/);
  await passAgeGate(p);
  await p.waitForURL(/\/acceder/);
  check("landing «Registrarse» → edad → /acceder en modo registro", p.url().includes("/acceder?modo=registro"), p.url());
  check("registro: título «Crea tu cuenta» y enlace a «Inicia sesión»", (await p.locator("h1").innerText()) === "Crea tu cuenta" && (await p.locator("a[href='/acceder?modo=entrar']").count()) === 1);
  check("Apple visible pero desactivado («próximamente»)", (await p.locator("button:has-text('Apple')").isDisabled()) && (await p.locator("text=próximamente").count()) === 1);
  check("Google disponible (AUTH_GOOGLE_ENABLED=true)", (await p.locator("button:has-text('Continuar con Google')").count()) === 1);

  // 2. Términos obligatorios
  await p.click("text=Continuar con correo electrónico");
  await p.fill("input[type=email]", "nuevo@test.local");
  await p.click("text=Enviarme el código");
  check("sin aceptar los términos no se envía el código", (await p.locator("p[role=alert]").innerText()).includes("Acepta los términos"));
  await p.check("input[type=checkbox]");
  await p.click("text=Enviarme el código");
  await p.waitForSelector("input[aria-label='Código de 6 dígitos']");
  check("código enviado: paso del código y cuenta atrás de reenvío", (await p.locator("text=/Reenviar código en \\d+ s/").count()) === 1);

  // 3. Código incorrecto
  await p.fill("input[aria-label='Código de 6 dígitos']", "000000");
  await p.waitForSelector("p[role=alert]");
  check("código incorrecto: mensaje claro", (await p.locator("p[role=alert]").innerText()).includes("no es correcto o ha caducado"));

  // 4. Reenvío tras la espera
  const before = (await fake("/__state")).codes["nuevo@test.local"];
  await p.waitForSelector("text=Reenviar código", { state: "visible" });
  await p.waitForFunction(() => [...document.querySelectorAll("button")].some((x) => x.textContent === "Reenviar código" && !x.disabled), null, { timeout: 8000 });
  await p.click("text=Reenviar código");
  await p.waitForTimeout(600);
  const after = (await fake("/__state")).codes["nuevo@test.local"];
  check("reenvío tras la espera: nuevo código", after && after !== before);

  // 5. Código correcto → usuario nuevo → /crear
  await p.fill("input[aria-label='Código de 6 dígitos']", after);
  await p.waitForURL(/\/crear/, { timeout: 15000 });
  const st = await fake("/__state");
  const user = st.users.find((u) => u.email === "nuevo@test.local");
  check("usuario nuevo: entra directamente en /crear", p.url().endsWith("/crear"));
  check("tras el acceso: edad y textos legales registrados con la sesión del usuario", st.calls.includes("POST /rest/v1/rpc/record_age_verification") && st.calls.includes("POST /rest/v1/legal_acceptances"));
  const cookies = await ctx.cookies();
  const sb = cookies.filter((c) => c.name.startsWith("sb-"));
  check("sesión en cookies httpOnly (no legibles desde JavaScript)", sb.length > 0 && sb.every((c) => c.httpOnly), sb.map((c) => c.name).join(","));
  check("el código no aparece en las cookies ni en la URL", !cookies.some((c) => c.value.includes(after)) && !p.url().includes(after));

  // 6. Sesión persistente (otro contexto con las mismas cookies = reabrir el navegador)
  const state = await ctx.storageState();
  const ctx2 = await b.newContext({ ...devices["Pixel 7"], storageState: state, extraHTTPHeaders: { Origin: new URL(BASE).origin } });
  const p2 = await ctx2.newPage();
  await p2.goto(BASE + "/acceder");
  await p2.waitForURL(/\/crear/);
  check("al volver con sesión válida no se pide registro de nuevo", p2.url().endsWith("/crear"));

  // 7. Con pareja → «Mis parejas» (nunca el último chat)
  await fetch(`${FAKE}/__partner?user=${user.id}`);
  const r = await p2.request.get(BASE + "/auth/continue", { maxRedirects: 0 });
  check("con pareja: el servidor lleva a /parejas", r.status() === 307 && r.headers().location.endsWith("/parejas"), `${r.status()} ${r.headers().location}`);

  // 8. Cierre de sesión
  await p2.request.post(BASE + "/api/auth/logout");
  const r2 = await p2.request.get(BASE + "/chat", { maxRedirects: 0 });
  check("tras cerrar sesión, /chat exige volver a entrar", r2.status() === 307 && r2.headers().location.includes("/acceder"));
  const api = await p2.request.get(BASE + "/api/companion");
  check("API privada sin sesión: 401", api.status() === 401);

  // 8b. Landing sin sesión → «Iniciar sesión» → acceso de usuario registrado → su pareja; con sesión, cabecera de siempre
  await p2.goto(BASE + "/");
  check("sin sesión: cabecera con «Iniciar sesión» y «Registrarse»", (await p2.locator("header >> text=Iniciar sesión").count()) === 1 && (await p2.locator("header >> text=Registrarse").count()) === 1);
  await p2.click("header >> text=Iniciar sesión");
  await p2.waitForURL(/\/acceder\?modo=entrar/);
  // Navegación en cliente: la URL cambia antes que el contenido y Next conserva la página anterior oculta en el DOM.
  await p2.waitForSelector("h1:text-is('Inicia sesión')", { timeout: 10000 }).catch(() => {});
  check("«Iniciar sesión» → /acceder en modo entrar, distinto del registro", (await p2.locator("h1:visible").allInnerTexts()).join() === "Inicia sesión" && (await p2.locator("main a[href='/acceder?modo=registro']:visible").count()) === 1, (await p2.locator("h1:visible").allInnerTexts()).join(" | "));
  await p2.waitForTimeout(5500); // espera de reenvío del mismo correo (AUTH_OTP_RESEND_SECONDS=5) desde el paso 4
  await p2.check("input[type=checkbox]");
  await p2.click("text=Continuar con correo electrónico");
  await p2.fill("input[type=email]", "nuevo@test.local");
  await p2.click("text=Enviarme el código");
  await p2.waitForSelector("input[aria-label='Código de 6 dígitos']");
  await p2.fill("input[aria-label='Código de 6 dígitos']", (await fake("/__state")).codes["nuevo@test.local"]);
  await p2.waitForURL(/\/parejas/, { timeout: 15000 });
  check("inicio de sesión de usuario registrado: entra en «Mis parejas» (misma cuenta)", p2.url().endsWith("/parejas") && (await fake("/__state")).users.filter((u) => u.email === "nuevo@test.local").length === 1);
  await p2.goto(BASE + "/");
  await p2.waitForSelector("header >> text=Mis parejas");
  check("con sesión: cabecera de usuario («Mis parejas» y perfil), sin «Iniciar sesión», «Registrarse», «Entrar» ni «Crear mi pareja»", (await p2.locator("header >> text=Iniciar sesión").count()) === 0 && (await p2.locator("header >> text=Registrarse").count()) === 0 && (await p2.locator("header a[href='/acceder']").count()) === 0 && (await p2.locator("header >> text=Crear mi pareja").count()) === 0 && (await p2.locator("header a[href='/parejas']").count()) === 1 && (await p2.locator("header button[aria-label='Tu cuenta']").count()) === 1);
  // Navegación interna (sin recarga): del logotipo de /parejas a la portada, también con la cabecera de usuario
  await p2.goto(BASE + "/parejas");
  await p2.click("header a[aria-label='Kascai, inicio']");
  await p2.waitForURL(BASE + "/");
  await p2.waitForTimeout(800);
  check("navegación interna a la portada con sesión: cabecera de usuario", (await p2.locator("header a:visible", { hasText: "Mis parejas" }).count()) === 1 && (await p2.locator("header a:visible", { hasText: "Registrarse" }).count()) === 0);
  await p2.request.post(BASE + "/api/auth/logout");
  await p2.goto(BASE + "/");
  check("tras cerrar sesión: cabecera de visitante", (await p2.locator("header a:visible", { hasText: "Registrarse" }).count()) === 1 && (await p2.locator("header a:visible", { hasText: "Mis parejas" }).count()) === 0);
  await p2.waitForTimeout(5500); // espera de reenvío de nuevo@test.local antes del paso 11

  // 9. Google (OAuth con PKCE) y vinculación por correo verificado
  await fetch(`${FAKE}/__google-email?email=nuevo@test.local`);
  const ctx3 = await b.newContext({ ...devices["Pixel 7"], extraHTTPHeaders: { Origin: new URL(BASE).origin } });
  const p3 = await ctx3.newPage();
  await p3.goto(BASE + "/acceder");
  await passAgeGate(p3);
  await p3.waitForURL(/\/acceder/);
  await p3.check("input[type=checkbox]");
  await p3.click("text=Continuar con Google");
  await p3.waitForURL(/\/(parejas|crear)/, { timeout: 15000 });
  const st3 = await fake("/__state");
  const linked = st3.users.filter((u) => u.email === "nuevo@test.local");
  check("Google: retorno correcto tras OAuth (PKCE verificado) y destino decidido en servidor", st3.calls.includes("POST /auth/v1/token?grant_type=pkce") && /\/(parejas|crear)$/.test(p3.url()), p3.url());
  check("mismo correo verificado con Google: misma cuenta (sin duplicado) y misma pareja", linked.length === 1 && linked[0].providers.join() === "email,google" && p3.url().endsWith("/parejas"));

  // 10. Código caducado
  const ctx4 = await b.newContext({ ...devices["Pixel 7"], extraHTTPHeaders: { Origin: new URL(BASE).origin } });
  const p4 = await ctx4.newPage();
  await p4.goto(BASE + "/acceder");
  await passAgeGate(p4);
  await p4.waitForURL(/\/acceder/);
  await p4.check("input[type=checkbox]");
  await p4.click("text=Continuar con correo electrónico");
  await p4.fill("input[type=email]", "caduca@test.local");
  await p4.click("text=Enviarme el código");
  await p4.waitForSelector("input[aria-label='Código de 6 dígitos']");
  await p4.fill("input[aria-label='Código de 6 dígitos']", (await fake("/__state")).codes["caduca@test.local"]);
  await p4.waitForSelector("p[role=alert]");
  check("código caducado: mensaje claro, sin entrar", (await p4.locator("p[role=alert]").innerText()).includes("ha caducado") && p4.url().includes("/acceder"));

  // 11. Límites del servidor
  const otp = (email) => p4.request.post(BASE + "/api/auth/otp", { data: { email, acceptTerms: true } });
  const first = await otp("limite@test.local");
  const second = await otp("limite@test.local");
  check("reenvío inmediato rechazado por el servidor (429)", first.status() === 200 && second.status() === 429);
  await p4.waitForTimeout(3500); // fuera del periodo de espera de reenvío (AUTH_OTP_RESEND_SECONDS=3)
  const enumA = await (await otp("nadie-registrado@test.local")).json();
  const enumB = await (await otp("nuevo@test.local")).json();
  check("misma respuesta para correos nuevos y registrados (sin enumeración)", JSON.stringify(Object.keys(enumA)) === JSON.stringify(Object.keys(enumB)) && enumA.ok === true && enumB.ok === true);
  let blocked = 0;
  for (let i = 0; i < 9; i++) if ((await p4.request.post(BASE + "/api/auth/verify", { data: { email: "fuerza@test.local", code: "111111" } })).status() === 429) blocked++;
  check("fuerza bruta del código: bloqueado tras 8 intentos", blocked >= 1, `${blocked} bloqueados de 9`);
  const bad = await p4.request.post(BASE + "/api/auth/otp", { data: { email: "no-es-un-correo", acceptTerms: true } });
  check("correo no válido: 400", bad.status() === 400);

  check("sin errores de JavaScript en la página", errs.length === 0, errs.join(" | "));
  console.log(`\n${pass} passed, ${fail} failed`);
  await b.close();
  process.exit(fail ? 1 : 0);
})();
