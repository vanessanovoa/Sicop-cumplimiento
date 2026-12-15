// Vistas de administración: organizaciones, usuarios, parámetros y cuenta propia.
import { esc, ico, toast, conBoton, fmtFechaHora, fmtISO } from "../util.js";
import { st, orgPorId, subsDe, tipoOrg, TIPOS_ORG } from "../estado.js";
import { ROLES } from "../permisos.js";
import { TIPOS, claveEntidad } from "../modelo.js";
import { EMAIL_RE, errorClave, generarClave } from "../validadores.js";
import { hoyUTC } from "../rules.js";
import { modal, confirmar, valor } from "../ui/modal.js";

// ---------- Organizaciones ----------
const nombreTipo = (o) => TIPOS_ORG[tipoOrg(o)];
/** Texto del vínculo: «Subcontratista de X» o «Subcontratistas: A (Empresa), B (Persona)». */
function textoVinculo(o) {
  const p = orgPorId(o.contratista_id), subs = subsDe(o.id);
  if (p) return `Subcontratista de <b>${esc(p.nombre)}</b>`;
  if (subs.length) return `Subcontratistas: ${subs.map((x) => `${esc(x.nombre)} <span class="muted">(${esc(nombreTipo(x))})</span>`).join(", ")}`;
  return '<span class="muted">—</span>';
}
export function renderOrganizaciones(cont) {
  const cuenta = (id) => st.datos.entidades.filter((e) => e.org_id === id && !e.archivada_en).length;
  const ultima = (id) => st.datos.importaciones.find((i) => i.org_id === id)?.fecha;
  cont.innerHTML = `<div class="card"><div class="card-head"><div><h2>Organizaciones</h2><p class="muted">Las empresas (y personas) cuyo cumplimiento se controla. Cada Excel se importa a una de ellas. Una organización puede ser <b>subcontratista</b> de otra: se controla por separado, pero queda vinculada y se muestra en los informes.</p></div>
    <button class="btn primary" id="o-nueva">${ico("plus")}Nueva organización</button></div>
    <div class="tabla-wrap"><table><thead><tr><th>Nombre</th><th>Tipo</th><th>Vínculo</th><th>Entidades activas</th><th>Última importación</th><th>Estado</th><th></th></tr></thead><tbody>
    ${[...st.datos.orgs].sort((a, b) => (orgPorId(a.contratista_id)?.nombre || a.nombre).localeCompare(orgPorId(b.contratista_id)?.nombre || b.nombre) || (a.contratista_id ? 1 : 0) - (b.contratista_id ? 1 : 0) || a.nombre.localeCompare(b.nombre)).map((o) => `<tr data-id="${o.id}"><td>${o.contratista_id ? "&nbsp;&nbsp;↳ " : ""}<b>${esc(o.nombre)}</b></td><td>${esc(nombreTipo(o))}</td><td>${textoVinculo(o)}</td><td>${cuenta(o.id)}</td><td class="muted">${ultima(o.id) ? fmtFechaHora(ultima(o.id)) : "Nunca"}</td>
      <td><span class="badge" style="color:${o.activa ? "var(--dia)" : "var(--s500)"};background:${o.activa ? "var(--dia-bg)" : "var(--s100)"}">${o.activa ? "Activa" : "Inactiva"}</span></td>
      <td class="acc"><button class="btn sm" data-renombrar>${ico("pencil", "sm")}Editar</button> <button class="btn sm" data-toggle>${o.activa ? "Desactivar" : "Activar"}</button></td></tr>`).join("")
      || '<tr><td colspan="7" class="muted" style="text-align:center;padding:32px">Todavía no hay organizaciones. Creá la primera.</td></tr>'}</tbody></table></div>
    <p class="muted nota">Una organización inactiva deja de mostrarse en el panel, los reportes y las listas; sus datos se conservan. Los subcontratistas se controlan como organizaciones separadas; el vínculo solo deja constancia de la unión.</p></div>`;
  cont.querySelector("#o-nueva").onclick = async () => { if (await pedirOrg("Nueva organización", null, altaOrganizacion)) { await st.recargar(); toast("Organización creada"); } };
  cont.querySelectorAll("tr[data-id]").forEach((tr) => {
    const o = st.datos.orgs.find((x) => x.id === tr.dataset.id);
    tr.querySelector("[data-renombrar]").onclick = async () => { if (await pedirOrg("Editar organización", o, (d) => st.backend.actualizarOrg(o.id, d))) { await st.recargar(); toast("Guardado"); } };
    tr.querySelector("[data-toggle]").onclick = (e) => conBoton(e.currentTarget, async () => { await st.backend.actualizarOrg(o.id, { activa: !o.activa }); await st.recargar(); toast(o.activa ? "Organización desactivada" : "Organización activada"); });
  });
}
/**
 * Diálogo de alta/edición de una organización. Siempre pregunta si es subcontratista de otra empresa y, si es una persona
 * (p. ej. un monotributista), ofrece cargarla también como empleado de su propia organización.
 * `o` puede ser una organización existente o solo {nombre, tipo, contratista_id} (alta). Entrega `accion({nombre, tipo, contratista_id, como_empleado})`.
 */
