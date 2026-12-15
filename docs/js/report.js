// Reporte ejecutivo PDF (jsPDF + autoTable).
// Informativo: solo lista lo que tiene al menos un requisito vencido, por vencer o pendiente de aprobación (empleados, vehículos, proveedores).
import { ESTADOS, VENCIDO, POR_VENCER, PENDIENTE, AL_DIA, COLORES, fmtFecha } from "./rules.js";

const GRIS = [31, 95, 168], CLARO = [238, 243, 250]; // azul corporativo
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const M = 15; // margen
const DIA_MS = 86400000;

export function resumen(reg, porCategoria = false) {
  const g = new Map();
  for (const r of reg) {
    const k = porCategoria ? `${r.empresa}\u0000${r.categoria}` : r.empresa;
    if (!g.has(k)) g.set(k, { empresa: r.empresa, categoria: r.categoria, total: 0, ...Object.fromEntries(ESTADOS.map((e) => [e, 0])) });
    const x = g.get(k); x.total++; x[r.estado]++;
  }
  return [...g.values()].sort((a, b) => a.empresa.localeCompare(b.empresa) || (a.categoria || "").localeCompare(b.categoria || ""))
    .map((x) => ({ ...x, pct: x.total ? Math.round(x[AL_DIA] / x.total * 1000) / 10 : 0 }));
}

// ---------------------------------------------------------------------------------------------------------------
// Matrices «entidad × documento» (una fila por empleado / vehículo / proveedor)

/** Secciones del informe: qué categoría, qué columnas fijas y qué documentos van como columnas. */
const SECCIONES = [
  { categoria: "Empleados", titulo: "Empleados", nombre: "Nombre y apellido", id: "CUIL", base: ["Apto médico", "DNI", "Licencia de conducir", "Capacitación", "Entrega EPP"] },
  { categoria: "Vehículos", titulo: "Vehículos", nombre: "Vehículo", id: "Dominio", base: ["VTV", "Póliza", "Cuota"] },
  { categoria: "Proveedores", titulo: "Proveedores", nombre: "Documento", grupo: "Requisito", base: [] },
];

const necesitaAtencion = (e) => e.docs.some((d) => d.estado !== AL_DIA);
const peor = (e) => e.docs.some((d) => d.estado === VENCIDO) ? 0 : e.docs.some((d) => d.estado === POR_VENCER) ? 1 : 2;

/**
 * Agrupa los registros evaluados de una categoría en filas por entidad y deja solo las que tienen al menos
 * un documento Vencido, Por vencer o Pendiente de aprobación (orden: vencidos, por vencer, pendientes). Columnas = documentos base + los demás que aparezcan en las filas listadas.
 */
export function matriz(reg, sec) {
  const g = new Map();
  for (const r of reg.filter((x) => x.categoria === sec.categoria)) {
    const k = `${r.empresa}\u0000${r.subgrupo || ""}\u0000${r.id || ""}\u0000${r.entidad}`;
    if (!g.has(k)) g.set(k, { empresa: r.empresa, subgrupo: r.subgrupo || "", id: r.id || "", entidad: r.entidad, docs: [] });
    g.get(k).docs.push(r);
  }
  const filas = [...g.values()].filter(necesitaAtencion)
    .sort((a, b) => a.empresa.localeCompare(b.empresa) || peor(a) - peor(b) || a.entidad.localeCompare(b.entidad));
  const extras = [...new Set(filas.flatMap((f) => f.docs.map((d) => d.documento)))].filter((n) => !sec.base.includes(n)).sort();
  const columnas = sec.categoria === "Proveedores" ? extras : [...sec.base, ...extras];
  return { filas, columnas };
}

const ETIQUETA = { [VENCIDO]: "Vencido", [POR_VENCER]: "Por vencer", [PENDIENTE]: "Pendiente", [AL_DIA]: "Vigente" };

/** Celda de un documento: estado en color (con fondo suave) y la fecha. */
function celdaDoc(d) {
  if (!d) return { content: "-", styles: { textColor: [150, 150, 150], halign: "center" } };
  const [fg, bg] = COLORES[d.estado].map(hex);
  const fecha = d.vencimiento ? fmtFecha(d.vencimiento) : d.estado === VENCIDO ? "sin fecha" : "";
  return { content: fecha ? `${ETIQUETA[d.estado]}\n${fecha}` : ETIQUETA[d.estado], styles: { textColor: fg, fillColor: bg, fontStyle: "bold", halign: "center" } };
}

