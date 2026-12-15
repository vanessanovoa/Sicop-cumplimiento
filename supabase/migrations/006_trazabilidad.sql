-- SICOP · trazabilidad de entidades: quién y cuándo las dio de alta, las archivó y las reactivó.
-- Ya existían creada_en, archivada_en y archivada_por. Se suma creada_por, reactivada_en y reactivada_por.
-- Las entidades que ya estaban cargadas quedan sin «creada_por» (no se sabe quién fue); la fecha de alta (creada_en) sí la tienen.

alter table public.entidades add column if not exists creada_por uuid references auth.users(id);
alter table public.entidades add column if not exists reactivada_en timestamptz;
alter table public.entidades add column if not exists reactivada_por uuid references auth.users(id);

-- Alta: queda a nombre de quien la crea (también por importación o carga desde la ficha), sin posibilidad de atribuirla a otra persona.
create or replace function public.trg_entidades_alta() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.creada_por := auth.uid();
  new.reactivada_en := null; new.reactivada_por := null;
  return new;
end $$;
drop trigger if exists entidades_alta on public.entidades;
create trigger entidades_alta before insert on public.entidades
  for each row execute function public.trg_entidades_alta();

-- Guardia (reemplaza la de 005): mismas reglas de archivado/restauración, y al REACTIVAR (archivada -> activa)
-- queda la fecha y el usuario. Nadie puede cambiar a mano creada_*/reactivada_*.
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
  new.creada_en := old.creada_en; new.creada_por := old.creada_por;
  if old.archivada_en is not null and new.archivada_en is null then
    new.reactivada_en := now(); new.reactivada_por := auth.uid();
  else
    new.reactivada_en := old.reactivada_en; new.reactivada_por := old.reactivada_por;
  end if;
  new.actualizada_en := now();
  new.actualizada_por := auth.uid();
  return new;
end $$;
