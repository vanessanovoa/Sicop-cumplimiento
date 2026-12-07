// Copia de seguridad en Excel: tablas simples con los datos cargados, sin estados calculados.
import test from "node:test";
import assert from "node:assert/strict";
import XLSX from "xlsx";
import { construirHojas, generarExcel, nombreCopia } from "../docs/js/exportar.js";

const tipos = [["Empleados", "Apto médico"], ["Empleados", "DNI"], ["Empleados", "Licencia de conducir"], ["Empleados", "Capacitación"], ["Empleados", "Entrega EPP"],
  ["Vehículos", "VTV"], ["Vehículos", "Póliza"], ["Vehículos", "Cuota"]].map(([categoria, nombre], orden) => ({ categoria, nombre, orden }));
const doc = (nombre, vencimiento, extra = {}) => ({ nombre, vencimiento, requerido: true, presentado: false, no_aplica: false, obs: "", ...extra });
const orgs = { o1: "CMAS", o2: "ARCOR" };
const ents = [
  { id: "1", org_id: "o1", tipo: "empleado", etiqueta: "Pérez Ana", identificador: "20111111112", subgrupo: "Dist Norte", archivada_en: null,
    datos: { puesto: "Chofer", area: "Logística", sucursal: "Rosario", fecha_nacimiento: "1990-05-17", fecha_ingreso: "2020-03-02" },
    documentos: [doc("DNI", "2020-01-01"), doc("Apto médico", "2031-12-31", { presentado: true, obs: "falta firma" }), doc("Licencia de conducir", null, { no_aplica: true }), doc("Curso extra", "2030-06-30")] },
  { id: "2", org_id: "o1", tipo: "empleado", etiqueta: "Gómez Luis", identificador: "~gomez luis", subgrupo: "", datos: {}, archivada_en: null, documentos: [] },
  { id: "3", org_id: "o2", tipo: "empleado", etiqueta: "Archivado Juan", identificador: "20333333334", subgrupo: "", datos: {}, archivada_en: "2026-12-07T15:00:00Z", documentos: [doc("DNI", "2029-01-01")] },
  { id: "4", org_id: "o2", tipo: "empleado", etiqueta: "Activo Zoe", identificador: "20444444445", subgrupo: "", datos: {}, archivada_en: null, documentos: [] },
  { id: "5", org_id: "o1", tipo: "vehiculo", etiqueta: "Fiat Cronos", identificador: "AB123CD", subgrupo: "Rosario", archivada_en: null, datos: {}, documentos: [doc("VTV", "2027-03-03"), doc("Cuota", "2026-12-15")] },
  { id: "6", org_id: "o1", tipo: "proveedor", etiqueta: "Póliza ART", identificador: "ART|Póliza ART", subgrupo: "ART", archivada_en: null, datos: {}, documentos: [doc("Vencimiento Póliza", "2027-01-31")] },
];

const hojas = construirHojas(ents, tipos, (id) => orgs[id]);
const hoja = (n) => hojas.find((h) => h.nombre === n).filas;
const serial = (iso) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86400000);

test("tres hojas con un encabezado y una fila por registro (activos y archivados)", () => {
  assert.deepEqual(hojas.map((h) => h.nombre), ["Empleados", "Vehículos", "Proveedores"]);
  assert.deepEqual(hojas.map((h) => h.filas.length - 1), [4, 1, 1]);
});

