-- Consignment programme: progressive commission + monthly trade offer (FOC packs) for retailers (C).
-- Commission is marginal, like tax brackets: packs 1-400 earn 15%, packs 401-600 earn 20%, packs 601-1,000 earn 25%.
-- Checked against the PakJohn x Nasi Lemak 90 An proposal: 400 / 600 / 1,000 packs at RM15 -> RM1,050 / RM1,800 / RM3,600
-- (commission + FOC packs sold at RM15).

create table if not exists consignment_programmes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  rrp numeric(14,2) not null check (rrp > 0),
  is_active boolean not null default true,
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists commission_tiers (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null references consignment_programmes(id) on delete cascade,
  from_qty integer not null check (from_qty >= 1),
  to_qty integer check (to_qty is null or to_qty >= from_qty),
  rate numeric(5,4) not null check (rate >= 0 and rate < 1),
  unique (programme_id, from_qty)
);

create table if not exists trade_offer_tiers (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null references consignment_programmes(id) on delete cascade,
  min_qty integer not null check (min_qty >= 1),
  max_qty integer check (max_qty is null or max_qty >= min_qty),
  free_packs integer not null check (free_packs >= 0),
  unique (programme_id, min_qty)
);

alter table organizations add column if not exists consignment_programme_id uuid references consignment_programmes(id);

-- Marginal commission (RM) for p_qty packs sold in a month at p_price.
create or replace function programme_commission(p_programme uuid, p_qty numeric, p_price numeric)
returns numeric language sql stable set search_path = public as $$
  select coalesce(sum(greatest(0, least(p_qty, coalesce(t.to_qty, p_qty)) - (t.from_qty - 1)) * p_price * t.rate), 0)::numeric(14,2)
  from commission_tiers t where t.programme_id = p_programme and p_qty >= t.from_qty;
$$;

-- FOC packs earned for the month (highest tier reached).
create or replace function programme_free_packs(p_programme uuid, p_qty numeric)
returns integer language sql stable set search_path = public as $$
  select coalesce((select free_packs from trade_offer_tiers
    where programme_id = p_programme and p_qty >= min_qty order by min_qty desc limit 1), 0);
$$;

-- Monthly statement per retailer from VERIFIED sell-out reports.
create or replace view v_consignment_monthly with (security_invoker = true) as
with sold as (
  select r.retailer_id, date_trunc('month', r.period_end)::date as month, sum(l.qty_sold) as packs_sold
  from sellout_reports r join sellout_lines l on l.report_id = r.id
  where r.status = 'verified'
  group by 1, 2
)
select s.retailer_id, s.month, o.consignment_programme_id as programme_id, s.packs_sold, p.rrp,
       (s.packs_sold * p.rrp)::numeric(14,2) as gross_sales,
       programme_commission(p.id, s.packs_sold, p.rrp) as commission,
       programme_free_packs(p.id, s.packs_sold) as free_packs,
       (programme_free_packs(p.id, s.packs_sold) * p.rrp)::numeric(14,2) as free_packs_value,
       (programme_commission(p.id, s.packs_sold, p.rrp) + programme_free_packs(p.id, s.packs_sold) * p.rrp)::numeric(14,2) as outlet_earnings,
       (s.packs_sold * p.rrp - programme_commission(p.id, s.packs_sold, p.rrp))::numeric(14,2) as due_to_brand
from sold s
join organizations o on o.id = s.retailer_id
join consignment_programmes p on p.id = o.consignment_programme_id;

alter table consignment_programmes enable row level security;
alter table commission_tiers enable row level security;
alter table trade_offer_tiers enable row level security;

-- Staff manage; a retailer reads only the programme it is enrolled in. Suppliers see nothing.
create policy cp_staff on consignment_programmes for all to authenticated
  using (has_any_role('owner','admin','sales_ops','finance')) with check (has_any_role('owner','admin'));
create policy cp_retailer on consignment_programmes for select to authenticated
  using (has_any_role('retailer_user') and id = (select consignment_programme_id from organizations where id = my_org()));
create policy ct_staff on commission_tiers for all to authenticated
  using (has_any_role('owner','admin','sales_ops','finance')) with check (has_any_role('owner','admin'));
create policy ct_retailer on commission_tiers for select to authenticated
  using (has_any_role('retailer_user') and programme_id = (select consignment_programme_id from organizations where id = my_org()));
create policy tt_staff on trade_offer_tiers for all to authenticated
  using (has_any_role('owner','admin','sales_ops','finance')) with check (has_any_role('owner','admin'));
create policy tt_retailer on trade_offer_tiers for select to authenticated
  using (has_any_role('retailer_user') and programme_id = (select consignment_programme_id from organizations where id = my_org()));

grant select, insert, update, delete on consignment_programmes, commission_tiers, trade_offer_tiers to authenticated;
grant select on v_consignment_monthly to authenticated;
revoke all on consignment_programmes, commission_tiers, trade_offer_tiers, v_consignment_monthly from anon;
revoke execute on function programme_commission(uuid, numeric, numeric), programme_free_packs(uuid, numeric) from anon;
