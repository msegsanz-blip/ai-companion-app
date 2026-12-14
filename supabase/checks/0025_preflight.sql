-- Comprobación PREVIA a 0025 (solo lectura; se ejecuta con el esquema hasta 0024, ANTES de aplicar 0025).
-- Cuenta, sin datos personales, cómo quedará el acceso a las parejas tras 0025:
--   · sin_cambios:            tiene como mucho las parejas que permite su situación (todas siguen activas).
--   · conserva_eleccion:      tiene más, y su elección vigente (characters.active, mantenida por 0019) cabe: 0025 la
--                             conserva tal cual (ningún bloqueo nuevo).
--   · debera_elegir:          tiene más y su marca active no cabe (0019 aún no la había ajustado porque no ha entrado
--                             desde que cambió su plan). Tras 0025 verá «Elige con quién seguir»; no se borra nada.
-- Situación tras 0025: plan vigente → max_partners del plan; sin plan → 1 (prueba o credits_only), igual que en 0019.
-- Uso: psql -X -v ON_ERROR_STOP=1 -f supabase/checks/0025_preflight.sql   (la transacción es de solo lectura)
begin transaction read only;

with per_user as (
  select c.user_id,
         count(*)::integer as held,
         count(*) filter (where c.active)::integer as legacy_active,
         coalesce((select p.max_partners from public.billing_current_plan(c.user_id) cp join public.plans p on p.id = cp.plan_id limit 1), 1) as allowance
    from public.characters c
   group by c.user_id
)
select case
         when held <= allowance then 'sin_cambios'
         when legacy_active between 1 and allowance then 'conserva_eleccion'
         else 'debera_elegir'
       end as tras_0025,
       count(*) as cuentas
  from per_user
 group by 1
 order by 1;

rollback;
