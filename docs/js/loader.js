// Ingesta de los Excel SICOP: detecta hojas/cabeceras y produce filas de documentos.
import { evaluar, esPendiente, parsearFecha, UMBRAL_DEFECTO } from "./rules.js";

export const EMPLEADOS = "Empleados", PROVEEDORES = "Proveedores", VEHICULOS = "Vehículos";
/**
 * Versión del lector de Excel. El lector corre en un Web Worker (js/worker.bundle.js) que el navegador puede conservar en caché
 * aunque se recargue la página: la página compara esta versión con la que informa el worker y no importa si no coinciden
 * (un lector viejo cargaría los empleados sin los datos nuevos y la importación pisaría lo ya cargado).
 * SUBIRLA cada vez que cambie lo que produce leerExcel, y correr `npm run build`.
 */
export const VERSION_LECTOR = 5;

// [nombre mostrado, encabezados normalizados aceptados, requerido]
// Manual de seguridad, RA-4, Anexo V y Recibo de sueldo ya no son requeridos
// (nota en la hoja 'sicop' del Excel), por lo que no se auditan.
const DOCS_EMPLEADOS = [
  ["Apto médico", ["apto medico"], true], ["DNI", ["dni"], true],
  ["Licencia de conducir", ["licencia de conducir"], true],
  ["Capacitación", ["capacitacion"], true], ["Entrega EPP", ["entrega epp"], true],
];
const DOCS_VEHICULOS = [
  ["VTV", ["vtv"], true], ["Póliza", ["poliza"], true], ["Cuota", ["cuota"], true],
  ["Formulario RA-15", ["formulario ra-15 eden", "formulario ra-15"], false],
];
export const DOMINIO_RE = /^([A-Z]{2}\d{3}[A-Z]{2}|[A-Z]{3}\d{3})$/;

export const norm = (t) => t == null ? "" :
  String(t).normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
const txt = (v) => v == null ? "" : String(v).replace(/\s+/g, " ").trim();
/** Celda de fecha (Date o texto) -> "YYYY-MM-DD", o null si está vacía o no es una fecha válida. */
const fechaIso = (v) => {
  const d = v instanceof Date ? v : typeof v === "string" ? parsearFecha(v) : null;
  return d && !isNaN(d) && d.getUTCFullYear() >= 1900 && d.getUTCFullYear() <= 2100 ? d.toISOString().slice(0, 10) : null;
};

export function nombreEmpresa(archivo) {
  const stem = archivo.replace(/\.[^.]+$/, "");
  return stem.split(/\s+F-?\d+\b/)[0].trim() || stem;
}

function celda(XLSX, c) {
  if (!c) return null;
  if (c.t === "n") {
    if (c.z && XLSX.SSF.is_date(c.z)) {
      const p = XLSX.SSF.parse_date_code(c.v);   // null si el número no es una fecha posible (p. ej. 6697938 tipeado en una celda con formato fecha)
      return p ? new Date(Date.UTC(p.y, p.m - 1, p.d)) : c.v;   // se devuelve el número tal cual: el motor lo marca como «Dato inválido»
    }
    return c.v;
  }
  if (c.t === "s") return c.v;
  if (c.t === "d") return new Date(Date.UTC(c.v.getFullYear(), c.v.getMonth(), c.v.getDate()));
  return null;
}

/** Hoja -> {cab: {nombreNormalizado: col(1-based)}, cabOrig, filas: [[...]]} acotada a las columnas con cabecera. */
function leerHoja(XLSX, ws) {
  const rango = XLSX.utils.decode_range(ws["!ref"] || "A1:A1");
  const cab = {}, cabOrig = {};
  const maxC = Math.min(rango.e.c, 80);
  let ult = 0;
  for (let c = 0; c <= maxC; c++) {
    const v = celda(XLSX, ws[XLSX.utils.encode_cell({ r: 0, c })]);
    const n = norm(v);
    if (n) { if (!(n in cab)) cab[n] = c + 1; cabOrig[c + 1] = txt(v); ult = c + 1; }
  }
  const filas = [];
  for (let r = 1; r <= rango.e.r; r++) {
    const fila = [];
    for (let c = 0; c < ult; c++) fila.push(celda(XLSX, ws[XLSX.utils.encode_cell({ r, c })]));
    filas.push(fila);
  }
  return { cab, cabOrig, cols: new Set(Object.values(cab)), filas, ult };
}

