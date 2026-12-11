import { test } from "node:test";
import assert from "node:assert/strict";
import { refersToUserPhoto } from "../../src/lib/video-source.ts";
const yes = [
  "Haz un vídeo con mi foto", "anima la foto que te mandé", "haz que se mueva la foto que te he enviado",
  "un vídeo de la imagen que te acabo de mandar", "convierte mi selfie en vídeo", "anima la foto mía de la playa",
  "vídeo con la foto que yo te pasé", "haz un video de mis fotos", "usa la imagen que subí", "la foto que te adjunté, animala",
];
const no = [
  "Mándame un vídeo", "un vídeo a partir de tu última foto", "anima la foto que me mandaste", "la primera foto, en vídeo",
  "un vídeo de la foto de la playa", "haz un vídeo sonriendo", "tu foto en la cama, ahora en vídeo", "la foto que me enviaste ayer",
  "vídeo de la última imagen", "me encantó tu selfie, hazlo vídeo",
];
let bad = 0;
for (const t of yes) if (!refersToUserPhoto(t)) { bad++; console.log("MISSED:", t); }
for (const t of no) if (refersToUserPhoto(t)) { bad++; console.log("FALSE POSITIVE:", t); }
test("petición de vídeo a partir de una foto del usuario (20 casos)", () => assert.equal(bad, 0, `${bad} casos fallidos`));
