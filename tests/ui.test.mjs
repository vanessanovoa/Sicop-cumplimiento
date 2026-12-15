// Pruebas de interfaz: vistas reales sobre jsdom con el backend en memoria (mismas reglas de permisos que el servidor).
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
const { renderEntidades, abrirFicha } = await import("../docs/js/views/entidades.js");
const { pedirOrg, renderOrganizaciones, renderUsuarios, renderAjustes } = await import("../docs/js/views/admin.js");
const { cerrarDrawer } = await import("../docs/js/ui/drawer.js");
const { renderImportar, procesar } = await import("../docs/js/views/importar.js");

const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const q = (s, r = document) => r.querySelector(s);
const espera = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const submit = (form) => form.dispatchEvent(new w.Event("submit", { cancelable: true, bubbles: true }));
const poner = (el, v) => { el.value = v; el.dispatchEvent(new w.Event("input", { bubbles: true })); };
const toasts = () => $$("#toasts .toast").map((t) => t.textContent);
const iso = (d) => d.toISOString();

function entidad(id, extra = {}) {
  return { id, org_id: "o1", tipo: "empleado", etiqueta: `Persona ${id}`, identificador: "20111111112", subgrupo: "S", datos: {}, archivada_en: null,
    actualizada_en: iso(new Date(2026, 9, 1)), documentos: [{ id: "d" + id, entidad_id: id, nombre: "DNI", requerido: true, vencimiento: "2020-01-01", presentado: false, no_aplica: false, obs: "" }], ...extra };
}
async function montar(rol, ents = [entidad("e1")]) {
  document.body.querySelectorAll("dialog,.drawer-root").forEach((n) => n.remove());
  $$("#toasts .toast").forEach((n) => n.remove());
  const be = crearBackendMemoria({ perfil: { user_id: "me", email: "x@x.com", nombre: "X", rol, activo: true, debe_cambiar_clave: false },
    orgs: [{ id: "o1", nombre: "CMAS", activa: true }], entidades: ents.map((e) => structuredClone(e)) });
  st.backend = be; st.perfil = be.perfil; st.vista = "x";
  st.recargar = async () => { aplicarDatos(await be.cargar()); };
  await st.recargar();
  const cont = document.createElement("div"); document.body.append(cont);
  return { be, cont, ent: (id = "e1") => be._bd.entidades.find((e) => e.id === id) };
}
const guardarFicha = async () => { submit(q("#ficha")); await espera(20); };
const okModal = async () => { submit(q("dialog form")); await espera(20); };

test("lista: revisor solo ve; trabajador agrega; admin además ve archivados", async () => {
  for (const [rol, agregar, archivados] of [["revisor", false, false], ["trabajador", true, false], ["admin", true, true]]) {
    const { cont } = await montar(rol);
    renderEntidades(cont, "empleado");
    assert.equal(!!q("#e-nuevo", cont), agregar, `${rol} agregar`);
    assert.equal(!!q("#e-arch", cont), archivados, `${rol} archivados`);
    assert.equal($$("tbody tr", cont).length, 1);
    assert.match(cont.textContent, /Vencido/);
    cont.remove();
  }
});

test("ficha: el revisor no puede editar ni guardar", async () => {
  await montar("revisor"); abrirFicha("empleado", st.datos.entidades[0]);
  assert.equal(q("#f-guardar"), null);
  assert.ok($$("#ficha input[type=text], #ficha input[type=date]").every((i) => i.disabled));
  assert.equal(q("#f-archivar"), null);
  cerrarDrawer();
});

test("ficha: trabajador edita la fecha, el estado se recalcula y se guarda", async () => {
  const { ent } = await montar("trabajador"); abrirFicha("empleado", st.datos.entidades[0]);
  assert.ok(q("#f-archivar"), "el trabajador sí puede archivar");
  assert.match(q(".est").textContent, /Vencido/);
  poner(q("[name=vencimiento]"), "2099-01-01");
  assert.match(q(".est").textContent, /Al día/, "recalcula en vivo");
  await guardarFicha();
  assert.equal(q(".drawer"), null, "se cerró");
  assert.equal(ent().documentos[0].vencimiento, "2099-01-01");
  assert.ok(toasts().some((t) => /guardados/.test(t)));
});

