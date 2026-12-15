// Exportación a Excel (solo administrador): tablas simples con los datos cargados en el sistema.
// Es el MISMO formato que lee el importador (loader.js): se puede usar como plantilla para cargar empresas nuevas.
// Son los datos tal cual se cargaron (fechas de cada documento y marcas): NO incluye estados calculados (Vencido, Por vencer…).
import { CAMPOS_EMPLEADO } from "./modelo.js";

const FORMATO_FECHA = "dd/mm/yyyy";
const DIA_MS = 86400000;
const TIPO_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// Fecha como número de serie de Excel (no depende de la zona horaria) con formato dd/mm/aaaa.
const serial = (iso) => { const [y, m, d] = iso.slice(0, 10).split("-").map(Number); return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / DIA_MS); };
const celdaFecha = (iso) => iso ? { t: "n", v: serial(iso), z: FORMATO_FECHA } : "";
const diaLocal = (ts) => ts ? new Date(ts).toLocaleDateString("sv-SE") : "";   // "2026-12-07" en la hora local
const idVisible = (e) => e.tipo === "proveedor" || String(e.identificador).startsWith("~") ? "" : String(e.identificador);

// Columnas fijas de cada hoja: [encabezado, valor(entidad, nombreOrganizacion)].
const HOJAS = [
  { tipo: "empleado", nombre: "Empleados", categoria: "Empleados", fijas: [
    ["Empresa", (e, org) => org], ["Apellido y nombre", (e) => e.etiqueta], ["CUIL", idVisible], ["Distribuidora", (e) => e.subgrupo || ""],
    ...CAMPOS_EMPLEADO.map((c) => [c.etiqueta, c.tipo === "date" ? (e) => celdaFecha(e.datos?.[c.k]) : (e) => e.datos?.[c.k] || ""]) ] },
  { tipo: "vehiculo", nombre: "Vehículos", categoria: "Vehículos", fijas: [
    ["Empresa", (e, org) => org], ["Dominio", idVisible], ["Marca y modelo", (e) => e.etiqueta], ["Lugar de residencia", (e) => e.subgrupo || ""] ] },
  { tipo: "proveedor", nombre: "Proveedores", categoria: "Proveedores", fijas: [
    ["Empresa", (e, org) => org], ["Requisito", (e) => e.subgrupo || ""], ["Documento", (e) => e.etiqueta] ] },
];

// Todo documento sin fecha sale como «NA» (no aplica / faltante). Salvo el pendiente de aprobación sin fecha: queda vacío para que vuelva como pendiente.
const celdaDoc = (d) => d?.no_aplica ? "NA" : d?.vencimiento ? celdaFecha(d.vencimiento) : d?.presentado ? "" : "NA";

// Registro de cada entidad (columnas finales): tipo y empresa principal de la organización (si es subcontratista), estado y quién/cuándo la creó, archivó y reactivó. El importador las ignora.
const REGISTRO = [
  ["Tipo de organización", (e, u, org) => org.tipo], ["Subcontratista de", (e, u, org) => org.principal],
  ["Estado", (e) => e.archivada_en ? "Archivado" : "Activo"],
  ["Creado el", (e) => celdaFecha(diaLocal(e.creada_en))], ["Creado por", (e, u) => u(e.creada_por)],
  ["Archivado el", (e) => celdaFecha(diaLocal(e.archivada_en))], ["Archivado por", (e, u) => e.archivada_en ? u(e.archivada_por) : ""],
  ["Reactivado el", (e) => celdaFecha(diaLocal(e.reactivada_en))], ["Reactivado por", (e, u) => e.reactivada_en ? u(e.reactivada_por) : ""],
];

/**
 * Arma las hojas: una por tipo (Empleados, Vehículos, Proveedores), con una fila por registro (activos y archivados) y una columna por
 * documento con su fecha de vencimiento (los requisitos que se agregan a mano también tienen su columna). `nombreUsuario(id)` da el
 * nombre de quien creó/archivó/reactivó; `conRegistro = false` omite esas columnas (plantilla vacía).
 * `tipos` = catálogo de documentos (para fijar el orden de las columnas). Devuelve [{nombre, filas}] (la primera fila es el encabezado).
 */
