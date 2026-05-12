-- =========================================================
-- Clean It Wiki Operativa - SCHEMA BASE PARA SUPABASE NUEVO
-- Ejecutar completo en Supabase > SQL Editor > New query > Run.
-- No borra contenido existente. Crea tablas, funciones, triggers,
-- grants y políticas RLS necesarias para la app.
-- =========================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------
-- 1) TABLAS
-- ---------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text unique,
  full_name text,
  role text not null default 'admin' check (role in ('super_admin', 'admin')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'suspended')),
  approved boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.manual_sections (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  icon text,
  summary text,
  sort_order integer not null default 0,
  is_published boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.manual_steps (
  id uuid primary key default gen_random_uuid(),
  section_id uuid not null references public.manual_sections(id) on delete cascade,
  title text not null,
  body text not null default '',
  bullets jsonb not null default '[]'::jsonb,
  warnings jsonb not null default '[]'::jsonb,
  checklist jsonb not null default '[]'::jsonb,
  sort_order integer not null default 0,
  is_critical boolean not null default false,
  is_published boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_manual_sections_sort
on public.manual_sections(sort_order);

create index if not exists idx_manual_sections_slug
on public.manual_sections(slug);

create index if not exists idx_manual_steps_section_sort
on public.manual_steps(section_id, sort_order);

-- ---------------------------------------------------------
-- 2) FUNCIÓN GENÉRICA updated_at
-- ---------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists set_manual_sections_updated_at on public.manual_sections;
create trigger set_manual_sections_updated_at
  before update on public.manual_sections
  for each row execute procedure public.set_updated_at();

drop trigger if exists set_manual_steps_updated_at on public.manual_steps;
create trigger set_manual_steps_updated_at
  before update on public.manual_steps
  for each row execute procedure public.set_updated_at();

-- ---------------------------------------------------------
-- 3) FUNCIONES DE PERMISOS
-- ---------------------------------------------------------
-- Regla:
-- - super_admin edita siempre.
-- - admin edita solo si status = approved o approved = true.
-- - usuarios pendientes/suspendidos no editan.
-- - público/anon solo lee contenido publicado.

create or replace function public.can_edit_manual()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and (
        lower(trim(coalesce(p.role, ''))) = 'super_admin'
        or (
          lower(trim(coalesce(p.role, ''))) = 'admin'
          and (
            coalesce(p.approved, false) = true
            or lower(trim(coalesce(p.status, ''))) = 'approved'
          )
        )
      )
  );
$$;

create or replace function public.is_approved_admin()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select public.can_edit_manual();
$$;

create or replace function public.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and lower(trim(coalesce(p.role, ''))) = 'super_admin'
  );
$$;

grant execute on function public.can_edit_manual() to authenticated, anon;
grant execute on function public.is_approved_admin() to authenticated, anon;
grant execute on function public.is_super_admin() to authenticated, anon;

-- Diagnóstico útil desde Supabase o desde RPC.
create or replace function public.debug_my_permissions()
returns table (
  uid uuid,
  email text,
  role text,
  status text,
  approved boolean,
  can_edit boolean,
  is_super boolean
)
language sql
stable
security definer
set search_path = public, auth
as $$
  select
    auth.uid() as uid,
    p.email,
    p.role,
    p.status,
    p.approved,
    public.can_edit_manual() as can_edit,
    public.is_super_admin() as is_super
  from public.profiles p
  where p.id = auth.uid();
$$;

grant execute on function public.debug_my_permissions() to authenticated;

-- ---------------------------------------------------------
-- 4) PERFIL AUTOMÁTICO AL CREAR USUARIO
-- ---------------------------------------------------------
-- El primer usuario que se registre queda como super_admin aprobado.
-- Los siguientes quedan como admin pendiente.

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  first_profile boolean;
begin
  select not exists (select 1 from public.profiles) into first_profile;

  insert into public.profiles (id, email, full_name, role, status, approved)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', ''),
    case when first_profile then 'super_admin' else 'admin' end,
    case when first_profile then 'approved' else 'pending' end,
    first_profile
  )
  on conflict (id) do update set
    email = excluded.email,
    full_name = coalesce(public.profiles.full_name, excluded.full_name),
    updated_at = now();

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- Normaliza role/status/approved cada vez que se inserta o actualiza un perfil.
create or replace function public.normalize_profile_approval()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  new.role := lower(trim(coalesce(new.role, 'admin')));
  new.status := lower(trim(coalesce(new.status, 'pending')));

  if new.role = 'super_admin' then
    new.status := 'approved';
    new.approved := true;
  elsif new.role = 'admin' and (new.status = 'approved' or new.approved = true) then
    new.status := 'approved';
    new.approved := true;
  elsif new.status in ('pending', 'suspended') then
    new.approved := false;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists normalize_profile_approval_before_write on public.profiles;
