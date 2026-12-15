import test from "node:test";
import assert from "node:assert/strict";
import { jsPDF } from "jspdf";
import { applyPlugin } from "jspdf-autotable";
import { generarPdf, matriz, textoVinculo, ordenarVinculos } from "../docs/js/report.js";
import { evaluar } from "../docs/js/rules.js";
import fs from "node:fs";

const corte = new Date(Date.UTC(2026, 10, 2));
const d = (y, m, dd) => new Date(Date.UTC(y, m - 1, dd));
const mk = (empresa, categoria, entidad, documento, v, flag = false, subgrupo = "") => {
  const e = evaluar(v, flag, true, corte);
  return { empresa, categoria, subgrupo, entidad, id: entidad.startsWith("EMP") ? "20111111111" : "", documento, vencimiento: e.vencimiento, dias: e.dias, estado: e.estado, detalle: e.detalle };
};
const SEC_EMP = { categoria: "Empleados", base: ["Apto médico", "DNI"] };

test("matriz: entran las entidades con algún documento vencido, por vencer o pendiente", () => {
  const reg = [
    mk("CMAS", "Empleados", "EMP-AL-DIA", "Apto médico", d(2030, 1, 1)), mk("CMAS", "Empleados", "EMP-AL-DIA", "DNI", d(2030, 1, 1)),
    mk("CMAS", "Empleados", "EMP-VENCIDO", "Apto médico", d(2026, 10, 1)), mk("CMAS", "Empleados", "EMP-VENCIDO", "DNI", d(2030, 1, 1)),
    mk("CMAS", "Empleados", "EMP-POR-VENCER", "Apto médico", d(2026, 11, 10)),
    mk("CMAS", "Empleados", "EMP-PENDIENTE", "Apto médico", null, true),            // pendiente: también aparece, al final
  ];
  const { filas, columnas } = matriz(reg, SEC_EMP);
  assert.deepEqual(filas.map((f) => f.entidad), ["EMP-VENCIDO", "EMP-POR-VENCER", "EMP-PENDIENTE"]);  // vencidos, por vencer y pendientes; el que está al día no aparece
  assert.deepEqual(columnas, ["Apto médico", "DNI"]);
});

test("matriz de proveedores: una columna por documento", () => {
  const reg = [mk("CMAS", "Proveedores", "Seguro", "Vencimiento ART", d(2026, 11, 10), false, "Higiene"), mk("CMAS", "Proveedores", "Seguro", "Vencimiento Seguro", d(2030, 1, 1), false, "Higiene")];
  const { filas, columnas } = matriz(reg, { categoria: "Proveedores", base: [] });
  assert.equal(filas.length, 1);
  assert.deepEqual(columnas, ["Vencimiento ART", "Vencimiento Seguro"]);
});

test("el PDF general y el de una empresa se generan", async () => {
  applyPlugin(jsPDF);
  const reg = [mk("CMAS", "Empleados", "EMP-1", "Apto médico", d(2026, 10, 1)), mk("CMAS", "Empleados", "EMP-1", "DNI", d(2030, 1, 1)),
    mk("ARCOR", "Vehículos", "Toyota", "VTV", d(2026, 11, 10)), mk("ARCOR", "Proveedores", "Seguro", "Vencimiento ART", d(2026, 10, 1), false, "Higiene")];
  const buf = async (emp) => Buffer.from(await generarPdf(jsPDF, reg, corte, 15, emp).arrayBuffer());
  const general = await buf(""), cmas = await buf("CMAS");
  for (const b of [general, cmas]) assert.equal(b.subarray(0, 4).toString(), "%PDF");
  assert.ok(general.length > 0 && cmas.length > 0);
  const logo = "data:image/png;base64," + fs.readFileSync(new URL("../docs/img/logo.png", import.meta.url)).toString("base64");
  const conLogo = Buffer.from(await generarPdf(jsPDF, reg, corte, 15, "", logo).arrayBuffer());
  assert.ok(conLogo.length > general.length);                   // el logo se incrusta en la portada
  await buf("NO EXISTE");                                       // empresa sin datos: tampoco falla
  if (process.env.SICOP_PDF_OUT) await (await import("node:fs/promises")).writeFile(process.env.SICOP_PDF_OUT, general);
});

test("subcontratistas: el vínculo se escribe, ordena a los subcontratistas bajo su principal y el PDF se genera", async () => {
  applyPlugin(jsPDF);
  const vinc = new Map([
    ["CMAS", { tipo: "empresa", principal: null, subs: [{ nombre: "Transportes SA", tipo: "empresa" }, { nombre: "Juan Pérez", tipo: "persona" }] }],
    ["Transportes SA", { tipo: "empresa", principal: "CMAS", subs: [] }],
    ["Juan Pérez", { tipo: "persona", principal: "CMAS", subs: [] }],
    ["ARCOR", { tipo: "empresa", principal: null, subs: [] }],
  ]);
  assert.equal(textoVinculo(vinc, "CMAS"), "Subcontratistas: Transportes SA (empresa), Juan Pérez (persona)");
  assert.equal(textoVinculo(vinc, "Transportes SA"), "Subcontratista de CMAS");
  assert.equal(textoVinculo(vinc, "Juan Pérez"), "Persona subcontratista de CMAS");
  assert.equal(textoVinculo(vinc, "ARCOR"), "", "sin vínculo no se escribe nada");
  assert.equal(textoVinculo(null, "CMAS"), "");
  const filas = ["Transportes SA", "ARCOR", "Juan Pérez", "CMAS"].map((empresa) => ({ empresa }));
  assert.deepEqual(ordenarVinculos(filas, vinc).map((r) => r.empresa), ["ARCOR", "CMAS", "Juan Pérez", "Transportes SA"]);
  const reg = [mk("CMAS", "Empleados", "E1", "DNI", d(2026, 10, 1)), mk("Transportes SA", "Vehículos", "Toyota", "VTV", d(2026, 10, 1)), mk("Juan Pérez", "Empleados", "E2", "DNI", d(2026, 10, 1))];
  for (const emp of ["", "CMAS", "Transportes SA"]) {
    const sin = Buffer.from(await generarPdf(jsPDF, reg, corte, 15, emp).arrayBuffer()), con = Buffer.from(await generarPdf(jsPDF, reg, corte, 15, emp, null, vinc).arrayBuffer());
    assert.equal(con.subarray(0, 4).toString(), "%PDF"); assert.ok(con.length > 0 && sin.length > 0);
  }
});