export function pedirOrg(titulo, o, accion) {
  const nueva = !o?.id, tieneSubs = !nueva && subsDe(o.id).length > 0;
  const candidatas = st.datos.orgs.filter((x) => !x.contratista_id && x.id !== o?.id);
  const esSub = !!o?.contratista_id;
  return modal({ titulo, aceptar: "Guardar", html: `<label class="campo">Nombre<input type="text" name="nombre" value="${esc(o?.nombre ?? "")}" autofocus></label>
    <label class="campo">Tipo<select name="tipo">${Object.entries(TIPOS_ORG).map(([k, l]) => `<option value="${k}"${tipoOrg(o) === k ? " selected" : ""}>${l}</option>`).join("")}</select>
      <small class="muted">Persona = alguien que trabaja por su cuenta (p. ej. monotributista); el nombre de la organización es el de la persona.</small></label>
    <label class="campo">¿Es subcontratista de otra empresa?<select name="essub"${tieneSubs || !candidatas.length ? " disabled" : ""}><option value="no">No</option><option value="si"${esSub ? " selected" : ""}>Sí, es subcontratista de otra empresa</option></select>
      <small class="muted">${tieneSubs ? "Tiene subcontratistas, así que no puede ser subcontratista de otra (solo un nivel)." : !candidatas.length ? "Todavía no hay otra empresa a la que vincularla." : "Se controla por separado, pero queda vinculada a la empresa principal en listas e informes."}</small></label>
    <label class="campo" data-sub${esSub ? "" : " hidden"}>Empresa principal<select name="contratista"><option value="">Elegí la empresa…</option>${candidatas.map((x) => `<option value="${x.id}"${o?.contratista_id === x.id ? " selected" : ""}>${esc(x.nombre)}</option>`).join("")}</select></label>
    ${nueva ? `<label class="check-item" data-emp hidden><input type="checkbox" name="como_empleado" checked> Cargar también a la persona como empleado de esta organización (con los requisitos de empleado)</label>` : ""}`,
    onMount: (dlg) => {
      const q = (n) => dlg.querySelector(`[name="${n}"]`), sync = () => {
        dlg.querySelector("[data-sub]").hidden = q("essub").value !== "si";
        const emp = dlg.querySelector("[data-emp]"); if (emp) emp.hidden = q("tipo").value !== "persona";
      };
      q("essub").addEventListener("change", sync); q("tipo").addEventListener("change", sync); sync();
    },
    validar: async (dlg) => {
      const nombre = valor(dlg, "nombre"); if (!nombre) throw new Error("Ingresá un nombre.");
      const d = { nombre, tipo: valor(dlg, "tipo") || "empresa" };
      if (!tieneSubs) {
        const sub = valor(dlg, "essub") === "si";
        d.contratista_id = sub ? valor(dlg, "contratista") || null : null;
        if (sub && !d.contratista_id) throw new Error("Elegí la empresa principal de la que es subcontratista (o respondé «No»).");
      }
      if (nueva) d.como_empleado = d.tipo === "persona" && !!dlg.querySelector('[name="como_empleado"]')?.checked;
      await accion(d);
    } });
}

