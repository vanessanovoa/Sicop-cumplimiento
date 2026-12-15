// Importación semanal de Excel (solo administrador): el archivo reemplaza los datos de la organización elegida.
import { nombreEmpresa, norm, VERSION_LECTOR } from "../loader.js";
import { $, esc, ico, toast, conBoton } from "../util.js";
import { st, orgsActivas, orgNombre, orgEtiqueta, orgPorId, tipoOrg, subsDe, hayDatos } from "../estado.js";
import { puede } from "../permisos.js";
import { descargarCopia, descargarPlantilla } from "../exportar.js";
import { filasAEntidades, diffImportacion, TIPOS } from "../modelo.js";
import { confirmar } from "../ui/modal.js";
import { pedirOrg, altaOrganizacion } from "./admin.js";

const archivos = [];                       // estado que sobrevive a los re-renders
let seq = 0, worker, esperando = new Map();
const MSG_LECTOR_VIEJO = "El navegador conservó una versión vieja del lector de Excel y no se importó nada. Cerrá esta pestaña, abrí el sitio de nuevo (Ctrl+Shift+R) y volvé a elegir el archivo.";
function parsear(buffer, nombre) {
  if (!worker) {
    worker = new Worker(`js/worker.bundle.js?v=${VERSION_LECTOR}`);   // ?v= obliga al navegador a bajar el lector nuevo y no el guardado en caché
    worker.onmessage = (e) => {
      const p = esperando.get(e.data.id); esperando.delete(e.data.id);
      if (!e.data.ok) return p.reject(new Error(e.data.error));
      if (e.data.version !== VERSION_LECTOR) return p.reject(new Error(MSG_LECTOR_VIEJO));
      p.resolve(e.data);
    };
  }
  return new Promise((resolve, reject) => { const id = ++seq; esperando.set(id, { resolve, reject }); worker.postMessage({ id, buffer, nombre, empresa: "" }, [buffer]); });
}
const sugerirOrg = (empresa) => {
  const n = norm(empresa);
  return orgsActivas().find((o) => norm(o.nombre) === n)?.id ?? "";
};
// Tipo y empresa principal de una organización (columnas «Tipo de organización» y «Subcontratista de» del Excel).
const infoOrg = (id) => { const o = orgPorId(id); return { tipo: o ? (tipoOrg(o) === "persona" ? "Persona" : "Empresa") : "", principal: orgPorId(o?.contratista_id)?.nombre ?? "" }; };
// Nombre de quien creó/archivó/reactivó (vacío si no se sabe: entidades anteriores al registro).
const usuarioNombre = (id) => { if (!id) return ""; const p = st.datos.perfiles.find((x) => x.user_id === id); return p ? (p.nombre || p.email) : "(usuario eliminado)"; };
const ultimaImportacion = (orgId) => st.datos.importaciones.find((i) => i.org_id === orgId)?.fecha ?? null;
const existentesDe = (orgId) => st.datos.entidades.filter((e) => e.org_id === orgId);
const calcDiff = (a) => a.orgId ? diffImportacion(a.entidades, existentesDe(a.orgId), ultimaImportacion(a.orgId)) : null;

let recargarVista = () => {};
export async function procesar(lista, redo) {
  const xl = [...lista].filter((f) => /\.xls[xm]$/i.test(f.name));
  if (lista.length && !xl.length) return toast("Solo se admiten archivos Excel (.xlsx).", "error");
  for (const f of xl) {
    const a = { id: ++seq, nombre: f.name, empresa: nombreEmpresa(f.name), estado: "leyendo", entidades: [], avisos: [], tipos: [], orgId: "" };
    archivos.unshift(a); redo();
    try {
      const r = await parsear(await f.arrayBuffer(), f.name);
      // Un archivo con la columna «Empresa» puede traer varias empresas: se arma una tarjeta por empresa.
      const grupos = new Map();
      for (const fila of r.filas) { const k = fila.empresa || a.empresa; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(fila); }
      // Subcontratista detectado en el archivo (bloque con su nombre o columna «Subcontratista de»): se propone al crear la organización.
      const vinculo = (filas) => ({ subDe: filas.find((x) => x.subDe)?.subDe || "", tipoOrg: filas.find((x) => x.tipoOrg)?.tipoOrg || "" });
      if (!grupos.size) grupos.set(a.empresa, []);
      const extra = [];
      [...grupos].forEach(([empresa, filas], i) => {
        const destino = i === 0 ? a : { id: ++seq, estado: "leyendo", entidades: [], avisos: [], tipos: [], orgId: "" };
        const { entidades, avisos } = filasAEntidades(filas);
        Object.assign(destino, { nombre: grupos.size > 1 ? `${f.name} · ${empresa}` : f.name, empresa, ...vinculo(filas), estado: "listo", entidades,
          avisos: [...(i === 0 ? r.avisos : []), ...avisos], tipos: [...new Set(entidades.map((e) => e.tipo))], orgId: sugerirOrg(empresa) });
        if (i > 0) extra.push(destino);
      });
      archivos.splice(archivos.indexOf(a) + 1, 0, ...extra);
    } catch (e) { Object.assign(a, { estado: "error", error: e.message }); }
    redo();
  }
}

