-- SICOP · subcontratistas: una organización puede ser subcontratista de otra (su «empresa principal»).
-- Cada una se controla por separado (sus propias entidades, documentos e informes); el vínculo solo deja constancia de la unión.
-- Una empresa puede tener varios subcontratistas, y cada uno puede ser una empresa o una persona. Un solo nivel.

alter table public.organizaciones add column if not exists tipo text not null default 'empresa';
alter table public.organizaciones add column if not exists contratista_id uuid references public.organizaciones(id);
do $$ begin
  alter table public.organizaciones add constraint organizaciones_tipo_chk check (tipo in ('empresa','persona'));
exception when duplicate_object then null; end $$;
create index if not exists organizaciones_contratista_idx on public.organizaciones (contratista_id);

create or replace function public.trg_organizaciones_vinculo() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_padre public.organizaciones;
begin
  if new.contratista_id is null then return new; end if;
  if new.contratista_id = new.id then raise exception 'Una organización no puede ser subcontratista de sí misma'; end if;
  select * into v_padre from public.organizaciones where id = new.contratista_id;
  if not found then raise exception 'La empresa principal no existe'; end if;
  if v_padre.contratista_id is not null then
    raise exception '«%» ya es subcontratista de otra: solo se admite un nivel', v_padre.nombre;
  end if;
  if exists (select 1 from public.organizaciones where contratista_id = new.id) then
    raise exception '«%» tiene subcontratistas: no puede ser, a su vez, subcontratista', new.nombre;
  end if;
  return new;
end $$;
drop trigger if exists organizaciones_vinculo on public.organizaciones;
create trigger organizaciones_vinculo before insert or update on public.organizaciones
  for each row execute function public.trg_organizaciones_vinculo();

-- Que la API de Supabase (PostgREST) vea enseguida las columnas nuevas (si no, falla con «Could not find the 'contratista_id' column … in the schema cache»).
notify pgrst, 'reload schema';
