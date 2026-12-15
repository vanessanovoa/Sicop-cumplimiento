// Exportación a Excel: tablas simples con los datos cargados, sin estados calculados, en el mismo formato que lee el importador.
import test from "node:test";
import assert from "node:assert/strict";
import XLSX from "xlsx";
import { construirHojas, generarExcel, nombreCopia, hojasPlantilla } from "../docs/js/exportar.js";
import { leerExcel } from "../docs/js/loader.js";
import { filasAEntidades } from "../docs/js/modelo.js";

const tipos = [["Empleados", "Apto médico"], ["Empleados", "DNI"], ["Empleados", "Licencia de conducir"], ["Empleados", "Capacitación"], ["Empleados", "Entrega EPP"],
  ["Vehículos", "VTV"], ["Vehículos", "Póliza"], ["Vehículos", "Cuota"]].map(([categoria, nombre], orden) => ({ categoria, nombre, orden }));
const doc = (nombre, vencimiento, extra = {}) => ({ nombre, vencimiento, requerido: true, presentado: false, no_aplica: false, obs: "", ...extra });
const orgs = { o1: "CMAS", o2: "ARCOR" };
const usuarios = { u1: "Vanesa", u2: "Lucía" };
const quien = (id) => usuarios[id] ?? "";
const ents = [
  { id: "1", org_id: "o1", tipo: "empleado", etiqueta: "Pérez Ana", identificador: "20111111112", subgrupo: "Dist Norte", archivada_en: null, creada_en: "2026-01-05T12:00:00Z", creada_por: "u1", reactivada_en: "2026-06-10T12:00:00Z", reactivada_por: "u2",
    datos: { puesto: "Chofer", area: "Logística", sucursal: "Rosario", fecha_nacimiento: "1990-05-17", fecha_ingreso: "2020-03-02" },
    documentos: [doc("DNI", "2020-01-01"), doc("Apto médico", "2031-12-31", { presentado: true, obs: "falta firma" }), doc("Licencia de conducir", null, { no_aplica: true }), doc("Curso extra", "2030-06-30")] },
  { id: "2", org_id: "o1", tipo: "empleado", etiqueta: "Gómez Luis", identificador: "~gomez luis", subgrupo: "", datos: {}, archivada_en: null, documentos: [] },
  { id: "3", org_id: "o2", tipo: "empleado", etiqueta: "Archivado Juan", identificador: "20333333334", subgrupo: "", datos: {}, archivada_en: "2026-12-07T15:00:00Z", archivada_por: "u2", creada_en: "2025-03-01T12:00:00Z", creada_por: "u1",
    documentos: [doc("DNI", "2029-01-01"), doc("Liquidación final", "2026-12-05"), doc("Baja ARCA", "2026-12-06")] },
  { id: "4", org_id: "o2", tipo: "empleado", etiqueta: "Activo Zoe", identificador: "20444444445", subgrupo: "", datos: {}, archivada_en: null, documentos: [] },
  { id: "5", org_id: "o1", tipo: "vehiculo", etiqueta: "Fiat Cronos", identificador: "AB123CD", subgrupo: "Rosario", archivada_en: null, datos: {}, documentos: [doc("VTV", "2027-03-03"), doc("Cuota", "2026-12-15")] },
  { id: "6", org_id: "o1", tipo: "proveedor", etiqueta: "Póliza ART", identificador: "ART|Póliza ART", subgrupo: "ART", archivada_en: null, datos: {}, documentos: [doc("Vencimiento Póliza", "2027-01-31")] },
];

const infoOrg = (id) => id === "o2" ? { tipo: "Persona", principal: "CMAS" } : { tipo: "Empresa", principal: "" };   // ARCOR = persona subcontratista de CMAS
const hojas = construirHojas(ents, tipos, (id) => orgs[id], quien, true, infoOrg);
const hoja = (n) => hojas.find((h) => h.nombre === n).filas;
const serial = (iso) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86400000);

test("tres hojas con un encabezado y una fila por registro (activos y archivados)", () => {
  assert.deepEqual(hojas.map((h) => h.nombre), ["Empleados", "Vehículos", "Proveedores"]);
  assert.deepEqual(hojas.map((h) => h.filas.length - 1), [4, 1, 1]);
});

