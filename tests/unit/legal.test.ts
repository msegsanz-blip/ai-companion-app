import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { COMPANY } from "../../src/lib/legal/company.ts";
import { PURCHASE_CONSENT, PURCHASE_DOCUMENT } from "../../src/lib/legal/consent.ts";
import { documentText, legalDocument } from "../../src/lib/legal/documents.ts";
import { LEGAL_DOC_KEYS, LEGAL_TITLES } from "../../src/lib/legal/types.ts";
import type { Offer } from "../../src/lib/kascai/offer.ts";

/** Catálogo real leído (solo lectura) de Supabase el 18-12-2026: plans, credit_packs, content_prices, app_settings. */
const REAL: Offer = {
  plans: [
    { id: "basic", name: "Basic", price_cents: 999, currency: "EUR", monthly_photos: 30, monthly_audio: 10, monthly_videos: 1, monthly_chat_seconds: 72000, max_partners: 2 },
    { id: "premium", name: "Premium", price_cents: 1999, currency: "EUR", monthly_photos: 60, monthly_audio: 30, monthly_videos: 5, monthly_chat_seconds: 180000, max_partners: 3 },
  ],
  packs: [
    { id: "pack_10", price_cents: 1000, currency: "EUR", credits: 50 },
    { id: "pack_20", price_cents: 2000, currency: "EUR", credits: 110 },
    { id: "pack_50", price_cents: 5000, currency: "EUR", credits: 300 },
  ],
  prices: [
    { kind: "audio", credits: 1 },
    { kind: "chat_hour", credits: 2 },
    { kind: "photo", credits: 1 },
    { kind: "video_5s", credits: 5 },
  ],
  trial: { chatSeconds: 1800, freePhotos: 1, previewPhotos: 3, partners: 1 },
};

const all = () => LEGAL_DOC_KEYS.map((k) => ({ key: k, doc: legalDocument(k, REAL) }));

test("los seis documentos existen, con título, resumen y apartados con anclas únicas", () => {
  assert.equal(LEGAL_DOC_KEYS.length, 6);
  for (const { key, doc } of all()) {
    assert.equal(doc.title, LEGAL_TITLES[key]);
    assert.ok(doc.summary.length > 40 && doc.sections.length >= 3, key);
    const ids = doc.sections.map((s) => s.id);
    assert.equal(new Set(ids).size, ids.length, `${key}: anclas repetidas`);
  }
});

test("ninguna referencia a Rolkyn ni a datos antiguos de Rolkyn", () => {
  for (const { key, doc } of all()) {
    const t = documentText(doc);
    for (const bad of [/rolkyn/i, /608960/, /Excellence/, /amistad, pareja, guía/i, /mensajes espontáneos/i, /App Store|Google Play/i, /DMCA/, /plazo máximo de 30 días/]) {
      assert.ok(!bad.test(t), `${key}: contiene ${bad}`);
    }
  }
});

