-- =====================================================================
-- Viviendia Pro · Tablas para agentes e inmobiliarias
-- Ejecutar DESPUÉS de schema.sql, en: Supabase → SQL Editor → New query → Run
-- Se puede volver a ejecutar sin romper nada (es idempotente).
--
--   agent_profiles   marca del agente (nombre, teléfono, color, logo)
--   subscriptions    plan contratado (solo lo escribe el webhook de Stripe)
--   agencies         agencias y sus miembros (cartera compartida)
--   crm_properties   cartera de inmuebles
--   crm_buyers       compradores y lo que buscan
--   leads            contactos del widget «¿Cuánto vale tu casa?»
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. PERFIL DEL AGENTE
-- ---------------------------------------------------------------------
create table if not exists public.agent_profiles (
  user_id    uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  name       text not null default '' check (char_length(name) <= 120),
  agency     text not null default '' check (char_length(agency) <= 120),
  phone      text not null default '' check (char_length(phone) <= 40),
  email      text not null default '' check (char_length(email) <= 160),
  web        text not null default '' check (char_length(web) <= 200),
  color      text not null default '#6d28d9' check (color ~ '^#[0-9a-fA-F]{6}$'),
  -- Logo reducido en el navegador (data:image/...), máx. ~300 KB
  logo_data  text check (logo_data is null or (logo_data like 'data:image/%' and char_length(logo_data) <= 400000)),
  updated_at timestamptz not null default now()
);
alter table public.agent_profiles enable row level security;
drop policy if exists "agent_profiles: solo el dueño" on public.agent_profiles;
create policy "agent_profiles: solo el dueño" on public.agent_profiles
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------------------------------------------------------------------
-- 2. SUSCRIPCIONES (las escribe solo el webhook de Stripe con la clave secreta)
-- ---------------------------------------------------------------------
create table if not exists public.subscriptions (
  user_id                uuid primary key references auth.users (id) on delete cascade,
  plan                   text not null default 'free' check (plan in ('free', 'pro', 'agencia')),
  status                 text not null default 'inactive',
  current_period_end     timestamptz,
  stripe_customer_id     text,
  stripe_subscription_id text,
  updated_at             timestamptz not null default now()
);
alter table public.subscriptions enable row level security;
drop policy if exists "subscriptions: el usuario ve la suya" on public.subscriptions;
create policy "subscriptions: el usuario ve la suya" on public.subscriptions
  for select to authenticated using (user_id = auth.uid());
-- Sin políticas de escritura: los usuarios no pueden darse de alta un plan a sí mismos.