test("empleados: columnas, una fecha por documento, «NA» donde no hay fecha, pendientes en su columna", () => {
  const [cab, ...filas] = hoja("Empleados");
  assert.deepEqual(cab.slice(0, 9), ["Empresa", "Apellido y nombre", "CUIL", "Distribuidora", "Puesto", "Área", "Sucursal", "Fecha de nacimiento", "Fecha de ingreso"]);
  assert.deepEqual(cab.slice(9), ["Apto médico", "DNI", "Licencia de conducir", "Capacitación", "Entrega EPP", "Baja ARCA", "Curso extra", "Liquidación final", "Pendiente de aprobación",
    "Tipo de organización", "Subcontratista de", "Estado", "Creado el", "Creado por", "Archivado el", "Archivado por", "Reactivado el", "Reactivado por"], "los requisitos agregados a mano tienen su columna");
  assert.deepEqual(filas.map((f) => f[1]), ["Gómez Luis", "Pérez Ana", "Activo Zoe", "Archivado Juan"]);   // CMAS y, a continuación, su subcontratista ARCOR; activos antes que archivados
  const ana = filas[1];
  assert.deepEqual(ana.slice(0, 7), ["CMAS", "Pérez Ana", "20111111112", "Dist Norte", "Chofer", "Logística", "Rosario"]);
  assert.deepEqual([ana[7], ana[8]], [{ t: "n", v: serial("1990-05-17"), z: "dd/mm/yyyy" }, { t: "n", v: serial("2020-03-02"), z: "dd/mm/yyyy" }]);
  assert.equal(ana[9].v, serial("2031-12-31"), "Apto médico");
  assert.equal(ana[10].v, serial("2020-01-01"), "DNI: la fecha tal cual, aunque ya esté vencida");
  assert.equal(ana[11], "NA", "No aplica");
  assert.equal(ana[12], "NA", "sin documento = NA");
  assert.equal(ana[15].v, serial("2030-06-30"), "documento fuera del catálogo = columna extra");
  assert.equal(ana[17], "Apto médico", "pendiente de aprobación");
  assert.equal(filas[0][2], "", "el identificador interno de un empleado sin CUIL no se exporta");
});

test("registro: estado, quién y cuándo creó, archivó y reactivó", () => {
  const [cab, ...filas] = hoja("Empleados");
  const c = (n) => cab.indexOf(n);
  const ana = filas.find((f) => f[1] === "Pérez Ana"), juan = filas.find((f) => f[1] === "Archivado Juan"), zoe = filas.find((f) => f[1] === "Activo Zoe");
  assert.deepEqual([ana[c("Estado")], ana[c("Creado el")].v, ana[c("Creado por")]], ["Activo", serial("2026-01-05"), "Vanesa"]);
  assert.deepEqual([ana[c("Archivado el")], ana[c("Archivado por")]], ["", ""]);
  assert.deepEqual([ana[c("Reactivado el")].v, ana[c("Reactivado por")]], [serial("2026-06-10"), "Lucía"]);
  assert.deepEqual([juan[c("Estado")], juan[c("Archivado el")].v, juan[c("Archivado por")]], ["Archivado", serial("2026-12-07"), "Lucía"]);
  assert.equal(juan[c("Baja ARCA")].v, serial("2026-12-06"), "los requisitos de la baja quedan en el archivo");
  assert.equal(juan[c("Liquidación final")].v, serial("2026-12-05"));
  assert.deepEqual([zoe[c("Creado el")], zoe[c("Creado por")]], ["", ""], "entidades anteriores al registro: sin dato");
  assert.equal(zoe[c("Estado")], "Activo");
});

test("subcontratistas: el Excel indica el tipo y de qué empresa es subcontratista", () => {
  const [cab, ...filas] = hoja("Empleados");
  const c = (n) => cab.indexOf(n);
  const zoe = filas.find((f) => f[1] === "Activo Zoe"), ana = filas.find((f) => f[1] === "Pérez Ana");   // Zoe es de ARCOR, Ana de CMAS
  assert.deepEqual([zoe[c("Tipo de organización")], zoe[c("Subcontratista de")]], ["Persona", "CMAS"]);
  assert.deepEqual([ana[c("Tipo de organización")], ana[c("Subcontratista de")]], ["Empresa", ""]);
  assert.ok(!hojasPlantilla(tipos)[0].filas[0].includes("Subcontratista de"), "la plantilla no lleva columnas de registro");
});

test("no escribe estados calculados (Vencido, Por vencer, Al día…)", () => {
  const valores = hojas.flatMap((h) => h.filas.slice(1).flat()).filter((c) => typeof c === "string");
  for (const v of valores) assert.doesNotMatch(v, /^(Vencido|Por vencer|Al día|Pendiente de aprobación)$/);
});

test("vehículos y proveedores", () => {
  const [cab, fila] = hoja("Vehículos");
  assert.deepEqual(cab.slice(0, 7), ["Empresa", "Dominio", "Marca y modelo", "Lugar de residencia", "VTV", "Póliza", "Cuota"]);
  assert.deepEqual(fila.slice(0, 4), ["CMAS", "AB123CD", "Fiat Cronos", "Rosario"]);
  assert.equal(fila[4].v, serial("2027-03-03")); assert.equal(fila[5], "NA"); assert.equal(fila[6].v, serial("2026-12-15"));
  const [cabP, filaP] = hoja("Proveedores");
  assert.deepEqual(cabP.slice(0, 5), ["Empresa", "Requisito", "Documento", "Vencimiento Póliza", "Pendiente de aprobación"]);
  assert.deepEqual([filaP[0], filaP[1], filaP[2], filaP[3].v], ["CMAS", "ART", "Póliza ART", serial("2027-01-31")]);
});