/**
 * Alta de una organización: la crea con su tipo y vínculo y, si es una persona, la carga también como empleado de sí misma
 * (mismo nombre, con los requisitos de empleado vacíos para que se completen). Devuelve la organización creada.
 */
export async function altaOrganizacion(d) {
  const o = await st.backend.crearOrg(d.nombre, { tipo: d.tipo, contratista_id: d.contratista_id });
  if (d.como_empleado) {
    const documentos = st.datos.tipos.filter((x) => x.categoria === TIPOS.empleado.categoria && x.requerido)
      .map((x) => ({ nombre: x.nombre, requerido: true, vencimiento: null, presentado: false, no_aplica: false, obs: "" }));
    try {
      await st.backend.guardarEntidad({ id: null, org_id: o.id, esperada: null,
        ent: { tipo: "empleado", etiqueta: d.nombre, identificador: claveEntidad("empleado", "", d.nombre, ""), subgrupo: "", datos: {}, documentos } });
    } catch (e) {   // la organización ya existe: no se pierde; se avisa para cargar el empleado a mano
      toast(`«${d.nombre}» se creó, pero no se pudo cargar como empleado: ${e.message}. Cargala en Empleados.`, "error");
    }
  }
  return o;
}

// ---------- Usuarios ----------
const selRol = (n, actual) => `<select name="${n}">${Object.entries(ROLES).map(([k, l]) => `<option value="${k}"${actual === k ? " selected" : ""}>${l}</option>`).join("")}</select>`;
const campoClave = (valorIni) => `<label class="campo">Contraseña inicial<div class="con-boton"><input type="text" name="password" value="${esc(valorIni)}" autocomplete="off" spellcheck="false"><button type="button" class="btn" data-gen>Generar</button></div>
  <small class="muted">Mínimo 10 caracteres. La persona deberá cambiarla al ingresar por primera vez.</small></label>`;
const montarGenerador = (dlg) => dlg.querySelector("[data-gen]").onclick = () => { dlg.querySelector("[name=password]").value = generarClave(); };