const col = (cab, ...alias) => { for (const a of alias) if (a in cab) return cab[a]; return null; };
const resolverDocs = (cab, docs) => docs.map(([n, al, req]) => [n, col(cab, ...al), req]).filter((d) => d[1]);
const hojaPorClave = (wb, clave) => wb.SheetNames.find((n) => norm(n).includes(clave));
// Indicador de pendiente: celda inmediatamente a la izquierda del documento, si no tiene cabecera.
const flag = (f, c, cols) => c - 1 >= 1 && !cols.has(c - 1) && c - 1 <= f.length && esPendiente(f[c - 2]);
// `pend` (formato de la app): conjunto de nombres normalizados marcados en «Pendiente de aprobación»; si no, el indicador a la izquierda (formato SICOP).
const items = (f, docs, cols, base, pend) => docs.map(([nombre, c, req]) =>
  ({ ...base, documento: nombre, valor: c <= f.length ? f[c - 1] : null, flag: pend ? pend.has(norm(nombre)) : flag(f, c, cols), requerido: req }));

// Formato de la app (el mismo que genera exportar.js): una columna «Empresa», una por documento y «Pendiente de aprobación» (nombres separados por «;»).
const PENDIENTE = "pendiente de aprobacion";
/** Columnas de documentos = las que no son fijas ni la de pendientes: [[col, encabezado]]. */
const columnasLibres = (h, fijas) => Object.entries(h.cabOrig).map(([c, t]) => [+c, t])
  .filter(([, t]) => { const n = norm(t); return n !== PENDIENTE && !fijas.includes(n); });
/** Documentos del catálogo por cualquier alias (toman su nombre y su «requerido»); el resto se carga como requerido. */
const docsLibres = (h, fijas, catalogo) => columnasLibres(h, fijas).map(([c, t]) => {
  const d = catalogo?.find(([, al]) => al.includes(norm(t)));
  return d ? [d[0], c, d[2]] : [t, c, true];
});
/** Formato de la app: «Subcontratista de» y «Tipo de organización» de la fila (vacío si no vienen). Sirven para vincular al crear la organización. */
const vincFila = (f, cab, nuevo) => {
  if (!nuevo) return {};
  const cS = col(cab, "subcontratista de"), cT = col(cab, "tipo de organizacion");
  const subDe = cS ? txt(f[cS - 1]) : "", persona = cT && norm(f[cT - 1]) === "persona";
  return { ...(subDe ? { subDe } : {}), ...(persona ? { tipoOrg: "persona" } : {}) };
};
const colPendientes = (f, c) => new Set(c ? txt(f[c - 1]).split(/[;|]/).map(norm).filter(Boolean) : []);
// «Estado» y el registro (Creado/Archivado/Reactivado el/por) los escribe la exportación: no son documentos y el importador no los usa,
// salvo que una fila con Estado = «Archivado» no se importa (queda archivada si ya lo estaba; si estaba activa, se archiva como cualquier ausente).
const REGISTRO = ["tipo de organizacion", "subcontratista de", "estado", "creado el", "creado por", "archivado el", "archivado por", "reactivado el", "reactivado por"];
const FIJAS_EMPLEADOS = ["empresa", "apellido y nombre", "cuil", "distribuidora", "puesto", "area", "sucursal", "fecha de nacimiento", "fecha de ingreso", ...REGISTRO];
const FIJAS_VEHICULOS = ["empresa", "dominio", "marca y modelo", "lugar de residencia", ...REGISTRO];
const FIJAS_PROVEEDORES = ["empresa", "requisito", "documento", ...REGISTRO];
const archivada = (f, c) => !!c && norm(f[c - 1]).startsWith("archiv");