test("ficha: marcar 'pendiente' cambia el estado a Pendiente de aprobación", async () => {
  const { ent } = await montar("admin"); abrirFicha("empleado", st.datos.entidades[0]);
  const c = q("[name=presentado]"); c.checked = true; c.dispatchEvent(new w.Event("change", { bubbles: true }));
  assert.match(q(".est").textContent, /Pendiente de aprobación/);
  await guardarFicha();
  assert.equal(ent().documentos[0].presentado, true);
});

test("ficha: CUIL inválido se rechaza y no guarda", async () => {
  const { ent } = await montar("admin"); abrirFicha("empleado", st.datos.entidades[0]);
  poner(q("[name=identificador]"), "20111111113");
  await guardarFicha();
  assert.match(q("#ficha-err").textContent, /CUIL/);
  assert.equal(ent().identificador, "20111111112");
  assert.ok(q(".drawer"));
  cerrarDrawer();
});

test("alta: nuevo empleado válido; duplicado y documento repetido se rechazan", async () => {
  const { be } = await montar("trabajador");
  abrirFicha("empleado", null);
  poner(q("[name=etiqueta]"), "Nueva Persona"); poner(q("[name=identificador]"), "20111111113");
  await guardarFicha();
  assert.match(q("#ficha-err").textContent, /CUIL/, "CUIL con dígito inválido");
  poner(q("[name=identificador]"), "20111111112"); await guardarFicha();      // ya existe en la organización
  assert.ok(toasts().some((t) => /Ya existe/.test(t)), "duplicado");
  assert.equal(be._bd.entidades.length, 1);
  poner(q("#nuevo-doc"), "dni"); q("#btn-doc").click();
  assert.match(q("#ficha-err").textContent, /ya está/);
  poner(q("[name=identificador]"), "27333333339");
  poner(q("#nuevo-doc"), "Curso especial"); q("#btn-doc").click();
  await guardarFicha();
  const n = be._bd.entidades.find((e) => e.identificador === "27333333339");
  assert.ok(n, "creada"); assert.deepEqual(n.documentos.map((d) => d.nombre).sort(), ["Curso especial", "Apto médico", "Capacitación", "DNI", "Entrega EPP", "Licencia de conducir"].sort());
  assert.equal(n.org_id, "o1");
});

test("admin: archiva, ve archivados, restaura y elimina definitivamente", async () => {
  const { be, cont, ent } = await montar("admin");
  abrirFicha("empleado", st.datos.entidades[0]);
  q("#f-archivar").click(); await espera(); await okModal();
  assert.ok(ent().archivada_en, "archivada");
  renderEntidades(cont, "empleado"); assert.equal($$("tbody tr[data-id]", cont).length, 0);
  q("#e-arch", cont).click(); assert.equal($$("tbody tr[data-id]", cont).length, 1);
  abrirFicha("empleado", st.datos.entidades[0]);
  assert.equal(q("#f-guardar"), null, "archivada: solo lectura");
  q("#f-restaurar").click(); await espera(20);
  assert.equal(ent().archivada_en, null, "restaurada");
  await be.archivar("e1", true);
  await st.recargar(); abrirFicha("empleado", st.datos.entidades[0]);
  q("#f-eliminar").click(); await espera(); await okModal();
  assert.equal(be._bd.entidades.length, 0, "eliminada");
});

