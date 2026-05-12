-- Clean It Wiki Operativa - actualización V4
-- Ejecutar completo en Supabase > SQL Editor > New query > Run.
-- Objetivo: eliminar falsos bloqueos del panel admin y robustecer RLS.

create extension if not exists pgcrypto;

grant usage on schema public to anon, authenticated;
grant select on public.manual_sections to anon, authenticated;
grant select on public.manual_steps to anon, authenticated;
grant select on public.profiles to authenticated;
grant insert, update, delete on public.manual_sections to authenticated;
grant insert, update, delete on public.manual_steps to authenticated;
grant update on public.profiles to authenticated;

-- Asegura columnas usadas por el panel, por si el proyecto quedó con una versión vieja del schema.
alter table public.profiles add column if not exists approved boolean not null default false;
alter table public.profiles add column if not exists status text not null default 'pending';
alter table public.profiles add column if not exists role text not null default 'admin';
alter table public.profiles add column if not exists updated_at timestamptz not null default now();

-- Normalización inmediata de perfiles existentes.
-- Cualquier super_admin debe poder editar, sin depender del booleano interno.
update public.profiles
set role = lower(trim(role)),
    status = lower(trim(status)),
    updated_at = now()
where role is not null or status is not null;

update public.profiles
set status = 'approved',
    approved = true,
    updated_at = now()
where lower(trim(role)) = 'super_admin';

update public.profiles
set approved = true,
    updated_at = now()
where lower(trim(role)) in ('admin', 'super_admin')
  and lower(trim(status)) = 'approved';

update public.profiles
set status = 'approved',
    updated_at = now()
where lower(trim(role)) in ('admin', 'super_admin')
  and approved = true
  and lower(trim(status)) <> 'approved';

-- Función única de edición.
-- Regla: super_admin edita siempre; admin edita solo si está aprobado.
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

-- Diagnóstico opcional para ver qué está leyendo Supabase desde la sesión actual.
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

-- Mantiene status y approved alineados hacia adelante.
create or replace function public.normalize_profile_approval()
returns trigger
language plpgsql
security definer
set search_path = public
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

alter table public.profiles enable row level security;
alter table public.manual_sections enable row level security;
alter table public.manual_steps enable row level security;

-- Re-creación limpia de políticas.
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

-- Comprobación visual del estado actual de perfiles.
-- Al ejecutar el SQL, Supabase va a mostrar esta tabla al final.
select id, email, full_name, role, status, approved, updated_at
from public.profiles
order by created_at asc;
