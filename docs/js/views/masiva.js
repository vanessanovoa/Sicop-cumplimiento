// Carga masiva (panel lateral): una fecha para varios vehículos o empleados de una empresa a la vez (p. ej. cuota del seguro, capacitación, EPP).
import { fmtFecha } from "../rules.js";
import { esc, ico, toast, conBoton } from "../util.js";
import { st, orgNombre, orgsActivas } from "../estado.js";
import { TIPOS, textoBusqueda } from "../modelo.js";
import { abrirDrawer, cerrarDrawer } from "../ui/drawer.js";
import { confirmar } from "../ui/modal.js";

const idMostrar = (e) => String(e.identificador).startsWith("~") ? "" : e.identificador;
const fechaValida = (iso) => /^\d{4}-\d{2}-\d{2}$/.test(iso) && +iso.slice(0, 4) >= 1990 && +iso.slice(0, 4) <= 2100 && !isNaN(new Date(`${iso}T00:00:00Z`));
const fmtIso = (iso) => fmtFecha(new Date(`${iso}T00:00:00Z`));

/** Abre la carga masiva para `tipo` ("vehiculo" o "empleado"). `orgInicial` = organización ya filtrada en la lista (opcional). */
export function abrirCargaMasiva(tipo, orgInicial = "") {
  const T = TIPOS[tipo], orgs = orgsActivas();
  const requisitos = st.datos.tipos.filter((x) => x.categoria === T.categoria).map((x) => x.nombre);
  const por = { org: orgs.some((o) => o.id === orgInicial) ? orgInicial : orgs[0]?.id ?? "", requisito: requisitos.includes("Cuota") ? "Cuota" : requisitos[0] ?? "", fecha: "", texto: "", sel: new Set() };

  const dr = abrirDrawer({ titulo: "Carga masiva", subtitulo: `Cargá un requisito con una sola fecha para varios ${T.plural.toLowerCase()} de una empresa`, html: `
    <div class="grid-form">
      <label class="campo">1. Empresa<select id="m-org">${orgs.map((o) => `<option value="${o.id}"${por.org === o.id ? " selected" : ""}>${esc(o.nombre)}</option>`).join("")}</select></label>
      <label class="campo">2. Requisito<select id="m-req">${requisitos.map((r) => `<option${por.requisito === r ? " selected" : ""}>${esc(r)}</option>`).join("")}</select></label>
      <label class="campo">3. Fecha de vencimiento<input id="m-fecha" type="date"></label>
    </div>
    <div class="card-head wrap"><b>4. Elegí los ${esc(T.plural.toLowerCase())}</b>
      <div class="acciones"><button class="btn" type="button" id="m-todos">Marcar todos los visibles</button><button class="btn" type="button" id="m-ninguno">Quitar marcas</button></div></div>
    <div class="filtros-form"><input id="m-buscar" type="search" aria-label="Buscar" placeholder="Buscar por ${esc(T.nombreEtiqueta.toLowerCase())}, ${esc(T.idEtiqueta.toLowerCase())} o ${esc(T.grupoEtiqueta.toLowerCase())}${T.sucursalEtiqueta ? ` o ${esc(T.sucursalEtiqueta.toLowerCase())}` : ""}…"></div>
    <div id="m-lista"></div>
    <div class="drawer-foot"><span id="m-cuenta" class="muted"></span><span style="flex:1"></span>
      <button class="btn" type="button" id="m-cancelar">Cancelar</button><button class="btn primary" type="button" id="m-cargar">${ico("check", "sm")}Cargar a los seleccionados</button></div>` });

  const $m = (s) => dr.cuerpo.querySelector(s);
  const delOrg = () => st.datos.entidades.filter((e) => e.org_id === por.org && e.tipo === tipo && !e.archivada_en);
  const filas = () => delOrg().filter((e) => { const t = por.texto.trim().toLowerCase(); return !t || textoBusqueda(e).includes(t); }).sort((a, b) => a.etiqueta.localeCompare(b.etiqueta));
  const cuenta = () => { $m("#m-cuenta").textContent = `${por.sel.size} seleccionados · ${filas().length} visibles de ${delOrg().length}`; $m("#m-cargar").disabled = !por.sel.size; };
  const pintar = () => {
    const lista = filas();
    $m("#m-lista").innerHTML = lista.length ? `<div class="tabla-wrap"><table class="ent"><thead><tr><th></th><th>${esc(T.idEtiqueta)}</th><th>${esc(T.nombreEtiqueta)}</th><th>${esc(T.grupoEtiqueta)}</th>${T.sucursalEtiqueta ? `<th>${esc(T.sucursalEtiqueta)}</th>` : ""}<th>«${esc(por.requisito)}» hoy</th></tr></thead><tbody>${lista.map((e) => {
      const d = e.documentos?.find((x) => x.nombre === por.requisito);
      const hoy = !d ? '<span class="muted">No lo tiene</span>' : d.no_aplica ? "No aplica" : d.vencimiento ? fmtIso(d.vencimiento) : '<span class="muted">Sin fecha</span>';
      return `<tr><td><input type="checkbox" data-id="${e.id}" aria-label="Elegir ${esc(idMostrar(e) || e.etiqueta)}"${por.sel.has(e.id) ? " checked" : ""}></td><td><b>${esc(idMostrar(e)) || "—"}</b></td><td>${esc(e.etiqueta)}</td><td>${esc(e.subgrupo) || "—"}</td>${T.sucursalEtiqueta ? `<td>${esc(e.datos?.sucursal) || "—"}</td>` : ""}<td>${hoy}</td></tr>`;
    }).join("")}</tbody></table></div>` : `<p class="muted">${esc(orgNombre(por.org))} no tiene ${esc(T.plural.toLowerCase())} activos.</p>`;
    dr.cuerpo.querySelectorAll("[data-id]").forEach((c) => c.addEventListener("change", () => { c.checked ? por.sel.add(c.dataset.id) : por.sel.delete(c.dataset.id); cuenta(); }));
    cuenta();
  };

  $m("#m-org").onchange = (e) => { por.org = e.target.value; por.sel.clear(); pintar(); };
  $m("#m-req").onchange = (e) => { por.requisito = e.target.value; pintar(); };
  $m("#m-fecha").addEventListener("input", (e) => { por.fecha = e.target.value; });
  $m("#m-buscar").addEventListener("input", (e) => { por.texto = e.target.value; pintar(); });
  $m("#m-todos").onclick = () => { filas().forEach((e) => por.sel.add(e.id)); pintar(); };
  $m("#m-ninguno").onclick = () => { por.sel.clear(); pintar(); };
  $m("#m-cancelar").onclick = cerrarDrawer;
  $m("#m-cargar").onclick = (ev) => cargar(ev.currentTarget, tipo, por);
  pintar();
}