test("trabajador: archiva desde la ficha pero no restaura ni ve archivados", async () => {
  const { be, cont, ent } = await montar("trabajador");
  abrirFicha("empleado", st.datos.entidades[0]);
  q("#f-archivar").click(); await espera();
  assert.match(q("dialog").textContent, /Solo un administrador puede restaurarlo/);
  await okModal();
  assert.ok(ent().archivada_en, "archivada por el trabajador");
  renderEntidades(cont, "empleado");
  assert.equal($$("tbody tr[data-id]", cont).length, 0);
  assert.equal(q("#e-arch", cont), null, "no ve la lista de archivados");
  await st.recargar(); abrirFicha("empleado", st.datos.entidades[0]);
  assert.equal(q("#f-restaurar"), null, "ni botón de restaurar");
  assert.equal(q("#f-eliminar"), null);
  cerrarDrawer();
  await assert.rejects(be.archivar("e1", false), /permiso/, "el servidor tampoco deja restaurar");
  assert.ok(ent().archivada_en);
});

test("el servidor (memoria) también rechaza acciones sin permiso aunque la UI las intente", async () => {
  const { be } = await montar("trabajador");
  await assert.rejects(be.eliminar("e1"), /permiso|archivadas/);
  await assert.rejects(be.importar("o1", [], "x", null), /permiso/);
  await assert.rejects(be.crearOrg("Z"), /permiso/);
  await assert.rejects(be.usuarios.listar(), /permiso/);
  const r = await montar("revisor");
  await assert.rejects(r.be.archivar("e1", true), /permiso/, "el revisor no archiva");
  await assert.rejects(r.be.guardarEntidad({ id: "e1", org_id: "o1", ent: { tipo: "empleado", etiqueta: "x", identificador: "1", documentos: [] } }), /permiso/);
});

test("conflicto: si otra persona guardó antes, se avisa y se recarga", async () => {
  const { be, ent } = await montar("trabajador"); abrirFicha("empleado", st.datos.entidades[0]);
  poner(q("[name=vencimiento]"), "2088-08-08");
  ent().actualizada_en = iso(new Date());                 // alguien más modificó mientras tanto
  await guardarFicha();
  assert.ok(toasts().some((t) => /Otra persona/.test(t)));
  assert.equal(be._bd.entidades[0].documentos[0].vencimiento, "2020-01-01", "no se pisó");
  assert.equal(q(".drawer"), null);
});

test("organizaciones: crear y desactivar; la lista respeta el estado", async () => {
  const { be, cont } = await montar("admin");
  renderOrganizaciones(cont);
  q("#o-nueva", cont).click(); await espera();
  poner(q("dialog [name=nombre]"), "Nueva SA"); await okModal(); await espera(20);
  assert.ok(be._bd.orgs.some((o) => o.nombre === "Nueva SA"));
  q("#o-nueva", cont).click(); await espera();
  poner(q("dialog [name=nombre]"), "cmas"); await okModal();
  assert.match(q("dialog [data-err]").textContent, /Ya existe/, "nombre duplicado");
  document.querySelectorAll("dialog").forEach((d) => d.remove());
});

