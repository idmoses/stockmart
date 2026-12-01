-- =====================================================
-- StockSmart database schema
-- Run in Supabase: SQL Editor -> New query -> Run
-- =====================================================

create extension if not exists "pgcrypto";

create table if not exists categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  description text,
  created_at timestamptz not null default now()
);

create table if not exists suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  company_name text,
  phone text,
  email text,
  address text,
  contact_person text,
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  sku text not null unique,
  barcode text,
  category_id uuid references categories(id) on delete set null,
  supplier_id uuid references suppliers(id) on delete set null,
  description text,
  cost_price numeric(12,2) not null default 0 check (cost_price >= 0),
  selling_price numeric(12,2) not null default 0 check (selling_price >= 0),
  quantity integer not null default 0 check (quantity >= 0),
  min_stock_level integer not null default 5 check (min_stock_level >= 0),
  image_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists purchases (
  id uuid primary key default gen_random_uuid(),
  purchase_reference text not null unique,
  supplier_id uuid references suppliers(id) on delete set null,
  total_amount numeric(12,2) not null default 0,
  purchase_date timestamptz not null default now(),
  notes text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists purchase_items (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references purchases(id) on delete cascade,
  product_id uuid not null references products(id),
  quantity integer not null check (quantity > 0),
  unit_cost numeric(12,2) not null check (unit_cost >= 0),
  subtotal numeric(12,2) not null
);

create table if not exists sales (
  id uuid primary key default gen_random_uuid(),
  sale_reference text not null unique,
  total_amount numeric(12,2) not null default 0,
  discount numeric(12,2) not null default 0 check (discount >= 0),
  payment_method text not null check (payment_method in ('Cash','Bank Transfer','POS','Other')),
  sale_date timestamptz not null default now(),
  notes text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references sales(id) on delete cascade,
  product_id uuid not null references products(id),
  quantity integer not null check (quantity > 0),
  unit_price numeric(12,2) not null,
  unit_cost_at_sale numeric(12,2) not null,
  subtotal numeric(12,2) not null
);

create table if not exists stock_movements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products(id) on delete cascade,
  movement_type text not null check (movement_type in ('Purchase','Sale','Stock Adjustment','Return','Damaged Goods')),
  quantity integer not null,
  previous_stock integer not null,
  new_stock integer not null,
  reference_id uuid,
  reference_type text,
  notes text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

-- Indexes
create index if not exists idx_products_category on products(category_id);
create index if not exists idx_products_supplier on products(supplier_id);
create index if not exists idx_sales_date on sales(sale_date);
create index if not exists idx_purchases_date on purchases(purchase_date);
create index if not exists idx_sale_items_sale on sale_items(sale_id);
create index if not exists idx_sale_items_product on sale_items(product_id);
create index if not exists idx_purchase_items_purchase on purchase_items(purchase_id);
create index if not exists idx_movements_product_date on stock_movements(product_id, created_at);

-- =====================================================
-- Transactional stock functions (all-or-nothing)
-- Any exception rolls back the whole call.
-- =====================================================

-- Record a sale: checks stock, locks rows, reduces stock, writes movements.
create or replace function record_sale(
  p_reference text, p_payment text, p_discount numeric, p_notes text, p_items jsonb
) returns uuid language plpgsql as $$
declare
  v_sale uuid; item jsonb; v_pid uuid; v_qty int;
  v_stock int; v_price numeric; v_cost numeric; v_sub numeric;
  v_total numeric := 0;
begin
  insert into sales(sale_reference, payment_method, discount, notes, created_by)
  values (p_reference, p_payment, coalesce(p_discount,0), p_notes, auth.uid())
  returning id into v_sale;

  for item in select * from jsonb_array_elements(p_items) loop
    v_pid := (item->>'product_id')::uuid;
    v_qty := (item->>'quantity')::int;
    if v_qty <= 0 then raise exception 'Quantity must be positive'; end if;

    select quantity, selling_price, cost_price into v_stock, v_price, v_cost
    from products where id = v_pid for update;
    if not found then raise exception 'Product not found'; end if;
    if v_stock < v_qty then raise exception 'Not enough stock (only % available)', v_stock; end if;

    v_sub := v_qty * v_price;
    insert into sale_items(sale_id, product_id, quantity, unit_price, unit_cost_at_sale, subtotal)
    values (v_sale, v_pid, v_qty, v_price, v_cost, v_sub);

    update products set quantity = quantity - v_qty, updated_at = now() where id = v_pid;

    insert into stock_movements(product_id, movement_type, quantity, previous_stock, new_stock,
                                reference_id, reference_type, notes, created_by)
    values (v_pid, 'Sale', -v_qty, v_stock, v_stock - v_qty, v_sale, 'sale', p_notes, auth.uid());

    v_total := v_total + v_sub;
  end loop;

  update sales set total_amount = greatest(v_total - coalesce(p_discount,0), 0) where id = v_sale;
  return v_sale;
end $$;

-- Record a purchase: increases stock, updates cost price, writes movements.
create or replace function record_purchase(
  p_reference text, p_supplier uuid, p_notes text, p_items jsonb
) returns uuid language plpgsql as $$
declare
  v_id uuid; item jsonb; v_pid uuid; v_qty int; v_cost numeric;
  v_old int; v_total numeric := 0;
begin
  insert into purchases(purchase_reference, supplier_id, notes, created_by)
  values (p_reference, p_supplier, p_notes, auth.uid())
  returning id into v_id;

  for item in select * from jsonb_array_elements(p_items) loop
    v_pid  := (item->>'product_id')::uuid;
    v_qty  := (item->>'quantity')::int;
    v_cost := (item->>'unit_cost')::numeric;
    if v_qty <= 0 or v_cost < 0 then raise exception 'Invalid purchase quantity or cost'; end if;

    select quantity into v_old from products where id = v_pid for update;
    if not found then raise exception 'Product not found'; end if;

    insert into purchase_items(purchase_id, product_id, quantity, unit_cost, subtotal)
    values (v_id, v_pid, v_qty, v_cost, v_qty * v_cost);

    update products set quantity = v_old + v_qty, cost_price = v_cost, updated_at = now()
    where id = v_pid;

    insert into stock_movements(product_id, movement_type, quantity, previous_stock, new_stock,
                                reference_id, reference_type, notes, created_by)
    values (v_pid, 'Purchase', v_qty, v_old, v_old + v_qty, v_id, 'purchase', p_notes, auth.uid());

    v_total := v_total + v_qty * v_cost;
  end loop;

  update purchases set total_amount = v_total where id = v_id;
  return v_id;
end $$;

-- Manual stock change (adjustment, return, damaged goods). p_change is signed.
create or replace function adjust_stock(
  p_product uuid, p_change int, p_type text, p_notes text
) returns void language plpgsql as $$
declare v_old int;
begin
  if p_change = 0 then raise exception 'Change cannot be zero'; end if;

  select quantity into v_old from products where id = p_product for update;
  if not found then raise exception 'Product not found'; end if;
  if v_old + p_change < 0 then raise exception 'Stock cannot go below zero'; end if;

  update products set quantity = v_old + p_change, updated_at = now() where id = p_product;

  insert into stock_movements(product_id, movement_type, quantity, previous_stock, new_stock,
                              reference_type, notes, created_by)
  values (p_product, p_type, p_change, v_old, v_old + p_change, 'adjustment', p_notes, auth.uid());
end $$;

-- =====================================================
-- Row Level Security: only signed-in users can touch data.
-- Anonymous (public) access is blocked everywhere.
-- =====================================================
do $$
declare t text;
begin
  foreach t in array array['categories','suppliers','products','purchases',
                           'purchase_items','sales','sale_items','stock_movements'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "staff_all" on %I', t);
    execute format('create policy "staff_all" on %I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;

revoke all on all functions in schema public from public, anon;
grant execute on function record_sale(text, text, numeric, text, jsonb) to authenticated;
grant execute on function record_purchase(text, uuid, text, jsonb) to authenticated;
grant execute on function adjust_stock(uuid, int, text, text) to authenticated;

-- Starter categories from the spec
insert into categories (name) values
  ('Food & Beverages'), ('Electronics'), ('Clothing'), ('Cosmetics'),
  ('Pharmaceuticals'), ('Stationery'), ('Household'), ('Other')
on conflict (name) do nothing;
