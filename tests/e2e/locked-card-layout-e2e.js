// E2E (SIMULADO) de la distribución de las tarjetas bloqueadas del chat (vídeo, foto y audio) en móvil.
// Orden en una sola columna centrada: vista previa · título · «5 créditos · Tienes 0» (una línea si cabe; nunca se
// corta dentro de una parte) · botón principal a todo el ancho · enlace secundario centrado y separado.
// Sin textos enfrentados en dos columnas, sin desbordes, a 320, 375, 390 y 430 px. Reglas comerciales intactas: los
// botones, precios y saldos son los que decide offerCardView. Supabase, Venice y Stripe simulados: sin coste.
// Uso: PORTRAIT=<webp> node tests/e2e/locked-card-layout-e2e.js [carpeta de capturas]
const fs = require("fs");
const crypto = require("crypto");
const { chromium } = require("playwright");
const BASE = process.env.BASE ?? "http://localhost:3100";
const SB = process.env.SB ?? "http://127.0.0.1:3904";
const SHOTS = process.argv[2] ?? null;
const ORIGIN = { Origin: new URL(BASE).origin };
const portrait = fs.readFileSync(process.env.PORTRAIT).toString("base64");
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const sb = async (path, body) => (await fetch(SB + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined)).json();
const call = async (ctx, path, data) => { const r = await ctx.request.post(BASE + path, { headers: ORIGIN, data, timeout: 60000 }); return { status: r.status(), body: await r.json().catch(() => ({})) }; };
const setCredits = async (u, n) => { const b = await sb(`/__billing?user=${u}`); await sb(`/__credits?user=${u}&n=${n - b.balance}`); };
const lockedOf = (body) => body.messages?.filter((m) => m.status === "locked" && m.offer).at(-1);

async function signup(ctx, email) {
  const api = ctx.request;
  await api.post(`${BASE}/api/verificar-edad`, { headers: ORIGIN, data: { birthdate: "1990-05-01", declareAdult: true, acceptRules: true } });
  await api.post(`${BASE}/api/auth/otp`, { headers: ORIGIN, data: { email, acceptTerms: true } });
  await api.post(`${BASE}/api/auth/verify`, { headers: ORIGIN, data: { email, code: (await sb("/__state")).codes[email], acceptTerms: true } });
  return (await sb("/__state")).users.find((u) => u.email === email).id;
}

/** Geometría de una tarjeta: cajas de cada parte, líneas por parte y desbordes. */
const measure = (card) =>
  card.evaluate((el) => {
    const box = (s) => { const n = el.querySelector(s); if (!n) return null; const r = n.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, cx: (r.left + r.right) / 2, w: r.width, h: r.height, text: n.innerText.trim() }; };
    const lines = (n) => { const rs = [...n.getClientRects()].map((r) => Math.round(r.top)); return new Set(rs).size; };
    const c = el.getBoundingClientRect();
    const balance = el.querySelector("[data-testid=offer-balance]");
    const parts = balance ? [...balance.children].map((s) => ({ text: s.innerText.trim(), lines: lines(s), top: Math.round(s.getBoundingClientRect().top) })) : [];
    // Texto, botones y etiquetas (la imagen difuminada se amplía a propósito y la tarjeta la recorta).
    const overflow = [...el.querySelectorAll("p, button, span:not([aria-hidden])")].some((n) => { const r = n.getBoundingClientRect(); return r.width && (r.left < c.left - 0.5 || r.right > c.right + 0.5); });
    return {
      card: { left: c.left, right: c.right, cx: (c.left + c.right) / 2, w: c.width },
      title: box("[data-testid=offer-title]"),
      balance: box("[data-testid=offer-balance]"),
      primary: box("[data-testid=offer-primary]"),
      secondary: box("[data-testid=offer-secondary]"),
      caption: box("[data-testid=offer-caption]"),
      parts,
      overflow,
      titleAlign: getComputedStyle(el.querySelector("[data-testid=offer-title]")).textAlign,
    };
  });

