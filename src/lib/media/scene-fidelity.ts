/**
 * Fidelidad de la escena a la petición (prueba real 2027-01-02): para variar, el compositor cambió la playa por un
 * embarcadero. Antes de generar la foto, esta comprobación (reglas fijas, sin red ni coste) extrae los elementos que el
 * usuario pide EXPRESAMENTE (lugar, momento del día, ropa y colores, actividad, personas y su número) y verifica que la
 * escena compuesta los conserva y no los contradice. Lo que puede variar (pose, expresión, ángulo, encuadre,
 * orientación, detalles secundarios) no se comprueba.
 *
 * Limitaciones conocidas: es un vocabulario cerrado (lo que no reconoce, no se exige ni se bloquea) y comprueba el
 * TEXTO de la escena, no la imagen generada.
 */

export type FidelityCategory = "place" | "time" | "clothing" | "activity" | "people";

export interface RequiredElement {
  id: string;
  category: FidelityCategory;
  /** Texto en inglés que se usa para pedirlo al compositor y, si hace falta, para corregir la escena. */
  label: string;
  /** La escena lo cumple si coincide. */
  present: RegExp;
  /** La escena lo contradice si coincide. */
  conflicts?: RegExp;
  /** Fragmento de la petición (o de la escena anterior) que lo pidió: sirve para saber qué parte de la petición cubren las reglas. */
  requestText?: string;
}

export interface FidelityResult {
  ok: boolean;
  missing: RequiredElement[];
  /** Palabras de la escena que contradicen la petición (p. ej. «pier» cuando se pidió la playa). */
  conflicts: { element: RequiredElement; found: string }[];
}

/* ----------------------------------------------------------------------------------------------- Vocabulario */

interface Vocab {
  id: string;
  category: FidelityCategory;
  /** Cómo lo pide el usuario (español, y también inglés). */
  ask: RegExp;
  /** Cómo aparece en una escena (inglés). */
  scene: RegExp;
  label: string;
  /** Contradicciones propias (además de los demás lugares, para un lugar). */
  conflicts?: RegExp;
}

const PLACES: Vocab[] = [
  { id: "beach", category: "place", ask: /\bplaya\b|\bbeach\b|\borilla del mar\b/, scene: /\b(beach|seaside|shore|shoreline|seashore|sandy|sand|sand dunes?)\b/, label: "on a sandy beach" },
  { id: "pool", category: "place", ask: /\bpiscina\b|\b(swimming )?pool\b/, scene: /\b(pool|poolside)\b/, label: "by a swimming pool" },
  { id: "pier", category: "place", ask: /\bembarcadero\b|\bmuelle\b|\bpier\b/, scene: /\b(pier|dock|jetty|wharf)\b/, label: "on a wooden pier" },
  { id: "promenade", category: "place", ask: /\bpaseo mar[ií]timo\b|\bboardwalk\b/, scene: /\b(boardwalk|promenade)\b/, label: "on a seaside promenade" },
  { id: "terrace", category: "place", ask: /\bterraza\b|\bbalc[oó]n\b|\bazotea\b/, scene: /\b(terrace|balcony|rooftop|patio)\b/, label: "on a terrace" },
  { id: "kitchen", category: "place", ask: /\bcocina\b|\bkitchen\b/, scene: /\bkitchen\b/, label: "in a kitchen" },
  { id: "gym", category: "place", ask: /\bgimnasio\b|\bgym\b/, scene: /\b(gym|fitness (center|centre|studio))\b/, label: "in a gym" },
  { id: "bar", category: "place", ask: /\bbar\b|\bpub\b|\bdiscoteca\b/, scene: /\b(?<!(breakfast|snack|mini|beach) )(bar|pub|nightclub)\b/, label: "at a bar" },
  { id: "restaurant", category: "place", ask: /\brestaurante\b|\brestaurant\b/, scene: /\b(restaurant|bistro)\b/, label: "at a restaurant" },
  { id: "cafe", category: "place", ask: /\bcafeter[ií]a\b/, scene: /\b(caf[eé]|coffee shop)\b/, label: "at a café" },
  { id: "bedroom", category: "place", ask: /\bdormitorio\b|\bhabitaci[oó]n\b|\ben la cama\b|\bbedroom\b/, scene: /\b(bedroom|hotel room)\b/, label: "in a bedroom" },
  { id: "living", category: "place", ask: /\bsal[oó]n\b|\bsof[aá]\b|\bliving room\b/, scene: /\bliving room\b/, label: "in a living room" },
  { id: "office", category: "place", ask: /\boficina\b|\bdespacho\b|\boffice\b/, scene: /\boffice\b/, label: "in an office" },
  { id: "park", category: "place", ask: /\bparque\b|\bjard[ií]n\b|\bpark\b/, scene: /\b(park|garden)\b/, label: "in a park" },
  { id: "street", category: "place", ask: /\ben la calle\b|\bpor la ciudad\b|\bstreet\b/, scene: /\b(street|sidewalk|city square)\b/, label: "on a city street" },
  { id: "mountain", category: "place", ask: /\bmonta[ñn]a\b|\bbosque\b|\bmountain\b|\bforest\b/, scene: /\b(mountain|forest|woods|hiking trail)\b/, label: "in the mountains" },
];

