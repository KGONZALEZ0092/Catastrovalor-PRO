-- =====================================================================
-- Viviendia · Esquema de Supabase
-- Ejecutar una vez en: Supabase → SQL Editor → New query → Run
-- Se puede volver a ejecutar sin romper nada (es idempotente).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. ANUNCIOS (datos públicos: los ve cualquiera)
-- ---------------------------------------------------------------------
create table if not exists public.listings (
  id                 uuid primary key default gen_random_uuid(),
  owner_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  status             text not null default 'published' check (status in ('published', 'hidden')),

  op                 text not null check (op in ('comprar', 'alquilar')),
  type               text not null check (type in ('Piso', 'Casa o chalet', 'Ático', 'Local o nave', 'Terreno')),
  title              text not null check (char_length(title) between 3 and 140),
  description        text not null default '' check (char_length(description) <= 4000),

  city               text not null default '' check (char_length(city) <= 120),
  province           text not null default '' check (char_length(province) <= 120),
  -- Lo que se muestra públicamente: la zona aproximada o la dirección exacta,
  -- según haya elegido el anunciante.
  display_address    text not null default '' check (char_length(display_address) <= 200),
  hide_exact_address boolean not null default true,
  -- Si la dirección está oculta, estas coordenadas ya vienen desplazadas
  -- unos metros desde el navegador.
  lat                double precision not null check (lat between -90 and 90),
  lng                double precision not null check (lng between -180 and 180),
  -- La referencia catastral identifica el inmueble exacto: solo se publica
  -- si el anunciante ha elegido mostrar la dirección exacta.
  rc                 text check (rc is null or rc ~ '^[0-9A-Z]{14}([0-9A-Z]{6})?$'),

  price              numeric(12, 2) not null check (price > 0 and price < 1000000000),
  area               numeric(10, 2) not null check (area > 0 and area < 1000000),
  rooms              smallint not null default 0 check (rooms between 0 and 50),
  baths              smallint not null default 0 check (baths between 0 and 50),
  extras             text[] not null default '{}' check (cardinality(extras) <= 20),
  photos             text[] not null default '{}' check (cardinality(photos) <= 15),

  constraint rc_only_if_exact_address check (rc is null or hide_exact_address = false)
);

create index if not exists listings_status_created_idx on public.listings (status, created_at desc);
create index if not exists listings_lat_lng_idx on public.listings (lat, lng);
create index if not exists listings_owner_idx on public.listings (owner_id);

-- ---------------------------------------------------------------------
-- 2. DATOS PRIVADOS DEL ANUNCIO (solo los ve su dueño)
-- ---------------------------------------------------------------------
create table if not exists public.listing_private (
  listing_id     uuid primary key references public.listings (id) on delete cascade,
  owner_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  exact_address  text not null default '' check (char_length(exact_address) <= 200),
  exact_lat      double precision check (exact_lat between -90 and 90),
  exact_lng      double precision check (exact_lng between -180 and 180),
  rc             text check (rc is null or rc ~ '^[0-9A-Z]{14}([0-9A-Z]{6})?$')
);

-- ---------------------------------------------------------------------
-- 3. updated_at automático
-- ---------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists listings_touch_updated_at on public.listings;
create trigger listings_touch_updated_at
  before update on public.listings
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------
-- 4. SEGURIDAD (Row Level Security)
-- ---------------------------------------------------------------------
alter table public.listings enable row level security;
alter table public.listing_private enable row level security;

drop policy if exists "listings: lectura pública de publicados" on public.listings;
create policy "listings: lectura pública de publicados"
  on public.listings for select
  to anon, authenticated
  using (status = 'published' or owner_id = (select auth.uid()));

drop policy if exists "listings: el usuario crea los suyos" on public.listings;
create policy "listings: el usuario crea los suyos"
  on public.listings for insert
  to authenticated
  with check (owner_id = (select auth.uid()));

drop policy if exists "listings: el dueño edita" on public.listings;
create policy "listings: el dueño edita"
  on public.listings for update
  to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

drop policy if exists "listings: el dueño borra" on public.listings;
create policy "listings: el dueño borra"
  on public.listings for delete
  to authenticated
  using (owner_id = (select auth.uid()));

drop policy if exists "listing_private: solo el dueño" on public.listing_private;
create policy "listing_private: solo el dueño"
  on public.listing_private for all
  to authenticated
  using (owner_id = (select auth.uid()))
  with check (
    owner_id = (select auth.uid())
    and exists (
      select 1 from public.listings l
      where l.id = listing_id and l.owner_id = (select auth.uid())
    )
  );

-- ---------------------------------------------------------------------
-- 4b. PERMISOS DE LA API
--    Los proyectos nuevos de Supabase no dan acceso automático a las tablas
--    nuevas: hay que concederlo. Las políticas de arriba siguen decidiendo
--    QUÉ filas puede ver o cambiar cada usuario.
-- ---------------------------------------------------------------------
grant usage on schema public to anon, authenticated;
grant select on public.listings to anon, authenticated;
grant insert, update, delete on public.listings to authenticated;
grant select, insert, update, delete on public.listing_private to authenticated;

-- ---------------------------------------------------------------------
-- 5. FOTOS (Supabase Storage)
--    Bucket público de lectura. Cada usuario solo puede subir y borrar
--    dentro de su carpeta: <id-de-usuario>/<id-del-anuncio>/<foto>.jpg
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('listing-photos', 'listing-photos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "listing-photos: subir en carpeta propia" on storage.objects;
create policy "listing-photos: subir en carpeta propia"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'listing-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "listing-photos: borrar en carpeta propia" on storage.objects;
create policy "listing-photos: borrar en carpeta propia"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'listing-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