test("organizaciones: subcontratistas (empresa o persona) vinculados a una empresa principal, un solo nivel", async () => {
  const { be, cont } = await montar("admin");
  renderOrganizaciones(cont);
  q("#o-nueva", cont).click(); await espera();
  poner(q("dialog [name=nombre]"), "Transportes SA"); poner(q("dialog [name=essub]"), "si"); poner(q("dialog [name=contratista]"), "o1"); await okModal(); await espera(20);
  q("#o-nueva", cont).click(); await espera();
  poner(q("dialog [name=nombre]"), "Juan Pérez"); poner(q("dialog [name=tipo]"), "persona"); poner(q("dialog [name=essub]"), "si"); poner(q("dialog [name=contratista]"), "o1"); await okModal(); await espera(20);
  const t = be._bd.orgs.find((o) => o.nombre === "Transportes SA"), j = be._bd.orgs.find((o) => o.nombre === "Juan Pérez");
  assert.equal(t.contratista_id, "o1"); assert.equal(t.tipo, "empresa");
  assert.equal(j.contratista_id, "o1"); assert.equal(j.tipo, "persona");
  const emp = be._bd.entidades.filter((e) => e.org_id === j.id);
  assert.equal(emp.length, 1, "la persona se carga también como empleado de su organización");
  assert.deepEqual([emp[0].tipo, emp[0].etiqueta], ["empleado", "Juan Pérez"]);
  assert.ok(emp[0].documentos.length >= 5 && emp[0].documentos.every((d) => !d.vencimiento), "con los requisitos de empleado sin fecha (para completar)");
  assert.equal(be._bd.entidades.filter((e) => e.org_id === t.id).length, 0, "una empresa no recibe empleado automático");
  renderOrganizaciones(cont);
  assert.match(q("tr[data-id='o1']", cont).textContent, /Subcontratistas: Transportes SA.*Juan Pérez/s, "la principal lista a sus subcontratistas");
  assert.match(q(`tr[data-id='${t.id}']`, cont).textContent, /Subcontratista de CMAS/, "el subcontratista indica su empresa principal");
  // un solo nivel: un subcontratista no puede tener subcontratistas, ni la principal pasar a ser subcontratista
  await assert.rejects(be.crearOrg("Sub de sub", { contratista_id: t.id }), /un nivel/);
  await assert.rejects(be.actualizarOrg("o1", { contratista_id: t.id }), /subcontratistas|un nivel/);
  await assert.rejects(be.actualizarOrg(t.id, { contratista_id: t.id }), /sí misma/);
  // quitar el vínculo
  await be.actualizarOrg(j.id, { contratista_id: null }); assert.equal(j.contratista_id, null);
  document.querySelectorAll("dialog").forEach((d) => d.remove());
});

test("crear organización: pregunta si es subcontratista, exige la empresa principal y ofrece cargar a la persona como empleado", async () => {
  await montar("admin");
  let datos;
  pedirOrg("Crear organización", { nombre: "Archivo SA" }, async (d) => { datos = d; });
  await espera();
  assert.equal(q("dialog [name=nombre]").value, "Archivo SA", "propone el nombre del archivo");
  assert.equal(q("dialog [name=essub]").value, "no", "la pregunta está y por defecto es No");
  assert.equal(q("dialog [data-sub]").hidden, true); assert.equal(q("dialog [data-emp]").hidden, true);
  poner(q("dialog [name=essub]"), "si"); q("dialog [name=essub]").dispatchEvent(new Event("change"));
  assert.equal(q("dialog [data-sub]").hidden, false, "aparece la empresa principal");
  await okModal();
  assert.match(q("dialog [data-err]").textContent, /empresa principal/, "si responde Sí debe elegir la empresa");
  poner(q("dialog [name=tipo]"), "persona"); q("dialog [name=tipo]").dispatchEvent(new Event("change"));
  assert.equal(q("dialog [data-emp]").hidden, false, "una persona ofrece cargarla como empleado");
  poner(q("dialog [name=contratista]"), "o1"); await okModal();
  assert.deepEqual(datos, { nombre: "Archivo SA", tipo: "persona", contratista_id: "o1", como_empleado: true });
  document.querySelectorAll("dialog").forEach((d) => d.remove());
});

test("usuarios: el administrador crea una cuenta con validaciones", async () => {
  const { be, cont } = await montar("admin");
  await renderUsuarios(cont);
  q("#u-nuevo", cont).click(); await espera();
  poner(q("dialog [name=email]"), "malo"); await okModal();
  assert.match(q("dialog [data-err]").textContent, /correo/);
  poner(q("dialog [name=email]"), "ana@empresa.com"); poner(q("dialog [name=password]"), "corta"); await okModal();
  assert.match(q("dialog [data-err]").textContent, /10 caracteres/);
  poner(q("dialog [name=password]"), "una-clave-larga-1"); poner(q("dialog [name=rol]"), "trabajador"); await okModal(); await espera(20);
  const u = be._bd.usuarios.find((x) => x.email === "ana@empresa.com");
  assert.ok(u); assert.equal(u.rol, "trabajador"); assert.equal(u.debe_cambiar_clave, true);
});