export function renderImportar(cont) {
  recargarVista = () => renderImportar(cont);
  const orgs = orgsActivas();
  cont.innerHTML = `<div class="card"><div class="card-head"><div><h2>Importar Excel</h2>
      <p class="muted">Pensado para la <b>carga inicial</b> (o para cargar una empresa nueva): después los datos se mantienen en el sistema. Cada archivo <b>reemplaza</b> los datos de la organización que elijas (solo las hojas que trae). Antes de confirmar verás un resumen de los cambios.</p></div></div>
    ${orgs.length ? "" : `<div class="banner warn">${ico("circle-alert", "sm")}Todavía no hay organizaciones. Creá una en <a href="#/organizaciones">Organizaciones</a> antes de importar.</div>`}
    <label id="drop" class="drop" for="archivos" tabindex="0">${ico("upload", "xl")}<b>Arrastrá los Excel acá o hacé clic para elegirlos</b>
      <span class="muted">Formato .xlsx · podés seleccionar varios a la vez · se procesan en tu navegador</span>
      <input id="archivos" type="file" accept=".xlsx,.xlsm" multiple hidden></label>
    <div id="imp-lista" class="imp-lista">${archivos.map(cardArchivo).join("") || '<p class="muted">Todavía no elegiste archivos.</p>'}</div></div>
    ${puede(st.perfil.rol, "exportar") ? `<div class="card"><div class="card-head wrap"><div><h2>Exportar a Excel (copia de seguridad)</h2>
      <p class="muted">Descargá los datos cargados en tres hojas (Empleados, Vehículos y Proveedores), con la fecha de cada documento («NA» donde no hay fecha o no aplica) y los datos de cada empleado. Elegí <b>todas las empresas</b> o una sola (con sus <b>subcontratistas</b>, si tiene). Se recomienda hacerlo <b>una vez por semana</b> como resguardo. El archivo tiene el mismo formato que acepta «Importar Excel», así que también sirve de plantilla para cargar una empresa nueva. No incluye lo archivado. Para una empresa nueva, descargá la <b>plantilla vacía</b>, completala (en «Empresa» poné su nombre; si queda vacío se usa el nombre del archivo) y subila acá.</p></div>
      <div class="acciones"><select id="exp-org" aria-label="Empresa a exportar"><option value="">Todas las empresas</option>${orgs.map((o) => `<option value="${o.id}">${esc(orgEtiqueta(o.id))}</option>`).join("")}</select>
      <button class="btn primary" id="exp-copia"${hayDatos() ? "" : " disabled"}>${ico("download", "sm")}Descargar copia (Excel)</button>
      <button class="btn" id="exp-plantilla">${ico("download", "sm")}Plantilla vacía (empresa nueva)</button></div></div></div>` : ""}`;

  const drop = cont.querySelector("#drop"), redo = recargarVista;
  cont.querySelector("#archivos").onchange = (e) => { procesar(e.target.files, redo); e.target.value = ""; };
  ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => procesar(e.dataTransfer.files, redo));
  drop.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); cont.querySelector("#archivos").click(); } });

  cont.querySelector("#exp-copia")?.addEventListener("click", (ev) => conBoton(ev.currentTarget, async () => {
    const n = await descargarCopia(st.datos.entidades, st.datos.tipos, orgNombre, cont.querySelector("#exp-org").value, usuarioNombre, infoOrg, subsDe(cont.querySelector("#exp-org").value).map((o) => o.id));
    toast(`Copia de seguridad descargada: ${n} registro(s).`);
  }));
  cont.querySelector("#exp-plantilla")?.addEventListener("click", (ev) => conBoton(ev.currentTarget, async () => {
    await descargarPlantilla(st.datos.tipos);
    toast("Plantilla descargada.");
  }));
  cont.querySelectorAll("[data-id]").forEach((el) => {
    const a = archivos.find((x) => x.id === +el.dataset.id);
    el.querySelector("select")?.addEventListener("change", (e) => { a.orgId = e.target.value; redo(); });
    el.querySelector("[data-quitar]")?.addEventListener("click", () => { archivos.splice(archivos.indexOf(a), 1); redo(); });
    el.querySelector("[data-crear]")?.addEventListener("click", () => crearOrgDesde(a, redo));
    el.querySelector("[data-importar]")?.addEventListener("click", (e) => confirmarImportacion(a, e.currentTarget, redo));
  });
}

