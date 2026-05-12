-- Clean It Wiki Operativa - actualización V2
-- Ejecutar en Supabase SQL Editor sobre una instalación existente.
-- Corrige permisos explícitos de lectura/escritura y asegura políticas para crear, editar y eliminar secciones/pasos.

create extension if not exists pgcrypto;

grant usage on schema public to anon, authenticated;
grant select on public.manual_sections to anon, authenticated;
grant select on public.manual_steps to anon, authenticated;
grant select on public.profiles to authenticated;
grant insert, update, delete on public.manual_sections to authenticated;
grant insert, update, delete on public.manual_steps to authenticated;
grant update on public.profiles to authenticated;

alter table public.profiles enable row level security;
alter table public.manual_sections enable row level security;
alter table public.manual_steps enable row level security;

create or replace function public.is_approved_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.approved = true
      and p.status = 'approved'
      and p.role in ('admin', 'super_admin')
  );
$$;

create or replace function public.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.approved = true
      and p.status = 'approved'
      and p.role = 'super_admin'
  );
$$;

grant execute on function public.is_approved_admin() to authenticated, anon;
grant execute on function public.is_super_admin() to authenticated, anon;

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
using (id = auth.uid() or public.is_approved_admin());

create policy "profiles_update_super_admin"
on public.profiles
for update
to authenticated
using (public.is_super_admin())
with check (public.is_super_admin());

create policy "sections_read_public_or_admin"
on public.manual_sections
for select
using (is_published = true or public.is_approved_admin());

create policy "sections_insert_admin"
on public.manual_sections
for insert
to authenticated
with check (public.is_approved_admin());

create policy "sections_update_admin"
on public.manual_sections
for update
to authenticated
using (public.is_approved_admin())
with check (public.is_approved_admin());

create policy "sections_delete_admin"
on public.manual_sections
for delete
to authenticated
using (public.is_approved_admin());

create policy "steps_read_public_or_admin"
on public.manual_steps
for select
using (is_published = true or public.is_approved_admin());

create policy "steps_insert_admin"
on public.manual_steps
for insert
to authenticated
with check (public.is_approved_admin());

create policy "steps_update_admin"
on public.manual_steps
for update
to authenticated
using (public.is_approved_admin())
with check (public.is_approved_admin());

create policy "steps_delete_admin"
on public.manual_steps
for delete
to authenticated
using (public.is_approved_admin());
