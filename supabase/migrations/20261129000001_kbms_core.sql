-- =====================================================================
-- KBMS (Cara Orang Lama) — Phase 1 database schema  v0.2
-- Operating model (proposed CR-003, replaces CR-001/CR-002 if signed off):
--   A = brand owner / middleman (operates KBMS, owns the brand)
--   B = factory / supplier (white-label, hidden from retailers)
--   C = retailers (many)
--
--   C places order in portal (or A keys in on C's behalf)
--     -> A approves (stock, credit, price checks) and assigns supplier B
--     -> PO auto-issued to B (B sees ship-to only, never C's prices)
--     -> B ships direct to C by courier (A-branded DO / packing slip)
--     -> C confirms receipt (ok / damaged / missing)
--     -> outright: A invoices C on confirmed receipt
--        consignment: stock stays A-owned at C; A invoices on verified sell-out
--     -> B is paid on qty C accepted, after four-way match
--   B keeps its stock updated in KBMS so A knows what is available.
--
-- Target: PostgreSQL 15+ / Supabase. DRAFT — not applied to any project.
-- =====================================================================

create extension if not exists pgcrypto;
create extension if not exists btree_gist;

-- ---------------------------------------------------------------------
-- 0. Enums
-- ---------------------------------------------------------------------
create type org_type     as enum ('brand_owner','supplier','retailer');
create type app_role     as enum ('owner','admin','sales_ops','inventory','finance',   -- A staff
                                  'supplier_user','retailer_user');                   -- B, C portals
create type order_type   as enum ('outright','consignment');
create type so_status    as enum ('draft','submitted','approved','rejected','partially_shipped',
                                  'shipped','partially_received','received','cancelled');
create type po_status    as enum ('issued','acknowledged','partially_shipped','shipped',
                                  'partially_received','received','closed','cancelled');
create type stock_status as enum ('available','in_transit','damaged','missing','sold');
create type stock_owner  as enum ('supplier','brand','retailer');
create type voucher_status as enum ('draft','pending_approval','approved','paid','cancelled');

-- ---------------------------------------------------------------------
-- 1. Organisations, users, permission helpers
-- ---------------------------------------------------------------------
create table price_lists (
  id    uuid primary key default gen_random_uuid(),
  code  text not null unique,
  name  text not null
);

create table organizations (
  id               uuid primary key default gen_random_uuid(),
  org_type         org_type not null,
  code             text not null unique,
  name             text not null,           -- trading name shown in portal
  legal_name       text,
  phone            text,
  whatsapp_no      text,
  address          text,
  -- retailer-only commercial settings (OPEN values)
  price_list_id    uuid references price_lists(id),
  allowed_models   order_type[] not null default '{outright}',
  credit_limit     numeric(14,2),
  payment_terms_days int,
  status           text not null default 'active' check (status in ('prospect','active','on_hold','closed')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (org_type = 'retailer' or (price_list_id is null and credit_limit is null))
);
create unique index one_brand_owner on organizations(org_type) where org_type = 'brand_owner';

create table profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  org_id      uuid not null references organizations(id),
  full_name   text not null,
  role        app_role not null,
  phone       text,
  is_active   boolean not null default true,
  mfa_required boolean generated always as (role in ('owner','admin','finance')) stored,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- role must match organisation type
create or replace function profiles_role_guard() returns trigger
language plpgsql as $$
declare t org_type;
begin
  select org_type into t from organizations where id = new.org_id;
  if (t = 'brand_owner' and new.role in ('supplier_user','retailer_user'))
     or (t = 'supplier' and new.role <> 'supplier_user')
     or (t = 'retailer' and new.role <> 'retailer_user') then
    raise exception 'KBMS: role % not allowed for % organisation', new.role, t;
  end if;
  return new;
end $$;
create trigger profiles_role_guard before insert or update on profiles
  for each row execute function profiles_role_guard();

create or replace function my_role() returns app_role
language sql stable security definer set search_path = public as $$
  select p.role from profiles p join organizations o on o.id = p.org_id
   where p.id = auth.uid() and p.is_active and o.status <> 'closed'
$$;
create or replace function my_org() returns uuid
language sql stable security definer set search_path = public as $$
  select org_id from profiles where id = auth.uid() and is_active
$$;
create or replace function has_any_role(variadic roles app_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(my_role() = any(roles), false)
$$;
create or replace function is_a_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select has_any_role('owner','admin','sales_ops','inventory','finance')
$$;
create or replace function require_role(variadic roles app_role[]) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not has_any_role(variadic roles) then
    raise exception 'KBMS: permission denied (requires one of %)', roles using errcode = '42501';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 2. Settings (OPEN business decisions)
-- ---------------------------------------------------------------------
create table app_settings (
  key text primary key, value jsonb not null, description text,
  updated_at timestamptz not null default now()
);
insert into app_settings(key, value, description) values
  ('near_expiry_days',          '30',   'OPEN: days before expiry to flag near-expiry'),
  ('auto_confirm_receipt_days', 'null', 'OPEN: days after courier delivery before A may confirm on C''s behalf'),
  ('price_match_tolerance',     '0',    'OPEN: allowed unit price variance (RM) in supplier invoice match'),
  ('min_shelf_life_days_on_ship','null','OPEN: minimum remaining shelf life when B ships to C');

create or replace function setting_num(p_key text, p_default numeric) returns numeric
language sql stable as $$
  select coalesce((select nullif(value::text,'null')::numeric from app_settings where key = p_key), p_default)
$$;

-- ---------------------------------------------------------------------
-- 3. Audit, events, jobs, documents, approvals
-- ---------------------------------------------------------------------
create table audit_log (
  id bigserial primary key, table_name text not null, record_id text, action text not null,
  old_data jsonb, new_data jsonb, actor uuid default auth.uid(), at timestamptz not null default now()
);
create or replace function audit_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into audit_log(table_name, record_id, action, old_data, new_data)
  values (tg_table_name, coalesce(to_jsonb(new)->>'id', to_jsonb(old)->>'id'), tg_op,
          case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
          case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end);
  return coalesce(new, old);
end $$;
create or replace function block_mutation() returns trigger
language plpgsql as $$
begin raise exception 'KBMS: % is immutable — post a reversal/adjustment instead', tg_table_name; end $$;
create trigger audit_log_immutable before update or delete on audit_log
  for each row execute function block_mutation();
create or replace function touch_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at := now(); return new; end $$;

create table business_events (
  id uuid primary key default gen_random_uuid(),
  event_type text not null,
  idempotency_key text not null unique,
  source_table text not null, source_id uuid not null,
  payload jsonb not null default '{}',
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
create trigger business_events_immutable before update or delete on business_events
  for each row execute function block_mutation();

create table event_jobs (           -- PDF, WhatsApp/email/in-app notifications. Safe to retry.
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references business_events(id),
  job_type text not null check (job_type in ('generate_pdf','notify_brand','notify_supplier','notify_retailer')),
  status text not null default 'pending' check (status in ('pending','processing','done','failed')),
  attempts int not null default 0, last_error text,
  run_after timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (event_id, job_type)
);
create index on event_jobs(status, run_after);

create or replace function emit_event(p_type text, p_key text, p_table text, p_id uuid,
                                      p_payload jsonb default '{}', p_jobs text[] default '{}')
returns table(event_id uuid, is_new boolean)
language plpgsql security definer set search_path = public as $$
declare v_id uuid; j text;
begin
  insert into business_events(event_type, idempotency_key, source_table, source_id, payload)
  values (p_type, p_key, p_table, p_id, p_payload)
  on conflict (idempotency_key) do nothing returning id into v_id;
  if v_id is null then
    select id into v_id from business_events where idempotency_key = p_key;
    return query select v_id, false; return;
  end if;
  foreach j in array p_jobs loop
    insert into event_jobs(event_id, job_type) values (v_id, j) on conflict do nothing;
  end loop;
  return query select v_id, true;
end $$;

create table doc_sequences (doc_type text, period text, last_no int not null default 0,
                            primary key (doc_type, period));
create or replace function next_doc_no(p_type text) returns text
language plpgsql security definer set search_path = public as $$
declare v_period text := to_char(now() at time zone 'Asia/Kuala_Lumpur','YYYY'); v_no int;
begin
  insert into doc_sequences values (p_type, v_period, 1)
  on conflict (doc_type, period) do update set last_no = doc_sequences.last_no + 1
  returning last_no into v_no;
  return p_type || '-' || v_period || '-' || lpad(v_no::text, 5, '0');   -- OPEN: final format
end $$;

-- All documents are A-branded. audience_orgs controls which B / C may open them.
create table documents (
  id uuid primary key default gen_random_uuid(),
  doc_type text not null check (doc_type in ('SO','PO','DO','GRN','INV','RCPT','PV','PA','CN','SOA')),
  doc_no text not null, version int not null default 1,
  source_table text not null, source_id uuid not null,
  event_id uuid references business_events(id),
  audience_orgs uuid[] not null default '{}',
  storage_path text, sha256 text,
  status text not null default 'pending' check (status in ('pending','issued','superseded','void')),
  issued_at timestamptz not null default now(),
  unique (doc_no, version), unique (doc_type, source_id, version)
);

create or replace function register_document(p_type text, p_no text, p_table text, p_id uuid,
                                             p_event uuid, p_audience uuid[]) returns void
language sql security definer set search_path = public as $$
  insert into documents(doc_type, doc_no, source_table, source_id, event_id, audience_orgs)
  values (p_type, p_no, p_table, p_id, p_event, p_audience)
  on conflict (doc_type, source_id, version) do nothing
$$;

create table approvals (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null, entity_id uuid not null,
  requested_by uuid references profiles(id), requested_at timestamptz not null default now(),
  decision text not null default 'pending' check (decision in ('pending','approved','rejected')),
  decided_by uuid references profiles(id), decided_at timestamptz, remarks text,
  constraint maker_checker check (decided_by is null or decided_by <> requested_by)
);
create unique index approvals_one_pending on approvals(entity_type, entity_id) where decision = 'pending';

-- ---------------------------------------------------------------------
-- 4. Master data: products and prices
-- ---------------------------------------------------------------------
create table skus (                 -- A's branded products
  id uuid primary key default gen_random_uuid(),
  sku_code text not null unique,
  name text not null,
  pack_weight_g numeric(10,2), shelf_life_days int check (shelf_life_days > 0),
  barcode text unique, base_uom text not null default 'PACK',
  packs_per_carton int check (packs_per_carton > 0), min_order_qty numeric(14,3),
  image_path text,
  status text not null default 'draft' check (status in ('draft','active','inactive')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

create table supplier_prices (      -- what A pays B. Never visible to C.
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references organizations(id),
  sku_id uuid not null references skus(id),
  unit_cost numeric(12,4) not null check (unit_cost >= 0),
  effective_from date not null, effective_to date,
  status text not null default 'draft' check (status in ('draft','approved','retired')),
  exclude using gist (supplier_id with =, sku_id with =, daterange(effective_from, effective_to,'[)') with &&)
    where (status = 'approved')
);

create table retailer_prices (      -- what C pays A. Never visible to B.
  id uuid primary key default gen_random_uuid(),
  price_list_id uuid not null references price_lists(id),
  sku_id uuid not null references skus(id),
  unit_price numeric(12,4) not null check (unit_price >= 0),
  rrp numeric(12,4),
  effective_from date not null, effective_to date,
  exclude using gist (price_list_id with =, sku_id with =, daterange(effective_from, effective_to,'[)') with &&)
);

create or replace function current_supplier_cost(p_supplier uuid, p_sku uuid, p_on date default current_date)
returns numeric language sql stable security definer set search_path = public as $$
  select unit_cost from supplier_prices where supplier_id = p_supplier and sku_id = p_sku and status = 'approved'
     and daterange(effective_from, effective_to,'[)') @> p_on
$$;
create or replace function current_retailer_price(p_retailer uuid, p_sku uuid, p_on date default current_date)
returns numeric language sql stable security definer set search_path = public as $$
  select rp.unit_price from retailer_prices rp join organizations o on o.price_list_id = rp.price_list_id
   where o.id = p_retailer and rp.sku_id = p_sku and daterange(rp.effective_from, rp.effective_to,'[)') @> p_on
$$;

-- ---------------------------------------------------------------------
-- 5. Locations, batches, immutable stock ledger, balances
-- ---------------------------------------------------------------------
create table locations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references organizations(id),
  code text not null unique, name text not null,
  location_type text not null check (location_type in ('supplier_store','retailer_store','in_transit','loss')),
  is_active boolean not null default true,
  check ((location_type in ('in_transit','loss')) = (org_id is null))
);
create unique index one_store_per_org on locations(org_id) where org_id is not null;
insert into locations(code, name, location_type) values
  ('TRANSIT', 'Courier in transit', 'in_transit'),
  ('LOSS',    'Missing / lost in delivery', 'loss');

-- every supplier / retailer gets its stock location automatically
create or replace function org_create_location() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.org_type in ('supplier','retailer') then
    insert into locations(org_id, code, name, location_type)
    values (new.id, new.code, new.name,
            case new.org_type when 'supplier' then 'supplier_store' else 'retailer_store' end);
  end if;
  return new;
end $$;
create trigger organizations_location after insert on organizations
  for each row execute function org_create_location();

create or replace function org_location(p_org uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select id from locations where org_id = p_org and is_active
$$;
create or replace function system_location(p_type text) returns uuid
language sql stable security definer set search_path = public as $$
  select id from locations where location_type = p_type and org_id is null
$$;

create table batches (
  id uuid primary key default gen_random_uuid(),
  sku_id uuid not null references skus(id),
  supplier_id uuid not null references organizations(id),
  batch_no text not null, mfg_date date, expiry_date date not null,
  recalled boolean not null default false,
  created_at timestamptz not null default now(),
  unique (supplier_id, sku_id, batch_no)
);

create table stock_movements (
  id bigserial primary key,
  event_id uuid not null references business_events(id),
  line_ref text not null,
  movement_type text not null check (movement_type in
    ('supplier_stock_in','supplier_count_adjust','ship','receive_ok','receive_damaged',
     'receive_missing','consignment_sell','adjustment','write_off','return')),
  batch_id uuid not null references batches(id),
  sku_id uuid not null references skus(id),
  qty numeric(14,3) not null check (qty > 0),
  from_location uuid references locations(id), from_status stock_status, from_owner stock_owner,
  to_location   uuid references locations(id), to_status   stock_status, to_owner   stock_owner,
  unit_cost numeric(12,4),                 -- A's cost once A buys the stock
  source_table text not null, source_id uuid not null,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  unique (event_id, line_ref),
  check (from_location is not null or to_location is not null),
  check ((from_location is null) = (from_status is null) and (from_location is null) = (from_owner is null)),
  check ((to_location is null) = (to_status is null) and (to_location is null) = (to_owner is null))
);
create index on stock_movements(batch_id);
create trigger stock_movements_immutable before update or delete on stock_movements
  for each row execute function block_mutation();

create table stock_balances (
  location_id uuid not null references locations(id),
  batch_id uuid not null references batches(id),
  stock_status stock_status not null,
  owner stock_owner not null,
  sku_id uuid not null references skus(id),
  qty numeric(14,3) not null default 0,
  updated_at timestamptz not null default now(),
  primary key (location_id, batch_id, stock_status, owner),
  constraint no_negative_stock check (qty >= 0)
);

create or replace function apply_stock_movement() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.from_location is not null then
    update stock_balances set qty = qty - new.qty, updated_at = now()
     where location_id = new.from_location and batch_id = new.batch_id
       and stock_status = new.from_status and owner = new.from_owner;
    if not found then
      raise exception 'KBMS: no % stock for batch % at source', new.from_status, new.batch_id using errcode = '23514';
    end if;
  end if;
  if new.to_location is not null then
    insert into stock_balances(location_id, batch_id, stock_status, owner, sku_id, qty)
    values (new.to_location, new.batch_id, new.to_status, new.to_owner, new.sku_id, new.qty)
    on conflict (location_id, batch_id, stock_status, owner)
    do update set qty = stock_balances.qty + excluded.qty, updated_at = now();
  end if;
  return new;
end $$;
create trigger stock_movements_apply after insert on stock_movements
  for each row execute function apply_stock_movement();

-- ---------------------------------------------------------------------
-- 6. Retailer sales orders (C -> A)
-- ---------------------------------------------------------------------
create table sales_orders (
  id uuid primary key default gen_random_uuid(),
  so_no text unique,
  retailer_id uuid not null references organizations(id),
  order_type order_type not null default 'outright',
  status so_status not null default 'draft',
  placed_via text not null default 'portal' check (placed_via in ('portal','whatsapp_by_staff')),
  placed_by uuid not null default auth.uid() references profiles(id),
  submitted_at timestamptz,
  ship_to_name text, ship_to_phone text, ship_to_address text,
  retailer_notes text,
  approved_by uuid references profiles(id), approved_at timestamptz,
  reject_reason text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  constraint so_maker_checker check (approved_by is null or approved_by <> placed_by)
);

create table so_lines (
  id uuid primary key default gen_random_uuid(),
  so_id uuid not null references sales_orders(id) on delete cascade,
  line_no int not null,
  sku_id uuid not null references skus(id),
  qty numeric(14,3) not null check (qty > 0),
  unit_price numeric(12,4),             -- set by system from C's price list, never by client
  qty_shipped numeric(14,3) not null default 0,
  qty_received_ok numeric(14,3) not null default 0,
  qty_damaged numeric(14,3) not null default 0,
  qty_missing numeric(14,3) not null default 0,
  unique (so_id, line_no)
);

-- Price comes from the price list; lines locked once submitted.
create or replace function so_lines_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_so sales_orders;
begin
  select * into v_so from sales_orders where id = coalesce(new.so_id, old.so_id);
  if current_setting('kbms.system', true) = 'on' then return coalesce(new, old); end if;
  if v_so.status <> 'draft' then raise exception 'KBMS: order lines are locked after submission'; end if;
  if tg_op = 'DELETE' then return old; end if;
  new.unit_price := current_retailer_price(v_so.retailer_id, new.sku_id);
  if new.unit_price is null then raise exception 'KBMS: no price set for this product for this retailer'; end if;
  if not exists (select 1 from skus where id = new.sku_id and status = 'active') then
    raise exception 'KBMS: product not available';
  end if;
  new.qty_shipped := 0; new.qty_received_ok := 0; new.qty_damaged := 0; new.qty_missing := 0;
  return new;
end $$;
create trigger so_lines_guard before insert or update or delete on so_lines
  for each row execute function so_lines_guard();

-- Retailers can only edit their own drafts (and never the supplier/approval fields)
create or replace function sales_orders_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if current_setting('kbms.system', true) = 'on' then return new; end if;
  if tg_op = 'INSERT' then
    new.status := 'draft'; new.approved_by := null; new.approved_at := null;
    new.placed_by := auth.uid();
    if has_any_role('retailer_user') then new.retailer_id := my_org(); new.placed_via := 'portal'; end if;
    select coalesce(new.ship_to_name, o.name), coalesce(new.ship_to_phone, o.phone), coalesce(new.ship_to_address, o.address)
      into new.ship_to_name, new.ship_to_phone, new.ship_to_address from organizations o where o.id = new.retailer_id;
    return new;
  end if;
  if old.status <> 'draft' then raise exception 'KBMS: order can only be edited as draft'; end if;
  if new.status <> 'draft'
     or new.retailer_id <> old.retailer_id or new.approved_by is distinct from old.approved_by then
    raise exception 'KBMS: use submit/approve functions to change order status';
  end if;
  return new;
end $$;
create trigger sales_orders_guard before insert or update on sales_orders
  for each row execute function sales_orders_guard();

-- ---------------------------------------------------------------------
-- 7. Supplier POs (A -> B) and shipments (B -> C by courier)
-- ---------------------------------------------------------------------
create table purchase_orders (
  id uuid primary key default gen_random_uuid(),
  po_no text not null unique,
  supplier_id uuid not null references organizations(id),
  so_id uuid not null unique references sales_orders(id),
  status po_status not null default 'issued',
  ship_to_name text not null, ship_to_phone text, ship_to_address text not null,   -- snapshot for B
  issued_at timestamptz not null default now(), issued_by uuid references profiles(id),
  acknowledged_at timestamptz, acknowledged_by uuid references profiles(id),
  updated_at timestamptz not null default now()
);

create table po_lines (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references purchase_orders(id) on delete cascade,
  so_line_id uuid not null unique references so_lines(id),
  line_no int not null,
  sku_id uuid not null references skus(id),
  qty_ordered numeric(14,3) not null check (qty_ordered > 0),
  unit_cost numeric(12,4) not null,     -- snapshot of approved supplier price
  qty_shipped numeric(14,3) not null default 0,
  qty_accepted numeric(14,3) not null default 0,     -- confirmed OK by C => payable to B
  qty_damaged numeric(14,3) not null default 0,
  qty_missing numeric(14,3) not null default 0,
  unique (po_id, line_no),
  check (qty_shipped <= qty_ordered)
);

create table shipments (
  id uuid primary key default gen_random_uuid(),
  do_no text not null unique,                   -- A-branded DO / packing slip
  po_id uuid not null references purchase_orders(id),
  courier_name text not null, tracking_no text not null,
  shipped_at timestamptz not null default now(), shipped_by uuid references profiles(id),
  status text not null default 'in_transit' check (status in ('in_transit','received')),
  received_at timestamptz, received_by uuid references profiles(id),
  receipt_evidence text, received_on_behalf boolean not null default false,
  request_id uuid not null unique,              -- client-generated, prevents double submit
  unique (courier_name, tracking_no)
);

create table shipment_lines (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid not null references shipments(id) on delete cascade,
  po_line_id uuid not null references po_lines(id),
  batch_id uuid not null references batches(id),
  qty numeric(14,3) not null check (qty > 0),
  qty_ok numeric(14,3), qty_damaged numeric(14,3), qty_missing numeric(14,3)
);

-- ---------------------------------------------------------------------
-- 8. Retailer billing (A -> C), consignment sell-out, collections
-- ---------------------------------------------------------------------
create table invoices (
  id uuid primary key default gen_random_uuid(),
  invoice_no text not null unique,
  retailer_id uuid not null references organizations(id),
  invoice_type text not null check (invoice_type in ('outright','consignment_sellout')),
  source_table text not null, source_id uuid not null,
  invoice_date date not null default current_date, due_date date,
  total numeric(14,2) not null default 0,
  status text not null default 'issued' check (status in ('issued','void')),
  created_at timestamptz not null default now(),
  unique (source_table, source_id)                  -- one invoice per receipt / sell-out report
);
create table invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references invoices(id) on delete cascade,
  sku_id uuid not null references skus(id),
  qty numeric(14,3) not null check (qty > 0),
  unit_price numeric(12,4) not null,
  amount numeric(14,2) generated always as (round(qty * unit_price, 2)) stored,
  source_ref text not null unique                   -- duplicate billing prevention
);

create table sellout_reports (                      -- consignment: C reports what was sold
  id uuid primary key default gen_random_uuid(),
  retailer_id uuid not null references organizations(id),
  period_end date not null,
  status text not null default 'submitted' check (status in ('submitted','verified','rejected')),
  submitted_by uuid not null references profiles(id), submitted_at timestamptz not null default now(),
  verified_by uuid references profiles(id), verified_at timestamptz,
  request_id uuid not null unique
);
create table sellout_lines (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references sellout_reports(id) on delete cascade,
  sku_id uuid not null references skus(id),
  qty_sold numeric(14,3) not null check (qty_sold > 0),
  unique (report_id, sku_id)
);

create table retailer_payments (
  id uuid primary key default gen_random_uuid(),
  retailer_id uuid not null references organizations(id),
  amount numeric(14,2) not null check (amount > 0),
  paid_on date not null, reference text, evidence_path text not null,
  status text not null default 'submitted' check (status in ('submitted','verified','rejected')),
  submitted_by uuid not null references profiles(id),
  verified_by uuid references profiles(id), verified_at timestamptz,
  request_id uuid not null unique,
  created_at timestamptz not null default now()
);
create table payment_allocations (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references retailer_payments(id),
  invoice_id uuid not null references invoices(id),
  amount numeric(14,2) not null check (amount > 0),
  unique (payment_id, invoice_id)
);

-- ---------------------------------------------------------------------
-- 9. Supplier payable (A -> B)
-- ---------------------------------------------------------------------
create table supplier_invoices (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references organizations(id),
  invoice_no text not null, invoice_date date not null,
  total_amount numeric(14,2) not null check (total_amount >= 0),
  evidence_path text,
  status text not null default 'recorded' check (status in ('recorded','disputed','void')),
  created_by uuid not null default auth.uid() references profiles(id),
  created_at timestamptz not null default now(),
  unique (supplier_id, invoice_no)
);
create table supplier_invoice_lines (
  id uuid primary key default gen_random_uuid(),
  supplier_invoice_id uuid not null references supplier_invoices(id) on delete cascade,
  po_line_id uuid not null references po_lines(id),
  qty_invoiced numeric(14,3) not null check (qty_invoiced > 0),
  unit_price numeric(12,4) not null check (unit_price >= 0),
  amount numeric(14,2) generated always as (round(qty_invoiced * unit_price, 2)) stored
);
create table payment_vouchers (
  id uuid primary key default gen_random_uuid(),
  pv_no text unique,
  supplier_id uuid not null references organizations(id),
  status voucher_status not null default 'draft',
  created_by uuid not null default auth.uid() references profiles(id),
  approved_by uuid references profiles(id), approved_at timestamptz,
  created_at timestamptz not null default now(),
  constraint pv_maker_checker check (approved_by is null or approved_by <> created_by)
);
create table voucher_lines (
  id uuid primary key default gen_random_uuid(),
  voucher_id uuid not null references payment_vouchers(id) on delete cascade,
  po_line_id uuid not null references po_lines(id),
  supplier_invoice_line_id uuid not null references supplier_invoice_lines(id),
  amount numeric(14,2) not null check (amount > 0)
);
create table supplier_payments (        -- bank transfer is done outside KBMS
  id uuid primary key default gen_random_uuid(),
  voucher_id uuid not null unique references payment_vouchers(id),
  bank_ref text not null, paid_on date not null,
  amount numeric(14,2) not null check (amount > 0),
  evidence_path text not null,
  verified_by uuid not null default auth.uid() references profiles(id),
  verified_at timestamptz not null default now()
);

-- =====================================================================
-- Views
-- =====================================================================
-- Supplier stock and available-to-promise (stock at B less open, unshipped PO qty)
create view v_supplier_atp with (security_invoker = true) as
with onhand as (
  select l.org_id supplier_id, b.sku_id, sum(b.qty) qty_available
    from stock_balances b join locations l on l.id = b.location_id
    join batches bt on bt.id = b.batch_id
   where l.location_type = 'supplier_store' and b.stock_status = 'available' and b.owner = 'supplier'
     and not bt.recalled and bt.expiry_date > current_date
   group by 1,2
), committed as (
  select po.supplier_id, pl.sku_id, sum(pl.qty_ordered - pl.qty_shipped) qty_committed
    from po_lines pl join purchase_orders po on po.id = pl.po_id
   where po.status not in ('closed','cancelled') group by 1,2
)
select coalesce(o.supplier_id, c.supplier_id) supplier_id, coalesce(o.sku_id, c.sku_id) sku_id,
       coalesce(o.qty_available,0) qty_on_hand, coalesce(c.qty_committed,0) qty_committed,
       coalesce(o.qty_available,0) - coalesce(c.qty_committed,0) qty_atp
  from onhand o full join committed c on c.supplier_id = o.supplier_id and c.sku_id = o.sku_id;

create view v_stock_on_hand with (security_invoker = true) as
select l.org_id, l.code location_code, l.location_type, b.sku_id, s.sku_code, bt.batch_no, bt.expiry_date,
       b.stock_status, b.owner, b.qty,
       (bt.expiry_date - current_date) days_to_expiry,
       (bt.expiry_date - current_date) <= setting_num('near_expiry_days',30) near_expiry, bt.recalled
  from stock_balances b join locations l on l.id = b.location_id
  join batches bt on bt.id = b.batch_id join skus s on s.id = b.sku_id
 where b.qty > 0;

create view v_invoice_balance with (security_invoker = true) as
select i.id invoice_id, i.invoice_no, i.retailer_id, i.total,
       coalesce(sum(pa.amount) filter (where rp.status = 'verified'),0) paid,
       i.total - coalesce(sum(pa.amount) filter (where rp.status = 'verified'),0) outstanding
  from invoices i
  left join payment_allocations pa on pa.invoice_id = i.id
  left join retailer_payments rp on rp.id = pa.payment_id
 where i.status = 'issued'
 group by i.id;

-- Credit exposure: unpaid invoices + approved-but-unbilled outright orders + consignment stock at C
create or replace function retailer_exposure(p_retailer uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select sum(outstanding) from v_invoice_balance where retailer_id = p_retailer),0)
       + coalesce((select sum((sl.qty - sl.qty_received_ok - sl.qty_damaged - sl.qty_missing) * sl.unit_price)
                     from so_lines sl join sales_orders so on so.id = sl.so_id
                    where so.retailer_id = p_retailer and so.order_type = 'outright'
                      and so.status in ('approved','partially_shipped','shipped','partially_received')),0)
       + coalesce((select sum(b.qty * current_retailer_price(p_retailer, b.sku_id))
                     from stock_balances b join locations l on l.id = b.location_id
                    where l.org_id = p_retailer and b.owner = 'brand' and b.stock_status = 'available'),0)
$$;

-- Four-way match: PO / B's shipment (DO) / C's confirmed receipt / B's invoice
create view v_four_way_match with (security_invoker = true) as
with i as (
  select il.po_line_id, sum(il.qty_invoiced) qty_invoiced, max(il.unit_price) max_p, min(il.unit_price) min_p
    from supplier_invoice_lines il join supplier_invoices si on si.id = il.supplier_invoice_id and si.status = 'recorded'
   group by 1
), v as (
  select vl.po_line_id, sum(vl.amount) committed
    from voucher_lines vl join payment_vouchers pv on pv.id = vl.voucher_id
   where pv.status in ('approved','paid') group by 1
)
select pl.id po_line_id, po.id po_id, po.po_no, po.supplier_id, pl.sku_id,
       pl.qty_ordered, pl.unit_cost po_unit_cost, pl.qty_shipped qty_do,
       pl.qty_accepted, pl.qty_damaged, pl.qty_missing, coalesce(i.qty_invoiced,0) qty_invoiced,
       case
         when pl.qty_accepted = 0 then 'awaiting_receipt'
         when i.qty_invoiced is null then 'awaiting_invoice'
         when i.max_p > pl.unit_cost + setting_num('price_match_tolerance',0)
           or i.min_p < pl.unit_cost - setting_num('price_match_tolerance',0) then 'price_variance'
         when i.qty_invoiced > pl.qty_accepted then 'qty_exceeds_accepted'
         else 'matched'
       end match_status,
       round(least(pl.qty_accepted, coalesce(i.qty_invoiced,0)) * pl.unit_cost, 2) eligible_amount,
       coalesce(v.committed,0) committed_amount,
       greatest(round(least(pl.qty_accepted, coalesce(i.qty_invoiced,0)) * pl.unit_cost, 2) - coalesce(v.committed,0), 0)
         payable_remaining
  from po_lines pl join purchase_orders po on po.id = pl.po_id
  left join i on i.po_line_id = pl.id left join v on v.po_line_id = pl.id;

-- ---- Portal views that deliberately HIDE the supplier from retailers ----
-- (definer views: bypass RLS on base tables but filter to the caller's own org)
create view v_my_shipments as
select s.id shipment_id, s.do_no, so.id so_id, so.so_no, s.courier_name, s.tracking_no, s.shipped_at,
       s.status, s.received_at
  from shipments s join purchase_orders po on po.id = s.po_id join sales_orders so on so.id = po.so_id
 where so.retailer_id = my_org() and has_any_role('retailer_user');

create view v_my_shipment_lines as
select sl.id shipment_line_id, sl.shipment_id, k.sku_code, k.name sku_name, bt.batch_no, bt.expiry_date,
       sl.qty qty_shipped, sl.qty_ok, sl.qty_damaged, sl.qty_missing
  from shipment_lines sl join shipments s on s.id = sl.shipment_id
  join purchase_orders po on po.id = s.po_id join sales_orders so on so.id = po.so_id
  join po_lines pl on pl.id = sl.po_line_id join skus k on k.id = pl.sku_id
  join batches bt on bt.id = sl.batch_id
 where so.retailer_id = my_org() and has_any_role('retailer_user');

grant select on v_my_shipments, v_my_shipment_lines to authenticated;

-- =====================================================================
-- Workflow functions — the ONLY way stock and money move
-- =====================================================================

-- B: add produced stock (per batch). p_lines=[{sku_id,batch_no,mfg_date,expiry_date,qty}]
create or replace function supplier_stock_in(p_request_id uuid, p_lines jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_sup uuid := my_org(); v_evt uuid; v_new boolean; r jsonb; v_batch uuid; v_exp date; n int := 0;
begin
  perform require_role('supplier_user');
  select event_id, is_new into v_evt, v_new from emit_event('SUPPLIER_STOCK_IN', 'SSI:' || p_request_id,
    'organizations', v_sup, jsonb_build_object('lines', p_lines), array['notify_brand']);
  if not v_new then return v_evt; end if;                 -- retry / double tap
  for r in select * from jsonb_array_elements(p_lines) loop
    n := n + 1;
    insert into batches(sku_id, supplier_id, batch_no, mfg_date, expiry_date)
    values ((r->>'sku_id')::uuid, v_sup, r->>'batch_no', (r->>'mfg_date')::date, (r->>'expiry_date')::date)
    on conflict (supplier_id, sku_id, batch_no) do update set batch_no = excluded.batch_no
    returning id, expiry_date into v_batch, v_exp;
    if v_exp <> (r->>'expiry_date')::date then raise exception 'KBMS: batch % exists with a different expiry', r->>'batch_no'; end if;
    if v_exp <= current_date then raise exception 'KBMS: cannot add expired stock (batch %)', r->>'batch_no'; end if;
    insert into stock_movements(event_id, line_ref, movement_type, batch_id, sku_id, qty,
                                to_location, to_status, to_owner, source_table, source_id)
    values (v_evt, 'L' || n, 'supplier_stock_in', v_batch, (r->>'sku_id')::uuid, (r->>'qty')::numeric,
            org_location(v_sup), 'available', 'supplier', 'organizations', v_sup);
  end loop;
  return v_evt;
end $$;

-- B: stock count per batch (sets available qty; posts the difference)
create or replace function supplier_stock_count(p_request_id uuid, p_batch uuid, p_counted numeric, p_reason text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_sup uuid := my_org(); v_loc uuid := org_location(my_org()); v_evt uuid; v_new boolean;
        v_cur numeric; v_sku uuid; v_diff numeric; v_committed numeric;
begin
  perform require_role('supplier_user');
  if p_reason is null then raise exception 'KBMS: reason required for stock count adjustment'; end if;
  select sku_id into v_sku from batches where id = p_batch and supplier_id = v_sup;
  if not found then raise exception 'KBMS: batch not found'; end if;
  select event_id, is_new into v_evt, v_new from emit_event('SUPPLIER_STOCK_COUNT', 'SSC:' || p_request_id,
    'batches', p_batch, jsonb_build_object('counted', p_counted, 'reason', p_reason), array['notify_brand']);
  if not v_new then return v_evt; end if;
  perform 1 from stock_balances
   where location_id = v_loc and batch_id = p_batch and stock_status = 'available' and owner = 'supplier'
   for update;
  select coalesce(sum(qty),0) into v_cur from stock_balances
   where location_id = v_loc and batch_id = p_batch and stock_status = 'available' and owner = 'supplier';
  v_diff := p_counted - v_cur;
  if v_diff > 0 then
    insert into stock_movements(event_id, line_ref, movement_type, batch_id, sku_id, qty, to_location, to_status, to_owner, source_table, source_id)
    values (v_evt, 'adj', 'supplier_count_adjust', p_batch, v_sku, v_diff, v_loc, 'available', 'supplier', 'batches', p_batch);
  elsif v_diff < 0 then
    insert into stock_movements(event_id, line_ref, movement_type, batch_id, sku_id, qty, from_location, from_status, from_owner, source_table, source_id)
    values (v_evt, 'adj', 'supplier_count_adjust', p_batch, v_sku, -v_diff, v_loc, 'available', 'supplier', 'batches', p_batch);
  end if;
  -- warn A if B now has less than already promised
  select qty_atp into v_committed from v_supplier_atp where supplier_id = v_sup and sku_id = v_sku;
  if coalesce(v_committed,0) < 0 then
    perform emit_event('SUPPLIER_SHORTAGE', 'SHORT:' || p_request_id, 'batches', p_batch,
                       jsonb_build_object('sku_id', v_sku, 'atp', v_committed), array['notify_brand']);
  end if;
  return v_evt;
end $$;

-- C (or A on C's behalf): submit order
create or replace function submit_so(p_so uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_so sales_orders; v_no text; v_org organizations;
begin
  select * into v_so from sales_orders where id = p_so for update;
  if not found then raise exception 'KBMS: order not found'; end if;
  if not (is_a_staff() and has_any_role('owner','admin','sales_ops')
          or (has_any_role('retailer_user') and v_so.retailer_id = my_org())) then
    raise exception 'KBMS: permission denied' using errcode = '42501';
  end if;
  if v_so.status <> 'draft' then return v_so.so_no; end if;
  select * into v_org from organizations where id = v_so.retailer_id;
  if v_org.status <> 'active' then raise exception 'KBMS: retailer account is %', v_org.status; end if;
  if not (v_so.order_type = any(v_org.allowed_models)) then
    raise exception 'KBMS: % orders are not enabled for this retailer', v_so.order_type;
  end if;
  if not exists (select 1 from so_lines where so_id = p_so) then raise exception 'KBMS: order has no lines'; end if;
  v_no := next_doc_no('SO');
  perform set_config('kbms.system', 'on', true);
  update sales_orders set status = 'submitted', so_no = v_no, submitted_at = now(), updated_at = now() where id = p_so;
  perform set_config('kbms.system', 'off', true);
  perform emit_event('SO_SUBMITTED', 'SO_SUBMITTED:' || p_so, 'sales_orders', p_so,
                     jsonb_build_object('so_no', v_no), array['notify_brand','notify_retailer']);
  return v_no;
end $$;

-- A: approve order, assign supplier, auto-issue PO to B
create or replace function approve_so(p_so uuid, p_supplier uuid, p_credit_override boolean default false)
returns text
language plpgsql security definer set search_path = public as $$
declare v_so sales_orders; v_po uuid; v_po_no text; r record; v_cost numeric; v_atp numeric;
        v_order_value numeric; v_limit numeric; v_evt uuid; v_ret uuid;
begin
  perform require_role('owner','admin','sales_ops');
  select * into v_so from sales_orders where id = p_so for update;
  if v_so.status in ('approved','partially_shipped','shipped','partially_received','received') then
    return (select po_no from purchase_orders where so_id = p_so);       -- idempotent
  end if;
  if v_so.status <> 'submitted' then raise exception 'KBMS: order is not awaiting approval'; end if;
  if v_so.placed_by = auth.uid() then raise exception 'KBMS: maker cannot approve own order'; end if;
  if not exists (select 1 from organizations where id = p_supplier and org_type = 'supplier' and status = 'active') then
    raise exception 'KBMS: invalid supplier';
  end if;

  -- serialize approvals per supplier so two orders cannot promise the same stock
  perform 1 from organizations where id = p_supplier for update;

  -- credit check (outright only)
  if v_so.order_type = 'outright' then
    select credit_limit into v_limit from organizations where id = v_so.retailer_id;
    select sum(qty * unit_price) into v_order_value from so_lines where so_id = p_so;
    if v_limit is not null and retailer_exposure(v_so.retailer_id) + v_order_value > v_limit then
      if not (p_credit_override and has_any_role('owner')) then
        raise exception 'KBMS: credit limit exceeded (exposure % + order % > limit %) — owner override required',
          retailer_exposure(v_so.retailer_id), v_order_value, v_limit;
      end if;
    end if;
  end if;

  v_po_no := next_doc_no('PO');
  insert into purchase_orders(po_no, supplier_id, so_id, ship_to_name, ship_to_phone, ship_to_address, issued_by)
  values (v_po_no, p_supplier, p_so, v_so.ship_to_name, v_so.ship_to_phone, v_so.ship_to_address, auth.uid())
  returning id into v_po;

  for r in select * from so_lines where so_id = p_so order by line_no loop
    v_cost := current_supplier_cost(p_supplier, r.sku_id);
    if v_cost is null then raise exception 'KBMS: no approved supplier price for SKU %', r.sku_id; end if;
    select coalesce(qty_atp,0) into v_atp from v_supplier_atp where supplier_id = p_supplier and sku_id = r.sku_id;
    if coalesce(v_atp,0) < r.qty then
      raise exception 'KBMS: supplier stock insufficient for SKU % (available %, ordered %)', r.sku_id, coalesce(v_atp,0), r.qty;
    end if;
    insert into po_lines(po_id, so_line_id, line_no, sku_id, qty_ordered, unit_cost)
    values (v_po, r.id, r.line_no, r.sku_id, r.qty, v_cost);
  end loop;

  perform set_config('kbms.system', 'on', true);
  update sales_orders set status = 'approved', approved_by = auth.uid(),
         approved_at = now(), updated_at = now() where id = p_so;
  perform set_config('kbms.system', 'off', true);

  select event_id into v_evt from emit_event('SO_APPROVED_PO_ISSUED', 'SO_APPROVED:' || p_so, 'purchase_orders', v_po,
    jsonb_build_object('so_no', v_so.so_no, 'po_no', v_po_no), array['generate_pdf','notify_supplier','notify_retailer']);
  perform register_document('SO', v_so.so_no, 'sales_orders', p_so, v_evt, array[v_so.retailer_id]);
  perform register_document('PO', v_po_no, 'purchase_orders', v_po, v_evt, array[p_supplier]);
  return v_po_no;
end $$;

create or replace function reject_so(p_so uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_role('owner','admin','sales_ops');
  perform set_config('kbms.system', 'on', true);
  update sales_orders set status = 'rejected', reject_reason = p_reason, updated_at = now()
   where id = p_so and status = 'submitted';
  if not found then raise exception 'KBMS: order is not awaiting approval'; end if;
  perform set_config('kbms.system', 'off', true);
  perform emit_event('SO_REJECTED', 'SO_REJECTED:' || p_so, 'sales_orders', p_so,
                     jsonb_build_object('reason', p_reason), array['notify_retailer']);
end $$;

create or replace function supplier_acknowledge_po(p_po uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_role('supplier_user');
  update purchase_orders set status = 'acknowledged', acknowledged_at = now(), acknowledged_by = auth.uid(), updated_at = now()
   where id = p_po and supplier_id = my_org() and status = 'issued';
end $$;

-- B: ship by courier. p_lines=[{po_line_id,batch_id,qty}]
create or replace function supplier_ship(p_request_id uuid, p_po uuid, p_courier text, p_tracking text, p_lines jsonb)
returns text
language plpgsql security definer set search_path = public as $$
declare v_po purchase_orders; v_ship uuid; v_do text; v_evt uuid; r jsonb; pl po_lines; v_batch batches;
        v_retailer uuid; v_min_life numeric; n int := 0;
begin
  perform require_role('supplier_user');
  select do_no into v_do from shipments where request_id = p_request_id;
  if found then return v_do; end if;                                   -- retry
  select * into v_po from purchase_orders where id = p_po and supplier_id = my_org() for update;
  if not found then raise exception 'KBMS: PO not found'; end if;
  if v_po.status not in ('issued','acknowledged','partially_shipped','partially_received') then raise exception 'KBMS: PO not open for shipping'; end if;
  if coalesce(trim(p_tracking),'') = '' then raise exception 'KBMS: tracking number required'; end if;
  select retailer_id into v_retailer from sales_orders where id = v_po.so_id;
  v_min_life := setting_num('min_shelf_life_days_on_ship', 0);

  v_do := next_doc_no('DO');
  insert into shipments(do_no, po_id, courier_name, tracking_no, shipped_by, request_id)
  values (v_do, p_po, p_courier, p_tracking, auth.uid(), p_request_id) returning id into v_ship;
  select event_id into v_evt from emit_event('SHIPPED', 'SHIPPED:' || v_ship, 'shipments', v_ship,
    jsonb_build_object('do_no', v_do, 'courier', p_courier, 'tracking', p_tracking),
    array['generate_pdf','notify_retailer','notify_brand']);

  for r in select * from jsonb_array_elements(p_lines) loop
    n := n + 1;
    select * into pl from po_lines where id = (r->>'po_line_id')::uuid and po_id = p_po for update;
    if not found then raise exception 'KBMS: line not on this PO'; end if;
    select * into v_batch from batches where id = (r->>'batch_id')::uuid and supplier_id = my_org() and sku_id = pl.sku_id;
    if not found then raise exception 'KBMS: batch does not match product'; end if;
    if v_batch.recalled or v_batch.expiry_date - current_date < v_min_life or v_batch.expiry_date <= current_date then
      raise exception 'KBMS: batch % cannot be shipped (expired, recalled or too short shelf life)', v_batch.batch_no;
    end if;
    if pl.qty_shipped + (r->>'qty')::numeric > pl.qty_ordered then
      raise exception 'KBMS: shipping more than ordered (line %)', pl.line_no;
    end if;
    insert into shipment_lines(shipment_id, po_line_id, batch_id, qty)
    values (v_ship, pl.id, v_batch.id, (r->>'qty')::numeric);
    insert into stock_movements(event_id, line_ref, movement_type, batch_id, sku_id, qty,
                                from_location, from_status, from_owner, to_location, to_status, to_owner,
                                unit_cost, source_table, source_id)
    values (v_evt, 'L' || n, 'ship', v_batch.id, pl.sku_id, (r->>'qty')::numeric,
            org_location(my_org()), 'available', 'supplier', system_location('in_transit'), 'in_transit', 'supplier',
            pl.unit_cost, 'shipments', v_ship);
    update po_lines set qty_shipped = qty_shipped + (r->>'qty')::numeric where id = pl.id;
    perform set_config('kbms.system', 'on', true);
    update so_lines set qty_shipped = qty_shipped + (r->>'qty')::numeric where id = pl.so_line_id;
    perform set_config('kbms.system', 'off', true);
  end loop;

  update purchase_orders set status = case when exists (select 1 from po_lines where po_id = p_po and qty_shipped < qty_ordered)
                                           then 'partially_shipped'::po_status else 'shipped'::po_status end,
         updated_at = now() where id = p_po;
  perform set_config('kbms.system', 'on', true);
  update sales_orders set status = case when exists (select 1 from so_lines where so_id = v_po.so_id and qty_shipped < qty)
                                        then 'partially_shipped'::so_status else 'shipped'::so_status end
   where id = v_po.so_id and status in ('approved','partially_shipped','partially_received');
  perform set_config('kbms.system', 'off', true);
  -- DO/packing slip is A-branded; B prints it, C receives it. Supplier details never printed.
  perform register_document('DO', v_do, 'shipments', v_ship, v_evt, array[my_org(), v_retailer]);
  return v_do;
end $$;

-- C (or A on C's behalf): confirm receipt. p_lines=[{shipment_line_id, qty_ok, qty_damaged}] ; missing = shipped - ok - damaged
create or replace function confirm_receipt(p_shipment uuid, p_lines jsonb, p_evidence text default null)
returns text
language plpgsql security definer set search_path = public as $$
declare v_s shipments; v_po purchase_orders; v_so sales_orders; v_evt uuid; r record; v_ok numeric; v_dmg numeric; v_mis numeric;
        v_owner stock_owner; v_ret_loc uuid; v_inv uuid; v_inv_no text; v_total numeric := 0; v_on_behalf boolean;
begin
  select * into v_s from shipments where id = p_shipment for update;
  if not found then raise exception 'KBMS: shipment not found'; end if;
  select * into v_po from purchase_orders where id = v_s.po_id for update;
  select * into v_so from sales_orders where id = v_po.so_id;
  v_on_behalf := not has_any_role('retailer_user');
  if not ((has_any_role('retailer_user') and v_so.retailer_id = my_org())
          or has_any_role('owner','admin','sales_ops')) then
    raise exception 'KBMS: permission denied' using errcode = '42501';
  end if;
  if v_s.status = 'received' then
    return (select invoice_no from invoices where source_table = 'shipments' and source_id = p_shipment);  -- idempotent
  end if;
  if v_on_behalf and p_evidence is null then
    raise exception 'KBMS: evidence (courier POD / retailer confirmation) required when confirming on behalf';
  end if;
  if (select count(*) from jsonb_array_elements(p_lines)) <> (select count(*) from shipment_lines where shipment_id = p_shipment) then
    raise exception 'KBMS: confirm every line on the delivery';
  end if;

  v_owner := case v_so.order_type when 'outright' then 'retailer'::stock_owner else 'brand'::stock_owner end;
  v_ret_loc := org_location(v_so.retailer_id);
  select event_id into v_evt from emit_event('GOODS_RECEIVED', 'RECEIVED:' || p_shipment, 'shipments', p_shipment,
    jsonb_build_object('do_no', v_s.do_no), array['generate_pdf','notify_brand']);

  for r in
    select sl.*, pl.so_line_id, pl.unit_cost, pl.sku_id, x.qty_ok_in, x.qty_dmg_in
      from shipment_lines sl join po_lines pl on pl.id = sl.po_line_id
      join (select (e->>'shipment_line_id')::uuid id, (e->>'qty_ok')::numeric qty_ok_in,
                   coalesce((e->>'qty_damaged')::numeric,0) qty_dmg_in
              from jsonb_array_elements(p_lines) e) x on x.id = sl.id
     where sl.shipment_id = p_shipment
     order by sl.id
  loop
    v_ok := r.qty_ok_in; v_dmg := r.qty_dmg_in; v_mis := r.qty - v_ok - v_dmg;
    if v_ok < 0 or v_dmg < 0 or v_mis < 0 then
      raise exception 'KBMS: ok + damaged cannot exceed shipped qty (%)', r.qty;
    end if;
    if v_ok > 0 then
      insert into stock_movements(event_id, line_ref, movement_type, batch_id, sku_id, qty, from_location, from_status, from_owner,
                                  to_location, to_status, to_owner, unit_cost, source_table, source_id)
      values (v_evt, r.id || ':ok', 'receive_ok', r.batch_id, r.sku_id, v_ok, system_location('in_transit'), 'in_transit', 'supplier',
              v_ret_loc, 'available', v_owner, r.unit_cost, 'shipment_lines', r.id);
    end if;
    if v_dmg > 0 then   -- liability (courier / B) decided in Returns module; not payable to B meanwhile
      insert into stock_movements(event_id, line_ref, movement_type, batch_id, sku_id, qty, from_location, from_status, from_owner,
                                  to_location, to_status, to_owner, unit_cost, source_table, source_id)
      values (v_evt, r.id || ':dmg', 'receive_damaged', r.batch_id, r.sku_id, v_dmg, system_location('in_transit'), 'in_transit', 'supplier',
              v_ret_loc, 'damaged', 'supplier', r.unit_cost, 'shipment_lines', r.id);
    end if;
    if v_mis > 0 then
      insert into stock_movements(event_id, line_ref, movement_type, batch_id, sku_id, qty, from_location, from_status, from_owner,
                                  to_location, to_status, to_owner, unit_cost, source_table, source_id)
      values (v_evt, r.id || ':mis', 'receive_missing', r.batch_id, r.sku_id, v_mis, system_location('in_transit'), 'in_transit', 'supplier',
              system_location('loss'), 'missing', 'supplier', r.unit_cost, 'shipment_lines', r.id);
    end if;
    update shipment_lines set qty_ok = v_ok, qty_damaged = v_dmg, qty_missing = v_mis where id = r.id;
    update po_lines set qty_accepted = qty_accepted + v_ok, qty_damaged = qty_damaged + v_dmg, qty_missing = qty_missing + v_mis
     where id = r.po_line_id;
    perform set_config('kbms.system', 'on', true);
    update so_lines set qty_received_ok = qty_received_ok + v_ok, qty_damaged = qty_damaged + v_dmg, qty_missing = qty_missing + v_mis
     where id = r.so_line_id;
    perform set_config('kbms.system', 'off', true);

    -- Outright: billing eligible on confirmed OK qty, at C's order price
    if v_so.order_type = 'outright' and v_ok > 0 then
      if v_inv is null then
        v_inv_no := next_doc_no('INV');
        insert into invoices(invoice_no, retailer_id, invoice_type, source_table, source_id, due_date)
        values (v_inv_no, v_so.retailer_id, 'outright', 'shipments', p_shipment,
                current_date + coalesce((select payment_terms_days from organizations where id = v_so.retailer_id), 0))
        returning id into v_inv;
      end if;
      insert into invoice_lines(invoice_id, sku_id, qty, unit_price, source_ref)
      select v_inv, r.sku_id, v_ok, sl.unit_price, 'shipment_line:' || r.id from so_lines sl where sl.id = r.so_line_id;
    end if;
  end loop;

  if v_inv is not null then
    update invoices set total = (select sum(amount) from invoice_lines where invoice_id = v_inv) where id = v_inv;
    perform emit_event('INVOICE_ISSUED', 'INV:' || v_inv, 'invoices', v_inv, jsonb_build_object('invoice_no', v_inv_no),
                       array['generate_pdf','notify_retailer']);
    perform register_document('INV', v_inv_no, 'invoices', v_inv, v_evt, array[v_so.retailer_id]);
  end if;
  if exists (select 1 from shipment_lines where shipment_id = p_shipment and (qty_damaged > 0 or qty_missing > 0)) then
    perform emit_event('RECEIPT_EXCEPTION', 'RCV_EXC:' || p_shipment, 'shipments', p_shipment, '{}', array['notify_brand']);
  end if;

  update shipments set status = 'received', received_at = now(), received_by = auth.uid(),
         receipt_evidence = p_evidence, received_on_behalf = v_on_behalf where id = p_shipment;
  update purchase_orders set status =
      case when exists (select 1 from po_lines where po_id = v_po.id and qty_accepted + qty_damaged + qty_missing < qty_ordered)
           then 'partially_received'::po_status else 'received'::po_status end, updated_at = now()
   where id = v_po.id;
  perform set_config('kbms.system', 'on', true);
  update sales_orders set status =
      case when exists (select 1 from so_lines where so_id = v_so.id and qty_received_ok + qty_damaged + qty_missing < qty)
           then 'partially_received'::so_status else 'received'::so_status end, updated_at = now()
   where id = v_so.id;
  perform set_config('kbms.system', 'off', true);
  perform register_document('GRN', 'GRN-' || v_s.do_no, 'shipments', p_shipment, v_evt, array[v_so.retailer_id]);
  return v_inv_no;
end $$;

-- C: report consignment sell-out. p_lines=[{sku_id, qty_sold}]
create or replace function submit_sellout(p_request_id uuid, p_period_end date, p_lines jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; r jsonb;
begin
  perform require_role('retailer_user');
  select id into v_id from sellout_reports where request_id = p_request_id;
  if found then return v_id; end if;
  insert into sellout_reports(retailer_id, period_end, submitted_by, request_id)
  values (my_org(), p_period_end, auth.uid(), p_request_id) returning id into v_id;
  for r in select * from jsonb_array_elements(p_lines) loop
    insert into sellout_lines(report_id, sku_id, qty_sold) values (v_id, (r->>'sku_id')::uuid, (r->>'qty_sold')::numeric);
  end loop;
  perform emit_event('SELLOUT_SUBMITTED', 'SELLOUT:' || v_id, 'sellout_reports', v_id, '{}', array['notify_brand']);
  return v_id;
end $$;

-- A: verify sell-out -> consignment stock becomes sold (FEFO) -> invoice C
create or replace function verify_sellout(p_report uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_rep sellout_reports; v_evt uuid; r record; b record; v_left numeric; v_take numeric; v_loc uuid;
        v_inv uuid; v_no text; v_price numeric; n int := 0;
begin
  perform require_role('owner','admin','sales_ops','finance');
  select * into v_rep from sellout_reports where id = p_report for update;
  if v_rep.status = 'verified' then return (select invoice_no from invoices where source_table='sellout_reports' and source_id=p_report); end if;
  if v_rep.status <> 'submitted' then raise exception 'KBMS: report not awaiting verification'; end if;
  v_loc := org_location(v_rep.retailer_id);
  select event_id into v_evt from emit_event('SELLOUT_VERIFIED', 'SELLOUT_OK:' || p_report, 'sellout_reports', p_report, '{}', '{}');
  v_no := next_doc_no('INV');
  insert into invoices(invoice_no, retailer_id, invoice_type, source_table, source_id, due_date)
  values (v_no, v_rep.retailer_id, 'consignment_sellout', 'sellout_reports', p_report,
          current_date + coalesce((select payment_terms_days from organizations where id = v_rep.retailer_id),0))
  returning id into v_inv;

  for r in select * from sellout_lines where report_id = p_report loop
    v_left := r.qty_sold;
    v_price := current_retailer_price(v_rep.retailer_id, r.sku_id, v_rep.period_end);
    if v_price is null then raise exception 'KBMS: no price for sold SKU %', r.sku_id; end if;
    for b in select sb.batch_id, sb.qty from stock_balances sb join batches bt on bt.id = sb.batch_id
              where sb.location_id = v_loc and sb.sku_id = r.sku_id and sb.stock_status = 'available' and sb.owner = 'brand'
                and sb.qty > 0 order by bt.expiry_date, bt.batch_no for update of sb
    loop
      exit when v_left = 0;
      v_take := least(v_left, b.qty); n := n + 1;
      insert into stock_movements(event_id, line_ref, movement_type, batch_id, sku_id, qty, from_location, from_status, from_owner,
                                  to_location, to_status, to_owner, source_table, source_id)
      values (v_evt, 'L' || n, 'consignment_sell', b.batch_id, r.sku_id, v_take, v_loc, 'available', 'brand',
              v_loc, 'sold', 'retailer', 'sellout_lines', r.id);
      v_left := v_left - v_take;
    end loop;
    if v_left > 0 then raise exception 'KBMS: reported sold qty exceeds consignment stock at retailer (SKU %)', r.sku_id; end if;
    insert into invoice_lines(invoice_id, sku_id, qty, unit_price, source_ref)
    values (v_inv, r.sku_id, r.qty_sold, v_price, 'sellout_line:' || r.id);
  end loop;
  update invoices set total = (select sum(amount) from invoice_lines where invoice_id = v_inv) where id = v_inv;
  update sellout_reports set status = 'verified', verified_by = auth.uid(), verified_at = now() where id = p_report;
  perform emit_event('INVOICE_ISSUED', 'INV:' || v_inv, 'invoices', v_inv, jsonb_build_object('invoice_no', v_no),
                     array['generate_pdf','notify_retailer']);
  perform register_document('INV', v_no, 'invoices', v_inv, v_evt, array[v_rep.retailer_id]);
  return v_no;
end $$;

-- C: upload payment proof ; A finance: verify + allocate
create or replace function submit_retailer_payment(p_request_id uuid, p_amount numeric, p_paid_on date,
                                                   p_reference text, p_evidence text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform require_role('retailer_user');
  select id into v_id from retailer_payments where request_id = p_request_id;
  if found then return v_id; end if;
  insert into retailer_payments(retailer_id, amount, paid_on, reference, evidence_path, submitted_by, request_id)
  values (my_org(), p_amount, p_paid_on, p_reference, p_evidence, auth.uid(), p_request_id) returning id into v_id;
  perform emit_event('PAYMENT_SUBMITTED', 'PAY:' || v_id, 'retailer_payments', v_id, '{}', array['notify_brand']);
  return v_id;
end $$;

-- p_alloc=[{invoice_id, amount}]
create or replace function verify_retailer_payment(p_payment uuid, p_alloc jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare v_p retailer_payments; r jsonb; v_out numeric; v_sum numeric := 0; v_evt uuid;
begin
  perform require_role('owner','finance');
  select * into v_p from retailer_payments where id = p_payment for update;
  if v_p.status = 'verified' then return; end if;
  if v_p.status <> 'submitted' then raise exception 'KBMS: payment not awaiting verification'; end if;
  for r in select * from jsonb_array_elements(p_alloc) loop
    select outstanding into v_out from v_invoice_balance
     where invoice_id = (r->>'invoice_id')::uuid and retailer_id = v_p.retailer_id;
    if not found then raise exception 'KBMS: invoice not found for this retailer'; end if;
    perform 1 from invoices where id = (r->>'invoice_id')::uuid for update;
    if (r->>'amount')::numeric > v_out then
      raise exception 'KBMS: allocation % exceeds invoice outstanding %', r->>'amount', v_out;
    end if;
    insert into payment_allocations(payment_id, invoice_id, amount)
    values (p_payment, (r->>'invoice_id')::uuid, (r->>'amount')::numeric);
    v_sum := v_sum + (r->>'amount')::numeric;
  end loop;
  if v_sum > v_p.amount then raise exception 'KBMS: allocations exceed payment amount'; end if;
  update retailer_payments set status = 'verified', verified_by = auth.uid(), verified_at = now() where id = p_payment;
  select event_id into v_evt from emit_event('PAYMENT_VERIFIED', 'PAY_OK:' || p_payment, 'retailer_payments', p_payment, '{}',
                     array['generate_pdf','notify_retailer']);
  perform register_document('RCPT', next_doc_no('RCPT'), 'retailer_payments', p_payment, v_evt, array[v_p.retailer_id]);
end $$;

-- A finance: supplier payment voucher (maker-checker, four-way match, no duplicate payment)
create or replace function create_voucher(p_supplier uuid, p_lines jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; r jsonb;
begin
  perform require_role('owner','finance');
  insert into payment_vouchers(supplier_id) values (p_supplier) returning id into v_id;
  for r in select * from jsonb_array_elements(p_lines) loop
    insert into voucher_lines(voucher_id, po_line_id, supplier_invoice_line_id, amount)
    select v_id, il.po_line_id, il.id, (r->>'amount')::numeric
      from supplier_invoice_lines il join supplier_invoices si on si.id = il.supplier_invoice_id
     where il.id = (r->>'supplier_invoice_line_id')::uuid and si.supplier_id = p_supplier;
    if not found then raise exception 'KBMS: invoice line not found for supplier'; end if;
  end loop;
  update payment_vouchers set status = 'pending_approval' where id = v_id;
  insert into approvals(entity_type, entity_id, requested_by) values ('payment_voucher', v_id, auth.uid());
  return v_id;
end $$;

create or replace function approve_voucher(p_voucher uuid, p_remarks text default null) returns text
language plpgsql security definer set search_path = public as $$
declare v_pv payment_vouchers; v_no text; r record;
begin
  perform require_role('owner','finance');
  select * into v_pv from payment_vouchers where id = p_voucher for update;
  if v_pv.status in ('approved','paid') then return v_pv.pv_no; end if;
  if v_pv.status <> 'pending_approval' then raise exception 'KBMS: voucher not pending approval'; end if;
  if v_pv.created_by = auth.uid() then raise exception 'KBMS: maker cannot approve own voucher'; end if;
  perform 1 from po_lines where id in (select po_line_id from voucher_lines where voucher_id = p_voucher) order by id for update;
  for r in select vl.po_line_id, sum(vl.amount) amt, m.match_status, m.payable_remaining
             from voucher_lines vl join v_four_way_match m on m.po_line_id = vl.po_line_id
            where vl.voucher_id = p_voucher group by 1,3,4
  loop
    if r.match_status <> 'matched' then
      raise exception 'KBMS: PO line not matched (%) — hold disputed amount', r.match_status;
    end if;
    if r.amt > r.payable_remaining then
      raise exception 'KBMS: amount % exceeds eligible remaining % — duplicate/over payment blocked', r.amt, r.payable_remaining;
    end if;
  end loop;
  v_no := next_doc_no('PV');
  update payment_vouchers set status = 'approved', pv_no = v_no, approved_by = auth.uid(), approved_at = now() where id = p_voucher;
  update approvals set decision = 'approved', decided_by = auth.uid(), decided_at = now(), remarks = p_remarks
   where entity_type = 'payment_voucher' and entity_id = p_voucher and decision = 'pending';
  perform emit_event('PV_APPROVED', 'PV_APPROVED:' || p_voucher, 'payment_vouchers', p_voucher,
                     jsonb_build_object('pv_no', v_no), array['generate_pdf']);
  return v_no;
end $$;

create or replace function record_supplier_payment(p_voucher uuid, p_bank_ref text, p_paid_on date,
                                                   p_amount numeric, p_evidence text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_pv payment_vouchers; v_total numeric; v_id uuid; v_evt uuid;
begin
  perform require_role('owner','finance');
  select * into v_pv from payment_vouchers where id = p_voucher for update;
  if v_pv.status = 'paid' then select id into v_id from supplier_payments where voucher_id = p_voucher; return v_id; end if;
  if v_pv.status <> 'approved' then raise exception 'KBMS: voucher must be approved before payment'; end if;
  select sum(amount) into v_total from voucher_lines where voucher_id = p_voucher;
  if p_amount <> v_total then raise exception 'KBMS: paid amount % differs from voucher %', p_amount, v_total; end if;
  insert into supplier_payments(voucher_id, bank_ref, paid_on, amount, evidence_path)
  values (p_voucher, p_bank_ref, p_paid_on, p_amount, p_evidence) returning id into v_id;
  update payment_vouchers set status = 'paid' where id = p_voucher;
  select event_id into v_evt from emit_event('SUPPLIER_PAID', 'SUPPLIER_PAID:' || p_voucher, 'supplier_payments', v_id,
                     jsonb_build_object('amount', p_amount), array['generate_pdf','notify_supplier']);
  perform register_document('PA', next_doc_no('PA'), 'supplier_payments', v_id, v_evt, array[v_pv.supplier_id]);
  update purchase_orders po set status = 'closed', updated_at = now()
   where po.status = 'received'
     and po.id in (select pl.po_id from voucher_lines vl join po_lines pl on pl.id = vl.po_line_id where vl.voucher_id = p_voucher)
     and not exists (select 1 from v_four_way_match m where m.po_id = po.id
                     and (m.payable_remaining > 0 or m.match_status <> 'matched'))
     and not exists (select 1 from po_lines where po_id = po.id and (qty_damaged > 0 or qty_missing > 0));
  return v_id;
end $$;

-- =====================================================================
-- Audit + updated_at triggers
-- =====================================================================
do $$
declare t text;
begin
  foreach t in array array['organizations','profiles','app_settings','skus','supplier_prices','retailer_prices','price_lists',
    'locations','sales_orders','so_lines','purchase_orders','po_lines','shipments','shipment_lines','invoices',
    'sellout_reports','retailer_payments','payment_allocations','supplier_invoices','supplier_invoice_lines',
    'payment_vouchers','voucher_lines','supplier_payments','approvals','documents'] loop
    execute format('create trigger %I_audit after insert or update or delete on %I for each row execute function audit_trigger()', t, t);
  end loop;
  foreach t in array array['organizations','profiles','skus','sales_orders','purchase_orders'] loop
    execute format('create trigger %I_touch before update on %I for each row execute function touch_updated_at()', t, t);
  end loop;
end $$;

-- =====================================================================
-- Row Level Security
--   A staff: everything (finance tables limited to owner/admin/finance)
--   B (supplier_user): own org, own stock, own POs/shipments/payments. Never C's prices or other suppliers.
--   C (retailer_user): own org, catalogue, own prices/orders/invoices/payments. Never anything about B
--                      (shipments only through v_my_shipments / v_my_shipment_lines).
--   anon: nothing.
-- =====================================================================
do $$ declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon', t);
  end loop;
end $$;

-- A staff read-all on operational tables
do $$ declare t text;
begin
  foreach t in array array['organizations','profiles','app_settings','price_lists','skus','supplier_prices','retailer_prices',
    'locations','batches','stock_movements','stock_balances','business_events','event_jobs','documents','approvals',
    'sales_orders','so_lines','purchase_orders','po_lines','shipments','shipment_lines','sellout_reports','sellout_lines'] loop
    execute format('create policy a_staff_read on %I for select to authenticated using (is_a_staff())', t);
  end loop;
  foreach t in array array['invoices','invoice_lines','retailer_payments','payment_allocations','supplier_invoices',
    'supplier_invoice_lines','payment_vouchers','voucher_lines','supplier_payments'] loop
    execute format($p$create policy a_finance_read on %I for select to authenticated
                     using (has_any_role('owner','admin','finance','sales_ops'))$p$, t);
  end loop;
end $$;
create policy audit_read on audit_log for select to authenticated using (has_any_role('owner','admin'));

-- Own organisation / profile
create policy own_org_read on organizations for select to authenticated using (id = my_org());
create policy own_profile_read on profiles for select to authenticated using (id = auth.uid());
create policy admin_manage_profiles on profiles for all to authenticated
  using (has_any_role('owner','admin')) with check (has_any_role('owner','admin'));
create policy admin_manage_orgs on organizations for all to authenticated
  using (has_any_role('owner','admin')) with check (has_any_role('owner','admin'));

-- Catalogue visible to every signed-in user (A brand only)
create policy catalogue_read on skus for select to authenticated using (status = 'active');

-- B: own stock, batches, prices, POs, shipments, payments
create policy supplier_prices_own on supplier_prices for select to authenticated
  using (has_any_role('supplier_user') and supplier_id = my_org());
create policy batches_supplier on batches for select to authenticated
  using (has_any_role('supplier_user') and supplier_id = my_org());
create policy balances_own_location on stock_balances for select to authenticated
  using (location_id = org_location(my_org()) and has_any_role('supplier_user','retailer_user'));
create policy movements_supplier on stock_movements for select to authenticated
  using (has_any_role('supplier_user') and (from_location = org_location(my_org()) or to_location = org_location(my_org())));
create policy po_supplier on purchase_orders for select to authenticated
  using (has_any_role('supplier_user') and supplier_id = my_org());
create policy po_lines_supplier on po_lines for select to authenticated
  using (has_any_role('supplier_user') and po_id in (select id from purchase_orders where supplier_id = my_org()));
create policy shipments_supplier on shipments for select to authenticated
  using (has_any_role('supplier_user') and po_id in (select id from purchase_orders where supplier_id = my_org()));
create policy shipment_lines_supplier on shipment_lines for select to authenticated
  using (has_any_role('supplier_user') and shipment_id in
         (select s.id from shipments s join purchase_orders po on po.id = s.po_id where po.supplier_id = my_org()));
create policy vouchers_supplier on payment_vouchers for select to authenticated
  using (has_any_role('supplier_user') and supplier_id = my_org() and status in ('approved','paid'));
create policy sup_pay_supplier on supplier_payments for select to authenticated
  using (has_any_role('supplier_user') and voucher_id in (select id from payment_vouchers where supplier_id = my_org()));
create policy sup_inv_supplier on supplier_invoices for select to authenticated
  using (has_any_role('supplier_user') and supplier_id = my_org());

-- C: own prices, orders, invoices, sell-out, payments
create policy retailer_prices_own on retailer_prices for select to authenticated
  using (has_any_role('retailer_user') and price_list_id = (select price_list_id from organizations where id = my_org()));
create policy so_retailer_read on sales_orders for select to authenticated
  using (has_any_role('retailer_user') and retailer_id = my_org());
create policy so_retailer_insert on sales_orders for insert to authenticated
  with check (has_any_role('retailer_user') and retailer_id = my_org());
create policy so_retailer_update on sales_orders for update to authenticated
  using (has_any_role('retailer_user') and retailer_id = my_org() and status = 'draft');
create policy so_lines_retailer on so_lines for all to authenticated
  using (has_any_role('retailer_user') and so_id in (select id from sales_orders where retailer_id = my_org()))
  with check (has_any_role('retailer_user') and so_id in (select id from sales_orders where retailer_id = my_org() and status = 'draft'));
create policy invoices_retailer on invoices for select to authenticated
  using (has_any_role('retailer_user') and retailer_id = my_org());
create policy invoice_lines_retailer on invoice_lines for select to authenticated
  using (has_any_role('retailer_user') and invoice_id in (select id from invoices where retailer_id = my_org()));
create policy sellout_retailer on sellout_reports for select to authenticated
  using (has_any_role('retailer_user') and retailer_id = my_org());
create policy sellout_lines_retailer on sellout_lines for select to authenticated
  using (has_any_role('retailer_user') and report_id in (select id from sellout_reports where retailer_id = my_org()));
create policy payments_retailer on retailer_payments for select to authenticated
  using (has_any_role('retailer_user') and retailer_id = my_org());

-- Documents: A staff, or the B / C named in audience_orgs
create policy documents_audience on documents for select to authenticated using (my_org() = any(audience_orgs));

-- A staff writes (master data, drafts on behalf of C, supplier invoices)
do $$ declare t text;
begin
  foreach t in array array['skus','supplier_prices','retailer_prices','price_lists','locations','app_settings'] loop
    execute format($p$create policy master_write on %I for all to authenticated
                     using (has_any_role('owner','admin')) with check (has_any_role('owner','admin'))$p$, t);
  end loop;
  foreach t in array array['supplier_invoices','supplier_invoice_lines'] loop
    execute format($p$create policy finance_write on %I for all to authenticated
                     using (has_any_role('owner','finance')) with check (has_any_role('owner','finance'))$p$, t);
  end loop;
end $$;
create policy so_staff_write on sales_orders for all to authenticated
  using (has_any_role('owner','admin','sales_ops')) with check (has_any_role('owner','admin','sales_ops'));
create policy so_lines_staff_write on so_lines for all to authenticated
  using (has_any_role('owner','admin','sales_ops')) with check (has_any_role('owner','admin','sales_ops'));

-- System-written tables: no direct client writes at all
revoke insert, update, delete, truncate on
  stock_movements, stock_balances, business_events, event_jobs, documents, audit_log, batches, approvals,
  doc_sequences, purchase_orders, po_lines, shipments, shipment_lines, invoices, invoice_lines,
  sellout_reports, sellout_lines, retailer_payments, payment_allocations, payment_vouchers, voucher_lines,
  supplier_payments
  from authenticated;

revoke execute on all functions in schema public from public, anon;
grant  execute on all functions in schema public to authenticated;
