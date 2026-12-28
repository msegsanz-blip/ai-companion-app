import { test } from "node:test";
import assert from "node:assert/strict";
import { wantsSpokenReply } from "../../src/lib/voice/intent.ts";
const yes = ["Mándame un audio", "¿me mandas un audio?", "Envíame una nota de voz, porfa", "quiero oír tu voz", "Respóndeme con un audio", "dímelo en voz alta", "¿Un audio?", "audio por favor", "Grábame un mensaje de voz diciéndome buenas noches", "puedes contestarme hablando?", "me encantaría escucharte, mándame un audio cariño", "Cuéntamelo en un audio"];
const no = ["Hola, ¿qué tal?", "el audio de la peli era malo", "ayer escuché un audiolibro", "no me mandes audios, prefiero leer", "Mándame una foto", "quiero un vídeo tuyo", "hablando de todo un poco, ¿qué cenaste?", "tengo que grabar un audio para el trabajo", "me gusta tu voz cuando escribes así"];
let ok = true; let bad = 0;
for (const t of yes) if (!wantsSpokenReply(t)) { ok = false; bad++; console.log("MISSED:", t); }
for (const t of no) if (wantsSpokenReply(t)) { ok = false; bad++; console.log("FALSE POSITIVE:", t); }
test('petición expresa de audio (21 casos)', () => assert.equal(bad, 0, `${bad} casos fallidos`));

// Acceso rápido «Pedir audio»: su texto es una petición expresa de audio (el servidor responde con voz) y no parece una
// petición de foto o vídeo (no pasa por el detector multimedia sin contexto previo).
import { voiceRequestText } from "../../src/lib/voice/intent.ts";
import { readFileSync } from "node:fs";
const MEDIA_HINT = new RegExp(/const MEDIA_HINT =\s*\/(.+)\/i;/.exec(readFileSync(new URL("../../src/lib/media-intent.ts", import.meta.url), "utf8"))![1], "i");
test("«Pedir audio»: pide voz, sin detalle y con detalle, y no se confunde con foto/vídeo", () => {
  assert.equal(voiceRequestText(""), "🎙️ ¿Me grabas un audio?");
  assert.equal(voiceRequestText("  cuéntame tu día "), "🎙️ ¿Me grabas un audio? cuéntame tu día");
  for (const d of ["", "cuéntame qué has hecho hoy", "dime buenas noches", "algo bonito para empezar el día"]) {
    const t = voiceRequestText(d);
    assert.equal(wantsSpokenReply(t), true, t);
    assert.equal(wantsSpokenReply(t.normalize("NFD")), true, `NFD ${t}`);
    assert.equal(MEDIA_HINT.test(t), false, t);
  }
});
