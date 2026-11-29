-- Minimal starting data. Run once in the Supabase SQL editor AFTER the migrations.
-- 1) Create the owner's login first: Supabase dashboard > Authentication > Users > Add user (email + password).
-- 2) Replace the email below, then run this whole file.

insert into organizations (org_type, code, name, legal_name)
values ('brand_owner', 'HQ', 'Cara Orang Lama', 'Cara Orang Lama (company name for documents)')
on conflict (code) do nothing;

insert into price_lists (code, name) values ('STD', 'Standard retailer price') on conflict (code) do nothing;

insert into profiles (id, org_id, full_name, role)
select u.id, o.id, 'Owner', 'owner'
  from auth.users u, organizations o
 where u.email = 'owner@example.com'      -- <== CHANGE ME
   and o.code = 'HQ'
on conflict (id) do nothing;