test("el .xlsx se arma, se vuelve a leer y las fechas son fechas de Excel (dd/mm/aaaa)", () => {
  const wb = XLSX.read(generarExcel(XLSX, hojas), { type: "array", cellNF: true });
  assert.deepEqual(wb.SheetNames, ["Empleados", "Vehículos", "Proveedores"]);
  const ws = wb.Sheets.Empleados;
  assert.equal(ws.A1.w, "Empresa");
  assert.equal(ws.K3.w, "01/01/2020");                                // Pérez Ana, DNI
  assert.equal(ws.H3.w, "17/05/1990", "fecha de nacimiento");
  assert.equal(ws["!autofilter"]?.ref, ws["!ref"]);
  assert.equal(wb.Sheets["Vehículos"].E2.w, "03/03/2027");
});

test("ida y vuelta: lo exportado se importa igual (el formato exportado es el de entrada)", () => {
  const buf = generarExcel(XLSX, hojas);
  const r = leerExcel(XLSX, buf, "copia.xlsx");
  assert.deepEqual(r.avisos, []);
  const { entidades } = filasAEntidades(r.filas);
  const por = (tipo, id) => entidades.find((e) => e.tipo === tipo && e.identificador === id);
  const ana = por("empleado", "20111111112");
  assert.equal(ana.etiqueta, "Pérez Ana"); assert.equal(ana.subgrupo, "Dist Norte");
  assert.deepEqual(ana.datos, { puesto: "Chofer", area: "Logística", sucursal: "Rosario", fecha_nacimiento: "1990-05-17", fecha_ingreso: "2020-03-02" });
  const d = (n) => ana.documentos.find((x) => x.nombre === n);
  assert.equal(d("DNI").vencimiento, "2020-01-01");
  assert.equal(d("Apto médico").presentado, true); assert.equal(d("Apto médico").vencimiento, "2031-12-31");
  assert.equal(d("Licencia de conducir").no_aplica, true);
  assert.equal(d("Curso extra").vencimiento, "2030-06-30");
  const auto = por("vehiculo", "AB123CD");
  assert.equal(auto.etiqueta, "Fiat Cronos"); assert.equal(auto.subgrupo, "Rosario");
  assert.equal(auto.documentos.find((x) => x.nombre === "Cuota").vencimiento, "2026-12-15");
  assert.equal(auto.documentos.find((x) => x.nombre === "Póliza").no_aplica, true);
  assert.ok(!entidades.some((e) => e.etiqueta === "Archivado Juan"), "los archivados no se importan (el registro y las columnas finales se ignoran)");
  assert.equal(entidades.filter((e) => e.tipo === "proveedor").length, 1);
  assert.equal(entidades.find((e) => e.tipo === "proveedor").documentos[0].vencimiento, "2027-01-31");
  assert.equal(new Set(r.filas.map((f) => f.empresa)).size, 2, "la columna Empresa separa las empresas");
  assert.deepEqual([...new Set(r.filas.map((f) => f.empresa))].sort(), ["ARCOR", "CMAS"]);
});

test("plantilla vacía: solo encabezados, y un archivo completado a mano se lee", () => {
  const pl = hojasPlantilla(tipos);
  assert.deepEqual(pl.map((h) => h.filas.length), [1, 1, 1]);
  assert.deepEqual(pl[0].filas[0].slice(0, 3), ["Empresa", "Apellido y nombre", "CUIL"]);
  assert.ok(!pl[0].filas[0].includes("Estado"), "la plantilla no lleva columnas de registro");
  pl[0].filas.push(["", "Díaz Marta", "27222222223", "", "", "", "", "", "", { t: "n", v: serial("2027-02-02"), z: "dd/mm/yyyy" }, "NA", "NA", "NA", "NA", ""]);
  const r = leerExcel(XLSX, generarExcel(XLSX, pl), "Nueva SA.xlsx");
  const { entidades } = filasAEntidades(r.filas);
  assert.equal(r.empresa, "Nueva SA");
  assert.equal(r.filas[0].empresa, "Nueva SA", "Empresa vacía = nombre del archivo");
  assert.equal(entidades.length, 1);
  assert.equal(entidades[0].documentos.find((x) => x.nombre === "Apto médico").vencimiento, "2027-02-02");
});

test("nombre del archivo con la fecha y, si es de una empresa, su nombre", () => {
  assert.equal(nombreCopia(new Date(2026, 11, 7, 10, 0)), "copia_seguridad_20261207.xlsx");
  assert.equal(nombreCopia(new Date(2026, 11, 7, 10, 0), "CMAS"), "CMAS_20261207.xlsx");
  assert.equal(nombreCopia(new Date(2026, 11, 7), "A/B: SA"), "A B SA_20261207.xlsx");
});