async function cargar(btn, tipo, por) {
  const ids = [...por.sel], T = TIPOS[tipo];
  if (!por.org || !por.requisito) return toast("Elegí la empresa y el requisito.", "error");
  if (!por.fecha) return toast("Poné la fecha de vencimiento.", "error");
  if (!fechaValida(por.fecha)) return toast("La fecha no es válida.", "error");
  if (!ids.length) return toast(`Marcá al menos un ${T.singular.toLowerCase()}.`, "error");
  const pisan = st.datos.entidades.filter((e) => por.sel.has(e.id) && e.documentos?.some((d) => d.nombre === por.requisito)).length;
  const ok = await confirmar("Confirmar carga masiva", `<p><b>${esc(por.requisito)}</b> vence el <b>${fmtIso(por.fecha)}</b> para <b>${ids.length}</b> ${esc(T.plural.toLowerCase())} de <b>${esc(orgNombre(por.org))}</b>.</p>
    ${pisan ? `<p class="imp-warn">${ico("circle-alert", "sm")}${pisan} ya tienen cargado ese requisito y se reemplazará su fecha.</p>` : ""}`, "Cargar");
  if (!ok) return;
  await conBoton(btn, async () => {
    const n = await st.backend.cargaMasiva({ orgId: por.org, entidadIds: ids, documento: por.requisito, requerido: st.datos.tipos.find((x) => x.categoria === T.categoria && x.nombre === por.requisito)?.requerido ?? true,
      vencimiento: por.fecha });
    cerrarDrawer(); await st.recargar(); toast(`Listo: «${por.requisito}» actualizado en ${n} ${T.plural.toLowerCase()}.`);
  });
}
