// Copia de seguridad en Excel (solo administrador): tablas simples con los datos cargados en el sistema.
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

const celdaDoc = (d) => !d ? "" : d.no_aplica ? "NA" : celdaFecha(d.vencimiento);

/**
 * Arma las hojas de la copia de seguridad: una por tipo (Empleados, Vehículos, Proveedores), con una fila por registro
 * (activos y archivados) y una columna por documento con su fecha de vencimiento.
 * `tipos` = catálogo de documentos (para fijar el orden de las columnas). Devuelve [{nombre, filas}] (la primera fila es el encabezado).
 */
export function construirHojas(entidades, tipos, nombreOrg) {
  return HOJAS.map((h) => {
    const ents = entidades.filter((e) => e.tipo === h.tipo).map((e) => ({ e, org: nombreOrg(e.org_id) }))
      .sort((a, b) => a.org.localeCompare(b.org) || (a.e.archivada_en ? 1 : 0) - (b.e.archivada_en ? 1 : 0) || a.e.etiqueta.localeCompare(b.e.etiqueta));
    const catalogo = tipos.filter((t) => t.categoria === h.categoria).sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0)).map((t) => t.nombre);
    const extras = [...new Set(ents.flatMap(({ e }) => (e.documentos || []).map((d) => d.nombre)))].filter((n) => !catalogo.includes(n)).sort();
    const docs = [...catalogo, ...extras];
    const encabezado = [...h.fijas.map(([t]) => t), ...docs, "Pendiente de aprobación", "Observaciones", "Archivado el"];
    const filas = ents.map(({ e, org }) => {
      const porNombre = new Map((e.documentos || []).map((d) => [d.nombre, d]));
      return [...h.fijas.map(([, f]) => f(e, org)), ...docs.map((n) => celdaDoc(porNombre.get(n))),
        (e.documentos || []).filter((d) => d.presentado).map((d) => d.nombre).join("; "),
        (e.documentos || []).filter((d) => d.obs).map((d) => `${d.nombre}: ${d.obs}`).join(" | "),
        celdaFecha(diaLocal(e.archivada_en))];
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

export const nombreCopia = (hoy = new Date()) => `copia_seguridad_${hoy.toLocaleDateString("sv-SE").replaceAll("-", "")}.xlsx`;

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

/** Genera la copia y la descarga. Devuelve cuántos registros incluyó. */
export async function descargarCopia(entidades, tipos, nombreOrg) {
  const XLSX = await cargarXLSX();
  const hojas = construirHojas(entidades, tipos, nombreOrg);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([generarExcel(XLSX, hojas)], { type: TIPO_XLSX }));
  a.download = nombreCopia();
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return hojas.reduce((n, h) => n + h.filas.length - 1, 0);
}
