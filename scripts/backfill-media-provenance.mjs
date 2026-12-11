// Registro inicial de procedencia (0021) de las imágenes generadas por Kascai ANTES de 0021: retratos de las parejas y
// fotos visibles enviadas por la pareja en el chat. Se registran como `pending`: la primera vez que se usen para un
// vídeo, el servidor comprueba una sola vez edad y seguridad y guarda el resultado ligado al hash.
//
// Garantías:
// - Idempotente: omite lo ya registrado y usa `on conflict do nothing` (nunca duplica ni sobrescribe registros).
// - No modifica archivos: Storage solo se LEE (GET). Tras registrar, vuelve a descargar y comprueba que el hash coincide.
// - Solo registra rutas `<user_id>/<character_id>/...` del bucket `media` cuyo dueño coincide en la base de datos, con
//   contenido WebP/PNG/JPEG real. Las fotos protegidas (`media_item_id`) y lo que no cumple se omite y se informa.
// - Por defecto es una simulación (no escribe). Con --apply inserta.
//
// Uso:
//   node scripts/backfill-media-provenance.mjs --project <ref> [--apply]   (Management API; token inyectado o SUPABASE_ACCESS_TOKEN)
//   node scripts/backfill-media-provenance.mjs --psql <base> [--apply]     (PostgreSQL local de pruebas: PGHOST/PGPORT/PGUSER)
// Storage: SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY (la clave nunca se imprime).
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const apply = args.includes("--apply");
const project = opt("--project");
const pgdb = opt("--psql");
if (!project === !pgdb) throw new Error("Indica --project <ref> o --psql <base>.");
if (project && !/^[a-z0-9]{20}$/.test(project)) throw new Error("Referencia de proyecto inválida.");
const storageUrl = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!storageUrl || !serviceKey) throw new Error("Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY.");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const lit = (v) => (v === null ? "null" : `'${String(v).replace(/'/g, "''")}'`);

