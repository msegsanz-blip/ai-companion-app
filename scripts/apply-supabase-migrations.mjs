// Aplica en un proyecto Supabase SOLO las migraciones pendientes de supabase/migrations/, en orden, cada una en su
// transacción y registrada en supabase_migrations.schema_migrations. Nunca reaplica una migración registrada.
// Usa la Management API: token en SUPABASE_ACCESS_TOKEN o inyectado por un proxy autorizado.
// Uso: node scripts/apply-supabase-migrations.mjs <project_ref> [--dry-run]
import fs from "node:fs";
import path from "node:path";
const [ref, flag] = process.argv.slice(2);
if (!/^[a-z0-9]{20}$/.test(ref ?? "")) throw new Error("Indica la referencia del proyecto (20 caracteres).");
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const headers = { "Content-Type": "application/json", ...(process.env.SUPABASE_ACCESS_TOKEN ? { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}` } : {}) };
async function query(sql) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, { method: "POST", headers, body: JSON.stringify({ query: sql }) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${r.status} ${JSON.stringify(body).slice(0, 400)}`);
  return body;
}
await query("create schema if not exists supabase_migrations; create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text);");
const applied = new Set((await query("select version from supabase_migrations.schema_migrations")).map((r) => r.version));
const files = fs.readdirSync(path.join(root, "supabase/migrations")).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
const pending = files.filter((f) => !applied.has(f.slice(0, 4)));
console.log(`registradas: ${applied.size} · pendientes: ${pending.length ? pending.join(", ") : "ninguna"}`);
if (flag === "--dry-run") process.exit(0);
for (const f of pending) {
  const sql = fs.readFileSync(path.join(root, "supabase/migrations", f), "utf8");
  await query(`begin;\n${sql}\ninsert into supabase_migrations.schema_migrations (version, name) values ('${f.slice(0, 4)}', '${f.slice(5, -4)}');\ncommit;`);
  console.log(`aplicada: ${f}`);
}
