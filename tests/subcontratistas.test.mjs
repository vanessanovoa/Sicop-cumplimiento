// Subcontratistas al importar: bloques de la hoja Proveedores (Excel de SICOP) y columnas «Subcontratista de» (formato de la app).
import test from "node:test";
import assert from "node:assert/strict";
import XLSX from "xlsx";
import { leerExcel } from "../docs/js/loader.js";
import { filasAEntidades } from "../docs/js/modelo.js";

const libro = (hojas) => {
  const wb = XLSX.utils.book_new();
  for (const [nombre, filas] of Object.entries(hojas)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(filas), nombre);
  return XLSX.write(wb, { type: "array", bookType: "xlsx" });
};
const ENC = ["CARPETA SICOP", "Documentos", "", "", "DESA", "FRECUENCIA", "infomacion"];
const SICOP = libro({ Proveedores: [ENC,
  ["EDIFICIO", "AVISO DE OBRA", "", "", "4/1/2027", "semanal", "x"],
  ["FORMULARIOS", "PLIEGO", "", "", "24/6/2050", "unic vez", "x"],
  ["", "", "", "", "", "", ""],
  ["PEREZ JUAN", "", "", "", "", "", ""],                                     // fila-título: abre el bloque de un subcontratista
  ["FORMULARIOS", "PLIEGO", "", "", "23/9/2050", "unic vez", "x"],
  ["EDIFICIO", "ATS", "", "1", "10/5/2027", "semestral", "x"],
  ["GOMEZ ANA", "", "", "", "", "", ""],
  ["FORMULARIOS", "PLIEGO", "", "", "4/8/2050", "unic vez", "x"]] });

test("Excel de SICOP: los bloques bajo un nombre son subcontratistas (personas), con sus propias fechas", () => {
  const r = leerExcel(XLSX, SICOP, "SIGNA S.A.xlsx");
  const empresas = [...new Set(r.filas.map((f) => f.empresa))];
  assert.deepEqual(empresas, ["SIGNA S.A", "PEREZ JUAN", "GOMEZ ANA"]);
  const de = (e) => r.filas.filter((f) => f.empresa === e);
  assert.equal(de("SIGNA S.A").length, 2, "la empresa conserva solo lo suyo");
  assert.ok(de("SIGNA S.A").every((f) => !f.subDe));
  for (const p of ["PEREZ JUAN", "GOMEZ ANA"]) assert.ok(de(p).every((f) => f.subDe === "SIGNA S.A" && f.tipoOrg === "persona"));
  const fecha = (e, doc) => filasAEntidades(de(e)).entidades.find((x) => x.etiqueta === doc).documentos[0].vencimiento;
  assert.equal(fecha("SIGNA S.A", "PLIEGO"), "2050-06-24"); assert.equal(fecha("PEREZ JUAN", "PLIEGO"), "2050-09-23"); assert.equal(fecha("GOMEZ ANA", "PLIEGO"), "2050-08-04");
  assert.equal(de("PEREZ JUAN").find((f) => f.entidad === "ATS").flag, true, "el pendiente de su bloque se conserva");
  assert.equal(filasAEntidades(de("PEREZ JUAN")).entidades.length, 2);
  assert.ok(r.avisos.some((a) => /PEREZ JUAN.*subcontratista.*SIGNA S.A.*2 requisito/.test(a)));
});

test("la carpeta («CARPETA SICOP») se usa como grupo de cada proveedor", () => {
  const r = leerExcel(XLSX, SICOP, "SIGNA S.A.xlsx");
  assert.deepEqual([...new Set(filasAEntidades(r.filas.filter((f) => f.empresa === "SIGNA S.A")).entidades.map((e) => e.subgrupo))].sort(), ["EDIFICIO", "FORMULARIOS"]);
});

test("formato de la app: «Subcontratista de» y «Tipo de organización» se leen para vincular al crear la organización", () => {
  const buf = libro({ Empleados: [["Empresa", "Apellido y nombre", "CUIL", "Apto médico", "Tipo de organización", "Subcontratista de"],
    ["Juan Pérez", "Pérez Juan", "20111111112", "1/1/2030", "Persona", "SIGNA S.A"], ["SIGNA S.A", "Díaz Ana", "27222222223", "1/1/2030", "Empresa", ""]] });
  const r = leerExcel(XLSX, buf, "x.xlsx");
  const juan = r.filas.find((f) => f.empresa === "Juan Pérez"), ana = r.filas.find((f) => f.empresa === "SIGNA S.A");
  assert.deepEqual([juan.subDe, juan.tipoOrg], ["SIGNA S.A", "persona"]);
  assert.deepEqual([ana.subDe, ana.tipoOrg], [undefined, undefined]);
  assert.equal(r.filas.filter((f) => f.documento === "Apto médico").length, 2, "las columnas de vínculo no se toman como documentos");
});
