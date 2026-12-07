// Modelo de datos del cliente: entidades con documentos, y su conversión a filas del motor de reglas y desde el Excel.
import { esPendiente, parsearFecha } from "./rules.js";
import { norm } from "./loader.js";

// grupoEtiqueta = campo `subgrupo` (en empleados, la distribuidora). sucursalEtiqueta: solo empleados, la sucursal va aparte (`datos.sucursal`).
export const TIPOS = {
  empleado:  { categoria: "Empleados",   singular: "Empleado",  plural: "Empleados",   idEtiqueta: "CUIL",    nombreEtiqueta: "Apellido y nombre", grupoEtiqueta: "Distribuidora", sucursalEtiqueta: "Sucursal" },
  vehiculo:  { categoria: "Vehículos",   singular: "Vehículo",  plural: "Vehículos",   idEtiqueta: "Dominio", nombreEtiqueta: "Marca y modelo",    grupoEtiqueta: "Lugar de residencia" },
  proveedor: { categoria: "Proveedores", singular: "Requisito", plural: "Proveedores", idEtiqueta: "",        nombreEtiqueta: "Documento",         grupoEtiqueta: "Requisito" },
};
/** Datos propios del empleado que se guardan en `entidades.datos` (vienen de las columnas Puesto, Area, Sucursal, Fecha de Nac. y Fecha de alta del Excel). */
export const CAMPOS_EMPLEADO = [
  { k: "puesto", etiqueta: "Puesto", tipo: "text" },
  { k: "area", etiqueta: "Área", tipo: "text" },
  { k: "sucursal", etiqueta: "Sucursal", tipo: "text" },
  { k: "fecha_nacimiento", etiqueta: "Fecha de nacimiento", tipo: "date" },
  { k: "fecha_ingreso", etiqueta: "Fecha de ingreso", tipo: "date" },
];
/** Texto en el que busca el buscador de las listas. */
export const textoBusqueda = (e) => `${e.etiqueta} ${e.tipo === "proveedor" || String(e.identificador).startsWith("~") ? "" : e.identificador} ${e.subgrupo ?? ""} ${e.datos?.sucursal ?? ""} ${e.datos?.puesto ?? ""} ${e.datos?.area ?? ""}`.toLowerCase();
export const TIPO_DE_CATEGORIA = Object.fromEntries(Object.entries(TIPOS).map(([t, v]) => [v.categoria, t]));
const NA = new Set(["na", "n/a", "n.a.", "no aplica", "-", "--"]);

const isoAFecha = (iso) => iso ? new Date(`${iso}T00:00:00Z`) : null;
const fechaAIso = (d) => d.toISOString().slice(0, 10);

/** Identificador estable de una entidad. Los empleados sin CUIL usan "~nombre". */
export function claveEntidad(tipo, id, etiqueta, subgrupo) {
  if (tipo === "proveedor") return `${subgrupo}|${etiqueta}`;
  return id || `~${norm(etiqueta)}`;
}
const idVisible = (e) => e.tipo === "proveedor" || String(e.identificador).startsWith("~") ? "" : e.identificador;

/** entidades -> filas del motor de reglas (mismo formato que produce loader.leerExcel). */
export function entidadesAFilas(entidades, nombreOrg) {
  const filas = [];
  for (const e of entidades) {
    if (e.archivada_en) continue;
    const base = { empresa: nombreOrg(e.org_id), categoria: TIPOS[e.tipo].categoria, subgrupo: e.subgrupo || "", entidad: e.etiqueta, id: idVisible(e) };
    for (const d of e.documentos || [])
      filas.push({ ...base, documento: d.nombre, valor: d.no_aplica ? "NA" : isoAFecha(d.vencimiento), flag: !!d.presentado, requerido: !!d.requerido });
  }
  return filas;
}

/** Filas del Excel -> entidades listas para importar. Devuelve {entidades, avisos}. */
export function filasAEntidades(filas) {
  const mapa = new Map(), avisos = [];
  for (const f of filas) {
    const tipo = TIPO_DE_CATEGORIA[f.categoria];
    if (!tipo) continue;
    const identificador = claveEntidad(tipo, f.id, f.entidad, f.subgrupo);
    const k = `${tipo}|${identificador}`;
    let e = mapa.get(k);
    if (!e) {
      e = { tipo, etiqueta: f.entidad, identificador, subgrupo: f.subgrupo || "", datos: { ...(f.datos || {}) }, documentos: [] };
      mapa.set(k, e);
    } else if (e.documentos.some((d) => d.nombre === f.documento)) {
      avisos.push(`${TIPOS[tipo].singular} repetido en el archivo (${f.entidad}): se usa la última fila.`);
    }
    e.documentos = e.documentos.filter((d) => d.nombre !== f.documento);
    const v = f.valor, doc = { nombre: f.documento, requerido: !!f.requerido, vencimiento: null, presentado: !!f.flag, no_aplica: false };
    if (v instanceof Date) doc.vencimiento = fechaAIso(v);
    else if (typeof v === "string") {
      const fecha = parsearFecha(v);
      if (fecha) doc.vencimiento = fechaAIso(fecha);
      else if (NA.has(v.trim().toLowerCase())) doc.no_aplica = true;
      else if (esPendiente(v)) doc.presentado = true;
    }
    e.documentos.push(doc);
  }
  return { entidades: [...mapa.values()], avisos: [...new Set(avisos)] };
}