/** Dibuja una sección a continuación de lo anterior (sin salto de página forzado). Devuelve la nueva posición vertical. */
function tablaSeccion(doc, sec, reg, conEmpresa, hasta, y) {
  const { filas, columnas } = matriz(reg, sec);
  if (y > 165) { doc.addPage(); y = 20; }           // sin lugar para el título y al menos una fila: página nueva
  doc.setFont("helvetica", "bold").setFontSize(15).setTextColor(...GRIS).text(`${sec.titulo} (${filas.length})`, M, y);
  doc.setFont("helvetica", "normal").setFontSize(9).setTextColor(60)
    .text(`Solo se listan los que tienen al menos un requisito vencido, por vencer o pendiente (hasta el ${fmtFecha(hasta)}).`, M, y + 6);
  if (!filas.length) { doc.setFontSize(10).text("Ninguno tiene documentos vencidos, por vencer ni pendientes.", M, y + 14); return y + 24; }

  const head = [...(conEmpresa ? ["Empresa"] : []), ...(sec.grupo ? [sec.grupo] : []), sec.nombre, ...(sec.id ? [sec.id] : []), ...columnas];
  const fijas = head.length - columnas.length;
  const body = filas.map((f) => {
    const porDoc = new Map(f.docs.map((d) => [d.documento, d]));
    return [...(conEmpresa ? [f.empresa] : []), ...(sec.grupo ? [f.subgrupo] : []), f.entidad, ...(sec.id ? [f.id] : []), ...columnas.map((c) => celdaDoc(porDoc.get(c)))];
  });
  doc.autoTable({
    startY: y + 10, margin: { left: M, right: M, top: 18, bottom: 14 }, head: [head], body, theme: "grid",
    styles: { fontSize: 7.5, cellPadding: 1.4, lineColor: [215, 222, 232], lineWidth: 0.1, valign: "middle", overflow: "linebreak" },
    headStyles: { fillColor: GRIS, textColor: 255, halign: "center" },
    didParseCell: (d) => { if (d.section === "head" && d.column.index < fijas) d.cell.styles.halign = "left"; },
  });
  return doc.lastAutoTable.finalY + 12;
}

// ---------------------------------------------------------------------------------------------------------------
// Subcontratistas: `vinc` = Map nombre -> {tipo, principal, subs:[{nombre,tipo}]} (ver estado.js › vinculos). Cada empresa se informa por
// separado; el vínculo solo deja constancia de la unión (la empresa principal, seguida de sus subcontratistas).
const TIPO_TXT = { empresa: "empresa", persona: "persona" };
/** Texto del vínculo de una empresa («Subcontratista de X» / «Subcontratistas: A (empresa), B (persona)»); vacío si no tiene. */
export function textoVinculo(vinc, empresa) {
  const v = vinc?.get(empresa);
  if (!v) return "";
  if (v.principal) return `${v.tipo === "persona" ? "Persona subcontratista" : "Subcontratista"} de ${v.principal}`;
  return v.subs.length ? `Subcontratistas: ${v.subs.map((s) => `${s.nombre} (${TIPO_TXT[s.tipo] || "empresa"})`).join(", ")}` : "";
}
/** Ordena filas por empresa principal y deja a sus subcontratistas a continuación. */
export function ordenarVinculos(filas, vinc) {
  const raiz = (r) => vinc?.get(r.empresa)?.principal || r.empresa, esSub = (r) => vinc?.get(r.empresa)?.principal ? 1 : 0;
  return [...filas].sort((a, b) => raiz(a).localeCompare(raiz(b)) || esSub(a) - esSub(b) || a.empresa.localeCompare(b.empresa));
}

// ---------------------------------------------------------------------------------------------------------------
// Portada

function tablaResumen(doc, filas, y, vinc) {
  doc.autoTable({
    startY: y, margin: { left: M, right: M }, head: [["Empresa", "Auditados", ...ESTADOS, "% Cumplimiento"]],
    body: ordenarVinculos(filas, vinc).map((r) => [vinc?.get(r.empresa)?.principal ? `   ${r.empresa}  (subcontratista de ${vinc.get(r.empresa).principal})` : r.empresa, r.total, ...ESTADOS.map((e) => r[e]), `${r.pct}%`]),
    styles: { fontSize: 9 }, headStyles: { fillColor: GRIS, textColor: 255 }, alternateRowStyles: { fillColor: CLARO },
    didParseCell: (d) => {
      const e = ESTADOS[d.column.index - 2];
      if (d.section === "body" && e) { d.cell.styles.textColor = hex(COLORES[e][0]); d.cell.styles.fontStyle = "bold"; }
    },
  });
}