(async () => {
  const b = await chromium.launch();
  // Basic sin créditos, con foto, vídeo y audio del mes agotados: los tres tipos de tarjeta, «Ver planes» primero
  // (Premium incluye más) y «Comprar créditos» después.
  const setup = await b.newContext({ extraHTTPHeaders: { ...ORIGIN, "x-forwarded-for": `10.91.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } });
  const uid = await signup(setup, `layout-${Date.now()}@test.local`);
  const pid = (await sb("/__seed", { user: uid, portrait, name: "Lucía" })).character;
  await sb(`/__plan?user=${uid}&id=basic`);
  await sb(`/__usage?user=${uid}&photo=30&video=1&audio=10`);
  await setCredits(uid, 0);
  const cards = {};
  let r = await call(setup, "/api/chat/video", { partnerId: pid, timeZone: "Europe/Madrid", request: "un vídeo saludando", fromChat: false, idempotencyKey: crypto.randomUUID() });
  cards.video = lockedOf(r.body);
  r = await call(setup, "/api/chat/photo", { partnerId: pid, timeZone: "Europe/Madrid", request: "una foto en la terraza", fromChat: false, idempotencyKey: crypto.randomUUID() });
  cards.photo = lockedOf(r.body);
  r = await call(setup, "/api/chat", { partnerId: pid, message: { id: crypto.randomUUID(), content: "Mándame un audio" } });
  cards.audio = r.body.messages?.find((m) => m.status === "locked" && m.offer?.kind === "audio");
  check("se crean las tres tarjetas bloqueadas (vídeo, foto y audio)", Boolean(cards.video && cards.photo && cards.audio), Object.entries(cards).map(([k, v]) => `${k}:${v ? "sí" : "no"}`).join(" "));
  const state = await setup.storageState();

  const KINDS = [["video", "video_5s", "vídeo", "este", "5 créditos"], ["photo", "photo", "foto", "esta", "1 crédito"], ["audio", "audio", "audio", "este", "1 crédito"]];
  for (const credits of [0, 10]) {
    await setCredits(uid, credits);
    for (const w of [320, 375, 390, 430]) {
      const ctx = await b.newContext({ viewport: { width: w, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, storageState: state, extraHTTPHeaders: ORIGIN });
      const page = await ctx.newPage();
      await page.goto(`${BASE}/chat?p=${pid}`);
      await page.waitForFunction(() => document.querySelector("header")?.dataset.state === "idle", null, { timeout: 60000 });
      for (const [key, kind, what, article, price] of KINDS) {
        const msg = cards[key];
        if (!msg) continue;
        const card = page.locator(`[data-mid="${msg.id}"] [data-testid="locked-card"][data-kind="${kind}"]`);
        await card.scrollIntoViewIfNeeded();
        await page.getByTestId("offer-balance").first().waitFor({ timeout: 20000 }); // saldo del servidor cargado
        const m = await measure(card);
        const tag = `${w}px ${what} ${credits ? "con" : "sin"} créditos`;
        const expTitle = credits && key === "video" ? "Un vídeo de Lucía para ti" : `Desbloquea ${article} ${what} de Lucía`;
        check(`${tag}: título «${expTitle}» centrado`, m.title?.text === expTitle && m.titleAlign === "center" && Math.abs(m.title.cx - m.card.cx) < 2, m.title?.text);
        if (!credits) {
          check(`${tag}: «${price} · Tienes 0»`, m.balance?.text.replace(/\s*·\s*/g, " · ").replace(/\s+/g, " ") === `${price} · Tienes 0`, m.balance?.text);
          check(`${tag}: «Ver planes» primero, «Comprar créditos» después`, m.primary?.text === "Ver planes" && m.secondary?.text === "Comprar créditos");
        } else {
          check(`${tag}: «Desbloquear · ${price}» y saldo «Tienes 10 créditos»`, m.primary?.text === `Desbloquear · ${price}` && m.balance?.text === "Tienes 10 créditos", `${m.primary?.text} / ${m.balance?.text}`);
        }
        // Una sola columna: título, saldo, botón y enlace uno debajo de otro, sin solaparse.
        const order = [m.title, m.balance, m.primary, m.secondary].filter(Boolean);
        check(`${tag}: orden vertical título → saldo → botón → enlace, sin solapes`, order.every((x, i) => i === 0 || x.top >= order[i - 1].bottom - 0.5));
        check(`${tag}: precio y saldo en una sola línea`, m.parts.length > 0 && new Set(m.parts.map((p) => p.top)).size === 1 && m.parts.every((p) => p.lines === 1), JSON.stringify(m.parts));
        check(`${tag}: botón principal a todo el ancho disponible (≥ 85 % de la tarjeta)`, m.primary && m.primary.w >= m.card.w * 0.85, `${Math.round(m.primary?.w)}/${Math.round(m.card.w)}`);
        if (m.secondary) {
          check(`${tag}: enlace secundario centrado, separado del botón y con zona táctil ≥ 44 px`, Math.abs(m.secondary.cx - m.card.cx) < 2 && m.secondary.top - m.primary.bottom >= 2 && m.secondary.h >= 43.5, `gap=${Math.round(m.secondary.top - m.primary.bottom)} h=${Math.round(m.secondary.h)}`);
        }
        if (key === "video") check(`${tag}: «Vídeo · 5 segundos» como etiqueta sobre la vista previa`, m.caption?.text === "Vídeo · 5 segundos" && m.caption.bottom <= m.title.top);
        check(`${tag}: nada se sale de la tarjeta`, !m.overflow);
        if (SHOTS) await card.screenshot({ path: `${SHOTS}/tarjeta-${key}-${credits ? "con" : "sin"}-creditos-${w}.png` });
      }
      const noScroll = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
      check(`${w}px ${credits ? "con" : "sin"} créditos: sin desplazamiento horizontal`, noScroll);
      // Las acciones siguen llevando a donde llevaban (sin créditos: «Ver planes» y «Comprar créditos» van a /planes).
      if (!credits && w === 390 && cards.video) {
        const card = page.locator(`[data-mid="${cards.video.id}"] [data-testid="locked-card"]`);
        await card.getByTestId("offer-secondary").click();
        await page.waitForURL(/\/planes/, { timeout: 20000 });
        check("390px sin créditos: «Comprar créditos» abre Planes en la sección de créditos", /\/planes#creditos/.test(page.url()), page.url().replace(BASE, ""));
      }
      await ctx.close();
    }
  }
  await b.close();
  console.log(`\n${pass} PASS, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("FAIL excepción:", e.message); process.exit(1); });