/** Diferencias entre los documentos cargados de `e` y los que trae el Excel para `n` (misma entidad). */
function cambiosDocumentos(e, n) {
  const out = [], base = { entidad: e.etiqueta, tipoEntidad: e.tipo };
  const previos = new Map((e.documentos || []).map((d) => [d.nombre, d]));
  const trae = new Set();
  for (const d of n.documentos || []) {
    trae.add(d.nombre);
    const p = previos.get(d.nombre);
    if (!p) { out.push({ ...base, documento: d.nombre, tipo: "nuevo", antes: null, despues: d.vencimiento || null }); continue; }
    const a = p.vencimiento || null, b = d.vencimiento || null;
    if (a !== b) out.push({ ...base, documento: d.nombre, tipo: "fecha", antes: a, despues: b });
    const marca = (x) => `${x.presentado ? "Pendiente" : ""}${x.no_aplica ? " No aplica" : ""}`.trim();
    if (marca(p) !== marca(d)) out.push({ ...base, documento: d.nombre, tipo: "marca", antes: marca(p) || "—", despues: marca(d) || "—" });
  }
  for (const p of previos.values()) if (!trae.has(p.nombre)) out.push({ ...base, documento: p.nombre, tipo: "quitado", antes: p.vencimiento || null, despues: null });
  return out;
}

/** ¿Cambian los datos propios del empleado (distribuidora, puesto, área, sucursal, fechas) al importar `n` sobre `e`? */
function cambianDatos(e, n) {
  if (e.tipo !== "empleado") return false;
  const v = (x) => x ?? "";
  return v(e.subgrupo) !== v(n.subgrupo) || CAMPOS_EMPLEADO.some((c) => v(e.datos?.[c.k]) !== v(n.datos?.[c.k]));
}

/**
 * Vista previa de importar `nuevas` sobre `existentes` (entidades de UNA organización, activas y archivadas).
 * Solo se pisan los tipos presentes en el archivo. `ultima` = ISO de la última importación de esa organización (o null).
 */
export function diffImportacion(nuevas, existentes, ultima) {
  const tipos = [...new Set(nuevas.map((e) => e.tipo))];
  const porClave = new Map(existentes.map((e) => [`${e.tipo}|${e.identificador}`, e]));
  const vistas = new Set();
  // cambios: diferencias documento por documento en las entidades que ya existen (activas).
  // Cada una: {entidad, documento, tipo: "fecha"|"marca"|"nuevo"|"quitado", antes, despues}
  // datosCambian: cuántos empleados activos cambian algún dato propio (distribuidora, puesto, área, sucursal, fechas).
  const r = { tipos, nuevas: 0, actualizadas: 0, restauradas: 0, archivadas: 0, ediciones: [], total: nuevas.length,
    cambios: [], conCambios: 0, sinCambios: 0, datosCambian: 0 };
  const editada = (e) => !ultima || new Date(e.actualizada_en) > new Date(ultima);
  for (const n of nuevas) {
    const k = `${n.tipo}|${n.identificador}`, e = porClave.get(k);
    vistas.add(k);
    if (!e) r.nuevas++;
    else if (e.archivada_en) r.restauradas++;
    else {
      r.actualizadas++; if (editada(e)) r.ediciones.push(e.etiqueta);
      const cs = cambiosDocumentos(e, n), dt = cambianDatos(e, n);
      r.cambios.push(...cs);
      if (dt) r.datosCambian++;
      cs.length || dt ? r.conCambios++ : r.sinCambios++;
    }
  }
  for (const e of existentes) {
    if (e.archivada_en || !tipos.includes(e.tipo) || vistas.has(`${e.tipo}|${e.identificador}`)) continue;
    r.archivadas++;
    if (editada(e)) r.ediciones.push(e.etiqueta);
  }
  return r;
}

/** Peor estado de una lista de registros evaluados (orden de ESTADOS: Vencido es el peor). */
export const peorEstado = (regs, orden) => regs.reduce((p, r) => (p == null || orden.indexOf(r.estado) < orden.indexOf(p) ? r.estado : p), null);