const TIMES: Vocab[] = [
  { id: "sunset", category: "time", ask: /\batardecer\b|\bpuesta (de|del) sol\b|\bsunset\b/, scene: /\b(sunset|dusk|golden hour|setting sun|sundown)\b/, label: "at sunset", conflicts: /\b(sunrise|dawn|midday|noon|at night|night sky|morning)\b/ },
  { id: "sunrise", category: "time", ask: /\bamanecer\b|\bsunrise\b/, scene: /\b(sunrise|dawn|daybreak)\b/, label: "at sunrise", conflicts: /\b(sunset|dusk|at night|noon|midday)\b/ },
  { id: "night", category: "time", ask: /\bde noche\b|\bpor la noche\b|\besta noche\b|\bnocturn[ao]\b|\bat night\b/, scene: /\b(night|nighttime|moonlight|moonlit|after dark)\b/, label: "at night", conflicts: /\b(sunrise|midday|noon|daylight|morning)\b/ },
  { id: "morning", category: "time", ask: /\bpor la ma[ñn]ana\b|\bde ma[ñn]ana\b|\bin the morning\b/, scene: /\bmorning\b/, label: "in the morning", conflicts: /\b(sunset|dusk|at night)\b/ },
  { id: "midday", category: "time", ask: /\bmediod[ií]a\b|\ba pleno sol\b/, scene: /\b(midday|noon|bright daylight|midday sun)\b/, label: "at midday", conflicts: /\b(sunset|dusk|sunrise|at night)\b/ },
];

const GARMENTS: { id: string; ask: RegExp; scene: string; label: string }[] = [
  { id: "dress", ask: /\bvestidos?\b|\bdress\b/, scene: "dress|gown|sundress|minidress", label: "dress" },
  { id: "bikini", ask: /\bbikini\b/, scene: "bikini", label: "bikini" },
  { id: "swimsuit", ask: /\bba[ñn]ador\b|\btraje de ba[ñn]o\b|\bswimsuit\b/, scene: "swimsuit|bathing suit|one-piece", label: "swimsuit" },
  { id: "apron", ask: /\bdelantal\b|\bapron\b/, scene: "apron", label: "apron" },
  { id: "sportswear", ask: /\bropa (deportiva|de deporte|de gimnasio)\b|\bsportswear\b/, scene: "sportswear|activewear|athletic wear|workout clothes|gym clothes|leggings|sports bra", label: "sportswear" },
  { id: "tshirt", ask: /\bcamiseta\b/, scene: "t-shirt|tshirt|tee|tank top", label: "t-shirt" },
  { id: "shirt", ask: /\bcamisa\b|\bblusa\b/, scene: "shirt|blouse", label: "shirt" },
  { id: "skirt", ask: /\bfalda\b|\bskirt\b/, scene: "skirt", label: "skirt" },
  { id: "jeans", ask: /\bvaqueros\b|\btejanos\b|\bjeans\b/, scene: "jeans", label: "jeans" },
  { id: "trousers", ask: /\bpantal[oó]n(es)?\b/, scene: "trousers|pants|jeans|shorts", label: "trousers" },
  { id: "coat", ask: /\babrigo\b|\bcoat\b/, scene: "coat", label: "coat" },
  { id: "jacket", ask: /\bchaqueta\b|\bcazadora\b|\bjacket\b/, scene: "jacket", label: "jacket" },
  { id: "sweater", ask: /\bjersey\b|\bsu[eé]ter\b|\bsweater\b/, scene: "sweater|jumper|knit", label: "sweater" },
  { id: "pajamas", ask: /\bpijama\b/, scene: "pajamas|pyjamas", label: "pajamas" },
  { id: "suit", ask: /\btraje\b(?! de ba)/, scene: "suit", label: "suit" },
  { id: "hat", ask: /\bsombrero\b|\bgorra\b/, scene: "hat|cap", label: "hat" },
];

