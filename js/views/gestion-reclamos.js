/**
 * 🛎️ Gestión de reclamos (Ventas y Postventa) — trazabilidad del seguimiento.
 *
 * Caso: cada encuesta COMPLETADA con puntaje distinto de 5.
 * Plazo de gestión: 24 horas hábiles = hasta el final del día hábil siguiente a la fecha de la encuesta
 * (sin sábados, domingos ni feriados nacionales). Si la encuesta cae en un día no hábil, el plazo corre desde
 * el primer día hábil. La solución puede demorar más: se mide aparte (días hábiles hasta la solución).
 *
 * De dónde sale la gestión:
 *  - Ventas: el reporte de motivos trae "Estado Resolución" (Finalizado / Derivado) y en la descripción cada
 *    gestión con "Fecha: d/m/aaaa - Usuario: … - Observacion: …".
 *  - Las dos áreas: la bitácora que se carga en el tablero (cada acción con fecha y hora, usuario, responsable
 *    y nota). Conectado a Google Sheets, se guarda en la pestaña "Gestion Reclamos" y la ven todos.
 * Los casos con encuesta anterior a "Seguimiento desde" y sin gestión registrada no cuentan como vencidos
 * (son anteriores a que se empezara a registrar la gestión en el tablero).
 */

// Feriados nacionales y días no laborables con fines turísticos (Ley 27.399, calendario oficial 2026)
const GR_FERIADOS = new Set([
    '2026-01-01', '2026-02-16', '2026-02-17', '2026-03-23', '2026-03-24', '2026-04-02', '2026-04-03', '2026-05-01',
    '2026-05-25', '2026-06-15', '2026-06-20', '2026-07-09', '2026-07-10', '2026-08-17', '2026-10-12', '2026-11-23',
    '2026-12-07', '2026-12-08', '2026-12-25'
]);
const GR_DESDE_BASE = '2026-12-01';   // inicio del registro de la gestión en el tablero (se cambia en pantalla)

const GR_ACCIONES = [
    // [clave, texto, cuenta como gestión del reclamo, estado en que queda el caso]
    ['contacto', 'Contacto con el cliente', true, 'Gestionado'],
    ['intento', 'Intento de contacto (no atiende)', true, 'Gestionado'],
    ['derivado', 'Derivado a un área o responsable', true, 'Derivado'],
    ['en_solucion', 'Solución en curso', true, 'En solución'],
    ['solucionado', 'Solucionado', true, 'Solucionado'],
    ['cerrado', 'Cerrado sin solución', true, 'Cerrado sin solución'],
    ['reabierto', 'Reabierto', false, 'En solución'],
    ['nota', 'Nota interna', false, null]
];
const GR_ACCION = Object.fromEntries(GR_ACCIONES.map(a => [a[0], a]));
const GR_PLAZO_ORDEN = ['Vencido', 'Vence hoy', 'A tiempo', 'Fuera de plazo', 'En plazo', 'Anterior al seguimiento', 'Sin fecha'];
const GR_PLAZO_CLASE = {
    'Vencido': 'gr-rojo', 'Vence hoy': 'gr-naranja', 'A tiempo': 'gr-azul', 'Fuera de plazo': 'gr-ambar',
    'En plazo': 'gr-verde', 'Anterior al seguimiento': 'gr-gris', 'Sin fecha': 'gr-gris'
};

// ── Días hábiles ──
const grISO = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const grFecha = iso => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
function grEsHabil(iso) { const dw = grFecha(iso).getDay(); return dw !== 0 && dw !== 6 && !GR_FERIADOS.has(iso); }
function grSumarDia(iso) { const d = grFecha(iso); d.setDate(d.getDate() + 1); return grISO(d); }
function grHabilSiguiente(iso) { let d = grSumarDia(iso); while (!grEsHabil(d)) d = grSumarDia(d); return d; }
// Vencimiento: día hábil siguiente al de la encuesta (si la encuesta fue en día no hábil, cuenta desde el primer hábil)
function grVence(alta) { const inicio = grEsHabil(alta) ? alta : grHabilSiguiente(alta); return grHabilSiguiente(inicio); }
// Días hábiles transcurridos entre dos fechas (0 = el mismo día)
function grDiasHabiles(desde, hasta) {
    if (!desde || !hasta || hasta <= desde) return 0;
    let n = 0, d = desde;
    while (d < hasta && n < 400) { d = grSumarDia(d); if (grEsHabil(d)) n++; }
    return n;
}
const grHoy = () => grISO(new Date());
// Día (local) de una entrada: las del reporte ya son 'aaaa-mm-dd'; las del tablero, fecha y hora ISO
const grDia = e => e.origen === 'reporte' ? e.f : grISO(new Date(e.f));
const grFechaCorta = iso => iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(2, 4) : '—';
const grFechaHora = iso => {
    if (!iso) return '—';
    const d = new Date(iso);
    return isNaN(d) ? grFechaCorta(iso.slice(0, 10)) : d.toLocaleString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
};

