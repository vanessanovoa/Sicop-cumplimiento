import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import XLSX from "xlsx";
import { evaluar, VENCIDO, POR_VENCER, PENDIENTE, AL_DIA } from "../docs/js/rules.js";
import vm from "node:vm";
import { leerExcel, construirRegistros, nombreEmpresa, VERSION_LECTOR } from "../docs/js/loader.js";

const HOY = new Date(Date.UTC(2026, 10, 2));
const est = (v, f = false, r = true) => evaluar(v, f, r, HOY)?.estado ?? null;

test("límites de reglas", () => {
  assert.equal(est(new Date(Date.UTC(2026, 10, 2))), VENCIDO);
  assert.equal(est(new Date(Date.UTC(2026, 10, 3))), POR_VENCER);
  assert.equal(est(new Date(Date.UTC(2026, 10, 17))), POR_VENCER);
  assert.equal(est(new Date(Date.UTC(2026, 10, 18))), AL_DIA);
  assert.equal(est(new Date(Date.UTC(2050, 0, 1)), true), PENDIENTE);
  assert.equal(est("1 - presentado"), PENDIENTE);
  assert.equal(est("11/1272039"), VENCIDO);
  assert.equal(est("NA"), null);
  assert.equal(est(null, false, false), null);
  assert.equal(est(null), VENCIDO);
  assert.equal(est("FALTANTE"), VENCIDO);
  assert.equal(est("16/6/2026"), VENCIDO);
});

test("empleados: lee Puesto, Área, Sucursal, Fecha de Nac. y Fecha de alta por el nombre de la cabecera", () => {
  const f = (iso) => { const [y, m, d] = iso.split("-").map(Number); return { t: "n", v: Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000), z: "dd/mm/yyyy" }; };
  const cab = ["Apellido", "Nombre", "ABM", "Cuil", "Distribuidora", "Puesto", "Area", "Sucursal", "Estado", "Alta SICOP", "Fecha de Nac.", "Fecha de alta", "Apto Mèdico", "DNI"];
  const aoa = [cab,
    ["Pérez", "Ana", "Alta", "20111111112", "Dist Norte", "Chofer", "Logística", "Rosario", "Activo", "SI", f("1990-05-17"), f("2020-03-02"), f("2027-01-01"), f("2028-02-02")],
    ["Gómez", "Luis", "Alta", "20222222223", "", "", "", "", "Activo", "SI", "no es fecha", "", f("2027-01-01"), f("2028-02-02")],
    ["Baja", "Pepe", "Baja", "20333333334", "X", "Y", "Z", "W", "Baja", "NO", f("1980-01-01"), f("2010-01-01"), f("2027-01-01"), f("2028-02-02")]];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), "Empleados");
  const r = leerExcel(XLSX, XLSX.write(wb, { type: "array", bookType: "xlsx" }), "Test F-1.xlsx");
  const de = (apellido) => r.filas.find((x) => x.entidad.startsWith(apellido));
  assert.deepEqual(de("Pérez").datos, { puesto: "Chofer", area: "Logística", sucursal: "Rosario", fecha_nacimiento: "1990-05-17", fecha_ingreso: "2020-03-02" });
  assert.equal(de("Pérez").subgrupo, "Dist Norte", "la sucursal ya no se mezcla con la distribuidora");
  assert.deepEqual(de("Gómez").datos, {}, "lo vacío no se guarda");
  assert.equal(de("Baja"), undefined, "las bajas siguen sin leerse");
  assert.ok(r.avisos.some((a) => /fecha de nacimiento no es una fecha válida \('no es fecha'\)/.test(a)), "avisa si la fecha no se entiende");
  assert.ok(r.filas.filter((x) => x.entidad.startsWith("Pérez")).every((x) => x.datos === de("Pérez").datos), "los datos viajan en todas las filas del empleado");
});

