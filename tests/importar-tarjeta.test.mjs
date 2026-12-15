// Importar: la tarjeta del archivo muestra «Crear “X”» y, para un archivo con subcontratistas, una tarjeta por persona.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { JSDOM } from "jsdom";
import XLSX from "xlsx";

const dom = new JSDOM(fs.readFileSync(new URL("../docs/index.html", import.meta.url), "utf8").replace(/<script[\s\S]*?<\/script>/g, ""), { url: "http://localhost/", pretendToBeVisual: true });
const w = dom.window;
w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
w.HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
w.HTMLElement.prototype.focus = function () {};
Object.assign(globalThis, { window: w, document: w.document, localStorage: w.localStorage, Event: w.Event });

const { st, aplicarDatos } = await import("../docs/js/estado.js");
const { crearBackendMemoria } = await import("../docs/js/backend/memoria.js");
const { renderImportar, procesar } = await import("../docs/js/views/importar.js");
const { leerExcel, VERSION_LECTOR } = await import("../docs/js/loader.js");

const q = (s, r = document) => r.querySelector(s);
const espera = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const submit = (form) => form.dispatchEvent(new w.Event("submit", { cancelable: true, bubbles: true }));
const poner = (el, v) => { el.value = v; el.dispatchEvent(new w.Event("input", { bubbles: true })); };

// Lector simulado: corre el lector real en el mismo proceso (en el navegador corre en un Web Worker).
globalThis.Worker = class {
  postMessage(m) { setTimeout(() => this.onmessage({ data: { id: m.id, ok: true, version: VERSION_LECTOR, ...leerExcel(XLSX, m.buffer, m.nombre, m.empresa) } }), 1); }
};
const libro = (hojas) => {
  const wb = XLSX.utils.book_new();
  for (const [n, f] of Object.entries(hojas)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(f), n);
  return XLSX.write(wb, { type: "array", bookType: "xlsx" });
};
const archivo = (name, buf) => ({ name, arrayBuffer: async () => buf.slice(0) });
const SICOP = libro({ Proveedores: [["CARPETA SICOP", "Documentos", "", "", "DESA", "FRECUENCIA"],
  ["EDIFICIO", "AVISO", "", "", "4/1/2027", "semanal"], ["", "", "", "", "", ""], ["PEREZ JUAN", "", "", "", "", ""], ["FORMULARIOS", "PLIEGO", "", "", "23/9/2050", "unic vez"]] });

async function montar(orgs) {
  document.body.querySelectorAll("dialog").forEach((n) => n.remove());
  const be = crearBackendMemoria({ perfil: { user_id: "me", email: "x@x.com", nombre: "X", rol: "admin", activo: true, debe_cambiar_clave: false }, orgs, entidades: [] });
  st.backend = be; st.perfil = be.perfil; st.vista = "x"; st.recargar = async () => { aplicarDatos(await be.cargar()); };
  await st.recargar();
  const cont = document.createElement("div"); document.body.append(cont);
  return { be, cont };
}

test("un archivo con subcontratistas: tarjeta de la empresa y una por persona, con «Crear “X”» en cada una", async () => {
  const { be, cont } = await montar([]);
  renderImportar(cont);
  await procesar([archivo("SIGNA S.A.xlsx", SICOP)], () => renderImportar(cont));
  const tarjetas = [...cont.querySelectorAll(".imp-card")];
  assert.equal(tarjetas.length, 2, "empresa + una persona");
  const botones = [...cont.querySelectorAll("[data-crear]")].map((b) => b.textContent.trim());
  assert.deepEqual(botones, ["Crear “SIGNA S.A”", "Crear “PEREZ JUAN”"]);
  assert.match(cont.textContent, /Subcontratista \(persona\) de «SIGNA S\.A»: creá primero esa empresa/);

  // crear la empresa y luego la persona: el diálogo trae la pregunta ya respondida y el empleado
  cont.querySelectorAll("[data-crear]")[0].click(); await espera();
  assert.equal(q("dialog [name=essub]").value, "no");
  submit(q("dialog form")); await espera(30);
  const signa = be._bd.orgs.find((o) => o.nombre === "SIGNA S.A");
  assert.ok(signa);
  renderImportar(cont);
  cont.querySelectorAll("[data-crear]")[0].click(); await espera();      // la tarjeta que sigue sin organización: la persona
  assert.equal(q("dialog [name=nombre]").value, "PEREZ JUAN");
  assert.equal(q("dialog [name=tipo]").value, "persona");
  assert.equal(q("dialog [name=essub]").value, "si");
  assert.equal(q("dialog [name=contratista]").value, signa.id);
  assert.equal(q("dialog [name=como_empleado]").checked, true);
  submit(q("dialog form")); await espera(30);
  const juan = be._bd.orgs.find((o) => o.nombre === "PEREZ JUAN");
  assert.deepEqual([juan.tipo, juan.contratista_id], ["persona", signa.id]);
  assert.deepEqual(be._bd.entidades.filter((e) => e.org_id === juan.id).map((e) => [e.tipo, e.etiqueta]), [["empleado", "PEREZ JUAN"]]);
});

test("el Excel real de SIGNA (si está en la carpeta) muestra sus tarjetas", { skip: !fs.existsSync(new URL("../SICOP SIGNA DESARROLLOS S.A.xlsx", import.meta.url)) }, async () => {
  const { cont } = await montar([]);
  renderImportar(cont);
  const buf = fs.readFileSync(new URL("../SICOP SIGNA DESARROLLOS S.A.xlsx", import.meta.url));
  await procesar([archivo("SICOP SIGNA DESARROLLOS S.A.xlsx", buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))], () => renderImportar(cont));
  const botones = [...cont.querySelectorAll("[data-crear]")].map((b) => b.textContent.trim());
  console.log("BOTONES:", JSON.stringify(botones)); console.log("TEXTO:", cont.textContent.replace(/\s+/g, " ").slice(0, 700));
  assert.equal(botones.length, 4);
});