// ── Bitácora (lo que se registra en el tablero) ──
// clave del caso → [{ id, f: fecha y hora ISO, u: usuario, a: acción, r: responsable, n: nota }]
let grBitacora = {};
function grClave(r, area) { return `${area}|${CLAVE_REGISTRO.encuestas(r)}`; }
function grCargarLocal() {
    try { grBitacora = JSON.parse(localStorage.getItem('cxGestionReclamos') || '{}') || {}; } catch (e) { grBitacora = {}; }
}
function grGuardarLocal() {
    try { localStorage.setItem('cxGestionReclamos', JSON.stringify(grBitacora)); } catch (e) { /* sin almacenamiento */ }
}
// Une entradas por id (dos personas pueden registrar acciones en el mismo caso)
function grUnirEntradas(a, b) {
    const m = new Map();
    [...(a || []), ...(b || [])].forEach(e => { if (e && e.id) m.set(e.id, e); });
    return [...m.values()].sort((x, y) => String(x.f).localeCompare(String(y.f)));
}
grCargarLocal();

function grUsuario() { try { return localStorage.getItem('cxUsuario') || ''; } catch (e) { return ''; } }
function grSetUsuario(u) { try { localStorage.setItem('cxUsuario', u); } catch (e) { /* sin almacenamiento */ } }
function grDesde() {
    const c = (typeof sheetsConfigCompartida !== 'undefined' && sheetsConfigCompartida.gestionDesde) || null;
    if (c) return c;
    try { return localStorage.getItem('cxGestionDesde') || GR_DESDE_BASE; } catch (e) { return GR_DESDE_BASE; }
}

// ── Gestiones que trae el reporte de motivos de Ventas ──
function grGestionesReporte(desc) {
    const out = [];
    const rx = /Fecha:\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*-\s*Usuario:\s*(.*?)\s*-\s*Observaci[oó]n:\s*([\s\S]*?)(?=\s*Fecha:\s*\d{1,2}\/\d{1,2}\/\d{4}\s*-\s*Usuario:|$)/gi;
    let m;
    while ((m = rx.exec(desc || ''))) {
        const f = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
        out.push({ id: 'rep-' + f + '-' + out.length, f, u: nombrePersona(m[4]) || m[4], a: 'reporte', n: m[5].trim(), origen: 'reporte' });
    }
    return out;
}

