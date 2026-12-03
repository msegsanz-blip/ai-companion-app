import { test } from "node:test";
import assert from "node:assert/strict";
import { wantsSpokenReply } from "../../src/lib/voice/intent.ts";
const yes = ["Mándame un audio", "¿me mandas un audio?", "Envíame una nota de voz, porfa", "quiero oír tu voz", "Respóndeme con un audio", "dímelo en voz alta", "¿Un audio?", "audio por favor", "Grábame un mensaje de voz diciéndome buenas noches", "puedes contestarme hablando?", "me encantaría escucharte, mándame un audio cariño", "Cuéntamelo en un audio"];
const no = ["Hola, ¿qué tal?", "el audio de la peli era malo", "ayer escuché un audiolibro", "no me mandes audios, prefiero leer", "Mándame una foto", "quiero un vídeo tuyo", "hablando de todo un poco, ¿qué cenaste?", "tengo que grabar un audio para el trabajo", "me gusta tu voz cuando escribes así"];
let ok = true; let bad = 0;
for (const t of yes) if (!wantsSpokenReply(t)) { ok = false; bad++; console.log("MISSED:", t); }
for (const t of no) if (wantsSpokenReply(t)) { ok = false; bad++; console.log("FALSE POSITIVE:", t); }
test('petición expresa de audio (21 casos)', () => assert.equal(bad, 0, `${bad} casos fallidos`));