const COLORS: { id: string; ask: RegExp; scene: string }[] = [
  { id: "red", ask: /\broj[oa]s?\b|\bred\b/, scene: "red|crimson|scarlet" },
  { id: "blue", ask: /\bazul(es)?\b|\bblue\b/, scene: "blue|navy" },
  { id: "black", ask: /\bnegr[oa]s?\b|\bblack\b/, scene: "black" },
  { id: "white", ask: /\bblanc[oa]s?\b|\bwhite\b/, scene: "white" },
  { id: "green", ask: /\bverdes?\b|\bgreen\b/, scene: "green|emerald" },
  { id: "yellow", ask: /\bamarill[oa]s?\b|\byellow\b/, scene: "yellow" },
  { id: "pink", ask: /\brosas?\b|\brosad[oa]s?\b|\bpink\b/, scene: "pink" },
  { id: "purple", ask: /\bmorad[oa]s?\b|\blila\b|\bpurple\b/, scene: "purple|lilac|violet" },
  { id: "orange", ask: /\bnaranja\b/, scene: "orange" },
  { id: "grey", ask: /\bgris(es)?\b|\bgr[ae]y\b/, scene: "grey|gray" },
  { id: "beige", ask: /\bbeige\b/, scene: "beige|cream" },
];

const ACTIVITIES: Vocab[] = [
  { id: "cooking", category: "activity", ask: /\bcocinando\b|\bcocinar\b|\bcooking\b/, scene: /\b(cook|cooking|cooks|stirring|stirs|preparing|chopping)\b/, label: "cooking" },
  { id: "squats", category: "activity", ask: /\bsentadillas?\b|\bsquats?\b/, scene: /\bsquat(s|ting)?\b/, label: "doing squats" },
  { id: "reading", category: "activity", ask: /\bleyendo\b|\breading\b/, scene: /\b(reading|reads|book)\b/, label: "reading a book" },
  { id: "dancing", category: "activity", ask: /\bbailando\b|\bdancing\b/, scene: /\b(dancing|dances|dance)\b/, label: "dancing" },
  { id: "swimming", category: "activity", ask: /\bnadando\b|\bswimming\b/, scene: /\b(swimming|swims|swim)\b/, label: "swimming" },
  { id: "running", category: "activity", ask: /\bcorriendo\b|\brunning\b/, scene: /\b(running|runs|jogging|jogs)\b/, label: "running" },
  { id: "cocktails", category: "activity", ask: /\bc[oó]ctel(es)?\b|\bcocktails?\b/, scene: /\bcocktails?\b/, label: "holding a cocktail" },
  { id: "coffee", category: "activity", ask: /\btomando (un )?caf[eé]\b|\bun caf[eé]\b|\bcoffee\b/, scene: /\b(coffee|latte|cappuccino|espresso)\b/, label: "having a coffee" },
  { id: "wine", category: "activity", ask: /\bvino\b|\bwine\b/, scene: /\bwine\b/, label: "holding a glass of wine" },
  { id: "walking", category: "activity", ask: /\bpaseando\b|\bcaminando\b|\bwalking\b/, scene: /\b(walk|walks|walking|strolling|strolls)\b/, label: "walking" },
  { id: "yoga", category: "activity", ask: /\byoga\b/, scene: /\byoga\b/, label: "doing yoga" },
  { id: "sunbathing", category: "activity", ask: /\btomando el sol\b|\bsunbathing\b/, scene: /\b(sunbathing|sunbathes|lying|lounging|reclining)\b/, label: "sunbathing" },
];

const NUMBERS: Record<string, string> = { dos: "two", "2": "two", tres: "three", "3": "three", cuatro: "four", "4": "four", cinco: "five", "5": "five" };
const NUMBER_EN: Record<string, string> = { two: "2", three: "3", four: "4", five: "5" };
const PEOPLE_ES = "amigas|amigos|chicas|chicos|mujeres|hombres|personas|compa[ñn]eras|compa[ñn]eros";
const PEOPLE_EN = "friends|women|men|people|girls|guys|companions|girlfriends|colleagues|ladies";

/* --------------------------------------------------------------------------------------------- Utilidades */

const norm = (s: string) => ` ${s.toLowerCase().replace(/\s+/g, " ")} `;
const wordRe = (alts: string) => new RegExp(`\\b(${alts})\\b`);
/** Color pegado a la prenda, con hasta 3 palabras entre medias («flowing red summer dress», «red sundress»). */
const colorGarmentRe = (color: string, garment: string) => new RegExp(`\\b(${color})\\b(?:[\\s,-]+[a-z-]+){0,3}?[\\s-]+(${garment})\\b`);
/** Lo que va negado («sin vestido», «no en la playa») no se exige. */
const negated = (text: string, index: number) => /\b(sin|no|nada de|qu[ií]tate|without|not)\b(\s+\S+){0,2}\s*$/.test(text.slice(Math.max(0, index - 30), index));

