// E2E (S-2): con la configuración incompleta o en Vercel sin Supabase, la app NO se abre en modo local (sin cuentas,
// cuotas ni cobros): páginas y APIs privadas → 503 y ninguna llamada al proveedor de IA. Las páginas públicas siguen.
// Se ejecuta contra una app arrancada en ese estado (ver el runner). Venice simulado: sin coste.
// Uso: node tests/e2e/misconfig-e2e.mjs <etiqueta> [app] [venice-fake]
const LABEL = process.argv[2] ?? "misconfigured";
const BASE = process.argv[3] ?? "http://localhost:3100";
const VEN = process.argv[4] ?? "http://127.0.0.1:3903/api/v1";
const ORIGIN = new URL(BASE).origin;
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} [${LABEL}] ${label}${detail ? `  [${detail}]` : ""}`); };
const venCalls = async () => { const s = await (await fetch(`${VEN}/__state`)).json(); return s.chat.length + s.classifier.length + s.composer.length + s.plans.length + s.edits.length + s.generates.length + s.queue.length + s.speech.length + s.transcriptions + s.ageChecks; };

const v0 = await venCalls();
const age = await fetch(`${BASE}/api/verificar-edad`, { method: "POST", headers: { Origin: ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify({ birthdate: "1990-05-01", acceptTerms: true, acceptRules: true }) });
const cookie = (age.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
check("verificación de edad (pública) sigue respondiendo", age.status === 200, String(age.status));
for (const p of ["/", "/legal/terminos"]) {
  const r = await fetch(BASE + p);
  check(`página pública ${p}: 200`, r.status === 200, String(r.status));
}
for (const p of ["/crear", "/chat", "/parejas", "/planes", "/cuenta"]) {
  const r = await fetch(BASE + p, { headers: { Cookie: cookie }, redirect: "manual" });
  check(`página privada ${p}: 503 (nunca modo local)`, r.status === 503, String(r.status));
}
const calls = [
  ["/api/companion/portrait", { name: "Ana", appearance: "Mujer de pelo largo y castaño", age: 30, identity: "woman" }],
  ["/api/chat", { message: { id: crypto.randomUUID(), content: "hola" }, character: { name: "Ana", appearance: "Mujer de pelo largo y castaño", age: 30, identity: "woman" } }],
  ["/api/chat/photo", { request: "una foto" }], ["/api/chat/video", { request: "sonríe" }],
];
for (const [p, body] of calls) {
  const r = await fetch(BASE + p, { method: "POST", headers: { Origin: ORIGIN, "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  check(`API ${p}: 503 unavailable`, r.status === 503 && j.code === "unavailable", `${r.status} ${j.code ?? ""}`);
}
const st = await fetch(`${BASE}/api/companion`, { headers: { Cookie: cookie } });
check("GET /api/companion: 503 (no anuncia modo local)", st.status === 503, String(st.status));
check("ninguna llamada al proveedor de IA", (await venCalls()) === v0);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