-- ---------------------------------------------------------------------
-- 3. AGENCIAS
-- ---------------------------------------------------------------------
create table if not exists public.agencies (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(name) between 2 and 120),
  join_code  text not null unique default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
  owner_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.agency_members (
  agency_id  uuid not null references public.agencies (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  role       text not null default 'agent' check (role in ('owner', 'agent')),
  created_at timestamptz not null default now(),
  primary key (agency_id, user_id)
);
alter table public.agencies enable row level security;
alter table public.agency_members enable row level security;

-- Agencias del usuario actual (security definer para no entrar en bucle con las políticas)
create or replace function public.my_agency_ids()
returns setof uuid language sql stable security definer set search_path = public as $$
  select agency_id from public.agency_members where user_id = auth.uid()
$$;

drop policy if exists "agencies: los miembros la ven" on public.agencies;
create policy "agencies: los miembros la ven" on public.agencies
  for select to authenticated using (id in (select public.my_agency_ids()));
drop policy if exists "agencies: el responsable la edita" on public.agencies;
create policy "agencies: el responsable la edita" on public.agencies
  for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
drop policy if exists "agency_members: ver los de mis agencias" on public.agency_members;
create policy "agency_members: ver los de mis agencias" on public.agency_members
  for select to authenticated using (agency_id in (select public.my_agency_ids()));
drop policy if exists "agency_members: salir o expulsar" on public.agency_members;
create policy "agency_members: salir o expulsar" on public.agency_members
  for delete to authenticated using (
    user_id = auth.uid()
    or agency_id in (select id from public.agencies where owner_id = auth.uid())
  );

-- Crear una agencia (el creador queda como responsable)
create or replace function public.create_agency(p_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'Inicia sesión primero'; end if;
  if exists (select 1 from agency_members where user_id = auth.uid()) then
    raise exception 'Ya perteneces a una agencia';
  end if;
  insert into agencies (name, owner_id) values (trim(p_name), auth.uid()) returning id into v_id;
  insert into agency_members (agency_id, user_id, role) values (v_id, auth.uid(), 'owner');
  return v_id;
end $$;

-- Unirse a una agencia con su código
create or replace function public.join_agency(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'Inicia sesión primero'; end if;
  select id into v_id from agencies where join_code = upper(trim(p_code));
  if v_id is null then raise exception 'Código no válido'; end if;
  if exists (select 1 from agency_members where user_id = auth.uid()) then
    raise exception 'Ya perteneces a una agencia';
  end if;
  insert into agency_members (agency_id, user_id, role) values (v_id, auth.uid(), 'agent');
  return v_id;
end $$;

revoke all on function public.create_agency(text) from public, anon;
revoke all on function public.join_agency(text) from public, anon;
grant execute on function public.create_agency(text) to authenticated;
grant execute on function public.join_agency(text) to authenticated;
grant execute on function public.my_agency_ids() to authenticated;

-- ---------------------------------------------------------------------
-- 4. CARTERA Y COMPRADORES (del agente, compartidos con su agencia)
-- ---------------------------------------------------------------------
create table if not exists public.crm_properties (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  agency_id   uuid references public.agencies (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  rc          text not null default '' check (char_length(rc) <= 20),
  address     text not null default '' check (char_length(address) <= 300),
  municipio   text not null default '' check (char_length(municipio) <= 120),
  lat         double precision check (lat is null or lat between -90 and 90),
  lng         double precision check (lng is null or lng between -180 and 180),
  status      text not null default 'captacion'
              check (status in ('captacion', 'encargo', 'en_venta', 'reservado', 'vendido', 'descartado')),
  sup         numeric(10, 2) check (sup is null or sup >= 0),
  price       numeric(12, 2) check (price is null or price >= 0),
  owner_name  text not null default '' check (char_length(owner_name) <= 120),
  owner_phone text not null default '' check (char_length(owner_phone) <= 40),
  notes       text not null default '' check (char_length(notes) <= 4000),
  docs        jsonb not null default '{}'::jsonb
);

create table if not exists public.crm_buyers (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  agency_id  uuid references public.agencies (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  name       text not null check (char_length(name) between 1 and 120),
  phone      text not null default '' check (char_length(phone) <= 40),
  email      text not null default '' check (char_length(email) <= 160),
  op         text not null default 'comprar' check (op in ('comprar', 'alquilar')),
  type       text not null default 'Cualquiera' check (char_length(type) <= 40),
  zones      text not null default '' check (char_length(zones) <= 400),
  max_price  numeric(12, 2),
  min_area   numeric(10, 2),
  min_rooms  smallint,
  notes      text not null default '' check (char_length(notes) <= 4000),
  seen_ids   jsonb not null default '[]'::jsonb
);

-- Al crear: se asigna la agencia del autor. Al editar: no se cambia el autor ni la agencia.
create or replace function public.crm_set_owner()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.owner_id := auth.uid();
    new.agency_id := (select agency_id from agency_members where user_id = auth.uid() limit 1);
  else
    new.owner_id := old.owner_id;
    new.agency_id := old.agency_id;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists crm_properties_owner on public.crm_properties;
create trigger crm_properties_owner before insert or update on public.crm_properties
  for each row execute function public.crm_set_owner();
drop trigger if exists crm_buyers_owner on public.crm_buyers;
create trigger crm_buyers_owner before insert or update on public.crm_buyers
  for each row execute function public.crm_set_owner();

alter table public.crm_properties enable row level security;
alter table public.crm_buyers enable row level security;

do $$
declare t text;
begin
  foreach t in array array['crm_properties', 'crm_buyers'] loop
    execute format('drop policy if exists "%1$s: ver los míos y los de mi agencia" on public.%1$s', t);
    execute format('create policy "%1$s: ver los míos y los de mi agencia" on public.%1$s for select to authenticated
      using (owner_id = auth.uid() or agency_id in (select public.my_agency_ids()))', t);
    execute format('drop policy if exists "%1$s: crear los míos" on public.%1$s', t);
    execute format('create policy "%1$s: crear los míos" on public.%1$s for insert to authenticated
      with check (owner_id = auth.uid())', t);
    execute format('drop policy if exists "%1$s: editar los míos y los de mi agencia" on public.%1$s', t);
    execute format('create policy "%1$s: editar los míos y los de mi agencia" on public.%1$s for update to authenticated
      using (owner_id = auth.uid() or agency_id in (select public.my_agency_ids()))
      with check (owner_id = auth.uid() or agency_id in (select public.my_agency_ids()))', t);
    execute format('drop policy if exists "%1$s: borrar los míos" on public.%1$s', t);
    execute format('create policy "%1$s: borrar los míos" on public.%1$s for delete to authenticated
      using (owner_id = auth.uid())', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 5. CONTACTOS DEL WIDGET (cualquiera puede enviar uno; solo lo ve su agente)
-- ---------------------------------------------------------------------
create table if not exists public.leads (
  id         uuid primary key default gen_random_uuid(),
  agent_id   uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  source     text not null default 'widget' check (char_length(source) <= 40),
  name       text not null check (char_length(name) between 1 and 120),
  phone      text not null default '' check (char_length(phone) <= 40),
  email      text not null default '' check (char_length(email) <= 160),
  message    text not null default '' check (char_length(message) <= 1000),
  address    text not null default '' check (char_length(address) <= 300),
  municipio  text not null default '' check (char_length(municipio) <= 120),
  rc         text not null default '' check (char_length(rc) <= 20),
  lat        double precision,
  lng        double precision,
  sup        numeric(10, 2),
  estimate   numeric(14, 2),
  consent    boolean not null check (consent),
  seen       boolean not null default false,
  check (phone <> '' or email <> '')
);
alter table public.leads enable row level security;
drop policy if exists "leads: cualquiera envía uno" on public.leads;
create policy "leads: cualquiera envía uno" on public.leads
  for insert to anon, authenticated with check (consent and not seen);
drop policy if exists "leads: el agente ve los suyos" on public.leads;
create policy "leads: el agente ve los suyos" on public.leads
  for select to authenticated using (agent_id = auth.uid());
drop policy if exists "leads: el agente los marca" on public.leads;
create policy "leads: el agente los marca" on public.leads
  for update to authenticated using (agent_id = auth.uid()) with check (agent_id = auth.uid());
drop policy if exists "leads: el agente los borra" on public.leads;
create policy "leads: el agente los borra" on public.leads
  for delete to authenticated using (agent_id = auth.uid());

-- ---------------------------------------------------------------------
-- 6. PERMISOS (los proyectos nuevos de Supabase no los dan por defecto)
-- ---------------------------------------------------------------------
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.agent_profiles, public.crm_properties, public.crm_buyers to authenticated;
grant select on public.subscriptions, public.agencies, public.agency_members to authenticated;
grant update on public.agencies to authenticated;
grant delete on public.agency_members to authenticated;
grant insert on public.leads to anon, authenticated;
grant select, update, delete on public.leads to authenticated;
