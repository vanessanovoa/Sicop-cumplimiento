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
const { renderOrganizaciones } = await import("../docs/js/views/admin.js");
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

const SICOP3 = libro({ Proveedores: [["CARPETA SICOP", "Documentos", "", "", "DESA", "FRECUENCIA"],
  ["EDIFICIO", "AVISO", "", "", "4/1/2027", "semanal"], ["", "", "", "", "", ""],
  ["PEREZ JUAN", "", "", "", "", ""], ["FORMULARIOS", "PLIEGO", "", "", "23/9/2050", "unic vez"], ["EDIFICIO", "ATS", "", "", "10/5/2027", "semestral"],
  ["GOMEZ ANA", "", "", "", "", ""], ["FORMULARIOS", "PLIEGO", "", "", "4/8/2050", "unic vez"],
  ["LOPEZ LUIS", "", "", "", "", ""], ["FORMULARIOS", "PLIEGO", "", "", "1/2/2050", "unic vez"]] });

test("de punta a punta: crear la empresa y las 3 personas, importar cada tarjeta y que queden las 4 organizaciones con sus datos", async () => {
  const { be, cont } = await montar([]);
  renderImportar(cont);
  while (cont.querySelector("[data-quitar]")) { cont.querySelector("[data-quitar]").click(); }   // tarjetas de las pruebas anteriores
  await procesar([archivo("SIGNA S.A.xlsx", SICOP3)], () => renderImportar(cont));
  assert.equal(cont.querySelectorAll(".imp-card").length, 4);
  for (let i = 0; i < 4; i++) {                                   // «Crear» en cada tarjeta que todavía no tiene organización
    const boton = cont.querySelector("[data-crear]"); assert.ok(boton, `falta el botón en la tarjeta ${i + 1}`);
    boton.click(); await espera(); submit(q("dialog form")); await espera(40);
    document.body.querySelectorAll("dialog").forEach((n) => n.remove());
  }
  assert.deepEqual(be._bd.orgs.map((o) => o.nombre).sort(), ["GOMEZ ANA", "LOPEZ LUIS", "PEREZ JUAN", "SIGNA S.A"]);
  const signa = be._bd.orgs.find((o) => o.nombre === "SIGNA S.A");
  assert.deepEqual(be._bd.orgs.filter((o) => o.contratista_id === signa.id).map((o) => o.nombre).sort(), ["GOMEZ ANA", "LOPEZ LUIS", "PEREZ JUAN"]);
  for (let i = 0; i < 4; i++) {                                   // «Importar en …» en cada tarjeta
    const boton = cont.querySelector("[data-importar]"); assert.ok(boton, `falta importar ${i + 1}`);
    boton.click(); await espera(); submit(q("dialog form")); await espera(40);
    document.body.querySelectorAll("dialog").forEach((n) => n.remove());
  }
  const de = (n) => be._bd.entidades.filter((e) => e.org_id === be._bd.orgs.find((o) => o.nombre === n).id && !e.archivada_en);
  assert.equal(de("SIGNA S.A").length, 1); assert.equal(de("PEREZ JUAN").filter((e) => e.tipo === "proveedor").length, 2);
  assert.equal(de("GOMEZ ANA").filter((e) => e.tipo === "proveedor").length, 1); assert.equal(de("LOPEZ LUIS").filter((e) => e.tipo === "proveedor").length, 1);
  for (const n of ["PEREZ JUAN", "GOMEZ ANA", "LOPEZ LUIS"]) assert.equal(de(n).filter((e) => e.tipo === "empleado").length, 1, `${n} queda como empleado de su organización`);
  // la pantalla Organizaciones y los filtros muestran las 4
  const lista = document.createElement("div"); document.body.append(lista); renderOrganizaciones(lista);
  const filas = [...lista.querySelectorAll("tr[data-id]")].map((tr) => tr.children[0].textContent.replace(/\s+/g, " ").trim());
  assert.deepEqual(filas, ["SIGNA S.A", "↳ GOMEZ ANA", "↳ LOPEZ LUIS", "↳ PEREZ JUAN"]);
  assert.deepEqual([...st.f.empresas].sort(), ["GOMEZ ANA", "LOPEZ LUIS", "PEREZ JUAN", "SIGNA S.A"], "el filtro de organizaciones las incluye");
});

test("filtro de organizaciones: una organización que se desactiva y se vuelve a activar vuelve a estar seleccionada", async () => {
  const { be } = await montar([{ id: "a", nombre: "UNO", activa: true }, { id: "b", nombre: "DOS", activa: true }]);
  assert.deepEqual([...st.f.empresas].sort(), ["DOS", "UNO"]);
  await be.actualizarOrg("b", { activa: false }); await st.recargar();
  assert.deepEqual([...st.f.empresas], ["UNO"]);
  await be.actualizarOrg("b", { activa: true }); await st.recargar();
  assert.deepEqual([...st.f.empresas].sort(), ["DOS", "UNO"], "DOS vuelve a aparecer");
  await be.crearOrg("TRES"); await st.recargar();
  assert.ok(st.f.empresas.has("TRES"), "una organización nueva se incluye");
});

test("si falla cargar a la persona como empleado, la organización igual queda creada y vinculada, y se avisa con el motivo", async () => {
  const { be, cont } = await montar([{ id: "p", nombre: "SIGNA S.A", activa: true }]);
  be.guardarEntidad = async () => { throw new Error("motivo de prueba"); };
  renderImportar(cont);
  while (cont.querySelector("[data-quitar]")) cont.querySelector("[data-quitar]").click();
  await procesar([archivo("SIGNA S.A.xlsx", SICOP)], () => renderImportar(cont));
  cont.querySelector("[data-crear]").click(); await espera(); submit(q("dialog form")); await espera(40);
  assert.ok(be._bd.orgs.some((o) => o.nombre === "PEREZ JUAN"), "la organización se creó");
  assert.ok([...document.querySelectorAll("#toasts .toast")].some((t) => /PEREZ JUAN.*no se pudo cargar como empleado: motivo de prueba/.test(t.textContent)), "avisa el motivo");
  assert.equal(cont.querySelector("[data-crear]"), null, "la tarjeta quedó enlazada a la organización creada");
  document.body.querySelectorAll("dialog").forEach((n) => n.remove());
});