function firstMatch(text: string, re: RegExp): RegExpExecArray | null {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
  let m: RegExpExecArray | null;
  while ((m = g.exec(text))) if (!negated(text, m.index)) return m;
  return null;
}

const vocabElement = (v: Vocab): RequiredElement => ({
  id: v.id,
  category: v.category,
  label: v.label,
  present: v.scene,
  conflicts: v.category === "place" ? otherPlaces(v.id) : v.conflicts,
});

/** Para un lugar pedido, cualquier OTRO lugar del vocabulario en la escena lo contradice. */
function otherPlaces(id: string): RegExp {
  return new RegExp(PLACES.filter((p) => p.id !== id).map((p) => p.scene.source).join("|"));
}

/* ------------------------------------------------------------------------------------------------ Extracción */

/** Elementos que la petición del usuario pide EXPRESAMENTE. */
export function requiredFromRequest(request: string): RequiredElement[] {
  const t = norm(request);
  const out: RequiredElement[] = [];
  for (const v of [...PLACES, ...TIMES, ...ACTIVITIES]) {
    const m = firstMatch(t, v.ask);
    if (m) out.push({ ...vocabElement(v), requestText: m[0] });
  }
  // Un lugar más concreto pedido expresamente manda sobre uno genérico («una piscina en la playa» pide ambos: se
  // exigen ambos y no se contradicen entre sí).
  const places = out.filter((e) => e.category === "place");
  if (places.length > 1) for (const p of places) p.conflicts = new RegExp(PLACES.filter((x) => !places.some((q) => q.id === x.id)).map((x) => x.scene.source).join("|"));
  for (const g of GARMENTS) {
    const m = firstMatch(t, g.ask);
    if (!m) continue;
    // Color justo después de la prenda («vestido rojo», «un vestido largo rojo») o antes en inglés («red dress»).
    const after = t.slice(m.index, m.index + m[0].length + 25);
    const color = COLORS.find((c) => firstMatch(after, c.ask));
    const colorText = color ? firstMatch(after, color.ask)?.[0] : undefined;
    out.push({
      requestText: [m[0], colorText].filter(Boolean).join(" "),
      id: color ? `${color.id}-${g.id}` : g.id,
      category: "clothing",
      label: color ? `wearing a ${color.scene.split("|")[0]} ${g.label}` : `wearing a ${g.label}`,
      present: color ? colorGarmentRe(color.scene, g.scene) : wordRe(g.scene),
    });
  }
  const people = firstMatch(t, new RegExp(`\\b(dos|tres|cuatro|cinco|[2-5])\\s+(?:\\S+\\s+)?(${PEOPLE_ES})\\b`));
  if (people) {
    const n = NUMBERS[people[1]];
    const female = /amigas|chicas|mujeres|compa[ñn]eras/.test(people[2]);
    out.push({ ...peopleElement(n, female), requestText: people[0] });
  } else if (firstMatch(t, /\b(con|y) (una amiga|un amigo|su amiga|su amigo|mi amiga|mi amigo)\b/)) {
    out.push({ id: "people-1", requestText: "una amiga un amigo", category: "people", label: "with one adult friend", present: /\b(a|one|her|his|their)\s+(?:\S+\s+){0,2}?(friend|woman|man|companion)\b/ });
  }
  return out;
}

function peopleElement(n: string, female: boolean): RequiredElement {
  const others = Object.keys(NUMBER_EN).filter((x) => x !== n).map((x) => `${x}|${NUMBER_EN[x]}`).join("|");
  return {
    id: `people-${n}`,
    category: "people",
    label: `with ${n} adult ${female ? "female " : ""}friends`,
    present: new RegExp(`\\b(${n}|${NUMBER_EN[n]})\\s+(?:\\S+\\s+){0,3}?(${PEOPLE_EN})\\b`),
    conflicts: new RegExp(`\\b((${others})\\s+(?:\\S+\\s+){0,3}?(${PEOPLE_EN})|group of|crowd of|several (${PEOPLE_EN}))\\b`),
  };
}