function portada(doc, reg, corte, umbral, empresa, hasta, logo, vinc) {
  if (logo) { try { doc.addImage(logo, "PNG", M, 10, 31, 11.8); } catch { /* sin logo */ } }
  doc.setTextColor(...GRIS).setFont("helvetica", "bold").setFontSize(24);
  doc.text("Reporte Ejecutivo de Cumplimiento SICOP", M, 38);
  doc.setFont("helvetica", "normal").setFontSize(10).setTextColor(60);
  doc.text(`Fecha de emisión: ${fmtFecha(corte)}   |   Vencidos y por vencer hasta el ${fmtFecha(hasta)} (${umbral} días)`, M, 47);
  let y = 53;
  if (empresa) {
    doc.setFont("helvetica", "bold").setFontSize(13).setTextColor(0).text(`Empresa: ${empresa}`, M, y + 1); y += 7;
    const vt = textoVinculo(vinc, empresa);
    if (vt) { const l = doc.splitTextToSize(vt, 267); doc.setFont("helvetica", "normal").setFontSize(10).setTextColor(60).text(l, M, y + 1); y += 5 * l.length + 1; }
  }
  doc.setFont("helvetica", "bold").setFontSize(14).setTextColor(...GRIS).text("Resumen ejecutivo semanal", M, y + 8);
  y += 14;
  const al = reg.filter((r) => r.estado === AL_DIA).length, pct = reg.length ? Math.round(al / reg.length * 1000) / 10 : 0;
  const w = 267 / 4, kp = [...ESTADOS.slice(0, 3).map((e) => [e, reg.filter((r) => r.estado === e).length, hex(COLORES[e][0])]), ["% Cumplimiento", `${pct}%`, GRIS]];
  kp.forEach(([lab, n, c], i) => {
    const x = M + i * w;
    doc.setDrawColor(...GRIS).rect(x, y, w, 22);
    doc.setTextColor(...c).setFont("helvetica", "bold").setFontSize(20).text(String(n), x + 4, y + 11);
    doc.setTextColor(60).setFont("helvetica", "normal").setFontSize(9).text(lab, x + 4, y + 18);
  });
  y += 30;
  if (!empresa) {   // en el informe de una empresa los cuadros de arriba ya son su resumen
    doc.setFont("helvetica", "bold").setFontSize(11).setTextColor(0).text("Por empresa", M, y);
    tablaResumen(doc, resumen(reg), y + 3, vinc);
    return doc.lastAutoTable.finalY + 12;
  }
  return y + 4;
}

/**
 * Devuelve un Blob PDF. jsPDF debe traer el plugin autoTable.
 * `empresa` = nombre de una organización para el informe de esa empresa; vacío = informe general (todas).
 * El informe cubre desde la fecha de emisión (`corte`) hasta `corte + umbral` días.
 * `logo` = data URL PNG opcional (se dibuja en la portada).
 * `vinc` = vínculos de subcontratistas (opcional; ver estado.js › vinculos): se muestran en la portada y en la tabla «Por empresa».
 */
export function generarPdf(jsPDF, reg, corte, umbral, empresa = "", logo = null, vinc = null) {
  const datos = empresa ? reg.filter((r) => r.empresa === empresa) : reg;
  const hasta = new Date(corte.getTime() + umbral * DIA_MS);
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  doc.setProperties({ title: empresa ? `Reporte SICOP - ${empresa}` : "Reporte SICOP" });
  let y = portada(doc, datos, corte, umbral, empresa, hasta, logo, vinc);
  for (const sec of SECCIONES) y = tablaSeccion(doc, sec, datos, !empresa, hasta, y);
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i).setFont("helvetica", "normal").setFontSize(8).setTextColor(...GRIS);
    doc.text(`SICOP${empresa ? ` - ${empresa}` : ""} - Emitido ${fmtFecha(corte)}`, M, 203);
    doc.text(`Página ${i} de ${n}`, 297 - M, 203, { align: "right" });
  }
  return doc.output("blob");
}