test("parámetros: valida el umbral y guarda", async () => {
  const { be, cont } = await montar("admin"); renderAjustes(cont);
  poner(q("#a-umbral", cont), "500"); q("#a-guardar", cont).click(); await espera(20);
  assert.ok(toasts().some((t) => /entre 1 y 90/.test(t)));
  poner(q("#a-umbral", cont), "30"); q("#a-guardar", cont).click(); await espera(20);
  assert.equal(be._bd.settings.umbral_por_vencer, 30);
});

test("carga masiva de vehículos: elegir empresa, marcar dominios y cargar la cuota a todos juntos", async () => {
  const ents = ["e1", "e2", "e3"].map((id) => entidad(id, { tipo: "vehiculo", identificador: `AB123C${id.slice(1)}` }));
  const { cont, ent } = await montar("trabajador", ents);
  renderEntidades(cont, "vehiculo");
  q("#e-masiva", cont).click();
  assert.equal($$(".drawer-body input[data-id]").length, 3);
  $$(".drawer-body input[data-id]").slice(0, 2).forEach((c) => { c.checked = true; c.dispatchEvent(new w.Event("change", { bubbles: true })); });
  poner(q("#m-fecha"), "2031-05-01");
  q("#m-cargar").click(); await espera(20);
  await okModal(); await espera(20);
  const cuota = (id) => ent(id).documentos.find((d) => d.nombre === "Cuota");
  assert.equal(cuota("e1").vencimiento, "2031-05-01");
  assert.equal(cuota("e2").vencimiento, "2031-05-01");
  assert.equal(cuota("e3"), undefined);                       // el no marcado no se toca
  assert.match(toasts().join(" "), /2 vehículos/);
});

test("carga masiva de empleados: el buscador acota y 'marcar todos' solo marca los visibles", async () => {
  const ents = [entidad("e1", { etiqueta: "Ana Pérez" }), entidad("e2", { etiqueta: "Beto Gómez" }), entidad("e3", { etiqueta: "Ana Ruiz" })];
  const { cont, ent } = await montar("trabajador", ents);
  renderEntidades(cont, "empleado");
  q("#e-masiva", cont).click();
  poner(q("#m-req"), "Entrega EPP"); q("#m-req").dispatchEvent(new w.Event("change", { bubbles: true }));
  poner(q("#m-buscar"), "ana");
  assert.equal($$(".drawer-body input[data-id]").length, 2);
  q("#m-todos").click();
  poner(q("#m-fecha"), "2031-06-01");
  q("#m-cargar").click(); await espera(20);
  await okModal(); await espera(20);
  const epp = (id) => ent(id).documentos.find((d) => d.nombre === "Entrega EPP");
  assert.equal(epp("e1").vencimiento, "2031-06-01");
  assert.equal(epp("e3").vencimiento, "2031-06-01");
  assert.equal(epp("e2"), undefined);                         // Beto no estaba en la búsqueda
});

test("carga masiva: el revisor no ve el botón y el servidor la rechaza", async () => {
  const ents = [entidad("e1", { tipo: "vehiculo", identificador: "AB123CD" })];
  const { cont, be } = await montar("revisor", ents);
  renderEntidades(cont, "vehiculo");
  assert.equal(q("#e-masiva", cont), null);
  await assert.rejects(be.cargaMasiva({ orgId: "o1", entidadIds: ["e1"], documento: "Cuota", vencimiento: "2031-05-01" }), /permiso/);
});

