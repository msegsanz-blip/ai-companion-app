// Comprueba los modelos de Venice que usa Kascai contra el catálogo PÚBLICO de Venice (GET /models?type=all, sin clave
// y sin coste). Falla (código 1) si un modelo configurado ya no existe, está fuera de servicio, le falta una voz del
// catálogo de Kascai o no admite el formato de audio que se le pide; avisa si tiene una retirada programada.
// Venice avisa al menos 7 días antes de retirar un modelo (https://docs.venice.ai/overview/deprecations).
// Uso: npm run check:venice   (respeta VENICE_*_MODEL si están definidas, como la app)
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_MODELS, XAI_TTS_MODEL, checkModels, resolveModel } from "../src/lib/venice/models.ts";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const BASE = process.env.VENICE_PUBLIC_BASE_URL ?? "https://api.venice.ai/api/v1";
const ENV = { chat: "VENICE_CHAT_MODEL", moderation: "VENICE_MODERATION_MODEL", image: "VENICE_IMAGE_MODEL", imageEdit: "VENICE_IMAGE_EDIT_MODEL", tts: "VENICE_TTS_MODEL", asr: "VENICE_ASR_MODEL", video: "VENICE_VIDEO_MODEL" };

const configured = {};
for (const [role, fallback] of Object.entries(DEFAULT_MODELS)) {
  const raw = process.env[ENV[role]]?.trim() || fallback;
  const { model, retiredFrom } = resolveModel(raw);
  if (retiredFrom) console.log(`AVISO ${role}: ${ENV[role]}=${retiredFrom} está retirado; la app usa ${model}`);
  configured[role] = model;
}
// Los dos proveedores de voz se comprueban siempre (el activo y el de vuelta atrás).
configured.ttsXai = process.env.VENICE_TTS_XAI_MODEL?.trim() || XAI_TTS_MODEL;
const catalogTs = fs.readFileSync(path.join(root, "src/lib/voice/catalog.ts"), "utf8");
const voices = [...new Set([...catalogTs.matchAll(/gemini: "([A-Za-z]+)"/g)].map((m) => m[1]))];
const xaiVoices = [...new Set([...catalogTs.matchAll(/xai: "([a-z]+)"/g)].map((m) => m[1]))];

const res = await fetch(`${BASE}/models?type=all`, { headers: { Accept: "application/json" } });
if (!res.ok) {
  console.error(`No se pudo leer el catálogo de Venice (${res.status}).`);
  process.exit(2);
}
const { data } = await res.json();
const results = checkModels(data, configured, { voices, voicesFor: { ttsXai: xaiVoices } });
for (const r of results) console.log(`${r.level.toUpperCase().padEnd(5)} ${r.role.padEnd(10)} ${r.model}: ${r.message}`);
const errors = results.filter((r) => r.level === "error");
const warns = results.filter((r) => r.level === "warn");
console.log(errors.length ? `\n${errors.length} problema(s): revisa src/lib/venice/models.ts` : `\nNingún modelo configurado ha dejado de funcionar${warns.length ? `; ${warns.length} aviso(s) que revisar` : ""}.`);
process.exit(errors.length ? 1 : 0);
