// Genera supabase/setup/kascai-setup.sql: todas las migraciones en orden, en UNA transacción (todo o nada),
// registradas en supabase_migrations.schema_migrations y con protección contra una segunda ejecución.
// Uso: node scripts/build-supabase-setup.mjs
import fs from "node:fs";
import path from "node:path";
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const dir = path.join(root, "supabase/migrations");
const files = fs.readdirSync(dir).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
const versions = files.map((f) => f.slice(0, 4));
let out = `-- Kascai: configuración completa de la base de datos (${files.length} migraciones: ${versions[0]}-${versions.at(-1)}).
-- GENERADO por scripts/build-supabase-setup.mjs a partir de supabase/migrations/. No editar a mano.
-- Una sola transacción: si algo falla, no se aplica nada. No borra datos.
begin;
create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text);
do $guard$ begin
  if exists (select 1 from supabase_migrations.schema_migrations where version in (${versions.map((v) => `'${v}'`).join(", ")})) then
    raise exception 'Kascai: estas migraciones ya están aplicadas en este proyecto; no se vuelven a ejecutar.';
  end if;
end $guard$;
`;
for (const f of files) {
  const sql = fs.readFileSync(path.join(dir, f), "utf8").trimEnd();
  out += `\n-- ===================================================================== ${f}\n${sql}\n`;
  out += `insert into supabase_migrations.schema_migrations (version, name) values ('${f.slice(0, 4)}', '${f.slice(5, -4)}');\n`;
}
out += "\ncommit;\n";
fs.writeFileSync(path.join(root, "supabase/setup/kascai-setup.sql"), out);
console.log(`supabase/setup/kascai-setup.sql: ${files.length} migraciones, ${out.length} bytes`);