create trigger normalize_profile_approval_before_write
  before insert or update on public.profiles
  for each row execute procedure public.normalize_profile_approval();

-- ---------------------------------------------------------
-- 5) GRANTS
-- ---------------------------------------------------------

grant usage on schema public to anon, authenticated;

grant select on public.manual_sections to anon, authenticated;
grant select on public.manual_steps to anon, authenticated;

grant select on public.profiles to authenticated;
grant update on public.profiles to authenticated;

grant insert, update, delete on public.manual_sections to authenticated;
grant insert, update, delete on public.manual_steps to authenticated;

-- ---------------------------------------------------------
-- 6) ROW LEVEL SECURITY
-- ---------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.manual_sections enable row level security;
alter table public.manual_steps enable row level security;

-- Se pueden re-ejecutar sin duplicar políticas.
drop policy if exists "profiles_select_own_or_admin" on public.profiles;
drop policy if exists "profiles_update_super_admin" on public.profiles;

drop policy if exists "sections_read_public_or_admin" on public.manual_sections;
drop policy if exists "sections_insert_admin" on public.manual_sections;
drop policy if exists "sections_update_admin" on public.manual_sections;
drop policy if exists "sections_delete_admin" on public.manual_sections;

drop policy if exists "steps_read_public_or_admin" on public.manual_steps;
drop policy if exists "steps_insert_admin" on public.manual_steps;
drop policy if exists "steps_update_admin" on public.manual_steps;
drop policy if exists "steps_delete_admin" on public.manual_steps;

-- Perfiles: cada usuario ve su perfil. Admins aprobados ven perfiles.
-- Solo super_admin puede aprobar, suspender o cambiar roles.
create policy "profiles_select_own_or_admin"
on public.profiles
for select
to authenticated
using (id = auth.uid() or public.can_edit_manual());

create policy "profiles_update_super_admin"
on public.profiles
for update
to authenticated
using (public.is_super_admin())
with check (public.is_super_admin());

-- Manual: lectura pública solo de contenido publicado.
-- Admins aprobados pueden ver, crear, editar y borrar todo.
create policy "sections_read_public_or_admin"
on public.manual_sections
for select
using (is_published = true or public.can_edit_manual());

create policy "sections_insert_admin"
on public.manual_sections
for insert
to authenticated
with check (public.can_edit_manual());

create policy "sections_update_admin"
on public.manual_sections
for update
to authenticated
using (public.can_edit_manual())
with check (public.can_edit_manual());

create policy "sections_delete_admin"
on public.manual_sections
for delete
to authenticated
using (public.can_edit_manual());

create policy "steps_read_public_or_admin"
on public.manual_steps
for select
using (is_published = true or public.can_edit_manual());

create policy "steps_insert_admin"
on public.manual_steps
for insert
to authenticated
with check (public.can_edit_manual());

create policy "steps_update_admin"
on public.manual_steps
for update
to authenticated
using (public.can_edit_manual())
with check (public.can_edit_manual());

create policy "steps_delete_admin"
on public.manual_steps
for delete
to authenticated
using (public.can_edit_manual());

-- ---------------------------------------------------------
-- 7) SI YA CREASTE USUARIOS ANTES DE EJECUTAR ESTE SQL
-- ---------------------------------------------------------
-- Reemplazá el email y ejecutá esta línea manualmente:
-- update public.profiles
-- set role = 'super_admin', status = 'approved', approved = true, updated_at = now()
-- where email = 'tu-email@empresa.com';

-- ---------------------------------------------------------
-- 8) VERIFICACIÓN FINAL
-- ---------------------------------------------------------

select 'schema_cleanit_ok' as status;
