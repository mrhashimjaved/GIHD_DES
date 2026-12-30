-- Read-only post-deployment verification for both raw submission tables.
select c.relname as table_name,
       has_table_privilege('anon', c.oid, 'INSERT') as portal_insert_granted,
       has_table_privilege('anon', c.oid, 'UPDATE') as anon_update_granted,
       has_table_privilege('authenticated', c.oid, 'UPDATE') as authenticated_update_granted,
       exists (
         select 1 from pg_catalog.pg_policies p
         where p.schemaname = 'public' and p.tablename = c.relname
           and p.cmd in ('UPDATE', 'ALL')
       ) as has_direct_update_policy,
       (select jsonb_agg(pg_get_constraintdef(k.oid) order by k.conname)
          from pg_catalog.pg_constraint k
          where k.conrelid = c.oid and k.contype = 'u') as unique_constraints
from pg_catalog.pg_class c
join pg_catalog.pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname in ('records', 'nsmhp_records')
order by c.relname;
