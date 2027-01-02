// Léxico del SIMULADOR (no de la app): lo usan el compositor simulado (escribe la escena en inglés, con sinónimos a
// propósito) y el verificador simulado (imita a un modelo competente: entiende esos sinónimos y traducciones). Sirve
// para probar la lógica del servidor (citas, cobertura, recomposición, corrección, límites); la comprensión semántica
// del modelo REAL solo se puede validar con llamadas reales.
import { contentWords, normalizeText } from "../../src/lib/media/scene-verifier.ts";

// es: cómo lo pide el usuario; scene: cómo lo escribe el compositor simulado; syn: lo que el verificador simulado acepta.
export const LEX = [
  // Lugares
  { es: /\bplaya\b/, cat: "place", scene: "on a sandy beach", syn: ["sandy beach", "beach", "shoreline", "sand"] },
  { es: /\bpiscina\b/, cat: "place", scene: "by a swimming pool", syn: ["swimming pool", "pool"] },
  { es: /\bembarcadero\b/, cat: "place", scene: "on a wooden pier", syn: ["pier", "jetty", "dock"] },
  { es: /\bcocina\b/, cat: "place", scene: "in a kitchen", syn: ["kitchen"] },
  { es: /\bgimnasio\b/, cat: "place", scene: "in a gym", syn: ["gym"] },
  { es: /\bbar\b/, cat: "place", scene: "at a bar", syn: ["bar"] },
  { es: /\binvernadero\b/, cat: "place", scene: "in a glass greenhouse", syn: ["greenhouse", "glasshouse"] },
  { es: /\bvivero\b/, cat: "place", scene: "in a garden centre", syn: ["garden centre", "garden center"] },
  { es: /\btaller\b/, cat: "place", scene: "in a studio workshop", syn: ["workshop", "studio"] },
  { es: /mercado de marrakech/, cat: "place", scene: "in a busy souk in Marrakesh", syn: ["souk in marrakesh", "market in marrakech"] },
  { es: /\bnieve\b/, cat: "place", scene: "in the snow", syn: ["snow", "snowy"] },
  { es: /tren nocturno/, cat: "place", scene: "on a night train", syn: ["night train", "overnight train"] },
  { es: /\blago\b/, cat: "place", scene: "on a calm lake", syn: ["lake"] },
  { es: /biblioteca antigua/, cat: "place", scene: "in an old library", syn: ["old library", "historic library"] },
  { es: /\bcoche\b/, cat: "place", scene: "in a car", syn: ["car"] },
  { es: /\bboda\b/, cat: "place", scene: "at a wedding", syn: ["wedding"] },
  { es: /\bsal[oó]n\b/, cat: "place", scene: "in an elegant ballroom", syn: ["ballroom", "living room", "lounge", "hall"] },
  { es: /terraza de un hotel en lisboa/, cat: "place", scene: "on a hotel rooftop terrace in Lisbon", syn: ["hotel rooftop terrace in lisbon", "hotel terrace in lisbon"] },
  // Momento del día
  { es: /\batardecer\b/, cat: "time", scene: "at sunset", syn: ["sunset", "dusk", "golden hour"] },
  { es: /\bamanecer\b/, cat: "time", scene: "at dawn", syn: ["dawn", "sunrise"] },
  // Ropa y colores
  { es: /vestido rojo/, cat: "clothing", scene: "wearing a red dress", syn: ["red dress", "red sundress", "crimson dress"] },
  { es: /\bdelantal\b/, cat: "clothing", scene: "wearing an apron", syn: ["apron"] },
  { es: /kimono turquesa/, cat: "clothing", scene: "wearing a teal kimono", syn: ["teal kimono", "turquoise kimono"] },
  { es: /peto vaquero/, cat: "clothing", scene: "wearing denim overalls", syn: ["denim overalls", "denim dungarees"] },
  { es: /caft[aá]n dorado/, cat: "clothing", scene: "wearing a gold kaftan", syn: ["gold kaftan", "golden kaftan", "golden caftan"] },
  { es: /abrigo amarillo mostaza/, cat: "clothing", scene: "wearing a mustard-yellow coat", syn: ["mustard yellow coat", "mustard coat"] },
  { es: /\bgafas\b/, cat: "clothing", scene: "wearing glasses", syn: ["glasses", "spectacles"] },
  { es: /chaqueta de tweed/, cat: "clothing", scene: "in a tweed blazer", syn: ["tweed blazer", "tweed jacket"] },
  { es: /vestido verde esmeralda/, cat: "clothing", scene: "wearing an emerald gown", syn: ["emerald gown", "emerald green dress", "emerald dress"] },
  { es: /jersey de cuello alto burdeos/, cat: "clothing", scene: "wearing a burgundy turtleneck", syn: ["burgundy turtleneck", "wine red turtleneck", "maroon roll neck"] },
  { es: /falda plisada lila/, cat: "clothing", scene: "wearing a lavender pleated skirt", syn: ["lavender pleated skirt", "lilac pleated skirt"] },
  // Acciones
  { es: /lleno de orqu[ií]deas/, cat: "object", scene: "full of orchids", syn: ["full of orchids", "orchids everywhere"] },
  { es: /haciendo cer[aá]mica/, cat: "activity", scene: "shaping clay pottery", syn: ["pottery", "ceramics", "clay"] },
  { es: /leyendo un libro/, cat: "activity", scene: "reading a book", syn: ["reading a book", "reading"] },
  { es: /(haciendo )?paddle surf/, cat: "activity", scene: "stand-up paddleboarding", syn: ["paddleboarding", "paddleboard", "paddle board"] },
  { es: /\bcantando\b/, cat: "activity", scene: "singing", syn: ["singing", "sings"] },
  { es: /tocando el piano/, cat: "activity", scene: "playing the piano", syn: ["playing the piano", "plays the piano"] },
  { es: /\bcocinando\b/, cat: "activity", scene: "cooking pasta", syn: ["cooking", "stirring"] },
  { es: /(tomando )?c[oó]cteles/, cat: "activity", scene: "holding a cocktail", syn: ["cocktail", "cocktails"] },
  { es: /desde otro [aá]ngulo/, cat: "framing", scene: "seen from a different angle", syn: ["different angle", "another angle"] },
  // Personas
  { es: /dos amigas/, cat: "people", scene: "with two adult female friends", syn: ["two adult female friends", "two female friends", "two friends"] },
  { es: /con una amiga/, cat: "people", scene: "with one adult female friend", syn: ["one adult female friend", "a female friend", "a friend"] },
];