test("docs/js/worker.bundle.js está al día con loader.js (si falla: npm run build) y el worker informa su versión", () => {
  const f = (iso) => { const [y, m, d] = iso.split("-").map(Number); return { t: "n", v: Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000), z: "dd/mm/yyyy" }; };
  const aoa = [["Apellido", "Nombre", "ABM", "Cuil", "Distribuidora", "Puesto", "Area", "Sucursal", "Fecha de Nac.", "Fecha de alta", "Apto Mèdico"],
    ["Pérez", "Ana", "Alta", "20111111112", "Dist Norte", "Chofer", "Logística", "Rosario", f("1990-05-17"), f("2020-03-02"), f("2027-01-01")]];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), "Empleados");
  const buffer = XLSX.write(wb, { type: "array", bookType: "xlsx" });
  const salida = [], ctx = { console, TextDecoder, TextEncoder, Uint8Array, ArrayBuffer, DataView, Buffer, process, setTimeout };
  ctx.self = ctx.window = ctx.globalThis = ctx; ctx.postMessage = (m) => salida.push(m);
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(new URL("../docs/js/worker.bundle.js", import.meta.url), "utf8"), ctx);
  ctx.onmessage({ data: { id: 7, buffer, nombre: "Test F-1.xlsx", empresa: "" } });
  const r = salida[0];
  assert.equal(r.ok, true, r.error); assert.equal(r.id, 7);
  assert.equal(r.version, VERSION_LECTOR, "el bundle informa la versión del lector");
  const fila = r.filas.find((x) => x.entidad.startsWith("Pérez"));
  assert.equal(fila.subgrupo, "Dist Norte");
  assert.deepEqual(JSON.parse(JSON.stringify(fila.datos)), { puesto: "Chofer", area: "Logística", sucursal: "Rosario", fecha_nacimiento: "1990-05-17", fecha_ingreso: "2020-03-02" });   // JSON: el objeto viene de otro contexto de vm
});

test("una celda con formato de fecha y un número imposible no tira abajo la lectura: queda como dato inválido", () => {
  const f = (v) => ({ t: "n", v, z: "dd/mm/yyyy" });
  const aoa = [["Apellido", "Nombre", "ABM", "Cuil", "Fecha de Nac.", "Apto Mèdico", "DNI"],
    ["Pérez", "Ana", "Alta", "20111111112", f(6697938), f(6696458), f(46000)]];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), "Empleados");
  const r = leerExcel(XLSX, XLSX.write(wb, { type: "array", bookType: "xlsx" }), "Test F-1.xlsx");
  const reg = construirRegistros(r.filas, HOY);
  const apto = reg.find((x) => x.documento === "Apto médico");
  assert.equal(apto.estado, VENCIDO); assert.match(apto.detalle, /Dato inválido: '6696458'/);
  assert.ok(reg.find((x) => x.documento === "DNI").vencimiento instanceof Date, "las celdas buenas siguen leyéndose");
  assert.ok(r.avisos.some((a) => /fecha de nacimiento no es una fecha válida \('6697938'\)/.test(a)));
});

test("nombre de empresa", () => {
  assert.equal(nombreEmpresa("CMAS F-1 Objetivos del Cliente SICOP(Documentación).xlsx"), "CMAS");
});

const MUESTRA = process.env.SICOP_MUESTRA;
test("archivo de muestra coincide con la versión Python", { skip: !MUESTRA }, () => {
  const { empresa, filas, avisos } = leerExcel(XLSX, fs.readFileSync(MUESTRA), "CMAS F-1 Objetivos.xlsx");
  const reg = construirRegistros(filas, HOY);
  const cuenta = {};
  reg.forEach((r) => { const k = `${r.categoria}|${r.estado}`; cuenta[k] = (cuenta[k] || 0) + 1; });
  assert.equal(empresa, "CMAS");
  assert.deepEqual(avisos, []);
  assert.deepEqual(cuenta, {
    "Empleados|Al día": 223, "Empleados|Pendiente de aprobación": 12, "Empleados|Vencido": 25,
    "Proveedores|Al día": 14, "Proveedores|Por vencer": 3, "Proveedores|Vencido": 6,
    "Vehículos|Al día": 67, "Vehículos|Por vencer": 1, "Vehículos|Vencido": 7 });
});

test("limpiarLibro: mismo resultado que el archivo original y mucho más rápido", { skip: !MUESTRA }, async () => {
  const { limpiarLibro } = await import("../src/limpiar.js");
  const buf = fs.readFileSync(MUESTRA);
  const t = Date.now(), limpio = limpiarLibro(buf), ms = Date.now() - t;
  const a = leerExcel(XLSX, limpio, "CMAS F-1.xlsx"), b = leerExcel(XLSX, buf, "CMAS F-1.xlsx");
  assert.deepEqual(a.filas, b.filas);
  assert.deepEqual(a.avisos, b.avisos);
  assert.ok(limpio.length < buf.length / 2, "el libro limpio pesa mucho menos");
  assert.ok(ms < 8000, `limpieza lenta: ${ms} ms`);
  assert.deepEqual(limpiarLibro(new Uint8Array([1, 2, 3]).buffer), new Uint8Array([1, 2, 3]), "un archivo inválido se devuelve tal cual");
});