test("ficha de empleado: puesto, área, sucursal y fechas se guardan; el ingreso no puede ser anterior al nacimiento", async () => {
  const { ent } = await montar("trabajador"); abrirFicha("empleado", st.datos.entidades[0]);
  const claves = ["puesto", "area", "sucursal", "fecha_nacimiento", "fecha_ingreso"];
  assert.ok(claves.every((k) => q(`[name=dato_${k}]`)), "están los cinco campos");
  assert.equal(q("[name=dato_fecha_nacimiento]").type, "date");
  poner(q("[name=dato_puesto]"), "Chofer"); poner(q("[name=dato_area]"), "Logística"); poner(q("[name=dato_sucursal]"), "Rosario");
  poner(q("[name=dato_fecha_nacimiento]"), "1990-05-17"); poner(q("[name=dato_fecha_ingreso]"), "1980-01-01");
  await guardarFicha();
  assert.match(q("#ficha-err").textContent, /ingreso no puede ser anterior/);
  assert.deepEqual(ent().datos, {}, "no se guardó");
  poner(q("[name=dato_fecha_ingreso]"), "2020-03-02"); await guardarFicha();
  assert.deepEqual(ent().datos, { puesto: "Chofer", area: "Logística", sucursal: "Rosario", fecha_nacimiento: "1990-05-17", fecha_ingreso: "2020-03-02" });
  // la lista muestra la distribuidora y la sucursal en columnas separadas; los datos se pueden borrar desde la ficha
  const cont = document.createElement("div"); document.body.append(cont);
  await st.recargar(); renderEntidades(cont, "empleado");
  assert.deepEqual($$("thead th", cont).map((t) => t.textContent).slice(3, 5), ["Distribuidora", "Sucursal"]);
  assert.deepEqual($$("tbody tr td", cont).map((t) => t.textContent).slice(3, 5), ["S", "Rosario"]);
  abrirFicha("empleado", st.datos.entidades[0]);
  assert.equal(q("[name=dato_puesto]").value, "Chofer");
  poner(q("[name=dato_puesto]"), ""); await guardarFicha();
  assert.equal("puesto" in ent().datos, false, "vaciar el campo lo quita");
  assert.equal(ent().datos.area, "Logística");
});

test("ficha de vehículo: no muestra los campos propios del empleado; el revisor los ve sin poder editarlos", async () => {
  await montar("admin", [entidad("v1", { tipo: "vehiculo", identificador: "AB123CD" })]);
  abrirFicha("vehiculo", st.datos.entidades[0]);
  assert.equal(q("[name=dato_puesto]"), null); cerrarDrawer();
  await montar("revisor", [entidad("e9", { datos: { puesto: "Chofer" } })]);
  abrirFicha("empleado", st.datos.entidades[0]);
  assert.equal(q("[name=dato_puesto]").value, "Chofer"); assert.equal(q("[name=dato_puesto]").disabled, true);
  cerrarDrawer();
});

test("buscador de empleados: encuentra por puesto o área", async () => {
  const { cont } = await montar("admin", [entidad("e1", { datos: { puesto: "Autoelevadorista", area: "Depósito" } }), entidad("e2", { identificador: "20222222223" })]);
  st.f.texto = "autoelev"; renderEntidades(cont, "empleado");
  assert.equal($$("tbody tr[data-id]", cont).length, 1);
  st.f.texto = "depósito"; renderEntidades(cont, "empleado");
  assert.equal($$("tbody tr[data-id]", cont).length, 1);
  st.f.texto = "";
});

test("importar: si el navegador conserva un lector de Excel viejo, no importa y avisa", async () => {
  const { cont } = await montar("admin"); renderImportar(cont);
  class WorkerViejo {   // un worker en caché de una versión anterior: no informa versión
    postMessage(m) { setTimeout(() => this.onmessage({ data: { id: m.id, ok: true, filas: [], avisos: [] } }), 1); }
  }
  globalThis.Worker = WorkerViejo;
  try {
    await procesar([{ name: "CMAS F-1.xlsx", arrayBuffer: async () => new ArrayBuffer(8) }], () => renderImportar(cont));
  } finally { delete globalThis.Worker; }
  assert.match(cont.textContent, /conservó una versión vieja del lector/);
  assert.equal(q("[data-importar]", cont), null, "no se puede importar");
});

