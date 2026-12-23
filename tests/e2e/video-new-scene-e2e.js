// E2E (SIMULADO) del vídeo de escena nueva (2026-12-21): si ninguna imagen encaja con la petición, el servidor genera
// una imagen de partida a partir del retrato (identidad), la comprueba (filtro, edad, identidad con un reintento) y
// anima esa imagen sin guardarla ni publicarla. Créditos: 5 por vídeo, reservados antes de la imagen, liberados ante
// cualquier fallo y cobrados solo al entregar el vídeo. App real + Supabase simulado + Venice simulado. Sin coste.
// Uso: node tests/e2e/video-new-scene-e2e.js <appLog> [app] [supabase-fake] [venice-fake]
const { request } = require("playwright");
const fs = require("fs");
const crypto = require("crypto");
const APPLOG = process.argv[2];
const BASE = process.argv[3] ?? "http://localhost:3100";
const SB = process.argv[4] ?? "http://127.0.0.1:3904";
const VEN = process.argv[5] ?? "http://127.0.0.1:3903/api/v1";
const get = async (base, path, body) => (await fetch(base + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined)).json();
const sb = (path, body) => get(SB, path, body);
const ven = (path) => get(VEN, path);
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
let pass = 0, fail = 0;
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };
const logs = (outcome) => fs.readFileSync(APPLOG, "utf8").split("\n").filter((l) => l.includes('"event":"media"') && l.includes('"kind":"video"') && l.includes(`"outcome":"${outcome}"`)).map((l) => JSON.parse(l.slice(l.indexOf("{"))));

async function login(api, email) {
  await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
  await api.post("/api/auth/otp", { data: { email, acceptTerms: true } });
  const code = (await sb("/__state")).codes[email];
  await api.post("/api/auth/verify", { data: { email, code, acceptTerms: true } });
  return (await sb("/__state")).users.find((u) => u.email === email).id;
}

