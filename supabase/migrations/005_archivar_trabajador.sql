-- SICOP · el trabajador también puede ARCHIVAR; restaurar y eliminar siguen siendo solo del administrador.
-- Reemplaza el trigger y la función de 002/003 (create or replace: es seguro volver a ejecutarla).

-- Cambiar archivada_en / archivada_por:
--   · archivar (activa -> archivada, a nombre propio): administrador o trabajador;
--   · restaurar (archivada -> activa) o tocar una ya archivada: solo administrador.
create or replace function public.trg_entidades_guardia() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.archivada_en is distinct from old.archivada_en or new.archivada_por is distinct from old.archivada_por)
     and not public.soy_admin() then
    if not (public.puedo_editar() and old.archivada_en is null and new.archivada_en is not null) then
      raise exception 'Solo un administrador puede restaurar' using errcode = '42501';
    end if;
    new.archivada_por := auth.uid();   -- el trabajador no puede atribuirle el archivado a otra persona
  end if;
  if new.org_id <> old.org_id or new.tipo <> old.tipo then
    raise exception 'No se puede cambiar la organización ni el tipo de una entidad' using errcode = '42501';
  end if;
  new.actualizada_en := now();
  new.actualizada_por := auth.uid();
  return new;
end $$;

create or replace function public.archivar_entidad(p_id uuid, p_archivar boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_archivar then
    if not public.puedo_editar() then raise exception 'Sin permiso para archivar' using errcode = '42501'; end if;
  elsif not public.soy_admin() then
    raise exception 'Solo un administrador puede restaurar' using errcode = '42501';
  end if;
  update public.entidades set archivada_en = case when p_archivar then now() end,
    archivada_por = case when p_archivar then auth.uid() end where id = p_id;
end $$;
revoke all on function public.archivar_entidad(uuid, boolean) from public, anon;
grant execute on function public.archivar_entidad(uuid, boolean) to authenticated;