/** Lee un libro Excel (ArrayBuffer). Devuelve {empresa, filas, avisos}. */
export function leerExcel(XLSX, buffer, nombreArchivo, empresaForzada) {
  const empresa = empresaForzada || nombreEmpresa(nombreArchivo);
  const avisos = [], filas = [];
  const wb = XLSX.read(buffer, { type: "array", cellNF: true, cellDates: false });
  const hoja = (clave, etiqueta) => {
    const n = hojaPorClave(wb, clave);
    if (!n) { avisos.push(`No se encontró la hoja '${etiqueta}'.`); return null; }
    return leerHoja(XLSX, wb.Sheets[n]);
  };

  let h = hoja("empleado", EMPLEADOS);
  if (h) {
    const { cab, cols } = h, cAN = col(cab, "apellido y nombre"), nuevo = !!cAN, cEmp = nuevo ? col(cab, "empresa") : null, cPen = nuevo ? col(cab, PENDIENTE) : null, cEst = nuevo ? col(cab, "estado") : null;
    const docs = nuevo ? docsLibres(h, FIJAS_EMPLEADOS, DOCS_EMPLEADOS) : resolverDocs(cab, DOCS_EMPLEADOS);
    const cAp = cAN || col(cab, "apellido"), cNo = nuevo ? null : col(cab, "nombre"), cCu = col(cab, "cuil"), cAbm = nuevo ? null : col(cab, "abm");
    if (!(cAp && docs.length)) avisos.push("Empleados: faltan columnas clave (Apellido / documentos).");
    else {
      const cDis = col(cab, "distribuidora"), cSuc = col(cab, "sucursal"), vistos = {};
      // Datos propios del empleado (se guardan en entidades.datos): Puesto, Área, Sucursal, Fecha de Nac., Fecha de alta (= ingreso).
      const cPue = col(cab, "puesto"), cAre = col(cab, "area"),
        cNac = col(cab, "fecha de nac.", "fecha de nac", "fecha de nacimiento", "fecha nac.", "fecha nac"),
        cIng = col(cab, ...(nuevo ? ["fecha de ingreso"] : []), "fecha de alta", "fecha de ingreso", "fecha ingreso");
      h.filas.forEach((f, i) => {
        const n = i + 2, ap = txt(f[cAp - 1]);
        if (!ap || archivada(f, cEst)) return;
        if (cAbm && txt(f[cAbm - 1]).toLowerCase() !== "alta") return; // bajas no se auditan
        let cuil = cCu ? f[cCu - 1] : null;
        cuil = typeof cuil === "number" ? String(Math.trunc(cuil)) : txt(cuil);
        if (cuil && !/^\d{11}$/.test(cuil)) avisos.push(`Empleados fila ${n}: CUIL inválido ('${cuil}').`);
        if (cuil) { if (vistos[cuil]) avisos.push(`Empleados fila ${n}: CUIL duplicado con fila ${vistos[cuil]}.`); vistos[cuil] = n; }
        const fecha = (c, etiqueta) => {
          const v = c ? f[c - 1] : null, iso = fechaIso(v);
          if (c && v != null && txt(v) && !iso) avisos.push(`Empleados fila ${n}: ${etiqueta} no es una fecha válida ('${txt(v)}').`);
          return iso;
        };
        const datos = Object.fromEntries(Object.entries({
          puesto: cPue ? txt(f[cPue - 1]) : "", area: cAre ? txt(f[cAre - 1]) : "", sucursal: cSuc ? txt(f[cSuc - 1]) : "",
          fecha_nacimiento: fecha(cNac, "la fecha de nacimiento"), fecha_ingreso: fecha(cIng, "la fecha de alta"),
        }).filter(([, v]) => v));
        const base = { empresa: (cEmp && txt(f[cEmp - 1])) || empresa, ...vincFila(f, cab, nuevo), categoria: EMPLEADOS, subgrupo: cDis ? txt(f[cDis - 1]) : "", datos,
          entidad: `${ap} ${cNo ? txt(f[cNo - 1]) : ""}`.trim(), id: cuil };
        filas.push(...items(f, docs, cols, base, nuevo ? colPendientes(f, cPen) : null));
      });
    }
  }

  h = hoja("vehiculo", VEHICULOS);
  if (h) {
    const { cab, cols } = h, cMM = col(cab, "marca y modelo"), nuevo = !!cMM, cEmp = nuevo ? col(cab, "empresa") : null, cPen = nuevo ? col(cab, PENDIENTE) : null, cEst = nuevo ? col(cab, "estado") : null;
    const docs = nuevo ? docsLibres(h, FIJAS_VEHICULOS, DOCS_VEHICULOS) : resolverDocs(cab, DOCS_VEHICULOS), cDom = col(cab, "dominio");
    if (!(cDom && docs.length)) avisos.push("Vehículos: faltan columnas clave (Dominio / documentos).");
    else {
      const cAlta = nuevo ? null : col(cab, "alta sicop"), cMa = nuevo ? cMM : col(cab, "marca"), cMo = nuevo ? null : col(cab, "modelo");
      const cLug = col(cab, "lugar de residencia", "lugar donde reside", "sucursal"), vistos = {};
      h.filas.forEach((f, i) => {
        const n = i + 2, dom = txt(f[cDom - 1]).toUpperCase().replace(/ /g, "");
        if (!dom || archivada(f, cEst)) return;
        if (cAlta && txt(f[cAlta - 1]).toUpperCase() === "NO") return;
        if (!DOMINIO_RE.test(dom)) avisos.push(`Vehículos fila ${n}: dominio con formato inusual ('${dom}').`);
        if (vistos[dom]) avisos.push(`Vehículos fila ${n}: dominio duplicado con fila ${vistos[dom]}.`);
        vistos[dom] = n;
        const base = { empresa: (cEmp && txt(f[cEmp - 1])) || empresa, ...vincFila(f, cab, nuevo), categoria: VEHICULOS, subgrupo: cLug ? txt(f[cLug - 1]) : "",
          entidad: `${cMa ? txt(f[cMa - 1]) : ""} ${cMo ? txt(f[cMo - 1]) : ""}`.trim(), id: dom };
        filas.push(...items(f, docs, cols, base, nuevo ? colPendientes(f, cPen) : null));
      });
    }
  }

  // Proveedores: un documento por fila; una o más columnas de fecha entre 'Documentos' y 'Frecuencia'.
  h = hoja("proveedor", PROVEEDORES);
  if (h) {
    const { cab, cabOrig, cols } = h, cReq = col(cab, "requisito", "carpeta sicop"), cFrec = col(cab, "frecuencia");
    const nuevo = !col(cab, "documentos") && !!col(cab, "documento"), cDoc = nuevo ? col(cab, "documento") : col(cab, "documentos");
    const cEmp = nuevo ? col(cab, "empresa") : null, cPen = nuevo ? col(cab, PENDIENTE) : null, cEst = nuevo ? col(cab, "estado") : null;
    if (!(nuevo ? cDoc && columnasLibres(h, FIJAS_PROVEEDORES).length : cDoc && cFrec && cFrec - cDoc > 1))
      avisos.push(nuevo ? "Proveedores: no se detectaron columnas de fecha de vencimiento." : "Proveedores: no se detectaron columnas 'Documentos' / fecha / 'Frecuencia'.");
    else {
      const nombreVto = (t) => /^vencimiento\b/i.test(t) ? t : `Vencimiento ${t}`;
      const fechas = nuevo ? columnasLibres(h, FIJAS_PROVEEDORES).map(([c, t]) => [nombreVto(t), c, true])
        : Object.values(cab).filter((c) => c > cDoc && c < cFrec).map((c) => [`Vencimiento ${cabOrig[c]}`, c, true]);
      // Excel de SICOP: una fila con la carpeta/nombre pero SIN documento ni fechas abre el bloque de un subcontratista (una persona);
      // las filas que siguen son sus requisitos y se cargan como organización aparte, vinculada a la empresa del archivo.
      let bloque = null; const cuentaBloque = new Map();
      h.filas.forEach((f) => {
        const doc = txt(f[cDoc - 1]);
        if (!doc && !nuevo && cReq && txt(f[cReq - 1]) && !fechas.some(([, c]) => txt(f[c - 1]))) { bloque = txt(f[cReq - 1]); cuentaBloque.set(bloque, 0); return; }
        if (!doc || archivada(f, cEst)) return;
        if (bloque) cuentaBloque.set(bloque, cuentaBloque.get(bloque) + 1);
        const base = { empresa: bloque || (cEmp && txt(f[cEmp - 1])) || empresa, ...(bloque ? { subDe: empresa, tipoOrg: "persona" } : vincFila(f, cab, nuevo)), categoria: PROVEEDORES, subgrupo: cReq ? txt(f[cReq - 1]) : "", entidad: doc, id: "" };
        filas.push(...items(f, fechas, cols, base, nuevo ? colPendientes(f, cPen) : null));
      });
      for (const [nombre, n] of cuentaBloque) avisos.push(`Proveedores: «${nombre}» se leyó como subcontratista (persona) de ${empresa}, con ${n} requisito(s). Se importa como una organización aparte.`);
    }
  }
  if (!filas.length) avisos.push("No se extrajo ningún documento del archivo.");
  return { empresa, filas, avisos };
}

/** Aplica el motor de reglas a las filas crudas. */
export function construirRegistros(filas, corte, umbral = UMBRAL_DEFECTO) {
  const out = [];
  for (const r of filas) {
    const e = evaluar(r.valor, r.flag, r.requerido, corte, umbral);
    if (!e) continue;
    out.push({ empresa: r.empresa, categoria: r.categoria, subgrupo: r.subgrupo, entidad: r.entidad, id: r.id,
      documento: r.documento, vencimiento: e.vencimiento, dias: e.dias, estado: e.estado, detalle: e.detalle });
  }
  return out;
}
