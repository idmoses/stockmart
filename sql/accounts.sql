-- =====================================================
-- StockSmart accounts, approval and admin roles
-- Run AFTER schema.sql: Supabase SQL Editor -> New query -> Run
-- =====================================================
create extension if not exists pgcrypto;

create table if not exists profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text,
  role text not null default 'pending' check (role in ('pending','staff','admin')),
  created_at timestamptz not null default now()
);

-- Admin password is stored as a bcrypt hash. Clients cannot read this table.
create table if not exists admin_secrets (
  id int primary key default 1 check (id = 1),
  password_hash text not null
);

alter table profiles enable row level security;
alter table admin_secrets enable row level security;  -- no policies = no client access

-- Helper functions (security definer avoids RLS recursion)
create or replace function is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'admin');
$$;
create or replace function is_approved() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('staff','admin'));
$$;

-- Every new sign-up gets a profile (role = pending until an admin approves)
create or replace function handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, email, full_name)
  values (new.id, new.email, new.raw_user_meta_data->>'full_name')
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();

-- Profiles: users see their own row, admins see all
drop policy if exists "own profile" on profiles;
create policy "own profile" on profiles for select to authenticated using (id = auth.uid());
drop policy if exists "admins read profiles" on profiles;
create policy "admins read profiles" on profiles for select to authenticated using (is_admin());

-- Inventory data: only approved staff and admins
do $$ declare t text; begin
  foreach t in array array['categories','suppliers','products','purchases','purchase_items','sales','sale_items','stock_movements'] loop
    execute format('drop policy if exists "staff_all" on %I', t);
    execute format('drop policy if exists "approved_all" on %I', t);
    execute format('create policy "approved_all" on %I for all to authenticated using (is_approved()) with check (is_approved())', t);
  end loop;
end $$;

-- Admin password: CHANGE the placeholder below before going live
insert into admin_secrets (id, password_hash)
values (1, crypt('change-this-admin-password', gen_salt('bf')))
on conflict (id) do nothing;
-- To change it later, run:
-- update admin_secrets set password_hash = crypt('your-new-password', gen_salt('bf')) where id = 1;

-- Role changes: admin only, and the admin password is checked every time
create or replace function set_user_role(p_user uuid, p_role text, p_admin_password text)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not is_admin() then raise exception 'Only admins can change roles'; end if;
  if not exists (select 1 from admin_secrets where id = 1 and password_hash = crypt(p_admin_password, password_hash)) then
    raise exception 'Incorrect admin password';
  end if;
  if p_user = auth.uid() then raise exception 'You cannot change your own role'; end if;
  if p_role not in ('pending','staff','admin') then raise exception 'Invalid role'; end if;
  update profiles set role = p_role where id = p_user;
end $$;

revoke all on function is_admin(), is_approved(), handle_new_user(), set_user_role(uuid, text, text) from public, anon;
grant execute on function is_admin(), is_approved(), set_user_role(uuid, text, text) to authenticated;

-- Accounts that already exist keep their access (run once)
insert into profiles (id, email, role)
select id, email, 'staff' from auth.users
on conflict (id) do nothing;

-- FIRST ADMIN: sign up in the app, then run this with your email:
-- update profiles set role = 'admin' where email = 'you@example.com';

-- Check the admin password before opening the admin dashboard
create or replace function verify_admin_password(p_admin_password text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select is_admin() and exists (
    select 1 from admin_secrets where id = 1 and password_hash = crypt(p_admin_password, password_hash)
  );
$$;
revoke all on function verify_admin_password(text) from public, anon;
grant execute on function verify_admin_password(text) to authenticated;