test("empleados: columnas pedidas (puesto, área, sucursal, nacimiento, ingreso) y una columna de fecha por documento", () => {
  const [cab, ...filas] = hoja("Empleados");
  assert.deepEqual(cab.slice(0, 9), ["Empresa", "Apellido y nombre", "CUIL", "Distribuidora", "Puesto", "Área", "Sucursal", "Fecha de nacimiento", "Fecha de ingreso"]);
  assert.deepEqual(cab.slice(9), ["Apto médico", "DNI", "Licencia de conducir", "Capacitación", "Entrega EPP", "Curso extra", "Pendiente de aprobación", "Observaciones", "Archivado el"]);
  // orden: empresa (ARCOR antes que CMAS), activos antes que archivados, luego nombre
  assert.deepEqual(filas.map((f) => f[1]), ["Activo Zoe", "Archivado Juan", "Gómez Luis", "Pérez Ana"]);
  const ana = filas[3];
  assert.deepEqual(ana.slice(0, 7), ["CMAS", "Pérez Ana", "20111111112", "Dist Norte", "Chofer", "Logística", "Rosario"]);
  assert.deepEqual([ana[7], ana[8]], [{ t: "n", v: serial("1990-05-17"), z: "dd/mm/yyyy" }, { t: "n", v: serial("2020-03-02"), z: "dd/mm/yyyy" }]);
  assert.equal(ana[9].v, serial("2031-12-31"), "Apto médico");
  assert.equal(ana[10].v, serial("2020-01-01"), "DNI: la fecha tal cual, aunque ya esté vencida");
  assert.equal(ana[11], "NA", "No aplica");
  assert.equal(ana[12], "", "sin documento = celda vacía");
  assert.equal(ana[14].v, serial("2030-06-30"), "documento fuera del catálogo = columna extra");
  assert.equal(ana[15], "Apto médico", "pendiente de aprobación");
  assert.equal(ana[16], "Apto médico: falta firma");
  assert.equal(filas[2][2], "", "el identificador interno de un empleado sin CUIL no se exporta");
  assert.equal(filas[1][17].v, serial("2026-12-07"), "fecha en que se archivó");
  assert.equal(filas[0][17], "");
});

test("no escribe estados calculados (Vencido, Por vencer, Al día…)", () => {
  const valores = hojas.flatMap((h) => h.filas.slice(1).flat()).filter((c) => typeof c === "string");
  for (const v of valores) assert.doesNotMatch(v, /^(Vencido|Por vencer|Al día|Pendiente de aprobación)$/);
});

test("vehículos y proveedores", () => {
  const [cab, fila] = hoja("Vehículos");
  assert.deepEqual(cab.slice(0, 7), ["Empresa", "Dominio", "Marca y modelo", "Lugar de residencia", "VTV", "Póliza", "Cuota"]);
  assert.deepEqual(fila.slice(0, 4), ["CMAS", "AB123CD", "Fiat Cronos", "Rosario"]);
  assert.equal(fila[4].v, serial("2027-03-03")); assert.equal(fila[5], ""); assert.equal(fila[6].v, serial("2026-12-15"));
  const [cabP, filaP] = hoja("Proveedores");
  assert.deepEqual(cabP.slice(0, 4), ["Empresa", "Requisito", "Documento", "Vencimiento Póliza"]);
  assert.deepEqual([filaP[0], filaP[1], filaP[2], filaP[3].v], ["CMAS", "ART", "Póliza ART", serial("2027-01-31")]);
});

test("el .xlsx se arma, se vuelve a leer y las fechas son fechas de Excel (dd/mm/aaaa)", () => {
  const buf = generarExcel(XLSX, hojas);
  const wb = XLSX.read(buf, { type: "array", cellNF: true });
  assert.deepEqual(wb.SheetNames, ["Empleados", "Vehículos", "Proveedores"]);
  const ws = wb.Sheets.Empleados;
  assert.equal(ws.A1.v, "Empresa");
  const dni = Object.keys(ws).find((k) => ws[k].v === "DNI");        // encabezado
  assert.ok(dni);
  const celdaAna = ws[`K5`];                                          // fila de Pérez Ana, columna DNI
  assert.equal(celdaAna.t, "n"); assert.equal(celdaAna.w, "01/01/2020"); assert.equal(XLSX.SSF.format("yyyy-mm-dd", celdaAna.v), "2020-01-01");
  assert.equal(ws.H5.w, "17/05/1990", "fecha de nacimiento");
  assert.equal(ws["!autofilter"]?.ref, ws["!ref"]);
  assert.equal(wb.Sheets["Vehículos"].E2.w, "03/03/2027");
});

test("nombre del archivo con la fecha", () => {
  assert.equal(nombreCopia(new Date(2026, 11, 7, 10, 0)), "copia_seguridad_20261207.xlsx");
});