export async function renderUsuarios(cont) {
  cont.innerHTML = '<div class="card"><p class="muted">Cargando usuarios…</p></div>';
  let usuarios;
  try { usuarios = await st.backend.usuarios.listar(); }
  catch (e) { cont.innerHTML = `<div class="card"><div class="banner warn">${ico("circle-alert", "sm")}${esc(e.message)}<br><small>Verificá que la función <code>usuarios-admin</code> esté desplegada (README-SUPABASE.md).</small></div></div>`; return; }
  const yo = st.perfil.user_id;
  cont.innerHTML = `<div class="card"><div class="card-head"><div><h2>Usuarios</h2><p class="muted">Cada persona ingresa con su correo. Solo vos podés crear cuentas.</p></div>
    <button class="btn primary" id="u-nuevo">${ico("user-plus")}Nuevo usuario</button></div>
    <div class="tabla-wrap"><table><thead><tr><th>Nombre</th><th>Correo</th><th>Rol</th><th>Estado</th><th>Alta</th><th></th></tr></thead><tbody>
    ${usuarios.map((u) => `<tr data-id="${u.user_id}"><td><b>${esc(u.nombre || "—")}</b>${u.user_id === yo ? ' <span class="muted">(vos)</span>' : ""}</td><td>${esc(u.email)}</td>
      <td>${u.user_id === yo ? esc(ROLES[u.rol]) : selRol("rol", u.rol)}</td>
      <td><span class="badge" style="color:${u.activo ? "var(--dia)" : "var(--s500)"};background:${u.activo ? "var(--dia-bg)" : "var(--s100)"}">${u.activo ? "Activo" : "Desactivado"}</span>${u.debe_cambiar_clave ? ' <span class="muted" title="Todavía no cambió su contraseña inicial">· clave inicial</span>' : ""}</td>
      <td class="muted">${fmtFechaHora(u.creado_en)}</td>
      <td class="acc">${u.user_id === yo ? "" : `<button class="btn sm" data-reset>${ico("key-round", "sm")}Restablecer clave</button> <button class="btn sm${u.activo ? " danger" : ""}" data-toggle>${u.activo ? "Desactivar" : "Activar"}</button>`}</td></tr>`).join("")}</tbody></table></div>
    <div class="matriz"><h3>Qué puede hacer cada rol</h3><table><thead><tr><th></th><th>Administrador</th><th>Trabajador</th><th>Revisor</th></tr></thead><tbody>
      ${[["Ver el panel y descargar el PDF", 1, 1, 1], ["Editar y agregar entidades", 1, 1, 0], ["Archivar, restaurar y eliminar", 1, 0, 0], ["Importar Excel", 1, 0, 0], ["Organizaciones, parámetros y usuarios", 1, 0, 0]]
        .map(([t, ...v]) => `<tr><td>${t}</td>${v.map((x) => `<td class="c">${x ? ico("check", "sm ok") : '<span class="muted">—</span>'}</td>`).join("")}</tr>`).join("")}</tbody></table></div></div>`;
  const redo = () => renderUsuarios(cont);
  cont.querySelector("#u-nuevo").onclick = async () => {
    const ok = await modal({ titulo: "Nuevo usuario", aceptar: "Crear usuario", onMount: montarGenerador,
      html: `<label class="campo">Nombre<input type="text" name="nombre" autofocus></label><label class="campo">Correo electrónico<input type="text" name="email" inputmode="email" autocomplete="off"></label>
        <label class="campo">Rol${selRol("rol", "revisor")}</label>${campoClave(generarClave())}`,
      validar: async (dlg) => {
        const email = valor(dlg, "email"), password = valor(dlg, "password");
        if (!EMAIL_RE.test(email)) throw new Error("El correo no es válido.");
        if (errorClave(password)) throw new Error(errorClave(password));
        await st.backend.usuarios.crear({ email, nombre: valor(dlg, "nombre"), rol: valor(dlg, "rol"), password });
        dlg.dataset.clave = password;
      } });
    if (ok) { toast("Usuario creado. Entregale la contraseña inicial por un canal seguro."); redo(); }
  };
  cont.querySelectorAll("tr[data-id]").forEach((tr) => {
    const id = tr.dataset.id, u = usuarios.find((x) => x.user_id === id);
    tr.querySelector("select")?.addEventListener("change", async (e) => {
      try { await st.backend.usuarios.cambiarRol(id, e.target.value); toast("Rol actualizado"); } catch (x) { toast(x.message, "error"); }
      redo();
    });
    tr.querySelector("[data-toggle]")?.addEventListener("click", async (e) => {
      if (u.activo && !(await confirmar("Desactivar usuario", `${esc(u.email)} no podrá ingresar hasta que lo actives de nuevo.`, "Desactivar", true))) return;
      await conBoton(e.currentTarget, async () => { await (u.activo ? st.backend.usuarios.desactivar(id) : st.backend.usuarios.activar(id)); toast(u.activo ? "Usuario desactivado" : "Usuario activado"); redo(); });
    });
    tr.querySelector("[data-reset]")?.addEventListener("click", async () => {
      const ok = await modal({ titulo: "Restablecer contraseña", aceptar: "Restablecer", onMount: montarGenerador,
        html: `<p>Nueva contraseña para <b>${esc(u.email)}</b>. Deberá cambiarla al ingresar.</p>${campoClave(generarClave())}`,
        validar: async (dlg) => { const p = valor(dlg, "password"); if (errorClave(p)) throw new Error(errorClave(p)); await st.backend.usuarios.resetearClave(id, p); } });
      if (ok) { toast("Contraseña restablecida. Entregala por un canal seguro."); redo(); }
    });
  });
}