(async () => {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: new URL(BASE).origin } });
  const uid = await login(api, `escena-${Date.now()}@test.local`);
  await fetch(VEN + "/__reset");

  // Pareja con una descripción con desnudez en el retrato: nunca debe arrastrarse a la imagen de una escena nueva.
  const character = { name: "Leyre", appearance: "Mujer morena de pelo largo ondulado, ojos verdes, pecas, tatuaje de una rosa en el hombro, sin ropa", age: 29, identity: "woman" };
  const gen = await (await api.post("/api/companion/portrait", { data: character })).json();
  const cj = await (await api.post("/api/companion", { data: { ...character, portrait: gen.image, token: gen.token, voiceId: gen.voice?.id } })).json();
  const partnerId = cj.partnerId;
  const portraitSha = sha(Buffer.from(gen.image.split(",")[1], "base64"));
  await sb(`/__credits?user=${uid}&n=200`);

  const billing = () => sb(`/__billing?user=${uid}`);
  const events = async () => (await sb(`/__events?user=${uid}`)).filter((e) => e.op === "video");
  const video = async (req, extra = {}) => {
    const before = await billing();
    const vs0 = await ven("/__state");
    const st0 = await sb("/__messages");
    // Rediseño (0030): sin cuota, la petición deja una tarjeta bloqueada (sin llamar a Venice); el toque con el precio
    // a la vista (offerId + expectedCredits) es lo que genera el vídeo.
    let r = await api.post("/api/chat/video", { data: { partnerId, request: req, fromChat: true, idempotencyKey: crypto.randomUUID(), ...extra } });
    let j = await r.json();
    const card = j.messages?.find((m) => m.status === "locked" && m.offer);
    if (card) { r = await api.post("/api/chat/video", { data: { partnerId, offerId: card.offer.id, expectedCredits: 5 } }); j = await r.json(); }
    const vs = await ven("/__state");
    const after = await billing();
    const newHolds = after.holds.slice(before.holds.length);
    return {
      status: r.status(), j, before, after, newHolds, vs,
      queued: vs.queue.length - vs0.queue.length,
      edits: vs.edits.slice(vs0.edits.length),
      ageChecks: vs.ageChecks - vs0.ageChecks,
      identity: vs.identity.slice(vs0.identity.length),
      plans: vs.plans.slice(vs0.plans.length),
      classifier: vs.classifier.slice(vs0.classifier.length),
      stored: { before: st0, after: await sb("/__messages") },
    };
  };
  const released = (v) => v.newHolds.length === 1 && v.newHolds[0].status === "released" && v.after.balance === v.before.balance && v.after.reserved === v.before.reserved;
  const nothingStored = (v) =>
    v.stored.after.media === v.stored.before.media && v.stored.after.provenance === v.stored.before.provenance &&
    !v.stored.after.messages.slice(v.stored.before.messages.length).some((m) => m.kind === "image");
  const deliver = async (v) => {
    const job = v.j.messages?.find((m) => m.kind === "video")?.job;
    return (await api.post("/api/chat/video/status", { data: { job } })).json();
  };

  console.log("== Escena nueva: imagen de partida generada ==");
  let v = await video("[[new_scene]] mándame un vídeo en la playa al atardecer con un vestido rojo");
  let q = logs("queued").at(-1);
  check("escena nueva: 200, un vídeo en cola, desde una imagen nueva (refSource generated, new_scene)",
    v.status === 200 && v.queued === 1 && q?.refSource === "generated" && q?.refReason === "new_scene" && q?.provenance === "generated" && q?.frameAttempts === 1 && q?.frameImages === 1,
    `${v.status} ${v.j.error ?? ""} ${q?.refSource} ${q?.refReason}`);
  const edit = v.edits[0] ?? "";
  check("la imagen de partida se genera UNA vez con el retrato como referencia, la escena pedida y la ropa de la escena (no la del retrato)",
    v.edits.length === 1 && /sunny beach at sunset, wearing a red summer dress/.test(edit) && /Clothing and state of dress come only from the new photo's scene, not from the reference image or the description above/.test(edit) && edit.includes(character.appearance),
    edit.slice(0, 160));
  check("control de edad de la imagen nueva (1) y control de identidad (1) con [retrato, imagen nueva]",
    v.ageChecks === 1 && v.identity.length === 1 && v.identity[0].images.length === 2 && v.identity[0].images[0] === portraitSha && v.identity[0].model === "qwen3-6-35b-a3b",
    `age=${v.ageChecks} id=${v.identity.length}`);
  const idSys = v.identity[0]?.system ?? "";
  check("el control de identidad tolera iluminación, peinado, ropa, pose y encuadre, y no confunde una cara que no se ve con otra persona",
    /lighting/.test(idSys) && /hairstyle/.test(idSys) && /clothing, nudity/.test(idSys) && /pose, expression/.test(idSys) && /framing, crop/.test(idSys) && /comparable: false/.test(idSys));
  check("la moderación revisa la petición y la imagen de partida nueva (antes de cobrar)",
    v.classifier.length === 1 && /sunny beach at sunset/.test(v.classifier[0]) && /walks slowly towards the camera/.test(v.classifier[0]));
  check("el vídeo anima la imagen nueva con el movimiento pedido (continuidad, sin cambio de ropa ni lugar)",
    /walks slowly towards the camera and smiles/i.test(v.vs.queue.at(-1)) && /no change of place or clothes/.test(v.vs.queue.at(-1)));
  check("la imagen intermedia NO se guarda ni se publica: ningún mensaje de foto, archivo ni procedencia nuevos; solo el mensaje del vídeo",
    nothingStored(v) && v.j.messages?.length === 1 && v.j.messages[0].kind === "video" && v.j.messages[0].status === "pending" && !v.j.messages[0].mediaUrl,
    JSON.stringify(v.j.messages?.map((m) => m.kind)));
  check("5 créditos reservados (no cobrados) mientras se genera", v.newHolds.length === 1 && v.newHolds[0].status === "reserved" && v.newHolds[0].credits === 5);
  let st = await deliver(v);
  let ev = (await events()).at(-1);
  // (Los créditos del registro de consumo salen de generation_holds, que el Supabase simulado no sirve: se comprueba la reserva.)
  check("al entregarse: cobro único de 5 créditos (reserva confirmada) y coste estimado = vídeo 0,28 + imagen 0,03 = 0,31 $",
    st.status === "completed" && (await billing()).holds.at(-1).status === "captured" && (await billing()).holds.at(-1).credits === 5 && ev?.outcome === "ok" && Math.abs(ev?.cost - 0.31) < 1e-9,
    `${st.status} cost=${ev?.cost}`);
  const planSys = v.plans[0]?.system ?? "";
  check("el planificador recibe la regla de imagen de partida (-1 = nueva), la de frame_scene y que otra ropa/lugar NO es motivo de no viable",
    /if none does, -1: a NEW starting image will be generated from the portrait/.test(planSys) && /frame_scene: only when reference_photo is -1/.test(planSys) && /A different outfit, place or framing is NOT a reason/.test(planSys) &&
    /any clothing or nudity mentioned in the character description only describes the profile portrait and never carries over/.test(planSys));

  console.log("\n== Control de identidad ==");
  await fetch(VEN + "/__identity?mode=different_once");
  v = await video("[[new_scene]] un vídeo en la playa");
  q = logs("queued").at(-1);
  st = await deliver(v);
  ev = (await events()).at(-1);
  check("otra persona en el 1.er intento -> UN reintento: 2 imágenes, 2 controles de edad y 2 de identidad; vídeo en cola desde la 2.ª",
    v.status === 200 && v.queued === 1 && v.edits.length === 2 && v.ageChecks === 2 && v.identity.length === 2 && q?.frameAttempts === 2 && logs("identity_mismatch").at(-1)?.retry === true,
    `${v.status} edits=${v.edits.length} id=${v.identity.length}`);
  check("…coste estimado con el reintento = 0,28 + 2 × 0,03 = 0,34 $; 5 créditos (sin cargo extra al usuario)", st.status === "completed" && Math.abs(ev?.cost - 0.34) < 1e-9 && (await billing()).holds.at(-1).credits === 5 && (await billing()).holds.at(-1).status === "captured", `cost=${ev?.cost}`);

  await fetch(VEN + "/__identity?mode=different");
  v = await video("[[new_scene]] un vídeo en la playa");
  ev = (await events()).at(-1);
  check("otra persona dos veces -> 422 (control de identidad), sin vídeo, reserva liberada y mensaje claro sin cobro",
    v.status === 422 && v.j.stage === "identity_check" && v.j.rule === "identity_mismatch" && v.queued === 0 && v.edits.length === 2 && released(v) && /No se han descontado créditos/.test(v.j.error) && nothingStored(v),
    `${v.status} ${v.j.stage} ${v.j.rule} ${v.j.error ?? ""}`);
  check("…el registro de consumo queda «failed» con el coste de las 2 imágenes (0,06 $)", ev?.outcome === "failed" && Math.abs(ev?.cost - 0.06) < 1e-9, `${ev?.outcome} ${ev?.cost}`);
  // Rediseño (0030): el fallo se muestra en la propia tarjeta (que permite reintentar), sin añadir avisos al chat.
  check("…el fallo vuelve a la tarjeta para reintentar (sin aviso aparte ni envío simulado)", !v.j.notice && /No se han descontado créditos/.test(v.j.error ?? "") && v.j.messages === undefined);

  for (const [mode, label] of [["unsure", "dudoso (cambio de aspecto que no sabe explicar)"], ["hidden", "cara no comparable (de espaldas, lejos)"], ["low", "«otra persona» con confianza baja"]]) {
    await fetch(VEN + `/__identity?mode=${mode}`);
    v = await video("[[new_scene]] un vídeo en la playa");
    check(`identidad ${label} -> no se confunde con otra persona: vídeo en cola sin reintento`, v.status === 200 && v.queued === 1 && v.edits.length === 1 && v.identity.length === 1, `${v.status} edits=${v.edits.length}`);
  }

  await fetch(VEN + "/__identity?mode=down");
  v = await video("[[new_scene]] un vídeo en la playa");
  check("control de identidad caído -> 503 (fail-closed), sin vídeo y reserva liberada", v.status === 503 && v.queued === 0 && v.identity.length === 1 && released(v), `${v.status} ${v.j.error ?? ""}`);
  await fetch(VEN + "/__identity?mode=same");

  console.log("\n== Fallos de la imagen de partida ==");
  v = await video("[[new_scene]] [[blur]] un vídeo en la playa");
  check("imagen de partida difuminada por el proveedor -> 422 filtro, sin reintento, sin control de identidad, reserva liberada",
    v.status === 422 && v.j.stage === "provider_filter" && v.edits.length === 1 && v.identity.length === 0 && v.queued === 0 && released(v) && !v.j.alternative,
    `${v.status} ${v.j.stage}`);
  v = await video("[[new_scene]] [[provider_reject]] un vídeo en la playa");
  check("imagen de partida rechazada por el proveedor -> 422 filtro, reserva liberada", v.status === 422 && v.j.stage === "provider_filter" && v.queued === 0 && released(v), `${v.status} ${v.j.stage}`);
  await fetch(VEN + "/__agecheck?verdict=minor");
  v = await video("[[new_scene]] un vídeo en la playa");
  check("imagen de partida con posible menor -> 422 control de edad, sin control de identidad ni vídeo, reserva liberada",
    v.status === 422 && v.j.stage === "age_check" && v.identity.length === 0 && v.queued === 0 && released(v), `${v.status} ${v.j.stage}`);
  await fetch(VEN + "/__agecheck?verdict=down");
  v = await video("[[new_scene]] un vídeo en la playa");
  check("control de edad caído -> 503, sin vídeo, reserva liberada", v.status === 503 && v.queued === 0 && released(v), `${v.status}`);
  await fetch(VEN + "/__agecheck?verdict=adult");
  v = await video("[[new_scene]] [[queue_fail]] un vídeo en la playa");
  ev = (await events()).at(-1);
  check("fallo al encolar el vídeo tras generar la imagen -> sin vídeo, reserva liberada, coste de la imagen registrado (0,03 $)",
    v.status >= 500 && v.queued === 1 && released(v) && ev?.outcome === "failed" && Math.abs(ev?.cost - 0.03) < 1e-9, `${v.status} ${ev?.cost}`);
  v = await video("[[new_scene]] [[video_reject]] un vídeo en la playa");
  st = await deliver(v);
  check("el proveedor de vídeo rechaza el vídeo después -> fallido y reserva liberada (sin cobro)", v.status === 200 && st.status === "failed" && (await billing()).holds.at(-1).status === "released", `${st.status}`);
  v = await video("[[new_scene_empty]] un vídeo en la playa");
  check("plan inválido (imagen nueva sin descripción) con petición concreta -> 503 reintentar, reserva liberada, sin cobro, imagen ni vídeo",
    v.status === 503 && v.j.rule === "plan_failed" && v.newHolds.every((h) => h.status === "released") && v.after.balance === v.before.balance && v.after.reserved === v.before.reserved && v.edits.length === 0 && v.queued === 0, `${v.status} ${v.j.rule}`);
  await sb(`/__credits?user=${uid}&n=-${(await billing()).balance}`);
  v = await video("[[new_scene]] un vídeo en la playa");
  check("sin créditos -> 402 antes de generar ninguna imagen (nada gastado)", v.status === 402 && v.edits.length === 0 && v.queued === 0 && v.identity.length === 0, `${v.status} edits=${v.edits.length}`);
  await sb(`/__credits?user=${uid}&n=200`);

  console.log("\n== Reutilización de imágenes existentes ==");
  v = await video("[[portrait_scene]] un beso a la cámara");
  q = logs("queued").at(-1);
  check("el retrato ya encaja -> se anima el retrato (sin imagen nueva ni control de identidad)", v.status === 200 && v.edits.length === 0 && v.identity.length === 0 && q?.refSource === "portrait" && v.vs.queueShas.at(-1) === portraitSha, `${v.status} ${q?.refSource}`);
  let phj = await (await api.post("/api/chat/photo", { data: { partnerId, request: "una foto en el sofá", fromChat: false, idempotencyKey: crypto.randomUUID() } })).json();
  const phCard = phj.messages?.find((m) => m.status === "locked" && m.offer);
  if (phCard) phj = await (await api.post("/api/chat/photo", { data: { partnerId, offerId: phCard.offer.id, expectedCredits: 1 } })).json();
  const phMsg = phj.messages?.find((m) => m.kind === "image" && m.status === "ready");
  v = await video("");
  q = logs("queued").at(-1);
  check("sin escena concreta («mándame un vídeo») -> se reutiliza la última foto, sin imagen nueva", v.status === 200 && v.edits.length === 0 && v.identity.length === 0 && q?.refSource === "chat_photo" && q?.refMessageId === phMsg?.id, `${v.status} ${q?.refSource}`);
  v = await video("[[new_scene]] haz un vídeo de la primera foto");
  q = logs("queued").at(-1);
  check("foto mencionada por posición -> manda sobre la escena nueva del plan (sin imagen nueva)", v.status === 200 && v.edits.length === 0 && q?.refReason === "explicit_ordinal", `${v.status} ${q?.refReason}`);
  v = await video("un vídeo yendo de la playa a casa y luego a la cama [[plan_infeasible]]");
  check("varias escenas en 5 s -> no viable: se explica sin cobrar (reserva liberada) ni generar", v.status === 422 && /5 segundos/.test(v.j.error) && v.newHolds.every((h) => h.status === "released") && v.after.balance === v.before.balance && v.after.reserved === v.before.reserved && v.edits.length === 0 && v.queued === 0, `${v.status} ${v.j.error ?? ""}`);

  await api.dispose();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
