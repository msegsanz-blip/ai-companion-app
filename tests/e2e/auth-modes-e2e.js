// E2E (SIMULADO) de «Iniciar sesión» y «Registrarse» con el sistema de acceso actual (código por correo y Google):
// - «Iniciar sesión» sin cuenta completa el registro (edad y consentimientos incluidos);
// - «Registrarse» con cuenta existente entra en la misma cuenta, sin duplicados;
// - la edad y los términos se exigen en los dos modos, por correo y por Google, también en las APIs;
// - /inicio-con-sesion no elude ningún control ni muestra datos privados.
// App real (next start) + Supabase simulado (tests/fakes/fake-supabase.mjs). No valida un proyecto Supabase real.
// Uso (con AUTH_GOOGLE_ENABLED=true): node tests/e2e/auth-modes-e2e.js [http://localhost:3100] [http://127.0.0.1:3904]
const { chromium, devices } = require("playwright");
const BASE = process.argv[2] ?? "http://localhost:3100";
const FAKE = process.argv[3] ?? "http://127.0.0.1:3904";
const fake = async (path) => (await fetch(FAKE + path)).json();
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const ORIGIN = { Origin: new URL(BASE).origin };

async function passAgeGate(p) {
  for (const [l, v] of [["Día", "1"], ["Mes", "5"], ["Año", "1990"]]) await p.selectOption(`select[aria-label=${l}]`, v);
  for (const c of await p.$$("input[type=checkbox]")) await c.check();
  await p.click("button[type=submit]");
}
const calls = async () => (await fake("/__state")).calls;
const usersWith = async (email) => (await fake("/__state")).users.filter((u) => u.email === email);
const recorded = (before, after, call) => after.slice(before.length).includes(call);