// ── Casos ──
function grCasos() {
    const hoy = grHoy(), desde = grDesde();
    // Motivos de reclamo por orden u operación (y, en Ventas, la resolución que trae el reporte)
    const motivos = {};
    filteredData.forEach(d => {
        const k = claveCruce(d);
        const x = motivos[k] = motivos[k] || { tips: new Set(), estado: '', desc: '' };
        if (!RECLAMO_EXCLUIR.includes(d.tipologia)) x.tips.add(d.tipologia);
        if (d.estadoResolucion) x.estado = d.estadoResolucion;
        if (d.descResolucion && d.descResolucion.length > x.desc.length) x.desc = d.descResolucion;
    });
    const casos = [];
    filteredSurvey().forEach(r => {
        if ((r.estado || '').trim().toUpperCase() !== 'COMPLETADA' || r.csat == null || r.csat === 5) return;
        const clave = grClave(r, areaActual);
        const mot = motivos[claveCruce(r)] || null;
        const delReporte = mot ? grGestionesReporte(mot.desc) : [];
        const propias = grBitacora[clave] || [];
        const entradas = grUnirEntradas(delReporte, propias);
        const alta = r.fechaEncuestaStr || '';
        const vence = alta ? grVence(alta) : '';
        const gestiones = entradas.filter(e => e.origen === 'reporte' || (GR_ACCION[e.a] && GR_ACCION[e.a][2]));
        const primera = gestiones.length ? gestiones.map(grDia).sort()[0] : '';
        // Estado del caso: última acción que cambia el estado; si no hay, lo que diga el reporte
        let estado = 'Pendiente', fechaSolucion = '';
        if (mot && mot.estado) estado = /finaliz/i.test(mot.estado) ? 'Finalizado' : /deriv/i.test(mot.estado) ? 'Derivado' : mot.estado;
        if (estado !== 'Pendiente' && delReporte.length && /finaliz/i.test(estado)) fechaSolucion = delReporte[delReporte.length - 1].f;
        if (estado === 'Pendiente' && delReporte.length) estado = 'Gestionado';
        propias.forEach(e => {
            const ac = GR_ACCION[e.a];
            if (ac && ac[3]) {
                estado = ac[3];
                fechaSolucion = (e.a === 'solucionado' || e.a === 'cerrado') ? grDia(e) : (e.a === 'reabierto' ? '' : fechaSolucion);
            }
        });
        const responsable = [...propias].reverse().find(e => e.r)?.r || (delReporte.length ? delReporte[delReporte.length - 1].u : '');
        let plazo;
        if (!alta) plazo = 'Sin fecha';
        else if (primera) plazo = primera <= vence ? 'En plazo' : 'Fuera de plazo';
        else if (alta < desde) plazo = 'Anterior al seguimiento';
        else plazo = hoy > vence ? 'Vencido' : hoy === vence ? 'Vence hoy' : 'A tiempo';
        const cerrado = ['Solucionado', 'Finalizado', 'Cerrado sin solución'].includes(estado);
        casos.push({
            clave, r, area: areaActual, marca: r.marca, alta, vence, primera, plazo, estado, cerrado, responsable,
            fechaSolucion: fechaSolucion ? String(fechaSolucion).slice(0, 10) : '',
            diasGestion: primera ? grDiasHabiles(alta, primera) : null,
            diasSolucion: fechaSolucion ? grDiasHabiles(alta, String(fechaSolucion).slice(0, 10)) : null,
            motivos: mot ? [...mot.tips] : [], entradas, puntaje: r.csat, hot: r.csat <= 3
        });
    });
    return casos;
}

function grResumen(casos) {
    const n = k => casos.filter(c => c.plazo === k).length;
    const evaluados = n('En plazo') + n('Fuera de plazo') + n('Vencido');
    const med = arr => { const v = arr.filter(x => x != null).sort((a, b) => a - b); return v.length ? v[Math.floor((v.length - 1) / 2)] : null; };
    return {
        total: casos.length, enPlazo: n('En plazo'), fuera: n('Fuera de plazo'), vencidos: n('Vencido'), venceHoy: n('Vence hoy'),
        aTiempo: n('A tiempo'), anteriores: n('Anterior al seguimiento'), sinFecha: n('Sin fecha'),
        cumplimiento: evaluados ? n('En plazo') / evaluados * 100 : null,
        abiertos: casos.filter(c => !c.cerrado).length, solucionados: casos.filter(c => c.estado === 'Solucionado' || c.estado === 'Finalizado').length,
        medGestion: med(casos.map(c => c.diasGestion)), medSolucion: med(casos.map(c => c.diasSolucion)), hot: casos.filter(c => c.hot).length
    };
}

let grFiltro = { marca: null, plazo: '', estado: '', responsable: '', texto: '', pagina: 1 };

