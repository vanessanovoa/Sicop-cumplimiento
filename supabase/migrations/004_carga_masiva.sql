-- SICOP · carga masiva: aplica un mismo documento (fecha y/o marcas) a muchas entidades de una organización en una sola transacción.
-- Ej.: cuota del seguro de varios dominios, capacitación o entrega de EPP de varios empleados.
-- Crea el documento si la entidad no lo tiene y actualiza el que ya existe (conserva la observación). Devuelve cuántas entidades se tocaron.
create or replace function public.carga_masiva_documento(
  p_org uuid, p_entidades uuid[], p_documento text, p_requerido boolean,
  p_vencimiento date, p_presentado boolean default false, p_no_aplica boolean default false)
returns int language plpgsql security definer set search_path = public as $$
declare v_ids uuid[]; n int;
begin
  if not public.puedo_editar() then raise exception 'Sin permiso para editar' using errcode = '42501'; end if;
  if coalesce(trim(p_documento), '') = '' then raise exception 'Falta el nombre del documento'; end if;
  if p_vencimiento is null and not coalesce(p_presentado, false) and not coalesce(p_no_aplica, false) then
    raise exception 'Indicá una fecha o una marca'; end if;
  if coalesce(array_length(p_entidades, 1), 0) = 0 then raise exception 'No elegiste ninguna entidad'; end if;

  -- solo entidades activas de esa organización (cualquier otra hace fallar todo: nada queda a medias)
  select array_agg(id) into v_ids from public.entidades
    where id = any(p_entidades) and org_id = p_org and archivada_en is null and tipo in ('empleado', 'vehiculo');
  if coalesce(array_length(v_ids, 1), 0) <> (select count(distinct x) from unnest(p_entidades) x) then
    raise exception 'Alguna entidad no existe, está archivada o no pertenece a la organización'; end if;

  insert into public.documentos (entidad_id, nombre, requerido, vencimiento, presentado, no_aplica, obs, actualizado_por)
  select i, trim(p_documento), coalesce(p_requerido, true), p_vencimiento, coalesce(p_presentado, false), coalesce(p_no_aplica, false), '', auth.uid()
  from unnest(v_ids) i
  on conflict (entidad_id, nombre) do update set vencimiento = excluded.vencimiento, presentado = excluded.presentado,
    no_aplica = excluded.no_aplica, requerido = excluded.requerido;
  get diagnostics n = row_count;

  update public.entidades set actualizada_en = now(), actualizada_por = auth.uid() where id = any(v_ids);
  return n;
end $$;
revoke all on function public.carga_masiva_documento(uuid, uuid[], text, boolean, date, boolean, boolean) from public, anon;
grant execute on function public.carga_masiva_documento(uuid, uuid[], text, boolean, date, boolean, boolean) to authenticated;