(async () => {
  const b = await chromium.launch();
  const errs = [];

  /** Visitante nuevo: portada → botón de la cabecera → puerta de edad → /acceder en el modo elegido. */
  async function fromHeader(button, dev = devices["iPhone 13"]) {
    const ctx = await b.newContext({ ...dev, extraHTTPHeaders: ORIGIN });
    const p = await ctx.newPage();
    p.on("pageerror", (e) => errs.push(e.message));
    await p.goto(BASE + "/");
    await p.click(`header >> text=${button}`);
    await p.waitForURL(/verificar-edad/);
    await passAgeGate(p);
    await p.waitForURL(/\/acceder\?modo=/);
    return { ctx, p };
  }
  async function emailCode(p, email, { acceptTerms = true } = {}) {
    if (acceptTerms) await p.check("input[type=checkbox]");
    await p.click("text=Continuar con correo electrónico");
    await p.fill("input[type=email]", email);
    await p.click("text=Enviarme el código");
    await p.waitForSelector("input[aria-label='Código de 6 dígitos']");
    await p.fill("input[aria-label='Código de 6 dígitos']", (await fake("/__state")).codes[email]);
  }

  // A. «Iniciar sesión» con un correo sin cuenta: completa el registro (edad y términos registrados) → /crear
  {
    const email = "login-sin-cuenta@test.local";
    const { ctx, p } = await fromHeader("Iniciar sesión");
    check("A. «Iniciar sesión» pasa por la puerta de edad y llega a «Inicia sesión»", (await p.locator("h1").innerText()) === "Inicia sesión");
    await p.click("text=Continuar con correo electrónico");
    await p.fill("input[type=email]", email);
    await p.click("text=Enviarme el código");
    check("A. sin aceptar los términos no se envía el código (también al iniciar sesión)", (await p.locator("p[role=alert]").innerText()).includes("Acepta los términos") && !(await fake("/__state")).codes[email]);
    await p.click("text=← Otras opciones");
    const before = await calls();
    await emailCode(p, email);
    await p.waitForURL(/\/crear/, { timeout: 15000 });
    const after = await calls();
    check("A. sin cuenta: se crea la cuenta y continúa a /crear", (await usersWith(email)).length === 1 && p.url().endsWith("/crear"));
    check("A. edad y consentimientos registrados en la cuenta nueva", recorded(before, after, "POST /rest/v1/rpc/record_age_verification") && recorded(before, after, "POST /rest/v1/legal_acceptances"));
    await ctx.close();
  }

  // B. «Registrarse» con un correo que ya tiene cuenta (y pareja): entra en la misma cuenta, sin duplicado → /parejas
  {
    const email = "login-sin-cuenta@test.local";
    const [existing] = await usersWith(email);
    await fetch(`${FAKE}/__partner?user=${existing.id}`);
    await new Promise((r) => setTimeout(r, 5500)); // espera de reenvío del mismo correo (AUTH_OTP_RESEND_SECONDS=5)
    const { ctx, p } = await fromHeader("Registrarse", { viewport: { width: 1280, height: 900 } });
    check("B. «Registrarse» pasa por la puerta de edad y llega a «Crea tu cuenta»", (await p.locator("h1").innerText()) === "Crea tu cuenta");
    await emailCode(p, email);
    await p.waitForURL(/\/parejas/, { timeout: 15000 });
    const same = await usersWith(email);
    check("B. con cuenta: entra en la suya (misma cuenta) en «Mis parejas», sin duplicados", same.length === 1 && same[0].id === existing.id && p.url().endsWith("/parejas"));
    await ctx.close();
  }

  // C. Google desde «Iniciar sesión» sin cuenta: exige términos; crea la cuenta con edad y términos → /crear
  {
    const email = "google-nuevo@test.local";
    await fetch(`${FAKE}/__google-email?email=${email}`);
    const { ctx, p } = await fromHeader("Iniciar sesión");
    await p.click("text=Continuar con Google");
    await p.waitForTimeout(500);
    check("C. Google sin aceptar los términos: no sale hacia Google", (await p.locator("p[role=alert]").innerText()).includes("Acepta los términos") && p.url().includes("/acceder"));
    await p.check("input[type=checkbox]");
    const before = await calls();
    await p.click("text=Continuar con Google");
    await p.waitForURL(/\/(crear|parejas)$/, { timeout: 15000 });
    const after = await calls();
    const u = await usersWith(email);
    check("C. Google sin cuenta desde «Iniciar sesión»: se registra y continúa a /crear", u.length === 1 && u[0].providers.join() === "google" && p.url().endsWith("/crear"), p.url());
    check("C. Google: edad y consentimientos registrados", recorded(before, after, "POST /rest/v1/rpc/record_age_verification") && recorded(before, after, "POST /rest/v1/legal_acceptances"));
    await ctx.close();
  }

  // D. Google desde «Registrarse» con cuenta existente: misma cuenta, sin duplicado → /parejas
  {
    const email = "google-nuevo@test.local";
    const [existing] = await usersWith(email);
    await fetch(`${FAKE}/__partner?user=${existing.id}`);
    await fetch(`${FAKE}/__google-email?email=${email}`);
    const { ctx, p } = await fromHeader("Registrarse");
    await p.check("input[type=checkbox]");
    await p.click("text=Continuar con Google");
    await p.waitForURL(/\/(crear|parejas)$/, { timeout: 15000 });
    const same = await usersWith(email);
    check("D. Google con cuenta desde «Registrarse»: misma cuenta, sin duplicados, a «Mis parejas»", same.length === 1 && same[0].id === existing.id && p.url().endsWith("/parejas"), p.url());
    await ctx.close();
  }

  // E. Los controles también se exigen en las APIs (sin pasar por la interfaz)
  {
    const ctx = await b.newContext({ extraHTTPHeaders: ORIGIN });
    const r1 = await ctx.request.post(BASE + "/api/auth/otp", { data: { email: "api@test.local", acceptTerms: true } });
    check("E. código por correo sin verificación de edad: 403 age_required", r1.status() === 403 && (await r1.json()).code === "age_required", String(r1.status()));
    const g1 = await ctx.request.get(BASE + "/api/auth/google?terms=1", { maxRedirects: 0 });
    check("E. Google sin verificación de edad: no inicia el acceso (403)", g1.status() === 403, String(g1.status()));
    const p = await ctx.newPage();
    await p.goto(BASE + "/verificar-edad");
    await passAgeGate(p);
    await p.waitForURL((u) => !u.pathname.startsWith("/verificar-edad"));
    const r2 = await ctx.request.post(BASE + "/api/auth/otp", { data: { email: "api@test.local" } });
    check("E. código por correo sin aceptar términos: 400", r2.status() === 400);
    const g2 = await ctx.request.get(BASE + "/api/auth/google", { maxRedirects: 0 });
    check("E. Google sin aceptar términos: vuelve a /acceder con el aviso", g2.status() === 307 && g2.headers().location.includes("/acceder?error=terms"), `${g2.status()} ${g2.headers().location}`);
    const v = await ctx.request.post(BASE + "/api/auth/verify", { data: { email: "nadie@test.local", code: "123456", acceptTerms: true } });
    check("E. código de una cuenta inexistente: rechazado sin decir si existe", v.status() === 400);
    await ctx.close();
  }

  // F. /inicio-con-sesion: misma portada pública; no elude controles ni muestra datos privados
  {
    const ctx = await b.newContext({ extraHTTPHeaders: ORIGIN });
    const r = await ctx.request.get(BASE + "/inicio-con-sesion");
    const html = await r.text();
    check("F. visitante sin cookies: solo la portada pública (sin correos ni identificadores de cuenta)", r.status() === 200 && !/@test\.local|user_id|"sub":|access_token|refresh_token/.test(html));
    const p = await ctx.newPage();
    await p.goto(BASE + "/inicio-con-sesion");
    for (const path of ["/crear", "/chat", "/parejas", "/cuenta"]) {
      await p.goto(BASE + path);
      check(`F. desde ella, ${path} sigue exigiendo la verificación de edad`, p.url().includes("/verificar-edad"), p.url());
    }
    const api = await ctx.request.get(BASE + "/api/partners");
    check("F. las APIs privadas siguen cerradas (sin edad: 403)", api.status() === 403);
    await passAgeGate(p);
    await p.waitForURL((u) => !u.pathname.startsWith("/verificar-edad"));
    await p.goto(BASE + "/chat");
    check("F. con edad pero sin sesión, /chat exige iniciar sesión", p.url().includes("/acceder"), p.url());
    const api2 = await ctx.request.get(BASE + "/api/partners");
    check("F. con edad pero sin sesión, las APIs privadas responden 401", api2.status() === 401, String(api2.status()));
    const forged = await b.newContext({ extraHTTPHeaders: ORIGIN });
    await forged.addCookies([{ name: "sb-127-auth-token", value: "base64-eyJmYWxzbyI6dHJ1ZX0", url: BASE }]);
    const fr = await forged.request.get(BASE + "/api/partners");
    check("F. una cookie de sesión falsa cambia la cabecera pero no da acceso (API privada: 403/401)", [401, 403].includes(fr.status()), String(fr.status()));
    await forged.close();
    await ctx.close();
  }

  // G. Con sesión real, la portada (variante con sesión) no incluye datos de la cuenta en el HTML
  {
    const email = "login-sin-cuenta@test.local";
    await new Promise((r) => setTimeout(r, 5500));
    const ctx = await b.newContext({ ...devices["iPhone 13"], extraHTTPHeaders: ORIGIN });
    const p = await ctx.newPage();
    await p.goto(BASE + "/acceder?modo=entrar");
    await passAgeGate(p);
    await p.waitForURL(/\/acceder\?modo=entrar/);
    await emailCode(p, email);
    await p.waitForURL(/\/parejas/, { timeout: 15000 });
    const res = await ctx.request.get(BASE + "/");
    const html = await res.text();
    const [u] = await usersWith(email);
    check("G. con sesión: «/» sirve la cabecera de usuario sin el correo ni el id de la cuenta en el HTML", /href="\/parejas"[^>]*>Mis parejas<\/a>/.test(html) && html.includes('aria-label="Tu cuenta"') && !html.includes(">Entrar</a>") && !html.includes(email) && !html.includes(u.id));
    await ctx.close();
  }

  check("sin errores de JavaScript en las páginas", errs.length === 0, errs.join(" | "));
  console.log(`\n${pass} pass, ${fail} fail`);
  await b.close();
  process.exit(fail ? 1 : 0);
})();