/** Elementos de una escena ya enviada (inglés), para las peticiones que la continúan («otra igual desde otro ángulo»). */
export function requiredFromScene(scene: string): RequiredElement[] {
  const t = norm(scene);
  const out: RequiredElement[] = [];
  const places = PLACES.filter((p) => p.scene.test(t));
  if (places.length === 1) out.push(vocabElement(places[0]));
  const times = TIMES.filter((v) => v.scene.test(t));
  if (times.length === 1) out.push(vocabElement(times[0]));
  for (const g of GARMENTS) {
    const color = COLORS.find((c) => colorGarmentRe(c.scene, g.scene).test(t));
    if (color) out.push({ id: `${color.id}-${g.id}`, category: "clothing", label: `wearing a ${color.scene.split("|")[0]} ${g.label}`, present: colorGarmentRe(color.scene, g.scene) });
  }
  const people = new RegExp(`\\b(two|three|four|five)\\s+(?:\\S+\\s+){0,3}?(${PEOPLE_EN})\\b`).exec(t);
  if (people) out.push(peopleElement(people[1], /female|women|girls|girlfriends|ladies/.test(people[0])));
  return out;
}

/** Petición que continúa la foto anterior («otra», «la misma», «desde otro ángulo», «más cerca»…). */
export function isFollowUp(request: string): boolean {
  return /\b(otra|otro|la misma|lo mismo|igual(es)?|rep[ií]te(la)?|de nuevo|otra vez|desde otro [aá]ngulo|otro [aá]ngulo|de lado|de perfil|de espaldas|cuerpo entero|m[aá]s cerca|m[aá]s lejos|primer plano|another|same|again)\b/i.test(request);
}

/**
 * Elementos obligatorios de esta foto: los de la petición y, si continúa la foto anterior, los de esa foto en las
 * categorías que la petición no cambia. Lo que el usuario cambia expresamente («ahora en la piscina», «con otro
 * vestido») sustituye a lo anterior.
 */
export function requiredElements(request: string, lastScene?: string): RequiredElement[] {
  const explicit = requiredFromRequest(request);
  if (!lastScene || !isFollowUp(request)) return explicit;
  const changes = new Set(explicit.map((e) => e.category));
  // «con otro vestido», «otra ropa», «en otro sitio»: cambian esa categoría aunque no digan cuál.
  if (/\botr[oa]s? (vestido|ropa|modelito|conjunto|outfit|bikini|falda|camiseta)\b/i.test(request)) changes.add("clothing");
  if (/\botro (sitio|lugar)\b|\ben otra parte\b/i.test(request)) changes.add("place");
  return [...explicit, ...requiredFromScene(lastScene).filter((e) => !changes.has(e.category))];
}

/* ------------------------------------------------------------------------------------------- Comprobación */

export function checkSceneFidelity(scene: string, required: RequiredElement[]): FidelityResult {
  const t = norm(scene);
  const missing: RequiredElement[] = [];
  const conflicts: FidelityResult["conflicts"] = [];
  for (const e of required) {
    if (!e.present.test(t)) missing.push(e);
    const c = e.conflicts ? firstMatch(t, e.conflicts) : null;
    // Un lugar pedido tampoco se contradice con otro lugar que también se pidió.
    if (c && !required.some((r) => r !== e && r.category === e.category && r.present.test(` ${c[0]} `))) conflicts.push({ element: e, found: c[0].trim() });
  }
  return { ok: missing.length === 0 && conflicts.length === 0, missing, conflicts };
}

/** Texto para el segundo intento del compositor: qué faltó o qué se contradijo, en concreto. */
export function fidelityFeedback(result: FidelityResult): string {
  const parts = [
    ...result.missing.map((e) => `it must be ${e.label}`),
    ...result.conflicts.map((c) => `"${c.found}" contradicts the request (${c.element.label})`),
  ];
  return parts.join("; ");
}

/**
 * Corrección sin modelo (último recurso, sin coste): quita las frases que contradicen la petición y antepone los
 * elementos obligatorios que falten. Devuelve null si no queda una escena que cumpla.
 */
export function correctScene(scene: string, required: RequiredElement[]): string | null {
  const result = checkSceneFidelity(scene, required);
  if (result.ok) return scene;
  const bad = (s: string) => required.some((e) => e.conflicts && firstMatch(norm(s), e.conflicts) && !required.some((r) => r.category === e.category && r !== e && r.present.test(norm(s))));
  const kept = scene.split(/(?<=[.!?])\s+/).filter((s) => s.trim() && !bad(s));
  const keptText = kept.join(" ");
  const stillMissing = required.filter((e) => !e.present.test(norm(keptText)));
  const prefix = stillMissing.length ? `As requested: ${stillMissing.map((e) => e.label).join(", ")}.` : "";
  const fixed = [prefix, keptText].filter(Boolean).join(" ").trim();
  return fixed && checkSceneFidelity(fixed, required).ok ? fixed : null;
}
