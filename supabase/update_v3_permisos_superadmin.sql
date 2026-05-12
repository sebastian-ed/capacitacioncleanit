-- Clean It Wiki Operativa - actualización V3
-- Ejecutar completo en Supabase > SQL Editor > New query > Run.
-- Corrige el caso en el que el usuario figura como super_admin / approved,
-- pero el booleano interno approved quedó en false y bloquea edición por RLS.

create extension if not exists pgcrypto;

grant usage on schema public to anon, authenticated;
grant select on public.manual_sections to anon, authenticated;
grant select on public.manual_steps to anon, authenticated;
grant select on public.profiles to authenticated;
grant insert, update, delete on public.manual_sections to authenticated;
grant insert, update, delete on public.manual_steps to authenticated;
grant update on public.profiles to authenticated;

-- Normalización inmediata de perfiles existentes.
-- Todo super_admin debe quedar aprobado sí o sí.
update public.profiles
set status = 'approved',
    approved = true,
    updated_at = now()
where role = 'super_admin';

-- Si un admin ya figuraba como approved por estado, sincronizamos el booleano.
update public.profiles
set approved = true,
    updated_at = now()
where role in ('admin', 'super_admin')
  and status = 'approved';

-- Si un admin tenía booleano approved=true pero estado pendiente, lo sincronizamos.
update public.profiles
set status = 'approved',
    updated_at = now()
where role in ('admin', 'super_admin')
  and approved = true
  and status <> 'approved';

-- Funciones RLS más tolerantes: rol válido + aprobado por estado O por booleano.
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
      and p.role in ('admin', 'super_admin')
      and (p.approved = true or p.status = 'approved')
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
      and p.role = 'super_admin'
      and (p.approved = true or p.status = 'approved')
  );
$$;

grant execute on function public.is_approved_admin() to authenticated, anon;
grant execute on function public.is_super_admin() to authenticated, anon;

-- Mantiene status y approved alineados hacia adelante.
create or replace function public.normalize_profile_approval()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role = 'super_admin' then
    new.status := 'approved';
    new.approved := true;
  elsif new.status = 'approved' and new.role = 'admin' then
    new.approved := true;
  elsif new.approved = true and new.role = 'admin' then
    new.status := 'approved';
  elsif new.status = 'suspended' then
    new.approved := false;
  elsif new.status = 'pending' then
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

-- Re-creación segura de políticas por si quedó una versión anterior.
alter table public.profiles enable row level security;
alter table public.manual_sections enable row level security;
alter table public.manual_steps enable row level security;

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