export function construirHojas(entidades, tipos, nombreOrg, nombreUsuario = () => "", conRegistro = true, infoOrg = () => ({ tipo: "", principal: "" })) {
  return HOJAS.map((h) => {
    // Orden: cada empresa principal seguida de sus subcontratistas; dentro de cada organización, activos antes que archivados.
    const raiz = (x) => infoOrg(x.e.org_id).principal || x.org, esSub = (x) => infoOrg(x.e.org_id).principal ? 1 : 0;
    const ents = entidades.filter((e) => e.tipo === h.tipo).map((e) => ({ e, org: nombreOrg(e.org_id) }))
      .sort((a, b) => raiz(a).localeCompare(raiz(b)) || esSub(a) - esSub(b) || a.org.localeCompare(b.org) || (a.e.archivada_en ? 1 : 0) - (b.e.archivada_en ? 1 : 0) || a.e.etiqueta.localeCompare(b.e.etiqueta));
    const reg = conRegistro ? REGISTRO : [];
    const catalogo = tipos.filter((t) => t.categoria === h.categoria).sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0)).map((t) => t.nombre);
    const extras = [...new Set(ents.flatMap(({ e }) => (e.documentos || []).map((d) => d.nombre)))].filter((n) => !catalogo.includes(n)).sort();
    const docs = [...catalogo, ...extras];
    const encabezado = [...h.fijas.map(([t]) => t), ...docs, "Pendiente de aprobación", ...reg.map(([t]) => t)];
    const filas = ents.map(({ e, org }) => {
      const porNombre = new Map((e.documentos || []).map((d) => [d.nombre, d]));
      return [...h.fijas.map(([, f]) => f(e, org)), ...docs.map((n) => celdaDoc(porNombre.get(n))),
        (e.documentos || []).filter((d) => d.presentado).map((d) => d.nombre).join("; "), ...reg.map(([, f]) => f(e, nombreUsuario, infoOrg(e.org_id)))];
    });
    return { nombre: h.nombre, filas: [encabezado, ...filas] };
  });
}

const largo = (c) => c && typeof c === "object" ? 10 : String(c ?? "").length;

/** Libro Excel (.xlsx) como ArrayBuffer. `XLSX` = SheetJS (xlsx.mini.min.js en el navegador). */
export function generarExcel(XLSX, hojas) {
  const wb = XLSX.utils.book_new();
  for (const h of hojas) {
    const ws = XLSX.utils.aoa_to_sheet(h.filas);
    ws["!cols"] = h.filas[0].map((_, i) => ({ wch: Math.min(42, Math.max(...h.filas.map((f) => largo(f[i]))) + 2) }));
    ws["!autofilter"] = { ref: ws["!ref"] };
    XLSX.utils.book_append_sheet(wb, ws, h.nombre);
  }
  return XLSX.write(wb, { type: "array", bookType: "xlsx" });
}

/** `copia_seguridad_AAAAMMDD.xlsx`, o `CMAS_AAAAMMDD.xlsx` si es de una sola empresa. */
export const nombreCopia = (hoy = new Date(), empresa = "") => {
  const fecha = hoy.toLocaleDateString("sv-SE").replaceAll("-", "");
  const nombre = empresa.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
  return nombre ? `${nombre}_${fecha}.xlsx` : `copia_seguridad_${fecha}.xlsx`;
};

// El módulo de Excel (SheetJS, ~250 KB) se carga solo cuando se pide la copia.
let cargando;
export function cargarXLSX() {
  if (globalThis.XLSX?.write) return Promise.resolve(globalThis.XLSX);
  return cargando ??= new Promise((ok, no) => {
    const s = document.createElement("script");
    s.src = "vendor/xlsx.mini.min.js";
    s.onload = () => ok(globalThis.XLSX);
    s.onerror = () => { cargando = null; no(new Error("No se pudo cargar el módulo de Excel.")); };
    document.head.append(s);
  });
}

function bajar(XLSX, hojas, nombre) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([generarExcel(XLSX, hojas)], { type: TIPO_XLSX }));
  a.download = nombre;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/**
 * Genera el Excel y lo descarga. `orgId` vacío = todas las empresas; con una empresa se incluyen también sus subcontratistas
 * (`subIds` = ids de esas organizaciones), cada uno con su nombre en «Empresa» y su vínculo. Devuelve cuántos registros incluyó.
 */
export async function descargarCopia(entidades, tipos, nombreOrg, orgId = "", nombreUsuario = () => "", infoOrg, subIds = []) {
  const XLSX = await cargarXLSX();
  const hojas = construirHojas(orgId ? entidades.filter((e) => e.org_id === orgId || subIds.includes(e.org_id)) : entidades, tipos, nombreOrg, nombreUsuario, true, infoOrg);
  bajar(XLSX, hojas, nombreCopia(new Date(), orgId ? nombreOrg(orgId) : ""));
  return hojas.reduce((n, h) => n + h.filas.length - 1, 0);
}

/** Plantilla vacía (solo encabezados) para cargar una empresa nueva: se completa y se sube en «Importar Excel». */
export const NOMBRE_PLANTILLA = "plantilla_empresa_nueva.xlsx";
export const hojasPlantilla = (tipos) => construirHojas([], tipos, () => "", () => "", false);
export async function descargarPlantilla(tipos) {
  bajar(await cargarXLSX(), hojasPlantilla(tipos), NOMBRE_PLANTILLA);
}