function renderGestionReclamos() {
    const cont = document.getElementById('gestionReclamosContent');
    if (!cont) return;
    if (!surveyData.length) {
        cont.innerHTML = '<p class="no-data">Cargá el reporte de encuestas para ver los reclamos a gestionar.</p>';
        return;
    }
    const casos = grCasos();
    const marcas = [...new Set(casos.map(c => c.marca))].sort((a, b) => (a.toUpperCase() === 'VOLKSWAGEN' ? -1 : b.toUpperCase() === 'VOLKSWAGEN' ? 1 : a.localeCompare(b)));
    // Foco Volkswagen: la bandeja arranca en VW si hay casos de VW
    if (grFiltro.marca === null) grFiltro.marca = marcas.find(m => m.toUpperCase() === 'VOLKSWAGEN') || '';
    if (grFiltro.marca && !marcas.includes(grFiltro.marca)) grFiltro.marca = '';
    const tot = grResumen(casos);
    const pct = v => v == null ? '—' : Math.round(v) + '%';
    const dias = v => v == null ? '—' : v === 0 ? 'mismo día' : v === 1 ? '1 día háb.' : v + ' días háb.';
    const T = term();

    const tablaPor = (titulo, campo, etiqueta, destacar) => {
        const g = {};
        casos.forEach(c => { const k = (campo === 'responsable' ? c.responsable : campo === 'marca' ? c.marca : c.r[campo]) || '(sin dato)'; (g[k] = g[k] || []).push(c); });
        const filas = Object.entries(g).map(([k, cs]) => [k, grResumen(cs)])
            .sort((a, b) => destacar ? ((a[0].toUpperCase() === 'VOLKSWAGEN' ? -1 : 0) - (b[0].toUpperCase() === 'VOLKSWAGEN' ? -1 : 0)) || b[1].total - a[1].total : b[1].total - a[1].total);
        const colorPct = v => v == null ? '' : v >= 90 ? 'var(--success)' : v >= 70 ? 'var(--warning)' : 'var(--danger)';
        return `<div class="chart-card"><div class="chart-title">${titulo}</div>
            <div class="table-scroll"><table class="cruce-table gr-tabla-res">
            <thead><tr><th>${etiqueta}</th><th class="num">Casos</th><th class="num">🔥 1 a 3</th><th class="num">En plazo</th><th class="num">Fuera de plazo</th>
                <th class="num">Vencidos sin gestión</th><th class="num">Cumplimiento 24 hs háb.</th><th class="num">1ª gestión (mediana)</th>
                <th class="num">Abiertos</th><th class="num">Solucionados</th><th class="num">Solución (mediana)</th></tr></thead>
            <tbody>${filas.map(([k, s]) => `<tr class="${destacar && k.toUpperCase() === 'VOLKSWAGEN' ? 'gr-vw' : ''}">
                <td><strong>${escHtml(k)}</strong></td><td class="num">${fmt(s.total)}</td><td class="num">${fmt(s.hot)}</td>
                <td class="num">${fmt(s.enPlazo)}</td><td class="num">${fmt(s.fuera)}</td><td class="num">${s.vencidos ? `<strong style="color:var(--danger)">${fmt(s.vencidos)}</strong>` : '0'}</td>
                <td class="num"><strong style="color:${colorPct(s.cumplimiento)}">${pct(s.cumplimiento)}</strong></td><td class="num">${dias(s.medGestion)}</td>
                <td class="num">${fmt(s.abiertos)}</td><td class="num">${fmt(s.solucionados)}</td><td class="num">${dias(s.medSolucion)}</td></tr>`).join('')}</tbody>
            </table></div></div>`;
    };

    // Bandeja
    const txt = vbNorm(grFiltro.texto || '');
    let bandeja = casos.filter(c => (!grFiltro.marca || c.marca === grFiltro.marca)
        && (!grFiltro.plazo || c.plazo === grFiltro.plazo)
        && (!grFiltro.estado || (grFiltro.estado === 'abiertos' ? !c.cerrado : c.estado === grFiltro.estado))
        && (!grFiltro.responsable || c.responsable === grFiltro.responsable)
        && (!txt || vbNorm([c.r.cliente, c.r.orden, c.r.interno, c.r.dominio, c.r.asesor, c.r.taller, c.r.comentario, c.motivos.join(' '), c.responsable].join(' ')).includes(txt)));
    bandeja.sort((a, b) => GR_PLAZO_ORDEN.indexOf(a.plazo) - GR_PLAZO_ORDEN.indexOf(b.plazo) || (a.cerrado - b.cerrado) || String(b.alta).localeCompare(String(a.alta)));
    const POR_PAGINA = 50;
    const visibles = bandeja.slice(0, grFiltro.pagina * POR_PAGINA);
    const responsables = [...new Set(casos.map(c => c.responsable).filter(Boolean))].sort();
    const estados = [...new Set(casos.map(c => c.estado))].sort();
    const opt = (v, t, sel) => `<option value="${escHtml(v)}"${v === sel ? ' selected' : ''}>${escHtml(t)}</option>`;
    const resB = grResumen(bandeja);

    cont.innerHTML = `
        <p class="cruce-nota gr-premisa">🛎️ <strong>Premisa: trazabilidad del seguimiento.</strong> Cada encuesta completada con puntaje distinto de 5 abre un caso.
            Hay <strong>24 horas hábiles</strong> para gestionarlo: vence al terminar el día hábil siguiente a la encuesta (sin sábados, domingos ni feriados).
            La solución puede demorar más y se mide aparte. ${areaActual === 'ventas' ? 'En Ventas se toman también las gestiones que trae el reporte de motivos.' : ''}
            Registrá cada acción en el caso (clic en la fila): queda con fecha, hora y usuario${sheetsConfig() ? ' en la hoja de Google, compartida con todos' : ' en este navegador (conectá Google Sheets para compartirla)'}.</p>
        <div class="kpi-row" style="margin-bottom:1rem;">
            ${tarjeta('Casos (≠5)', fmt(tot.total), `${fmt(tot.hot)} con puntaje 1 a 3`)}
            ${tarjeta('Vencidos sin gestión', fmt(tot.vencidos), 'pasaron las 24 hs hábiles', tot.vencidos ? 'var(--danger)' : 'var(--success)')}
            ${tarjeta('Vencen hoy', fmt(tot.venceHoy), `${fmt(tot.aTiempo)} más a tiempo`, tot.venceHoy ? 'var(--warning)' : '')}
            ${tarjeta('Cumplimiento 24 hs háb.', pct(tot.cumplimiento), `${fmt(tot.enPlazo)} en plazo · ${fmt(tot.fuera)} fuera · ${fmt(tot.vencidos)} vencidos`, tot.cumplimiento == null ? '' : tot.cumplimiento >= 90 ? 'var(--success)' : 'var(--warning)')}
            ${tarjeta('Abiertos', fmt(tot.abiertos), `${fmt(tot.solucionados)} solucionados · solución mediana ${dias(tot.medSolucion)}`)}
        </div>
        ${tot.anteriores ? `<p class="cruce-nota">${fmt(tot.anteriores)} casos son anteriores al ${grFechaCorta(grDesde())} y no tienen gestión registrada: no cuentan como vencidos (ver "Seguimiento desde" al final).</p>` : ''}
        ${tablaPor('Cumplimiento por marca', 'marca', 'Marca', true)}
        <div class="charts-grid">
            ${tablaPor('Por ' + T.Taller.toLowerCase(), 'taller', T.Taller)}
            ${tablaPor('Por responsable de la gestión', 'responsable', 'Responsable')}
        </div>
        <div class="chart-card" id="grBandejaCard">
            <div class="chart-title">Bandeja de casos <span class="chart-sub">· ${fmt(bandeja.length)} casos · ${fmt(resB.vencidos)} vencidos · ${fmt(resB.venceHoy)} vencen hoy · ordenados por urgencia · clic en un caso para ver y registrar la gestión</span></div>
            <div class="gr-filtros">
                <select id="grMarca" aria-label="Marca">${opt('', 'Todas las marcas', grFiltro.marca)}${marcas.map(m => opt(m, m, grFiltro.marca)).join('')}</select>
                <select id="grPlazo" aria-label="Plazo">${opt('', 'Todos los plazos', grFiltro.plazo)}${GR_PLAZO_ORDEN.map(p => opt(p, p, grFiltro.plazo)).join('')}</select>
                <select id="grEstado" aria-label="Estado">${opt('', 'Todos los estados', grFiltro.estado)}${opt('abiertos', 'Abiertos', grFiltro.estado)}${estados.map(e => opt(e, e, grFiltro.estado)).join('')}</select>
                <select id="grResp" aria-label="Responsable">${opt('', 'Todos los responsables', grFiltro.responsable)}${responsables.map(r => opt(r, r, grFiltro.responsable)).join('')}</select>
                <input type="search" id="grTexto" placeholder="Buscar cliente, ${T.Orden.toLowerCase()}, dominio, comentario…" value="${escHtml(grFiltro.texto)}">
            </div>
            <div class="table-scroll"><table class="cruce-table gr-bandeja">
                <thead><tr><th>Plazo</th><th>Encuesta</th><th>Vence</th><th>Cliente</th><th>${unidad().S}</th><th>Marca</th><th>${T.Taller}</th><th>${T.Asesor}</th>
                    <th class="num">Puntaje</th><th>Motivo</th><th>1ª gestión</th><th>Responsable</th><th>Estado</th></tr></thead>
                <tbody>${visibles.map(c => `<tr class="gr-fila" data-caso="${escHtml(c.clave)}">
                    <td><span class="gr-chip ${GR_PLAZO_CLASE[c.plazo]}">${c.plazo}</span></td>
                    <td>${grFechaCorta(c.alta)}</td><td>${grFechaCorta(c.vence)}</td>
                    <td>${escHtml(c.r.cliente || '')}</td><td>${escHtml(areaActual === 'ventas' ? (c.r.interno || c.r.orden) : c.r.orden)}</td>
                    <td>${escHtml(c.marca)}</td><td>${escHtml(c.r.taller || '')}</td><td>${escHtml(c.r.asesor || '')}</td>
                    <td class="num">${c.hot ? '🔥 ' : ''}${c.puntaje}</td>
                    <td class="gr-motivo" title="${escHtml(c.r.comentario || '')}">${escHtml(c.motivos.join(', ') || '—')}</td>
                    <td>${c.primera ? grFechaCorta(c.primera) + (c.diasGestion != null ? ` <span class="vb-pct">(${dias(c.diasGestion)})</span>` : '') : '—'}</td>
                    <td>${escHtml(c.responsable || '—')}</td><td>${escHtml(c.estado)}</td></tr>`).join('') || '<tr><td colspan="13" class="no-data">Sin casos con estos filtros.</td></tr>'}</tbody>
            </table></div>
            ${bandeja.length > visibles.length ? `<button type="button" class="btn-secondary" id="grMas" style="margin-top:0.6rem;">Ver ${fmt(Math.min(POR_PAGINA, bandeja.length - visibles.length))} más (quedan ${fmt(bandeja.length - visibles.length)})</button>` : ''}
        </div>
        <details class="chart-card gr-config">
            <summary>⚙️ Seguimiento desde y días hábiles</summary>
            <p class="cruce-nota">Los casos con encuesta anterior a esta fecha y sin gestión registrada no cuentan como vencidos (son de antes de empezar a registrar la gestión).
                ${sheetsConfig() ? 'Se guarda en la hoja: vale para todos.' : 'Se guarda en este navegador.'}</p>
            <label class="gr-desde">Seguimiento desde <input type="date" id="grDesde" value="${grDesde()}"></label>
            <p class="cruce-nota">Días no hábiles: sábados, domingos y feriados nacionales 2026 (incluye los días no laborables con fines turísticos: 23/3, 10/7 y 7/12).</p>
        </details>`;

    const re = () => { grFiltro.pagina = 1; renderGestionReclamos(); };
    document.getElementById('grMarca').onchange = e => { grFiltro.marca = e.target.value; re(); };
    document.getElementById('grPlazo').onchange = e => { grFiltro.plazo = e.target.value; re(); };
    document.getElementById('grEstado').onchange = e => { grFiltro.estado = e.target.value; re(); };
    document.getElementById('grResp').onchange = e => { grFiltro.responsable = e.target.value; re(); };
    let espera;
    document.getElementById('grTexto').oninput = e => {
        clearTimeout(espera);
        espera = setTimeout(() => { grFiltro.texto = e.target.value; re(); const i = document.getElementById('grTexto'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 300);
    };
    const mas = document.getElementById('grMas');
    if (mas) mas.onclick = () => { grFiltro.pagina++; renderGestionReclamos(); };
    document.getElementById('grDesde').onchange = async e => {
        const v = e.target.value || GR_DESDE_BASE;
        try { localStorage.setItem('cxGestionDesde', v); } catch (err) { /* sin almacenamiento */ }
        if (sheetsConfig() && typeof sheetsGuardarConfigCompartida === 'function') await sheetsGuardarConfigCompartida({ gestionDesde: v });
        renderGestionReclamos();
    };
    cont.querySelectorAll('.gr-fila').forEach(tr => tr.addEventListener('click', () => {
        const c = casos.find(x => x.clave === tr.dataset.caso);
        if (c) grAbrirCaso(c);
    }));
}

// ── Ficha del caso: datos, bitácora y registro de una acción ──
function grAbrirCaso(c) {
    let ov = document.getElementById('grOverlay');
    if (!ov) {
        ov = document.createElement('div');
        ov.id = 'grOverlay';
        ov.className = 'dm-overlay';
        document.body.appendChild(ov);
        ov.addEventListener('click', e => { if (e.target === ov) grCerrarCaso(); });
        document.addEventListener('keydown', e => { if (e.key === 'Escape' && !ov.hidden) grCerrarCaso(); });
    }
    const r = c.r, T = term();
    const accionOpts = GR_ACCIONES.map(([k, t]) => `<option value="${k}">${escHtml(t)}</option>`).join('');
    const ahora = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    const responsables = [...new Set(Object.values(grBitacora).flat().map(e => e.r).filter(Boolean))].sort();
    ov.innerHTML = `<div class="chart-card dm gr-caso" role="dialog" aria-modal="true" aria-labelledby="grTitulo">
        <div class="chart-title dm-head"><span id="grTitulo">${escHtml(r.cliente || 'Caso')} · ${escHtml(c.marca)} · ${unidad().S} ${escHtml(areaActual === 'ventas' ? (r.interno || r.orden) : r.orden)}</span>
            <span class="gr-chip ${GR_PLAZO_CLASE[c.plazo]}">${c.plazo}</span>
            <button type="button" class="btn-secondary dm-cerrar" id="grCerrar">✕ Cerrar</button></div>
        <div class="gr-caso-cuerpo">
            <div class="gr-datos">
                <div><span>Encuesta</span><strong>${grFechaCorta(c.alta)}</strong></div>
                <div><span>Vence (24 hs háb.)</span><strong>${grFechaCorta(c.vence)}</strong></div>
                <div><span>1ª gestión</span><strong>${c.primera ? grFechaCorta(c.primera) : '—'}</strong></div>
                <div><span>Estado</span><strong>${escHtml(c.estado)}</strong></div>
                <div><span>Puntaje</span><strong>${c.hot ? '🔥 ' : ''}${c.puntaje}${r.recomienda != null ? ` · recomienda ${r.recomienda}` : ''}</strong></div>
                <div><span>${T.Taller}</span><strong>${escHtml(r.taller || '—')}</strong></div>
                <div><span>${T.Asesor}</span><strong>${escHtml(r.asesor || '—')}</strong></div>
                <div><span>${areaActual === 'ventas' ? 'Operación / dominio' : 'Dominio / modelo'}</span><strong>${escHtml(areaActual === 'ventas' ? [r.orden, r.dominio || r.chasis].filter(Boolean).join(' · ') : [r.dominio, r.modelo].filter(Boolean).join(' · ') || '—')}</strong></div>
            </div>
            <p class="gr-coment"><strong>Motivo:</strong> ${escHtml(c.motivos.join(', ') || 'sin motivo cargado')}<br><strong>Comentario:</strong> ${escHtml(r.comentario || '—')}</p>
            <h4 class="gr-sub">Bitácora</h4>
            <ol class="gr-bitacora">${c.entradas.length ? c.entradas.map(e => `<li>
                <span class="gr-bit-fecha">${e.origen === 'reporte' ? grFechaCorta(e.f) : grFechaHora(e.f)}</span>
                <span class="gr-bit-acc">${e.origen === 'reporte' ? 'Gestión del reporte de motivos' : escHtml(GR_ACCION[e.a] ? GR_ACCION[e.a][1] : e.a)}</span>
                <span class="gr-bit-quien">${escHtml(e.u || '')}${e.r && e.r !== e.u ? ` → responsable: ${escHtml(e.r)}` : ''}</span>
                ${e.n ? `<span class="gr-bit-nota">${escHtml(e.n)}</span>` : ''}</li>`).join('') : '<li class="gr-vacia">Sin gestiones registradas.</li>'}</ol>
            <h4 class="gr-sub">Registrar acción</h4>
            <form class="gr-form" id="grForm">
                <label>Acción<select id="grAccion">${accionOpts}</select></label>
                <label>Fecha y hora<input type="datetime-local" id="grCuando" value="${ahora}" max="${ahora}"></label>
                <label>Responsable del caso<input type="text" id="grRespCaso" list="grRespLista" value="${escHtml(c.responsable || grUsuario())}"></label>
                <label>Quién registra<input type="text" id="grUsuario" value="${escHtml(grUsuario())}" placeholder="Tu nombre" required></label>
                <label class="gr-nota">Nota<textarea id="grNota" rows="3" placeholder="Qué se hizo, qué se acordó con el cliente, próximos pasos…"></textarea></label>
                <datalist id="grRespLista">${responsables.map(x => `<option value="${escHtml(x)}">`).join('')}</datalist>
                <div class="gr-form-pie"><span class="cruce-nota" id="grMsg"></span><button type="submit" class="btn-primary">Guardar en la bitácora</button></div>
            </form>
        </div></div>`;
    ov.hidden = false;
    document.body.classList.add('dm-abierto');
    document.getElementById('grCerrar').onclick = grCerrarCaso;
    document.getElementById('grForm').onsubmit = async e => {
        e.preventDefault();
        const u = document.getElementById('grUsuario').value.trim();
        if (!u) { document.getElementById('grMsg').textContent = 'Escribí tu nombre: queda registrado quién hizo cada acción.'; return; }
        grSetUsuario(u);
        const cuando = document.getElementById('grCuando').value;
        const entrada = {
            id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
            f: cuando ? new Date(cuando).toISOString() : new Date().toISOString(),
            u, a: document.getElementById('grAccion').value,
            r: document.getElementById('grRespCaso').value.trim(),
            n: document.getElementById('grNota').value.trim()
        };
        const btn = e.target.querySelector('button[type=submit]');
        btn.disabled = true;
        document.getElementById('grMsg').textContent = 'Guardando…';
        grBitacora[c.clave] = grUnirEntradas(grBitacora[c.clave], [entrada]);
        grGuardarLocal();
        const ok = await grGuardarEnHoja([c.clave]);
        document.getElementById('grMsg').textContent = ok === false ? 'Quedó guardado en este navegador, pero no en la hoja: probá "Guardar ahora".' : '';
        renderGestionReclamos();
        const nuevo = grCasos().find(x => x.clave === c.clave);
        if (nuevo) grAbrirCaso(nuevo); else grCerrarCaso();
    };
}
function grCerrarCaso() {
    const ov = document.getElementById('grOverlay');
    if (ov) ov.hidden = true;
    if (!document.querySelector('.dm-overlay:not([hidden])')) document.body.classList.remove('dm-abierto');
}

// ── Google Sheets: pestaña "Gestion Reclamos" (una fila por caso, con la bitácora en JSON) ──
const GR_CAMPOS = ['clave', 'area', 'marca', 'orden', 'bitacora'];
async function grGuardarEnHoja(claves) {
    const cfg = sheetsConfig();
    if (!cfg) return null;
    try {
        const filas = claves.map(k => {
            const [area, marca, orden] = k.split('|');
            return [k, area, marca, orden, JSON.stringify(grBitacora[k] || [])];
        });
        const id = Math.random().toString(36).slice(2, 10);
        await sheetsPedirConEspera(cfg, null, { accion: 'iniciar', base: 'gestion_reclamos', id, campos: GR_CAMPOS });
        await sheetsPedir(cfg, null, { accion: 'agregar', base: 'gestion_reclamos', id, filas });
        await sheetsPedirConEspera(cfg, null, { accion: 'cerrar', base: 'gestion_reclamos', id, total: filas.length });
        return true;
    } catch (e) {
        sheetsMostrar('No se pudo guardar la gestión del reclamo en la hoja: ' + e.message, 'error');
        return false;
    }
}
// Trae la bitácora de la hoja y la une con la de este navegador (lo que solo está acá se sube)
async function grLeerDeHoja(cfg, info) {
    try {
        const total = info && info.bases && info.bases.gestion_reclamos ? info.bases.gestion_reclamos.total : 0;
        const enHoja = {};
        let desde = 0;
        while (desde < total) {
            const r = await sheetsPedir(cfg, { base: 'gestion_reclamos', desde, cantidad: 5000 });
            const i = c => r.campos.indexOf(c);
            r.filas.forEach(f => { try { enHoja[f[i('clave')]] = JSON.parse(f[i('bitacora')] || '[]'); } catch (e) { /* fila dañada */ } });
            desde += r.filas.length;
            if (!r.filas.length) break;
        }
        const soloAca = Object.keys(grBitacora).filter(k => (grBitacora[k] || []).some(e => !(enHoja[k] || []).some(x => x.id === e.id)));
        Object.keys(enHoja).forEach(k => { grBitacora[k] = grUnirEntradas(grBitacora[k], enHoja[k]); });
        grGuardarLocal();
        if (soloAca.length) await grGuardarEnHoja(soloAca);
    } catch (e) { /* script anterior sin la pestaña de gestión: queda la bitácora local */ }
}

// Excel de la bandeja (con la bitácora en texto)
registrarFuenteExcel('grBandejaCard', () => {
    const casos = grCasos();
    return {
        nombre: `Gestion reclamos ${AREA_NOMBRES[areaActual]}`,
        hojas: [{ nombre: 'Casos', filas: [
            ['Plazo', 'Fecha encuesta', 'Vence', '1ª gestión', 'Días háb. a 1ª gestión', 'Estado', 'Fecha solución', 'Días háb. a solución', 'Responsable',
                'Cliente', unidad().S, term().Orden, 'Marca', term().Taller, term().Asesor, 'Puntaje', 'Motivo', 'Comentario', 'Bitácora'],
            ...casos.map(c => [c.plazo, c.alta, c.vence, c.primera, c.diasGestion ?? '', c.estado, c.fechaSolucion, c.diasSolucion ?? '', c.responsable,
                c.r.cliente, areaActual === 'ventas' ? (c.r.interno || '') : c.r.orden, c.r.orden, c.marca, c.r.taller, c.r.asesor, c.puntaje,
                c.motivos.join(', '), c.r.comentario,
                c.entradas.map(e => `${e.origen === 'reporte' ? e.f : grFechaHora(e.f)} · ${e.origen === 'reporte' ? 'Reporte' : (GR_ACCION[e.a] ? GR_ACCION[e.a][1] : e.a)} · ${e.u || ''}${e.r ? ' (resp. ' + e.r + ')' : ''}${e.n ? ': ' + e.n : ''}`).join('\n')])
        ] }]
    };
});