test("exportar una empresa incluye a sus subcontratistas, con su organización y su vínculo", async () => {
  const { be, cont } = await montar("admin", [entidad("e1"), entidad("e2", { org_id: "o2", etiqueta: "Pérez Juan", identificador: "20222222223" }), entidad("e3", { org_id: "o3", etiqueta: "Ajena Ana", identificador: "20333333334" })]);
  be._bd.orgs.push({ id: "o2", nombre: "Juan Pérez", activa: true, tipo: "persona", contratista_id: "o1" }, { id: "o3", nombre: "OTRA SA", activa: true });
  await st.recargar(); renderImportar(cont);
  const exportar = async (orgId) => {
    let blob, nombre;
    const crear = URL.createObjectURL; URL.createObjectURL = (b) => { blob = b; return "blob:prueba"; };
    const clic = w.HTMLAnchorElement.prototype.click; w.HTMLAnchorElement.prototype.click = function () { nombre = this.download; };
    globalThis.XLSX = XLSX; poner(q("#exp-org", cont), orgId);
    try { q("#exp-copia", cont).click(); await espera(60); } finally { URL.createObjectURL = crear; w.HTMLAnchorElement.prototype.click = clic; delete globalThis.XLSX; }
    const wb = XLSX.read(new Uint8Array(await blob.arrayBuffer()), { type: "array" });
    return { nombre, filas: XLSX.utils.sheet_to_json(wb.Sheets.Empleados, { header: 1, raw: false }) };
  };
  const cmas = await exportar("o1"), cab = cmas.filas[0];
  assert.match(cmas.nombre, /^CMAS_\d{8}\.xlsx$/);
  assert.deepEqual(cmas.filas.slice(1).map((f) => [f[cab.indexOf("Empresa")], f[1], f[cab.indexOf("Tipo de organización")], f[cab.indexOf("Subcontratista de")] ?? ""]),
    [["CMAS", "Persona e1", "Empresa", ""], ["Juan Pérez", "Pérez Juan", "Persona", "CMAS"]], "la empresa y su subcontratista, sin la organización ajena");
  const todas = await exportar("");
  assert.equal(todas.filas.length - 1, 3, "todas las empresas: las tres");
  const sub = await exportar("o2");
  assert.deepEqual(sub.filas.slice(1).map((f) => f[1]), ["Pérez Juan"], "un subcontratista solo exporta lo suyo");
});

test("importar: solo el administrador ve la copia de seguridad y descarga el Excel con los datos", async () => {
  const t = await montar("trabajador"); renderImportar(t.cont);
  assert.equal(q("#exp-copia", t.cont), null, "el trabajador no la ve");
  const { cont } = await montar("admin", [entidad("e1", { datos: { puesto: "Chofer", fecha_nacimiento: "1990-05-17" } })]);
  renderImportar(cont);
  assert.match(cont.textContent, /carga inicial/);
  const boton = q("#exp-copia", cont); assert.ok(boton); assert.equal(boton.disabled, false);
  let blob, nombre;
  const crear = URL.createObjectURL; URL.createObjectURL = (b) => { blob = b; return "blob:prueba"; };
  const clic = w.HTMLAnchorElement.prototype.click; w.HTMLAnchorElement.prototype.click = function () { nombre = this.download; };
  globalThis.XLSX = XLSX;
  try { boton.click(); await espera(60); } finally { URL.createObjectURL = crear; w.HTMLAnchorElement.prototype.click = clic; delete globalThis.XLSX; }
  assert.match(nombre, /^copia_seguridad_\d{8}\.xlsx$/);
  assert.ok(toasts().some((x) => /Copia de seguridad descargada: 1 registro/.test(x)));
  const wb = XLSX.read(new Uint8Array(await blob.arrayBuffer()), { type: "array" });
  const filas = XLSX.utils.sheet_to_json(wb.Sheets.Empleados, { header: 1, raw: false });
  assert.deepEqual([filas[1][1], filas[1][4], filas[1][7]], ["Persona e1", "Chofer", "17/05/1990"]);
  // sin datos cargados el botón queda deshabilitado
  const vacio = await montar("admin", []); renderImportar(vacio.cont);
  assert.equal(q("#exp-copia", vacio.cont).disabled, true);
});