test("datos corporativos: solo los confirmados; sin datos registrales ni campos pendientes en las páginas públicas", () => {
  assert.equal(COMPANY.legalName, "GAMINGDO, S.L.");
  assert.equal(COMPANY.nif, "B16937187");
  assert.equal(COMPANY.postalCode, "08960");
  const t = documentText(legalDocument("aviso-legal", null));
  assert.ok(t.includes("B16937187") && t.includes("Calle Rosa Leveroni 10, Planta Baja, 08960 Sant Just Desvern"));
  assert.ok(!/Registro Mercantil|Datos registrales|tomo|folio|hoja registral|inscripción/i.test(t), "sin datos de inscripción registral");
  assert.ok(!t.includes("608960"), "sin la errata de Rolkyn");
  for (const key of LEGAL_DOC_KEYS) {
    for (const offer of [REAL, null]) {
      const d = documentText(legalDocument(key, offer));
      assert.ok(!/\[\[|por confirmar|\bnull\b|\bundefined\b/i.test(d) && !/\bTODO\b|XXX/.test(d), `${key}: texto provisional o campo vacío`);
      assert.ok(!/\bpendiente[s]?:/i.test(d), `${key}: referencia a datos pendientes`);
    }
  }
});

test("contratación refleja el catálogo real (precios, prestaciones, prueba, créditos y tarifas)", () => {
  const t = documentText(legalDocument("contratacion", REAL)).replace(/\u00a0/g, " ");
  for (const s of [
    "9,99 € al mes",
    "19,99 € al mes",
    "Hasta 2 parejas activas · 20 horas de conversación al mes · 30 fotos al mes · 10 notas de voz al mes · 1 vídeo de 5 s al mes",
    "Hasta 3 parejas activas · 50 horas de conversación al mes · 60 fotos al mes · 30 notas de voz al mes · 5 vídeos de 5 s al mes",
    "30 minutos de conversación",
    "Tu primera foto, gratis",
    "50 créditos",
    "110 créditos",
    "300 créditos",
    "10 €",
    "20 €",
    "50 €",
    "1 hora más de conversación",
    "5 créditos",
    "no se acumula",
    "14 días naturales",
    "pierdes el derecho de desistimiento",
    "no caducan",
  ]) {
    assert.ok(t.includes(s), `falta: ${s}`);
  }
  assert.ok(!t.includes("Más tiempo, fotos"), "la prueba no repite la línea comercial de créditos");
});

test("sin catálogo, contratación remite a /planes en lugar de inventar precios", () => {
  const t = documentText(legalDocument("contratacion", null));
  assert.ok(t.includes("[Planes](/planes)") && !/\d+,\d{2} €/.test(t));
});

test("privacidad: aviso de IA, datos sensibles, proveedores reales y sin promesas no verificables", () => {
  const t = documentText(legalDocument("privacidad", null));
  for (const s of ["Supabase", "Venice AI", "Vercel", "Stripe", "Resend", "Google", "Fráncfort", "Estados Unidos", "art. 9.2.a", "no se guarda", "Agencia Española de Protección de Datos"]) {
    assert.ok(t.includes(s), `falta: ${s}`);
  }
  assert.ok(t.includes("**no ofrece cifrado de extremo a extremo**"));
  assert.ok(t.includes("Kascai no puede verificarlas técnicamente"));
  assert.ok(!/nunca se utilizan para entrenar|se eliminan inmediatamente|cifrado de extremo a extremo de/i.test(t));
});

test("cookies: el inventario coincide con las cookies y claves que usa el código", () => {
  const t = documentText(legalDocument("cookies", null));
  const src = (p: string) => readFileSync(new URL(`../../src/${p}`, import.meta.url), "utf8");
  for (const [name, file] of [
    ["age_verified", "lib/age/token.ts"],
    ["age_blocked", "app/api/verificar-edad/route.ts"],
    ["kascai_terms", "lib/auth/post-login.ts"],
    ["kascai.partner", "lib/client/api.ts"],
    ["kascai.voiceHint", "lib/kascai/feature-offer.ts"],
    ["kascai.mediaDraft", "lib/kascai/feature-offer.ts"],
  ]) {
    assert.ok(src(file).includes(name), `${name} ya no está en ${file}`);
    assert.ok(t.includes(name), `${name} no está en la política de cookies`);
  }
  assert.ok(!/analítica.*(usamos|utilizamos) /i.test(t.replace("No usamos cookies de analítica", "")));
});

test("consentimiento de compra: menciona desistimiento y se registra con documentos admitidos por 0007", () => {
  assert.ok(PURCHASE_CONSENT.plan.includes("14 días") && PURCHASE_CONSENT.pack.includes("pierdo el derecho de desistimiento"));
  const migration = readFileSync(new URL("../../supabase/migrations/0007_accounts.sql", import.meta.url), "utf8");
  for (const d of Object.values(PURCHASE_DOCUMENT)) assert.ok(migration.includes(`'${d}'`), d);
});

test("los enlaces internos de los documentos apuntan a páginas existentes", () => {
  const known = new Set(["/", "/planes", ...LEGAL_DOC_KEYS.map((k) => `/legal/${k}`)]);
  for (const { key, doc } of all()) {
    for (const m of documentText(doc).matchAll(/\]\((\/[^)#]*)(#[^)]+)?\)/g)) {
      assert.ok(known.has(m[1]), `${key}: enlace roto ${m[1]}`);
      if (m[2]) {
        const target = legalDocument(m[1].replace("/legal/", "") as (typeof LEGAL_DOC_KEYS)[number], REAL);
        assert.ok(target.sections.some((s) => `#${s.id}` === m[2]), `${key}: ancla rota ${m[1]}${m[2]}`);
      }
    }
  }
});