const fmtIso = (iso) => iso ? iso.split("-").reverse().join("/") : "sin fecha";
const TXT_CAMBIO = {
  fecha: (c) => `${fmtIso(c.antes)} → ${fmtIso(c.despues)}`,
  marca: (c) => `${c.antes} → ${c.despues}`,
  nuevo: (c) => `documento nuevo (${fmtIso(c.despues)})`,
  quitado: () => "el Excel ya no lo trae",
};
/** Lista desplegable de diferencias documento por documento (antes → después). */
function detalleCambios(cambios) {
  if (!cambios.length) return '<p class="muted imp-warn">Las fechas cargadas coinciden con las del Excel: no hay diferencias en documentos.</p>';
  const filas = cambios.slice(0, 200).map((c) => `<div class="aviso"><b>${esc(c.entidad)}</b> · ${esc(c.documento)}: ${esc(TXT_CAMBIO[c.tipo](c))}</div>`).join("");
  return `<details class="imp-avisos"><summary>${cambios.length} diferencia(s) en documentos</summary>${filas}${cambios.length > 200 ? `<div class="aviso muted">… y ${cambios.length - 200} más</div>` : ""}</details>`;
}

function cardArchivo(a) {
  if (a.estado === "leyendo") return `<div class="imp-card" data-id="${a.id}"><div class="imp-top"><span class="dot load"></span><div class="info"><b>${esc(a.nombre)}</b><small class="muted">Procesando… puede tardar unos segundos</small></div></div></div>`;
  if (a.estado === "error") return `<div class="imp-card" data-id="${a.id}"><div class="imp-top"><span class="dot bad"></span><div class="info"><b>${esc(a.nombre)}</b><small class="err">No se pudo leer: ${esc(a.error)}</small></div><button class="btn sm" data-quitar>Quitar</button></div></div>`;
  if (a.estado === "hecho") {
    const r = a.resumen;
    return `<div class="imp-card hecho" data-id="${a.id}"><div class="imp-top"><span class="dot"></span><div class="info"><b>${esc(a.nombre)}</b>
      <small class="muted">Importado en ${esc(orgNombre(a.orgId))}: ${r.nuevas} nuevas · ${r.actualizadas} actualizadas · ${r.restauradas} restauradas · ${r.archivadas} archivadas · ${r.fechas} fechas modificadas en ${r.conCambios} entidades (${r.sinCambios} sin cambios)</small></div><button class="btn sm" data-quitar>Quitar</button></div></div>`;
  }
  const d = calcDiff(a), orgs = orgsActivas(), sug = a.empresa;
  const tiposTxt = a.tipos.map((t) => TIPOS[t].plural).join(", ") || "ninguno";
  return `<div class="imp-card" data-id="${a.id}"><div class="imp-top"><span class="dot${a.avisos.length ? " load" : ""}"></span>
    <div class="info"><b>${esc(a.nombre)}</b><small class="muted">${a.entidades.length} entidades · hojas: ${esc(tiposTxt)}</small>
      ${a.subDe ? `<small class="muted">Subcontratista${a.tipoOrg === "persona" ? " (persona)" : ""} de «${esc(a.subDe)}»${orgsActivas().some((o) => norm(o.nombre) === norm(a.subDe)) ? "" : ": creá primero esa empresa"}</small>` : ""}</div>
    <select aria-label="Organización de destino"><option value="">Elegí la organización…</option>${orgs.map((o) => `<option value="${o.id}"${a.orgId === o.id ? " selected" : ""}>${esc(orgEtiqueta(o.id))}</option>`).join("")}</select>
    ${!a.orgId ? `<button class="btn sm" data-crear>${ico("plus", "sm")}Crear “${esc(sug)}”</button>` : ""}
    <button class="btn sm" data-quitar aria-label="Quitar archivo">${ico("x", "sm")}</button></div>
    ${d ? `<div class="imp-stats"><div><b>${d.nuevas}</b><span>Nuevas</span></div><div><b>${d.actualizadas}</b><span>Se actualizan</span></div><div><b>${d.restauradas}</b><span>Se restauran</span></div>
      <div class="${d.archivadas ? "warn" : ""}"><b>${d.archivadas}</b><span>Se archivan (no vienen en el archivo)</span></div>
      <div class="${d.ediciones.length ? "warn" : ""}"><b>${d.ediciones.length}</b><span>Ediciones manuales que se pisan</span></div></div>
      <div class="imp-stats"><div><b>${d.cambios.filter((c) => c.tipo === "fecha").length}</b><span>Fechas que cambian</span></div>
      <div><b>${d.conCambios}</b><span>Entidades con cambios</span></div><div><b>${d.sinCambios}</b><span>Entidades sin cambios</span></div>
      <div><b>${d.datosCambian}</b><span>Empleados con datos que cambian (puesto, área, fechas…)</span></div></div>
      ${detalleCambios(d.cambios)}
      ${d.ediciones.length ? `<p class="imp-warn">${ico("circle-alert", "sm")}Editadas a mano desde la última importación: ${esc(d.ediciones.slice(0, 6).join(", "))}${d.ediciones.length > 6 ? ` y ${d.ediciones.length - 6} más` : ""}.</p>` : ""}
      <div class="imp-acc"><button class="btn primary" data-importar>${ico("upload", "sm")}Importar en ${esc(orgNombre(a.orgId))}</button></div>`
      : '<p class="muted imp-warn">Elegí la organización para ver el resumen de cambios.</p>'}
    ${a.avisos.length ? `<details class="imp-avisos"><summary>${a.avisos.length} aviso(s) de validación</summary>${a.avisos.slice(0, 60).map((x) => `<div class="aviso">${esc(x)}</div>`).join("")}</details>` : ""}</div>`;
}