const stripMarkers = (s) => s.replace(/\[\[[a-z_]+\]\]/g, " ");
const findWord = (text, word) => {
  const i = normalizeText(text).indexOf(normalizeText(word));
  return i < 0 ? null : word;
};

/** Elementos del léxico que pide la petición (con la cita exacta) y palabras descriptivas que no cubren. */
export function lexiconHits(request) {
  const low = stripMarkers(request).toLowerCase();
  const hits = [];
  for (const e of LEX) {
    const m = e.es.exec(low);
    if (m) hits.push({ entry: e, quote: stripMarkers(request).substr(m.index, m[0].length) });
  }
  const covered = new Set(hits.flatMap((h) => normalizeText(h.quote).trim().split(" ")));
  return { hits, leftover: contentWords(request).filter((w) => !covered.has(w)) };
}

const sceneHas = (scene, syn) => syn.find((s) => findWord(scene, s));

/**
 * Verificador SIMULADO. Marcadores en la petición: [[verifier_down]] (no responde), [[verifier_down_once]] (no responde
 * la primera vez), [[verifier_invent]] (inventa un requisito que el usuario no pidió), [[verifier_fake_evidence_once]]
 * (la primera vez da por conservado algo con una cita que no está en la escena), [[verifier_skip_always]] (se deja un
 * requisito sin listar).
 */
export function fakeVerify({ request, previousScene, scene }, state) {
  const { hits, leftover } = lexiconHits(request);
  const reqs = [];
  const requestedPlaces = hits.filter((h) => h.entry.cat === "place" || h.entry.cat === "time");
  for (const h of hits) {
    const kept = sceneHas(scene, h.entry.syn);
    let status = kept ? "kept" : "missing";
    let sceneQuote = kept ?? "";
    // Un lugar pedido junto a OTRO lugar en la escena («en la cocina… en un bar») también es una contradicción.
    const otherPlace = h.entry.cat === "place" ? LEX.filter((e) => e.cat === "place" && !requestedPlaces.some((r) => r.entry === e)).map((e) => sceneHas(scene, e.syn)).find(Boolean) : null;
    if (kept && otherPlace) { status = "contradicted"; sceneQuote = otherPlace; }
    if (!kept && (h.entry.cat === "place" || h.entry.cat === "time")) {
      // Otro lugar / momento del léxico en la escena (que no sea uno de los pedidos): contradicción.
      const other = LEX.filter((e) => e.cat === h.entry.cat && !requestedPlaces.some((r) => r.entry === e)).map((e) => sceneHas(scene, e.syn)).find(Boolean);
      if (other) { status = "contradicted"; sceneQuote = other; }
    }
    reqs.push({ source: "request", category: h.entry.cat, request_quote: h.quote, requirement: h.entry.scene, status, scene_quote: sceneQuote });
  }
  for (const w of leftover) {
    const kept = findWord(scene, w);
    reqs.push({ source: "request", category: "other", request_quote: w, requirement: w, status: kept ? "kept" : "missing", scene_quote: kept ?? "" });
  }
  if (previousScene) {
    const cats = new Set(hits.map((h) => h.entry.cat));
    for (const e of LEX) {
      if (cats.has(e.cat) || !["place", "time", "clothing", "people"].includes(e.cat)) continue;
      const inPrev = sceneHas(previousScene, e.syn);
      if (!inPrev) continue;
      const kept = sceneHas(scene, e.syn);
      reqs.push({ source: "previous_photo", category: e.cat, request_quote: inPrev, requirement: e.scene, status: kept ? "kept" : "missing", scene_quote: kept ?? "" });
    }
  }
  if (request.includes("[[verifier_invent]]")) reqs.push({ source: "request", category: "clothing", request_quote: "con sombrero de copa", requirement: "wearing a top hat", status: "missing", scene_quote: "" });
  if (request.includes("[[verifier_fake_evidence_once]]") && !state.fakeEvidenceUsed) {
    state.fakeEvidenceUsed = true;
    const k = reqs.find((r) => r.status === "kept");
    if (k) k.scene_quote = "golden tiara";
  }
  if (request.includes("[[verifier_skip_always]]")) reqs.shift();
  return reqs;
}

/** Escena del compositor SIMULADO a partir de la petición (léxico + palabras no reconocidas, literalmente). */
export function fakeSceneParts(request) {
  const { hits, leftover } = lexiconHits(request);
  return { elements: hits.map((h) => h.entry.scene), leftover };
}