// ---------- Parámetros ----------
export function renderAjustes(cont) {
  const s = st.datos.settings;
  cont.innerHTML = `<div class="card"><div class="card-head"><div><h2>Parámetros de análisis</h2><p class="muted">Valen para todos los usuarios: definen cómo se clasifica cada documento.</p></div></div>
    <form id="a-form" class="params" novalidate>
      <label>Días para “Por vencer”<input id="a-umbral" type="number" min="1" max="90" value="${s.umbral_por_vencer}"><small>Vencimientos entre 1 y N días.</small></label>
      <label class="check"><input id="a-hoy" type="checkbox" ${s.usar_fecha_hoy ? "checked" : ""}> Usar siempre la fecha de hoy</label>
      <label>Fecha de corte manual<input id="a-corte" type="date" value="${esc(s.fecha_corte || fmtISO(hoyUTC()))}" ${s.usar_fecha_hoy ? "disabled" : ""}><small>Se compara cada vencimiento contra esta fecha.</small></label>
    </form><p class="error" id="a-err"></p>
    <div class="acciones"><button class="btn primary" id="a-guardar">${ico("check", "sm")}Guardar parámetros</button></div>
    <ul class="reglas">
      <li><i style="background:var(--venc)"></i><b>Vencido</b> faltan 0 días o menos, o el documento requerido no está cargado.</li>
      <li><i style="background:var(--porv)"></i><b>Por vencer</b> vence dentro del plazo configurado.</li>
      <li><i style="background:var(--pend)"></i><b>Pendiente de aprobación</b> presentado y a la espera de aprobación.</li>
      <li><i style="background:var(--dia)"></i><b>Al día</b> vigente por más del plazo configurado.</li></ul></div>`;
  const hoy = cont.querySelector("#a-hoy"), corte = cont.querySelector("#a-corte");
  hoy.onchange = () => { corte.disabled = hoy.checked; };
  cont.querySelector("#a-guardar").onclick = (e) => conBoton(e.currentTarget, async () => {
    const u = +cont.querySelector("#a-umbral").value;
    if (!Number.isInteger(u) || u < 1 || u > 90) throw new Error("Los días para “Por vencer” deben ser un número entre 1 y 90.");
    if (!hoy.checked && !corte.value) throw new Error("Indicá la fecha de corte.");
    await st.backend.guardarSettings({ umbral_por_vencer: u, usar_fecha_hoy: hoy.checked, fecha_corte: hoy.checked ? null : corte.value });
    await st.recargar(); toast("Parámetros guardados");
  });
}

// ---------- Mi cuenta ----------
export function renderCuenta(cont) {
  const p = st.perfil;
  cont.innerHTML = `<div class="card cuenta"><div class="card-head"><div><h2>Mi cuenta</h2><p class="muted">${esc(p.nombre || p.email)} · ${esc(p.email)} · ${esc(ROLES[p.rol])}</p></div></div>
    <form id="c-form" novalidate><h3>Cambiar contraseña</h3>
      <label class="campo">Nueva contraseña<input type="password" name="n1" autocomplete="new-password"></label>
      <label class="campo">Repetir contraseña<input type="password" name="n2" autocomplete="new-password"></label>
      <p class="error" id="c-err" role="alert"></p>
      <button class="btn primary" type="submit">Guardar contraseña</button></form></div>`;
  cont.querySelector("#c-form").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target, err = cont.querySelector("#c-err"); err.textContent = "";
    if (errorClave(f.n1.value)) return void (err.textContent = errorClave(f.n1.value));
    if (f.n1.value !== f.n2.value) return void (err.textContent = "Las contraseñas no coinciden.");
    await conBoton(f.querySelector("button"), async () => { await st.backend.cambiarClave(f.n1.value); f.reset(); toast("Contraseña actualizada"); });
  };
}
