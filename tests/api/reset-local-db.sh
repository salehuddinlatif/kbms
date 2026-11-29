#!/bin/bash
# Rebuild the local test DB: drop app objects, keep auth schema
set -e
P="psql -h localhost -p 5544 -U postgres -d supa -v ON_ERROR_STOP=1 -q"
$P -c "drop schema public cascade; create schema public; grant usage on schema public to anon, authenticated, service_role; grant all on schema public to postgres;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
delete from auth.users;"
for f in "$(dirname "$0")"/../../supabase/migrations/*.sql; do $P -f $f; done
$P <<'SQL'
insert into organizations (org_type, code, name, legal_name, address) values ('brand_owner','HQ','Cara Orang Lama','Cara Orang Lama Enterprise','Lot 1, Jalan Contoh, Johor');
insert into price_lists (code, name) values ('STD','Standard retailer price');
insert into auth.users (id, email, aud, role) values
 ('00000000-0000-0000-0000-000000000001','owner@test','authenticated','authenticated'),
 ('00000000-0000-0000-0000-000000000002','ops@test','authenticated','authenticated'),
 ('00000000-0000-0000-0000-000000000003','fin@test','authenticated','authenticated'),
 ('00000000-0000-0000-0000-000000000004','fin2@test','authenticated','authenticated');
insert into profiles(id, org_id, full_name, role) select x.id::uuid, o.id, x.n, x.r::app_role from organizations o,
 (values ('00000000-0000-0000-0000-000000000001','Owner Test','owner'),('00000000-0000-0000-0000-000000000002','Ops Test','sales_ops'),
         ('00000000-0000-0000-0000-000000000003','Fin Test','finance'),('00000000-0000-0000-0000-000000000004','Fin Two','finance')) x(id,n,r)
 where o.code='HQ';
SQL
# tell PostgREST to reload its schema cache
$P -c "notify pgrst, 'reload schema'"