// Ejecuta SQL y devuelve las filas (JSON) por cualquiera de los dos medios.
async function rows(sql) {
  const wrapped = `select coalesce(json_agg(t), '[]'::json) as r from (${sql}) t`;
  return run(wrapped);
}
async function run(sql) {
  if (pgdb) {
    const out = execFileSync("psql", ["-X", "-q", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-d", pgdb, "-c", sql], { encoding: "utf8" });
    return JSON.parse(out.trim() || "[]");
  }
  const headers = { "Content-Type": "application/json", ...(process.env.SUPABASE_ACCESS_TOKEN ? { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}` } : {}) };
  const r = await fetch(`https://api.supabase.com/v1/projects/${project}/database/query`, { method: "POST", headers, body: JSON.stringify({ query: sql }) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`SQL ${r.status} ${JSON.stringify(body).slice(0, 300)}`);
  return typeof body[0]?.r === "string" ? JSON.parse(body[0].r) : body[0]?.r ?? [];
}

async function download(path) {
  const r = await fetch(`${storageUrl}/storage/v1/object/media/${path.split("/").map(encodeURIComponent).join("/")}`, {
    headers: { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey },
  });
  if (!r.ok) throw new Error(`descarga ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

function sniff(b) {
  if (b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  if (b.length > 8 && b[0] === 0x89 && b.toString("latin1", 1, 4) === "PNG") return "image/png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  return null;
}

const sha256 = (b) => createHash("sha256").update(b).digest("hex");

if (!(await rows("select to_regclass('public.media_provenance') is not null as ok"))[0]?.ok) {
  throw new Error("La tabla media_provenance no existe: aplica antes la migración 0021.");
}

// Candidatas sin registro: retratos y fotos visibles de la pareja (sin foto protegida asociada).
const candidates = await rows(`
  select 'portrait' as source, ch.user_id, ch.id as character_id, ch.portrait_path as path, null::uuid as message_id, null::uuid as media_item_id
    from public.characters ch
   where ch.portrait_path <> ''
     and not exists (select 1 from public.media_provenance p where p.character_id = ch.id and p.source = 'portrait')
  union all
  select 'chat_photo', c.user_id, c.character_id, m.media_path, m.id, m.media_item_id
    from public.messages m join public.conversations c on c.id = m.conversation_id
   where m.role = 'assistant' and m.kind = 'image' and coalesce(m.media_path, '') <> ''
     and not exists (select 1 from public.media_provenance p where p.message_id = m.id)
  order by 1, 4`);
const already = (await rows("select count(*)::int as n from public.media_provenance"))[0].n;

const report = { mode: apply ? "apply" : "dry-run", existing: already, candidates: candidates.length, registered: 0, skipped: [], errors: [] };
const short = (s) => String(s).slice(0, 8);

for (const c of candidates) {
  const tag = `${c.source} ${short(c.character_id)}…/${String(c.path).split("/").pop()}`;
  try {
    if (![c.user_id, c.character_id].every((v) => UUID.test(v)) || (c.message_id && !UUID.test(c.message_id))) throw new Error("identificador inválido");
    if (c.media_item_id) { report.skipped.push({ item: tag, reason: "foto protegida (media_item): fuera de este registro" }); continue; }
    if (!String(c.path).startsWith(`${c.user_id}/${c.character_id}/`) || !/^[0-9a-f-]+\/[0-9a-f-]+\/[A-Za-z0-9._-]+$/.test(c.path)) {
      report.skipped.push({ item: tag, reason: "ruta fuera de la carpeta del usuario y la pareja" });
      continue;
    }
    const bytes = await download(c.path);
    const mime = sniff(bytes);
    if (!mime) { report.skipped.push({ item: tag, reason: "el contenido no es WebP/PNG/JPEG" }); continue; }
    const hash = sha256(bytes);
    const line = { item: tag, mime, size: bytes.length, sha256: `${hash.slice(0, 12)}…` };
    if (!apply) { console.log("registraría", JSON.stringify(line)); continue; }
    // La condición vuelve a comprobar en la misma sentencia que la ruta sigue perteneciendo a esa pareja y usuario.
    const guard = c.source === "portrait"
      ? `exists (select 1 from public.characters where id = ${lit(c.character_id)} and user_id = ${lit(c.user_id)} and portrait_path = ${lit(c.path)})`
      : `exists (select 1 from public.messages m join public.conversations cv on cv.id = m.conversation_id where m.id = ${lit(c.message_id)} and m.role = 'assistant' and m.media_item_id is null and cv.user_id = ${lit(c.user_id)} and cv.character_id = ${lit(c.character_id)} and m.media_path = ${lit(c.path)})`;
    const inserted = await run(`with ins as (
        insert into public.media_provenance (user_id, character_id, source, bucket, path, sha256, mime, validation, message_id)
        select ${lit(c.user_id)}, ${lit(c.character_id)}, ${lit(c.source)}, 'media', ${lit(c.path)}, ${lit(hash)}, ${lit(mime)}, 'pending', ${c.message_id ? lit(c.message_id) : "null"}
         where ${guard}
        on conflict do nothing
        returning id)
      select coalesce(json_agg(ins), '[]'::json) as r from ins`);
    if (!inserted.length) { report.skipped.push({ item: tag, reason: "ya registrada o cambió durante el proceso" }); continue; }
    // Verificación: el archivo sigue intacto y coincide con lo registrado.
    if (sha256(await download(c.path)) !== hash) throw new Error("el archivo cambió durante el registro");
    report.registered++;
    console.log("registrada", JSON.stringify(line));
  } catch (e) {
    report.errors.push({ item: tag, error: e instanceof Error ? e.message : String(e) });
  }
}

const after = await rows("select source, validation, count(*)::int as n from public.media_provenance group by 1, 2 order by 1, 2");
console.log(JSON.stringify({ ...report, totals: after }, null, 1));
if (report.errors.length) process.exit(1);
