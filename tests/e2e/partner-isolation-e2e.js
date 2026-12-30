// E2E (SIMULADO) de aislamiento en /api/companion (incluida la lectura anticipada de la conversación pedida):
// otro usuario no obtiene nada de una pareja ajena; un id no válido no devuelve nada; una pareja propia no activa no
// devuelve su conversación; dos parejas de la misma cuenta no mezclan mensajes. Supabase y Venice simulados, sin coste.
// La garantía real en Supabase son las políticas RLS por auth.uid() (supabase/migrations); esto comprueba la API.
// Uso: PORTRAIT=<webp> node tests/e2e/partner-isolation-e2e.js
const { request } = require("playwright");
const fs = require("fs");
const BASE = "http://localhost:3100", SB = "http://127.0.0.1:3904";
const PORTRAIT = fs.readFileSync(process.env.PORTRAIT).toString("base64");
const sb = async (p, b) => (await fetch(SB + p, b ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) } : {})).json();
let pass = 0, fail = 0; const check = (l, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${l}${d ? `  [${d}]` : ""}`); };
async function user(tag, names, active = true) {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE, "x-forwarded-for": "10.55.0." + (1 + Math.floor(Math.random() * 200)) } });
  const email = `iso-${tag.toLowerCase()}-${Date.now()}@test.local`;
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  const o = await api.post("/api/auth/otp", { data: { email, acceptTerms: true } }); if (!o.ok()) console.log("otp", o.status(), await o.text());
  await api.post("/api/auth/verify", { data: { email, code: (await sb("/__state")).codes[email], acceptTerms: true } });
  const uid = (await sb("/__state")).users.find((u) => u.email === email).id;
  await sb(`/__plan?user=${uid}&id=basic`);
  const ids = {};
  for (const n of names) ids[n] = (await sb(`/__seed?user=${uid}`, { user: uid, name: n, portrait: PORTRAIT, active })).character;
  for (const n of names) if (active) await api.post("/api/chat", { data: { partnerId: ids[n], message: { id: crypto.randomUUID(), content: `SECRETO-${tag}-${n}` } } });
  return { api, uid, ids };
}
(async () => {
  const A = await user("A", ["Ana"]);
  const B = await user("B", ["Bea"]);
  const r = await B.api.get(`/api/companion?partner=${A.ids.Ana}&tz=UTC`);
  const body = await r.text();
  check("B pide la pareja de A: rechazado", r.status() === 404 || r.status() === 403, `${r.status()}`);
  check("B pide la pareja de A: sin nombre, mensajes ni ids de A", !body.includes("Ana") && !body.includes("SECRETO-A") && !body.includes(A.ids.Ana.slice(0, 8)) && !body.includes(A.uid.slice(0, 8)));
  const own = await B.api.get(`/api/companion?partner=${B.ids.Bea}&tz=UTC`);
  const ob = await own.text();
  check("B pide su pareja: 200 con sus mensajes", own.ok() && ob.includes("SECRETO-B-Bea"), `${own.status()}`);
  check("B pide su pareja: nada de A", !ob.includes("SECRETO-A") && !ob.includes("Ana"));
  const bad = await B.api.get(`/api/companion?partner=no-es-uuid&tz=UTC`);
  check("id no válido: no devuelve datos de otra pareja", !(await bad.text()).includes("SECRETO-A"), `${bad.status()}`);
  // Pareja propia NO activa (conservada): la carga anticipada se descarta, no se devuelve su conversación.
  const C = await user("C", ["Cris"]);
  const extra = (await sb(`/__seed?user=${C.uid}`, { user: C.uid, name: "Dora", portrait: PORTRAIT })).character;
  await C.api.post("/api/chat", { data: { partnerId: extra, message: { id: crypto.randomUUID(), content: "SECRETO-C-Dora" } } });
  await sb(`/__partnerlimit?user=${C.uid}&limit=1`);
  const list = await (await C.api.get("/api/partners")).json();
  const inactive = (list.partners ?? []).find((p) => !p.active);
  console.log("estado:", (list.partners ?? []).map((p) => `${p.name}:${p.active ? "activa" : p.status}`).join(", "));
  const rc = await C.api.get(`/api/companion?partner=${inactive.id}&tz=UTC`);
  const tc = await rc.text(); const jc = JSON.parse(tc || "{}");
  check(`pareja propia no activa (${inactive.name}): sin conversación ni mensajes`, !jc.state && !tc.includes(`SECRETO-C-${inactive.name}`), `${rc.status()} blocked=${Boolean(jc.blocked)}`);
  // Mensajes de otra conversación de la misma cuenta no se mezclan.
  const D = await user("D", ["Eva", "Fede"]);
  const re = await (await D.api.get(`/api/companion?partner=${D.ids.Eva}&tz=UTC`)).text();
  check("misma cuenta: la conversación de Eva no incluye mensajes de Fede", re.includes("SECRETO-D-Eva") && !re.includes("SECRETO-D-Fede"));
  console.log(`\n${pass} PASS, ${fail} FAIL`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("excepción", e.message); process.exit(1); });