async function crearOrgDesde(a, redo) {
  // Mismo diálogo que en Organizaciones: nombre, tipo (empresa/persona) y, si es subcontratista, de qué empresa.
  const principal = a.subDe ? orgsActivas().find((o) => norm(o.nombre) === norm(a.subDe)) : null;
  const ok = await pedirOrg("Crear organización", { nombre: a.empresa, tipo: a.tipoOrg || "empresa", contratista_id: principal?.id ?? null }, async (d) => { a.orgId = (await altaOrganizacion(d)).id; });
  if (ok) { await st.recargar(); redo(); }
}

async function confirmarImportacion(a, btn, redo) {
  const d = calcDiff(a), nFechas = d.cambios.filter((c) => c.tipo === "fecha").length;
  const aviso = d.ediciones.length ? `<p class="imp-warn">${ico("circle-alert", "sm")}<b>${d.ediciones.length}</b> entidad(es) fueron editadas a mano después de la última importación y esos cambios <b>se perderán</b>.</p>` : "";
  const ok = await confirmar("Confirmar importación", `<p>Se reemplazarán los datos de <b>${esc(orgNombre(a.orgId))}</b> (${esc(a.tipos.map((t) => TIPOS[t].plural).join(", "))}) con el contenido de <b>${esc(a.nombre)}</b>:</p>
    <ul><li>${d.nuevas} nuevas · ${d.actualizadas} actualizadas · ${d.restauradas} restauradas</li><li>${d.archivadas} se archivan (recuperables)</li>
    <li>${nFechas} fecha(s) cambian en ${d.conCambios} entidad(es); ${d.sinCambios} no tienen cambios</li>
    ${d.datosCambian ? `<li>${d.datosCambian} empleado(s) cambian datos propios (puesto, área, sucursal, fechas de nacimiento o ingreso)</li>` : ""}</ul>${aviso}`, "Importar");
  if (!ok) return;
  await conBoton(btn, async () => {
    const r = await st.backend.importar(a.orgId, a.entidades, a.nombre, a.tipos);
    Object.assign(a, { estado: "hecho", resumen: { ...r, fechas: nFechas, conCambios: d.conCambios, sinCambios: d.sinCambios } });
    await st.recargar(); redo(); toast(`Importación lista: ${r.nuevas} nuevas, ${r.actualizadas} actualizadas, ${r.archivadas} archivadas`);
  });
}
