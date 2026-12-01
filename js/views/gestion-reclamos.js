/**
 * 🛎️ Gestión de reclamos (Ventas y Postventa) — trazabilidad del seguimiento.
 *
 * Caso: cada encuesta COMPLETADA con puntaje distinto de 5.
 * Recorrido: 1) Carga del reclamo → 2) Derivación → 3) Gestión → 4) Cierre.
 *  - Carga: fecha en que la encuesta quedó cargada como completada ("Fecha Ultimo Estado" del reporte;
 *    si falta, la fecha de la encuesta). Es la base del plazo.
 *  - Plazo: 24 horas hábiles para gestionar = hasta el final del día hábil siguiente a la carga (sin sábados,
 *    domingos ni feriados nacionales). Cumple si hasta ese día hubo derivación o gestión registrada.
 *    El cierre (la solución) puede demorar más: se mide aparte, en días hábiles desde la carga.
 *  - Derivación: fecha y hora, a quién se derivó, quién derivó y observaciones.
 *  - Gestión: qué se hizo, quién lo hizo y cuándo, con observaciones.
 *  - Cierre: fecha y hora, resultado, quién cerró y observaciones (se puede reabrir).
 * Ventas: además se leen las gestiones del reporte de motivos ("Fecha: … - Usuario: … - Observacion: …") y su
 * "Estado Resolución" (Finalizado = cerrado; Derivado = derivado).
 * La bitácora se guarda en Google Sheets (pestaña "Gestion Reclamos", compartida); sin conexión, en el navegador.
 * Los casos cargados antes de "Seguimiento desde" y sin registro no cuentan como vencidos.
 */

// Feriados nacionales y días no laborables con fines turísticos (Ley 27.399, calendario oficial 2026)
const GR_FERIADOS = new Set([
    '2026-01-01', '2026-02-16', '2026-02-17', '2026-03-23', '2026-03-24', '2026-04-02', '2026-04-03', '2026-05-01',
    '2026-05-25', '2026-06-15', '2026-06-20', '2026-07-09', '2026-07-10', '2026-08-17', '2026-10-12', '2026-11-23',
    '2026-12-07', '2026-12-08', '2026-12-25'
]);
const GR_DESDE_BASE = '2026-12-01';

const GR_TIPOS_GESTION = ['Contacto con el cliente', 'Intento de contacto sin respuesta', 'Turno o visita coordinada',
    'Reparación / solución en curso', 'Seguimiento interno', 'Otro'];
const GR_RESULTADOS = ['Solucionado', 'Solucionado parcialmente', 'Sin solución', 'Cliente no responde', 'Reclamo no corresponde'];
const GR_PLAZO_ORDEN = ['Vencido', 'Vence hoy', 'A tiempo', 'Fuera de plazo', 'En plazo', 'Gestionado sin fecha', 'Anterior al seguimiento', 'Sin fecha', 'Anulado'];
const GR_PLAZO_CLASE = {
    'Vencido': 'gr-rojo', 'Vence hoy': 'gr-naranja', 'A tiempo': 'gr-azul', 'Fuera de plazo': 'gr-ambar',
    'En plazo': 'gr-verde', 'Gestionado sin fecha': 'gr-gris', 'Anterior al seguimiento': 'gr-gris', 'Sin fecha': 'gr-gris', 'Anulado': 'gr-anulado'
};
const GR_ETAPAS = ['Pendiente', 'Derivado', 'En gestión', 'Cerrado'];

// ── Días hábiles ──
const grISO = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const grFecha = iso => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
function grEsHabil(iso) { const dw = grFecha(iso).getDay(); return dw !== 0 && dw !== 6 && !GR_FERIADOS.has(iso); }
function grSumarDia(iso) { const d = grFecha(iso); d.setDate(d.getDate() + 1); return grISO(d); }
function grHabilSiguiente(iso) { let d = grSumarDia(iso); while (!grEsHabil(d)) d = grSumarDia(d); return d; }
// Vencimiento: día hábil siguiente al de la carga (si la carga fue en día no hábil, cuenta desde el primer hábil)
function grVence(alta) { const inicio = grEsHabil(alta) ? alta : grHabilSiguiente(alta); return grHabilSiguiente(inicio); }
// Días hábiles entre dos fechas (0 = el mismo día)
function grDiasHabiles(desde, hasta) {
    if (!desde || !hasta || hasta <= desde) return 0;
    let n = 0, d = desde;
    while (d < hasta && n < 400) { d = grSumarDia(d); if (grEsHabil(d)) n++; }
    return n;
}
const grHoy = () => grISO(new Date());
// Día (local) de una entrada: las del reporte son 'aaaa-mm-dd'; las del tablero, fecha y hora ISO
const grDia = e => e.origen === 'reporte' ? e.f : grISO(new Date(e.f));
const grFechaCorta = iso => iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(2, 4) : '—';
const grFechaHora = e => {
    if (!e || !e.f) return '—';
    if (e.origen === 'reporte') return grFechaCorta(e.f);
    const d = new Date(e.f);
    return isNaN(d) ? '—' : d.toLocaleString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
};
const grDias = v => v == null ? '—' : v === 0 ? 'mismo día' : v === 1 ? '1 día háb.' : v + ' días háb.';

// ── Bitácora: clave del caso → [{ id, f, u (quién registra), a: derivacion|gestion|cierre|reapertura|nota, para, quien, tipo, resultado, n }] ──
let grBitacora = {};
function grClave(r, area) { return `${area}|${CLAVE_REGISTRO.encuestas(r)}`; }
function grCargarLocal() { try { grBitacora = JSON.parse(localStorage.getItem('cxGestionReclamos') || '{}') || {}; } catch (e) { grBitacora = {}; } }
function grGuardarLocal() { try { localStorage.setItem('cxGestionReclamos', JSON.stringify(grBitacora)); } catch (e) { /* sin almacenamiento */ } }
function grUnirEntradas(a, b) {
    const m = new Map();
    [...(a || []), ...(b || [])].forEach(e => { if (e && e.id) m.set(e.id, e); });
    return [...m.values()].sort((x, y) => String(x.f).localeCompare(String(y.f)));
}
// Acciones de la primera versión de la bitácora → etapas actuales
const GR_VIEJAS = {
    contacto: { a: 'gestion', tipo: 'Contacto con el cliente' }, intento: { a: 'gestion', tipo: 'Intento de contacto sin respuesta' },
    en_solucion: { a: 'gestion', tipo: 'Reparación / solución en curso' }, derivado: { a: 'derivacion' },
    solucionado: { a: 'cierre', resultado: 'Solucionado' }, cerrado: { a: 'cierre', resultado: 'Sin solución' }, reabierto: { a: 'reapertura' }
};
const grNormEntrada = e => GR_VIEJAS[e.a] ? { ...e, ...GR_VIEJAS[e.a], para: e.para || e.r, quien: e.quien || e.u } : e;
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
        const quien = nombrePersona(m[4]) || m[4];
        out.push({ id: 'rep-' + f + '-' + out.length, f, u: quien, quien, a: 'gestion', tipo: 'Gestión registrada en el reporte', n: m[5].trim(), origen: 'reporte' });
    }
    return out;
}

// ── Casos ──
// todos = sin los filtros del tablero (para la alerta de primera instancia)
function grCasos(todos = false) {
    const hoy = grHoy(), desde = grDesde();
    const motivos = {};
    (todos ? originalData : filteredData).forEach(d => {
        const k = claveCruce(d);
        const x = motivos[k] = motivos[k] || { tips: new Set(), estado: '', desc: '' };
        if (!RECLAMO_EXCLUIR.includes(d.tipologia)) x.tips.add(d.tipologia);
        if (d.estadoResolucion) x.estado = d.estadoResolucion;
        if (d.descResolucion && d.descResolucion.length > x.desc.length) x.desc = d.descResolucion;
    });
    // Reincidencia: otros reclamos del mismo vehículo o cliente en toda la base del área
    const esReclamo = r => (r.estado || '').trim().toUpperCase() === 'COMPLETADA' && r.csat != null && r.csat !== 5;
    const porVehiculo = {}, porCliente = {};
    surveyData.forEach(r => {
        if (!esReclamo(r)) return;
        const v = r.dominio || r.chasis, c = vbNorm(r.cliente || '');
        if (v) (porVehiculo[v] = porVehiculo[v] || []).push(r);
        if (c) (porCliente[c] = porCliente[c] || []).push(r);
    });

    const casos = [];
    (todos ? surveyData : filteredSurvey()).forEach(r => {
        if (!esReclamo(r)) return;
        const clave = grClave(r, areaActual);
        const mot = motivos[claveCruce(r)] || null;
        const delReporte = mot ? grGestionesReporte(mot.desc) : [];
        const todas = grUnirEntradas(delReporte, (grBitacora[clave] || []).map(grNormEntrada));
        // Correcciones del módulo de administración (fechas editadas, acciones borradas, caso anulado, carga corregida)
        const ad = grAplicarAdmin(todas);
        if (ad.anulado && !grEsAdmin()) return;
        const entradas = ad.efectivas;
        const carga = ad.carga || r.fechaCargaStr || r.fechaEncuestaStr || '';
        const vence = carga ? grVence(carga) : '';
        // Lo que vale es lo posterior a la última reapertura (para el estado y el cierre)
        const iReap = entradas.map(e => e.a).lastIndexOf('reapertura');
        const vigentes = iReap >= 0 ? entradas.slice(iReap + 1) : entradas;
        const derivs = entradas.filter(e => e.a === 'derivacion');
        const gests = entradas.filter(e => e.a === 'gestion');
        let cierre = [...vigentes].reverse().find(e => e.a === 'cierre') || null;
        const repEstado = mot && mot.estado ? mot.estado : '';
        if (!cierre && iReap < 0 && /finaliz/i.test(repEstado)) {
            const ult = delReporte[delReporte.length - 1];
            cierre = { a: 'cierre', origen: 'reporte', f: ult ? ult.f : '', resultado: 'Finalizado (reporte)', quien: ult ? ult.u : '', n: '' };
        }
        const derivadoReporte = /deriv/i.test(repEstado);
        const primeraDeriv = derivs.length ? derivs.map(grDia).sort()[0] : '';
        const primeraGest = gests.length ? gests.map(grDia).sort()[0] : '';
        // Primera instancia: derivación, gestión o cierre registrado (lo primero que haya)
        const cierresPropios = entradas.filter(e => e.a === 'cierre' && e.origen !== 'reporte').map(grDia);
        const primera = [primeraDeriv, primeraGest, ...cierresPropios].filter(Boolean).sort()[0] || '';
        const ultDeriv = derivs[derivs.length - 1] || null;
        const ultGest = gests[gests.length - 1] || null;
        const derivadoA = ultDeriv ? (ultDeriv.para || '') : (derivadoReporte ? 'Derivado (reporte)' : '');
        const etapa = cierre ? 'Cerrado' : gests.length ? 'En gestión' : (derivs.length || derivadoReporte) ? 'Derivado' : 'Pendiente';
        const estado = cierre ? 'Cerrado · ' + (cierre.resultado || '') : etapa;
        let plazo;
        if (ad.anulado) plazo = 'Anulado';
        else if (!carga) plazo = 'Sin fecha';
        else if (primera) plazo = primera <= vence ? 'En plazo' : 'Fuera de plazo';
        else if (repEstado) plazo = 'Gestionado sin fecha';   // el reporte dice Derivado/Finalizado pero sin fecha de gestión
        else if (carga < desde) plazo = 'Anterior al seguimiento';
        else plazo = hoy > vence ? 'Vencido' : hoy === vence ? 'Vence hoy' : 'A tiempo';
        const fCierre = cierre && cierre.f ? (cierre.origen === 'reporte' ? cierre.f : grDia(cierre)) : '';
        const veh = r.dominio || r.chasis;
        const otros = new Set([...(veh ? porVehiculo[veh] || [] : []), ...(porCliente[vbNorm(r.cliente || '')] || [])].filter(x => x !== r));
        casos.push({
            clave, r, area: areaActual, marca: r.marca, carga, encuesta: r.fechaEncuestaStr || '', vence, primera, plazo, etapa, estado,
            cerrado: !!cierre, cierre, fCierre, derivadoA, ultDeriv, ultGest,
            responsable: derivadoA && derivadoA !== 'Derivado (reporte)' ? derivadoA : (ultGest ? ultGest.quien || ultGest.u : ''),
            dDeriv: primeraDeriv ? grDiasHabiles(carga, primeraDeriv) : null,
            dGest: primeraGest ? grDiasHabiles(carga, primeraGest) : null,
            dCierre: fCierre ? grDiasHabiles(carga, fCierre) : null,
            antiguedad: !cierre && carga ? grDiasHabiles(carga, hoy) : null,
            motivos: mot ? [...mot.tips] : [], entradas, puntaje: r.csat, hot: r.csat <= 3,
            reincidente: otros.size, anteriores: [...otros],
            sinPrimera: !primera && ['Vencido', 'Vence hoy', 'A tiempo'].includes(plazo),
            anulado: ad.anulado, auditoria: ad.auditoria, cargaOriginal: r.fechaCargaStr || r.fechaEncuestaStr || '', cargaCorregida: !!ad.carga
        });
    });
    return casos;
}

const grMediana = arr => { const v = arr.filter(x => x != null).sort((a, b) => a - b); return v.length ? v[Math.floor((v.length - 1) / 2)] : null; };
function grResumen(casos) {
    const n = k => casos.filter(c => c.plazo === k).length;
    const evaluados = n('En plazo') + n('Fuera de plazo') + n('Vencido');
    const cerrados = casos.filter(c => c.cerrado);
    return {
        total: casos.length, enPlazo: n('En plazo'), fuera: n('Fuera de plazo'), vencidos: n('Vencido'), venceHoy: n('Vence hoy'),
        aTiempo: n('A tiempo'), anteriores: n('Anterior al seguimiento'),
        cumplimiento: evaluados ? n('En plazo') / evaluados * 100 : null,
        derivados: casos.filter(c => c.dDeriv != null || c.derivadoA).length, gestionados: casos.filter(c => c.dGest != null).length,
        abiertos: casos.length - cerrados.length, cerrados: cerrados.length,
        solucionados: cerrados.filter(c => /^Solucionado$|Finalizado/.test(c.cierre.resultado || '')).length,
        medDeriv: grMediana(casos.map(c => c.dDeriv)), medGest: grMediana(casos.map(c => c.dGest)), medCierre: grMediana(casos.map(c => c.dCierre)),
        abiertosSeg: casos.filter(c => !c.cerrado && c.plazo !== 'Anterior al seguimiento').length,
        medAntig: grMediana(casos.filter(c => c.plazo !== 'Anterior al seguimiento').map(c => c.antiguedad)), hot: casos.filter(c => c.hot).length, reinc: casos.filter(c => c.reincidente).length
    };
}

let grFiltro = { marca: null, plazo: '', etapa: '', responsable: '', especial: '', texto: '', pagina: 1 };
let grUltimosCasos = [];

function renderGestionReclamos() {
    const cont = document.getElementById('gestionReclamosContent');
    if (!cont) return;
    if (!surveyData.length) { cont.innerHTML = '<p class="no-data">Cargá el reporte de encuestas para ver los reclamos a gestionar.</p>'; return; }
    const todosCasos = grUltimosCasos = grCasos();
    // Los anulados (solo los ve el administrador) no cuentan en los indicadores
    const casos = todosCasos.filter(c => !c.anulado);
    const esVW = m => String(m).toUpperCase() === 'VOLKSWAGEN';
    const marcas = [...new Set(casos.map(c => c.marca))].sort((a, b) => (esVW(a) ? -1 : esVW(b) ? 1 : a.localeCompare(b)));
    if (grFiltro.marca === null) grFiltro.marca = marcas.find(esVW) || '';   // foco Volkswagen
    if (grFiltro.marca && !marcas.includes(grFiltro.marca)) grFiltro.marca = '';
    const enMarca = casos.filter(c => !grFiltro.marca || c.marca === grFiltro.marca);
    const tot = grResumen(casos), foco = grResumen(enMarca);
    const pct = v => v == null ? '—' : Math.round(v) + '%';
    const T = term(), yo = vbNorm(grUsuario());
    const colorPct = v => v == null ? '' : v >= 90 ? 'var(--success)' : v >= 70 ? 'var(--warning)' : 'var(--danger)';

    const tablaPor = (titulo, clave, etiqueta, destacar) => {
        const g = {};
        casos.forEach(c => { const k = clave(c) || '(sin dato)'; (g[k] = g[k] || []).push(c); });
        const filas = Object.entries(g).map(([k, cs]) => [k, grResumen(cs)])
            .sort((a, b) => (destacar ? (esVW(b[0]) - esVW(a[0])) : 0) || b[1].total - a[1].total);
        return `<div class="chart-card"><div class="chart-title">${titulo}</div>
            <div class="table-scroll"><table class="cruce-table gr-tabla-res">
            <thead><tr><th>${etiqueta}</th><th class="num">Casos</th><th class="num">Vencidos sin gestión</th><th class="num">Cumplimiento 24 hs háb.</th>
                <th class="num">→ Derivación</th><th class="num">→ Gestión</th><th class="num">Abiertos en seguimiento</th><th class="num">→ Cierre</th><th class="num">Solucionados</th></tr></thead>
            <tbody>${filas.map(([k, s]) => `<tr class="${destacar && esVW(k) ? 'gr-vw' : ''}">
                <td><strong>${escHtml(k)}</strong></td><td class="num">${fmt(s.total)}</td>
                <td class="num">${s.vencidos ? `<strong style="color:var(--danger)">${fmt(s.vencidos)}</strong>` : '0'}</td>
                <td class="num"><strong style="color:${colorPct(s.cumplimiento)}">${pct(s.cumplimiento)}</strong></td>
                <td class="num">${grDias(s.medDeriv)}</td><td class="num">${grDias(s.medGest)}</td>
                <td class="num">${fmt(s.abiertosSeg)}</td><td class="num">${grDias(s.medCierre)}</td>
                <td class="num">${fmt(s.solucionados)} <span class="vb-pct">${s.cerrados ? pct(s.solucionados / s.cerrados * 100) : ''}</span></td></tr>`).join('')}</tbody>
            </table></div><p class="cruce-nota">→ = mediana de días hábiles desde la carga del reclamo.</p></div>`;
    };

    // Recorrido (embudo) del foco: carga → derivación → gestión → cierre
    const paso = (titulo, n, base, med, extra) => `<div class="gr-paso"><span class="gr-paso-t">${titulo}</span>
        <strong>${fmt(n)}</strong><span class="gr-paso-barra"><i style="width:${base ? Math.max(3, n / base * 100) : 0}%"></i></span>
        <span class="gr-paso-s">${base ? pct(n / base * 100) + ' de los cargados' : ''}${med !== undefined ? ' · ' + (med == null ? '—' : grDias(med)) : ''}</span>${extra || ''}</div>`;
    const recorrido = `<div class="chart-card"><div class="chart-title">Recorrido del reclamo · ${escHtml(grFiltro.marca || 'todas las marcas')}
            <span class="chart-sub">· mediana de días hábiles desde la carga</span></div>
        <div class="gr-recorrido">
            ${paso('1 · Carga del reclamo', foco.total, foco.total, undefined, `<span class="gr-paso-s">${fmt(foco.hot)} con puntaje 1 a 3</span>`)}
            ${paso('2 · Derivación', foco.derivados, foco.total, foco.medDeriv)}
            ${paso('3 · Gestión', foco.gestionados, foco.total, foco.medGest, `<span class="gr-paso-s">${pct(foco.cumplimiento)} dentro de las 24 hs háb.</span>`)}
            ${paso('4 · Cierre', foco.cerrados, foco.total, foco.medCierre, `<span class="gr-paso-s">${fmt(foco.solucionados)} solucionados</span>`)}
        </div></div>`;

    // Antigüedad de los abiertos (días hábiles desde la carga)
    const tramos = [['0–1', 0, 1], ['2–3', 2, 3], ['4–5', 4, 5], ['6–10', 6, 10], ['11–20', 11, 20], ['más de 20', 21, 1e9]];
    const abiertos = enMarca.filter(c => !c.cerrado && c.antiguedad != null && c.plazo !== 'Anterior al seguimiento');
    const cuentas = tramos.map(([l, a, b]) => [l, abiertos.filter(c => c.antiguedad >= a && c.antiguedad <= b).length]);
    const maxT = Math.max(1, ...cuentas.map(x => x[1]));
    const antig = `<div class="chart-card"><div class="chart-title">Antigüedad de los casos abiertos · ${escHtml(grFiltro.marca || 'todas las marcas')}
            <span class="chart-sub">· días hábiles desde la carga · sin los anteriores al seguimiento</span></div>
        <div class="gr-antig">${cuentas.map(([l, n], i) => `<div class="gr-antig-col"><span class="gr-antig-n">${fmt(n)}</span>
            <span class="gr-antig-barra ${i >= 3 ? 'gr-antig-alta' : i >= 1 ? 'gr-antig-media' : ''}" style="height:${n / maxT * 110}px"></span><span class="gr-antig-l">${l}</span></div>`).join('')}</div>
        <p class="cruce-nota">${fmt(abiertos.length)} casos abiertos · mediana ${grDias(grMediana(abiertos.map(c => c.antiguedad)))}.</p></div>`;

    // Bandeja
    const txt = vbNorm(grFiltro.texto || '');
    const base = grFiltro.especial === 'anulados' ? todosCasos.filter(c => c.anulado && (!grFiltro.marca || c.marca === grFiltro.marca)) : enMarca;
    const bandeja = base.filter(c => (!grFiltro.plazo || c.plazo === grFiltro.plazo)
        && (!grFiltro.etapa || (grFiltro.etapa === 'abiertos' ? !c.cerrado : c.etapa === grFiltro.etapa))
        && (!grFiltro.responsable || c.responsable === grFiltro.responsable)
        && (grFiltro.especial !== 'mios' || (yo && vbNorm(c.responsable || '').includes(yo)))
        && (grFiltro.especial !== 'reinc' || c.reincidente)
        && (grFiltro.especial !== 'hot' || c.hot)
        && (grFiltro.especial !== 'primera' || c.sinPrimera)
        && (!txt || vbNorm([c.r.cliente, c.r.orden, c.r.interno, c.r.dominio, c.r.asesor, c.r.taller, c.r.comentario, c.motivos.join(' '), c.responsable].join(' ')).includes(txt)))
        .sort((a, b) => GR_PLAZO_ORDEN.indexOf(a.plazo) - GR_PLAZO_ORDEN.indexOf(b.plazo) || (a.cerrado - b.cerrado) || String(b.carga).localeCompare(String(a.carga)));
    const POR_PAGINA = 50;
    const visibles = bandeja.slice(0, grFiltro.pagina * POR_PAGINA);
    const responsables = [...new Set(casos.map(c => c.responsable).filter(Boolean))].sort();
    const opt = (v, t, sel) => `<option value="${escHtml(v)}"${v === sel ? ' selected' : ''}>${escHtml(t)}</option>`;
    const chip = (v, t) => `<button type="button" class="gr-chip-btn${grFiltro.especial === v ? ' activo' : ''}" data-esp="${v}">${t}</button>`;
    const resB = grResumen(bandeja);

    cont.innerHTML = `
        <details class="gr-premisa"><summary><strong>Plazo: 24 horas hábiles desde la carga del reclamo</strong> para la primera instancia (derivación o gestión).</summary>
            <p>Cada encuesta completada con puntaje distinto de 5 es un caso, con cuatro etapas: carga, derivación, gestión y cierre. La base es la carga del reclamo
            (fecha en que la encuesta quedó completada) y el plazo vence al terminar el día hábil siguiente, sin fines de semana ni feriados. El cierre puede demorar más y se mide aparte.
            Hacé clic en un caso para derivarlo, registrar la gestión o cerrarlo: queda quién, cuándo y las observaciones${sheetsConfig() ? ', compartido en la hoja de Google' : ' (en este navegador: conectá Google Sheets para compartirlo)'}.</p></details>
        <div class="kpi-row" style="margin-bottom:1rem;">
            ${tarjeta('Reclamos cargados', fmt(tot.total), `${fmt(tot.hot)} con puntaje 1 a 3 · ${fmt(tot.reinc)} reincidentes`)}
            ${tarjeta('Vencidos sin gestión', fmt(tot.vencidos), 'pasaron las 24 hs hábiles', tot.vencidos ? 'var(--danger)' : 'var(--success)')}
            ${tarjeta('Vencen hoy', fmt(tot.venceHoy), `${fmt(tot.aTiempo)} más a tiempo`, tot.venceHoy ? 'var(--warning)' : '')}
            ${tarjeta('Cumplimiento 24 hs háb.', pct(tot.cumplimiento), `${fmt(tot.enPlazo)} en plazo · ${fmt(tot.fuera)} fuera · ${fmt(tot.vencidos)} vencidos`, colorPct(tot.cumplimiento))}
            ${tarjeta('Abiertos en seguimiento', fmt(tot.abiertosSeg), `antigüedad mediana ${grDias(tot.medAntig)} · ${fmt(tot.cerrados)} cerrados`)}
        </div>
        ${tot.anteriores ? `<p class="cruce-nota">${fmt(tot.anteriores)} casos se cargaron antes del ${grFechaCorta(grDesde())} y no tienen gestión registrada: no cuentan como vencidos (ver "Seguimiento desde" al final).</p>` : ''}
        <div class="charts-grid">${recorrido}${antig}</div>
        ${tablaPor('Cumplimiento por marca', c => c.marca, 'Marca', true)}
        <div class="charts-grid">
            ${tablaPor('Derivados a (responsable)', c => c.responsable, 'Responsable')}
            ${tablaPor('Por ' + T.Taller.toLowerCase(), c => c.r.taller, T.Taller)}
        </div>
        <div class="chart-card" id="grBandejaCard">
            <div class="chart-title">Bandeja de casos <span class="chart-sub">· ${fmt(bandeja.length)} casos · ${fmt(resB.vencidos)} vencidos · ${fmt(resB.venceHoy)} vencen hoy · ordenados por urgencia</span>
                <button type="button" class="btn-secondary gr-resumen-btn" id="grCopiar" title="Texto para pegar en WhatsApp o mail">📋 Copiar resumen del día</button></div>
            <div class="gr-filtros">
                <select id="grMarca" aria-label="Marca">${opt('', 'Todas las marcas', grFiltro.marca)}${marcas.map(m => opt(m, m, grFiltro.marca)).join('')}</select>
                <select id="grPlazo" aria-label="Plazo">${opt('', 'Todos los plazos', grFiltro.plazo)}${GR_PLAZO_ORDEN.map(p => opt(p, p, grFiltro.plazo)).join('')}</select>
                <select id="grEtapa" aria-label="Etapa">${opt('', 'Todas las etapas', grFiltro.etapa)}${opt('abiertos', 'Abiertos', grFiltro.etapa)}${GR_ETAPAS.map(e => opt(e, e, grFiltro.etapa)).join('')}</select>
                <select id="grResp" aria-label="Responsable">${opt('', 'Todos los responsables', grFiltro.responsable)}${responsables.map(r => opt(r, r, grFiltro.responsable)).join('')}</select>
                <input type="search" id="grTexto" placeholder="Buscar cliente, ${T.Orden.toLowerCase()}, dominio, comentario…" value="${escHtml(grFiltro.texto)}">
            </div>
            <div class="gr-chips">${chip('', 'Todos')}${chip('primera', '⏳ Sin primera instancia')}${chip('mios', `👤 Mis casos${grUsuario() ? ' (' + escHtml(grUsuario()) + ')' : ''}`)}${chip('hot', '🔥 Puntaje 1 a 3')}${chip('reinc', '♻️ Reincidentes')}${grEsAdmin() ? chip('anulados', `🚫 Anulados (${todosCasos.filter(c => c.anulado).length})`) : ''}</div>
            <div class="table-scroll"><table class="cruce-table gr-bandeja">
                <thead><tr><th>Plazo</th><th>Carga</th><th>Vence</th><th>Cliente</th><th>${unidad().S}</th><th>Marca</th><th>${T.Taller}</th>
                    <th class="num">Puntaje</th><th>Motivo</th><th>Derivado a</th><th>Última gestión</th><th>Cierre</th><th>Etapa</th></tr></thead>
                <tbody>${visibles.map(c => `<tr class="gr-fila" data-caso="${escHtml(c.clave)}">
                    <td><span class="gr-chip ${GR_PLAZO_CLASE[c.plazo]}">${c.plazo}</span></td>
                    <td>${grFechaCorta(c.carga)}</td><td>${grFechaCorta(c.vence)}</td>
                    <td>${c.reincidente ? `<span title="${c.reincidente} reclamo(s) más del mismo cliente o vehículo">♻️</span> ` : ''}${escHtml(c.r.cliente || '')}</td>
                    <td>${escHtml(areaActual === 'ventas' ? (c.r.interno || c.r.orden) : c.r.orden)}</td>
                    <td>${escHtml(c.marca)}</td><td>${escHtml(c.r.taller || '')}</td>
                    <td class="num">${c.hot ? '🔥 ' : ''}${c.puntaje}</td>
                    <td class="gr-motivo" title="${escHtml(c.r.comentario || '')}">${escHtml(c.motivos.join(', ') || '—')}</td>
                    <td>${escHtml(c.derivadoA || '—')}${c.ultDeriv ? ` <span class="vb-pct">${grFechaCorta(grDia(c.ultDeriv))}</span>` : ''}</td>
                    <td>${c.ultGest ? `${grFechaCorta(grDia(c.ultGest))} <span class="vb-pct">${escHtml(c.ultGest.quien || c.ultGest.u || '')}</span>` : '—'}</td>
                    <td>${c.cierre ? `${grFechaCorta(c.fCierre)} <span class="vb-pct">${escHtml(c.cierre.resultado || '')}</span>` : '—'}</td>
                    <td><span class="gr-etapa gr-etapa-${GR_ETAPAS.indexOf(c.etapa)}">${escHtml(c.etapa)}</span></td></tr>`).join('') || '<tr><td colspan="13" class="no-data">Sin casos con estos filtros.</td></tr>'}</tbody>
            </table></div>
            ${bandeja.length > visibles.length ? `<button type="button" class="btn-secondary" id="grMas" style="margin-top:0.6rem;">Ver ${fmt(Math.min(POR_PAGINA, bandeja.length - visibles.length))} más (quedan ${fmt(bandeja.length - visibles.length)})</button>` : ''}
        </div>
        <details class="chart-card gr-config">
            <summary>⚙️ Seguimiento desde y días hábiles</summary>
            <p class="cruce-nota">Los casos cargados antes de esta fecha y sin derivación ni gestión registrada no cuentan como vencidos.
                ${sheetsConfig() ? 'Se guarda en la hoja: vale para todos.' : 'Se guarda en este navegador.'}</p>
            <label class="gr-desde">Seguimiento desde <input type="date" id="grDesde" value="${grDesde()}"></label>
            <p class="cruce-nota">Días no hábiles: sábados, domingos y feriados nacionales 2026 (incluye los no laborables con fines turísticos: 23/3, 10/7 y 7/12).</p>
            ${grConfigAlertasHtml(marcas)}
        </details>`;

    const re = () => { grFiltro.pagina = 1; renderGestionReclamos(); };
    document.getElementById('grMarca').onchange = e => { grFiltro.marca = e.target.value; re(); };
    document.getElementById('grPlazo').onchange = e => { grFiltro.plazo = e.target.value; re(); };
    document.getElementById('grEtapa').onchange = e => { grFiltro.etapa = e.target.value; re(); };
    document.getElementById('grResp').onchange = e => { grFiltro.responsable = e.target.value; re(); };
    cont.querySelectorAll('[data-esp]').forEach(b => b.onclick = () => {
        if (b.dataset.esp === 'mios' && !grUsuario()) {
            const u = (window.prompt('¿Cómo te llamás? (así se buscan los casos derivados a vos y queda registrado quién hace cada acción)') || '').trim();
            if (!u) return;
            grSetUsuario(u);
        }
        grFiltro.especial = b.dataset.esp; re();
    });
    let espera;
    document.getElementById('grTexto').oninput = e => {
        clearTimeout(espera);
        espera = setTimeout(() => { grFiltro.texto = e.target.value; re(); const i = document.getElementById('grTexto'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 300);
    };
    const mas = document.getElementById('grMas');
    if (mas) mas.onclick = () => { grFiltro.pagina++; renderGestionReclamos(); };
    document.getElementById('grCopiar').onclick = () => grCopiarResumen(casos);
    document.getElementById('grDesde').onchange = async e => {
        const v = e.target.value || GR_DESDE_BASE;
        try { localStorage.setItem('cxGestionDesde', v); } catch (err) { /* sin almacenamiento */ }
        if (sheetsConfig() && typeof sheetsGuardarConfigCompartida === 'function') await sheetsGuardarConfigCompartida({ gestionDesde: v });
        renderGestionReclamos();
    };
    renderAlertaReclamos();
    const ga = document.getElementById('grAlertasGuardar');
    if (ga) ga.onclick = async () => {
        const emails = document.getElementById('grAlertasEmails').value.trim();
        const marcasSel = [...cont.querySelectorAll('.gr-alertas-marca input:checked')].map(i => i.value);
        const ok = await sheetsGuardarConfigCompartida({ alertas: { emails, marcas: marcasSel } });
        document.getElementById('grAlertasMsg').textContent = ok ? 'Guardado. Ejecutá activarAlertas() en Apps Script si todavía no lo hiciste.' : 'No se pudo guardar.';
    };
    cont.querySelectorAll('.gr-fila').forEach(tr => tr.addEventListener('click', () => {
        const c = todosCasos.find(x => x.clave === tr.dataset.caso);
        if (c) grAbrirCaso(c);
    }));
}

// Resumen del día para pegar en WhatsApp o mail
async function grCopiarResumen(casos) {
    const hoy = grHoy();
    const lineas = [`*Reclamos ${AREA_NOMBRES[areaActual]} · ${grFechaCorta(hoy)}*`];
    const esVW = m => String(m).toUpperCase() === 'VOLKSWAGEN';
    const marcas = [...new Set(casos.map(c => c.marca))].sort((a, b) => (esVW(b) - esVW(a)) || a.localeCompare(b));
    marcas.forEach(m => {
        const cs = casos.filter(c => c.marca === m), s = grResumen(cs);
        if (!s.vencidos && !s.venceHoy && !s.aTiempo) return;
        lineas.push(`\n*${m}*: 🔴 ${s.vencidos} vencidos sin gestión · 🟠 ${s.venceHoy} vencen hoy · 🔵 ${s.aTiempo} a tiempo · cumplimiento 24 hs háb. ${s.cumplimiento == null ? '—' : Math.round(s.cumplimiento) + '%'}`);
        cs.filter(c => c.plazo === 'Vencido' || c.plazo === 'Vence hoy').slice(0, 8).forEach(c =>
            lineas.push(`  • ${c.plazo === 'Vencido' ? '🔴' : '🟠'} ${c.r.cliente} (${areaActual === 'ventas' ? (c.r.interno || c.r.orden) : c.r.orden}) · puntaje ${c.puntaje} · ${c.motivos[0] || 'sin motivo'}${c.derivadoA ? ' · derivado a ' + c.derivadoA : ''}`));
    });
    const porResp = {};
    casos.filter(c => !c.cerrado && c.responsable && c.plazo !== 'Anterior al seguimiento').forEach(c => { porResp[c.responsable] = (porResp[c.responsable] || 0) + 1; });
    const r = Object.entries(porResp).sort((a, b) => b[1] - a[1]);
    if (r.length) lineas.push('\n*Abiertos por responsable:* ' + r.map(([k, n]) => `${k} ${n}`).join(' · '));
    if (lineas.length === 1) lineas.push('Sin casos pendientes de gestión. ✅');
    const texto = lineas.join('\n');
    try { await navigator.clipboard.writeText(texto); sheetsMostrar('Resumen del día copiado: pegalo en WhatsApp o en un mail.', 'ok'); }
    catch (e) { window.prompt('Copiá el resumen:', texto); }
}

// ── Ficha del caso ──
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
    const ahora = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    const personas = [...new Set(Object.values(grBitacora).flat().flatMap(e => [e.para, e.quien, e.u]).filter(Boolean))].sort();
    const etapa = (n, titulo, fecha, detalle, dias, estadoCls) => `<div class="gr-step ${estadoCls}"><span class="gr-step-n">${n}</span>
        <div><strong>${titulo}</strong><span>${fecha}</span>${detalle ? `<span class="gr-step-det">${detalle}</span>` : ''}${dias != null ? `<span class="gr-step-dias">${grDias(dias)} desde la carga</span>` : ''}</div></div>`;
    const accionTxt = e => e.a === 'derivacion' ? `↪️ Derivado a <strong>${escHtml(e.para || '—')}</strong>`
        : e.a === 'gestion' ? `📞 ${escHtml(e.tipo || 'Gestión')}${e.quien ? ` · hizo: <strong>${escHtml(e.quien)}</strong>` : ''}`
        : e.a === 'cierre' ? `✅ Cierre: <strong>${escHtml(e.resultado || '')}</strong>${e.quien ? ` · cerró: ${escHtml(e.quien)}` : ''}`
        : e.a === 'reapertura' ? '🔄 Reabierto' : '📝 Nota';
    const tarde = c.plazo === 'Fuera de plazo' || c.plazo === 'Vencido';
    ov.innerHTML = `<div class="chart-card dm gr-caso" role="dialog" aria-modal="true" aria-labelledby="grTitulo">
        <div class="chart-title dm-head"><span id="grTitulo">${escHtml(r.cliente || 'Caso')} · ${escHtml(c.marca)} · ${unidad().S} ${escHtml(areaActual === 'ventas' ? (r.interno || r.orden) : r.orden)}</span>
            <span class="gr-chip ${GR_PLAZO_CLASE[c.plazo]}">${c.plazo}</span>
            <button type="button" class="btn-secondary dm-cerrar" id="grCerrar">✕ Cerrar</button></div>
        <div class="gr-caso-cuerpo">
            <div class="gr-steps">
                ${etapa(1, 'Carga del reclamo', grFechaCorta(c.carga), `encuesta ${grFechaCorta(c.encuesta)} · vence ${grFechaCorta(c.vence)}`, null, 'gr-step-ok')}
                ${etapa(2, 'Derivación', c.ultDeriv ? grFechaHora(c.ultDeriv) : (c.derivadoA ? 'según el reporte' : 'sin derivar'), c.derivadoA ? 'a ' + escHtml(c.derivadoA) : '', c.dDeriv, c.derivadoA ? 'gr-step-ok' : 'gr-step-pend')}
                ${etapa(3, 'Gestión', c.ultGest ? grFechaHora(c.ultGest) : 'sin gestión', c.ultGest ? escHtml(c.ultGest.quien || c.ultGest.u || '') : '', c.dGest, (c.ultGest ? 'gr-step-ok' : 'gr-step-pend') + (tarde ? ' gr-step-tarde' : ''))}
                ${etapa(4, 'Cierre', c.cierre ? (c.cierre.origen === 'reporte' ? grFechaCorta(c.fCierre) : grFechaHora(c.cierre)) : 'abierto', c.cierre ? escHtml(c.cierre.resultado || '') : (c.antiguedad != null ? `hace ${grDias(c.antiguedad)}` : ''), c.dCierre, c.cierre ? 'gr-step-ok' : 'gr-step-pend')}
            </div>
            <div class="gr-datos">
                <div><span>Puntaje</span><strong>${c.hot ? '🔥 ' : ''}${c.puntaje}${r.recomienda != null ? ` · recomienda ${r.recomienda}` : ''}</strong></div>
                <div><span>${T.Taller}</span><strong>${escHtml(r.taller || '—')}</strong></div>
                <div><span>${T.Asesor}</span><strong>${escHtml(r.asesor || '—')}</strong></div>
                <div><span>${areaActual === 'ventas' ? 'Operación / dominio' : 'Dominio / modelo'}</span><strong>${escHtml(areaActual === 'ventas' ? [r.orden, r.dominio || r.chasis].filter(Boolean).join(' · ') : [r.dominio, r.modelo].filter(Boolean).join(' · ') || '—')}</strong></div>
            </div>
            <p class="gr-coment"><strong>Motivo:</strong> ${escHtml(c.motivos.join(', ') || 'sin motivo cargado')}<br><strong>Comentario del cliente:</strong> ${escHtml(r.comentario || '—')}</p>
            ${c.reincidente ? `<p class="gr-reinc">♻️ <strong>Reincidente:</strong> ${c.reincidente} reclamo(s) más del mismo cliente o vehículo<br>${c.anteriores.slice(0, 5).map(x => `${grFechaCorta(x.fechaCargaStr || x.fechaEncuestaStr || x.fechaStr)} · puntaje ${x.csat} · ${escHtml(x.taller || '')}${x.comentario ? ' · “' + escHtml(x.comentario.slice(0, 80)) + (x.comentario.length > 80 ? '…' : '') + '”' : ''}`).join('<br>')}</p>` : ''}
            <h4 class="gr-sub">Bitácora</h4>
            <ol class="gr-bitacora">${c.entradas.length ? c.entradas.map(e => `<li class="gr-bit-${e.a}">
                <span class="gr-bit-fecha">${grFechaHora(e)}</span><span class="gr-bit-acc">${accionTxt(e)}</span>
                <span class="gr-bit-quien">registró: ${escHtml(e.u || '')}${e.origen === 'reporte' ? ' (reporte de motivos)' : ''}</span>
                ${e.n ? `<span class="gr-bit-nota">${escHtml(e.n)}</span>` : ''}</li>`).join('') : '<li class="gr-vacia">Sin acciones registradas.</li>'}</ol>
            ${grEsAdmin() ? grAdminHtml(c) : ''}
            ${c.anulado ? '<p class="gr-reinc">🚫 Caso anulado: no cuenta en los indicadores ni en las alertas. Se puede restaurar desde Administración.</p>' : ''}
            <h4 class="gr-sub">Registrar</h4>
            <div class="gr-acciones" role="tablist">
                <button type="button" class="gr-acc" data-acc="derivacion">↪️ Derivar</button>
                <button type="button" class="gr-acc" data-acc="gestion">📞 Gestión</button>
                <button type="button" class="gr-acc" data-acc="${c.cerrado ? 'reapertura' : 'cierre'}">${c.cerrado ? '🔄 Reabrir' : '✅ Cerrar caso'}</button>
                <button type="button" class="gr-acc" data-acc="nota">📝 Nota</button>
            </div>
            <form class="gr-form" id="grForm" data-acc="derivacion">
                <label data-solo="derivacion gestion cierre reapertura nota">Fecha y hora<input type="datetime-local" id="grCuando" value="${ahora}" max="${ahora}" required></label>
                <label data-solo="derivacion">Derivado a<input type="text" id="grPara" list="grPersonas" placeholder="Persona o área"></label>
                <label data-solo="gestion">Qué se hizo<select id="grTipo">${GR_TIPOS_GESTION.map(t => `<option>${escHtml(t)}</option>`).join('')}</select></label>
                <label data-solo="gestion cierre">Quién lo hizo<input type="text" id="grQuien" list="grPersonas" value="${escHtml(c.derivadoA && c.derivadoA !== 'Derivado (reporte)' ? c.derivadoA : grUsuario())}"></label>
                <label data-solo="cierre">Resultado<select id="grResultado">${GR_RESULTADOS.map(t => `<option>${escHtml(t)}</option>`).join('')}</select></label>
                <label data-solo="derivacion gestion cierre reapertura nota">Quién registra<input type="text" id="grUsuario" value="${escHtml(grUsuario())}" placeholder="Tu nombre"></label>
                <label class="gr-nota" data-solo="derivacion gestion cierre reapertura nota">Observaciones<textarea id="grNota" rows="3" placeholder="Qué se hizo, qué se acordó con el cliente, próximos pasos…"></textarea></label>
                <datalist id="grPersonas">${personas.map(x => `<option value="${escHtml(x)}">`).join('')}</datalist>
                <div class="gr-form-pie"><span class="cruce-nota" id="grMsg"></span><button type="submit" class="btn-primary" id="grGuardar">Guardar</button></div>
            </form>
        </div></div>`;
    ov.hidden = false;
    document.body.classList.add('dm-abierto');
    document.getElementById('grCerrar').onclick = grCerrarCaso;
    if (grEsAdmin()) grAdminEventos(c, ov);
    const form = document.getElementById('grForm');
    const TXT = { derivacion: 'Guardar derivación', gestion: 'Guardar gestión', cierre: 'Cerrar caso', reapertura: 'Reabrir caso', nota: 'Guardar nota' };
    const elegir = acc => {
        form.dataset.acc = acc;
        ov.querySelectorAll('.gr-acc').forEach(b => b.classList.toggle('activo', b.dataset.acc === acc));
        form.querySelectorAll('[data-solo]').forEach(l => { l.hidden = !l.dataset.solo.split(' ').includes(acc); });
        document.getElementById('grGuardar').textContent = TXT[acc];
    };
    ov.querySelectorAll('.gr-acc').forEach(b => b.onclick = () => elegir(b.dataset.acc));
    // Arranca en el paso que sigue: sin derivar → derivar; derivado → gestión; cerrado → reabrir
    elegir(c.cerrado ? 'reapertura' : (c.derivadoA || c.ultGest) ? 'gestion' : 'derivacion');
    form.onsubmit = async e => {
        e.preventDefault();
        const acc = form.dataset.acc;
        const val = id => (document.getElementById(id).value || '').trim();
        const msg = document.getElementById('grMsg');
        const u = val('grUsuario');
        if (!u) { msg.textContent = 'Escribí tu nombre: queda registrado quién hizo cada acción.'; return; }
        if (acc === 'derivacion' && !val('grPara')) { msg.textContent = 'Indicá a quién se derivó.'; return; }
        if ((acc === 'cierre' || acc === 'nota' || acc === 'reapertura') && !val('grNota')) { msg.textContent = 'Escribí las observaciones.'; return; }
        grSetUsuario(u);
        const cuando = val('grCuando');
        const entrada = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), f: cuando ? new Date(cuando).toISOString() : new Date().toISOString(), u, a: acc, n: val('grNota') };
        if (acc === 'derivacion') entrada.para = val('grPara');
        if (acc === 'gestion') { entrada.tipo = val('grTipo'); entrada.quien = val('grQuien') || u; }
        if (acc === 'cierre') { entrada.resultado = val('grResultado'); entrada.quien = val('grQuien') || u; }
        document.getElementById('grGuardar').disabled = true;
        msg.textContent = 'Guardando…';
        grBitacora[c.clave] = grUnirEntradas(grBitacora[c.clave], [entrada]);
        grGuardarLocal();
        const ok = await grGuardarEnHoja([c.clave]);
        renderGestionReclamos();
        const nuevo = grUltimosCasos.find(x => x.clave === c.clave);
        if (nuevo) grAbrirCaso(nuevo); else grCerrarCaso();
        if (ok === false) document.getElementById('grMsg').textContent = 'Quedó guardado en este navegador, pero no en la hoja.';
    };
}
function grCerrarCaso() {
    const ov = document.getElementById('grOverlay');
    if (ov) ov.hidden = true;
    if (!document.querySelector('.dm-overlay:not([hidden])')) document.body.classList.remove('dm-abierto');
}

// ── Google Sheets: pestaña "Gestion Reclamos" (una fila por caso, con la bitácora en JSON) ──
const GR_CAMPOS = ['clave', 'area', 'marca', 'orden', 'bitacora'];
async function grGuardarEnHoja(claves, admin = false) {
    const cfg = sheetsConfig();
    if (!cfg) return null;
    try {
        const filas = claves.map(k => { const [area, marca, orden] = k.split('|'); return [k, area, marca, orden, JSON.stringify(grBitacora[k] || [])]; });
        const id = Math.random().toString(36).slice(2, 10);
        await sheetsPedirConEspera(cfg, null, { accion: 'iniciar', base: 'gestion_reclamos', id, campos: GR_CAMPOS });
        await sheetsPedir(cfg, null, { accion: 'agregar', base: 'gestion_reclamos', id, filas });
        await sheetsPedirConEspera(cfg, null, { accion: 'cerrar', base: 'gestion_reclamos', id, total: filas.length, ...(admin ? { adminClave: grAdminClave() } : {}) });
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
        // Las acciones de administración valen solo si están en la hoja (las valida el script con la clave de administrador)
        Object.keys(grBitacora).forEach(k => {
            const ids = new Set((enHoja[k] || []).map(x => x.id));
            grBitacora[k] = (grBitacora[k] || []).filter(e => !GR_ADMIN_TIPOS.includes(e.a) || ids.has(e.id));
        });
        const soloAca = Object.keys(grBitacora).filter(k => (grBitacora[k] || []).some(e => !(enHoja[k] || []).some(x => x.id === e.id)));
        Object.keys(enHoja).forEach(k => { grBitacora[k] = grUnirEntradas(grBitacora[k], enHoja[k]); });
        grGuardarLocal();
        if (soloAca.length) await grGuardarEnHoja(soloAca);
    } catch (e) { /* script anterior sin la pestaña de gestión: queda la bitácora local */ }
}

// Excel de la bandeja: una fila por caso con cada etapa y la bitácora completa
registrarFuenteExcel('grBandejaCard', () => {
    const casos = grCasos().filter(c => !c.anulado);
    const txt = e => `${grFechaHora(e)} · ${e.a === 'derivacion' ? 'Derivado a ' + (e.para || '') : e.a === 'gestion' ? (e.tipo || 'Gestión') + (e.quien ? ' (' + e.quien + ')' : '') : e.a === 'cierre' ? 'Cierre: ' + (e.resultado || '') : e.a === 'reapertura' ? 'Reabierto' : 'Nota'} · registró ${e.u || ''}${e.n ? ': ' + e.n : ''}`;
    return {
        nombre: `Gestion reclamos ${AREA_NOMBRES[areaActual]}`,
        hojas: [{ nombre: 'Casos', filas: [
            ['Plazo', 'Etapa', 'Carga del reclamo', 'Fecha encuesta', 'Vence (24 hs háb.)', 'Derivado a', 'Fecha derivación', 'Días háb. a derivación',
                'Última gestión', 'Gestión hecha por', 'Días háb. a 1ª gestión', 'Cierre', 'Resultado', 'Cerró', 'Días háb. a cierre', 'Observaciones de cierre',
                'Cliente', unidad().S, term().Orden, 'Marca', term().Taller, term().Asesor, 'Puntaje', 'Reincidente', 'Motivo', 'Comentario', 'Bitácora'],
            ...casos.map(c => [c.plazo, c.etapa, c.carga, c.encuesta, c.vence, c.derivadoA, c.ultDeriv ? grDia(c.ultDeriv) : '', c.dDeriv ?? '',
                c.ultGest ? grDia(c.ultGest) : '', c.ultGest ? (c.ultGest.quien || c.ultGest.u || '') : '', c.dGest ?? '',
                c.fCierre, c.cierre ? c.cierre.resultado || '' : '', c.cierre ? c.cierre.quien || c.cierre.u || '' : '', c.dCierre ?? '', c.cierre ? c.cierre.n || '' : '',
                c.r.cliente, areaActual === 'ventas' ? (c.r.interno || '') : c.r.orden, c.r.orden, c.marca, c.r.taller, c.r.asesor, c.puntaje,
                c.reincidente ? 'Sí (' + c.reincidente + ')' : '', c.motivos.join(', '), c.r.comentario, c.entradas.map(txt).join('\n')])
        ] }]
    };
});

// ── Alerta de primera instancia ──
// Desde que se carga el reclamo hasta que se registra la primera instancia (derivación, gestión o cierre), el tablero
// muestra un aviso fijo arriba (en las dos áreas y en todas las solapas), el número en la pestaña del navegador y,
// si se activan, avisos de escritorio cuando entra un reclamo nuevo. Fuera del tablero avisa el script por mail.
function grPendientesPrimera() {
    const out = [];
    ['postventa', 'ventas'].forEach(a => {
        const datos = a === areaActual ? surveyData : (AREAS[a] && AREAS[a].surveyData) || [];
        if (!datos.length) return;
        enArea(a, () => grCasos(true)).filter(c => c.sinPrimera).forEach(c => out.push(c));
    });
    return out;
}
function grAvisados() { try { return new Set(JSON.parse(localStorage.getItem('cxAvisados') || '[]')); } catch (e) { return new Set(); } }
function grGuardarAvisados(claves) { try { localStorage.setItem('cxAvisados', JSON.stringify(claves)); } catch (e) { /* sin almacenamiento */ } }
const GR_TITULO = document.title.replace(/^\(\d+\)\s*/, '');

function renderAlertaReclamos() {
    const caja = document.getElementById('grAlerta');
    if (!caja) return;
    const pend = grPendientesPrimera();
    document.title = pend.length ? `(${pend.length}) ${GR_TITULO}` : GR_TITULO;
    if (!pend.length) { caja.hidden = true; caja.innerHTML = ''; return; }
    const cuenta = (area, plazo) => pend.filter(c => (!area || c.area === area) && (!plazo || c.plazo === plazo)).length;
    const venc = cuenta(null, 'Vencido'), hoy = cuenta(null, 'Vence hoy'), atiempo = cuenta(null, 'A tiempo');
    const avisados = grAvisados();
    const nuevos = pend.filter(c => !avisados.has(c.clave));
    const nivel = venc ? 'gr-alerta-roja' : hoy ? 'gr-alerta-naranja' : 'gr-alerta-azul';
    const porArea = ['postventa', 'ventas'].filter(a => cuenta(a)).map(a => {
        const vw = pend.filter(c => c.area === a && String(c.marca).toUpperCase() === 'VOLKSWAGEN').length;
        return `<button type="button" class="gr-alerta-area" data-ir="${a}">${a === 'ventas' ? '🚗' : '🔧'} ${AREA_NOMBRES[a]}: <strong>${cuenta(a)}</strong>${vw ? ` <span>(VW ${vw})</span>` : ''}</button>`;
    }).join('');
    const permiso = typeof Notification !== 'undefined' ? Notification.permission : 'denied';
    caja.className = `gr-alerta ${nivel}${nuevos.length ? ' gr-alerta-nueva' : ''}`;
    caja.innerHTML = `<span class="gr-alerta-icono" aria-hidden="true">🔔</span>
        <div class="gr-alerta-txt"><strong>${pend.length} reclamo${pend.length === 1 ? '' : 's'} esperan la primera instancia</strong> (derivación o gestión)
            ${nuevos.length ? `<span class="gr-alerta-badge">${nuevos.length} nuevo${nuevos.length === 1 ? '' : 's'}</span>` : ''}
            <span class="gr-alerta-det">🔴 ${venc} vencidos · 🟠 ${hoy} vencen hoy · 🔵 ${atiempo} a tiempo · plazo: 24 hs hábiles desde la carga</span></div>
        <div class="gr-alerta-acc">${porArea}
            ${permiso === 'default' ? '<button type="button" class="btn-secondary gr-alerta-notif" id="grNotif">Avisarme en el escritorio</button>' : ''}</div>`;
    caja.hidden = false;
    caja.querySelectorAll('[data-ir]').forEach(b => b.onclick = () => grIrAPendientes(b.dataset.ir));
    const bn = document.getElementById('grNotif');
    if (bn) bn.onclick = async () => { try { await Notification.requestPermission(); } catch (e) { /* sin permiso */ } renderAlertaReclamos(); };
    // Aviso de escritorio por los reclamos que entraron desde la última vez
    if (nuevos.length && permiso === 'granted') {
        try {
            const n = new Notification(`🔔 ${nuevos.length} reclamo${nuevos.length === 1 ? '' : 's'} nuevo${nuevos.length === 1 ? '' : 's'} sin primera instancia`, {
                body: nuevos.slice(0, 4).map(c => `${c.marca} · ${c.r.cliente} · puntaje ${c.puntaje}`).join('\n') + (nuevos.length > 4 ? `\n… y ${nuevos.length - 4} más` : ''),
                tag: 'cx-reclamos'
            });
            n.onclick = () => { window.focus(); grIrAPendientes(nuevos[0].area); n.close(); };
        } catch (e) { /* el navegador no permite avisos acá */ }
    }
    if (nuevos.length) grGuardarAvisados(pend.map(c => c.clave));
}

// Lleva a la bandeja del área con los casos sin primera instancia
function grIrAPendientes(area) {
    if (area !== areaActual) elegirArea(area);
    grFiltro = { ...grFiltro, especial: 'primera', plazo: '', etapa: '', responsable: '', texto: '', marca: '', pagina: 1 };
    const tab = document.querySelector('.tab-btn[data-tab="13"]');
    if (tab) tab.click();
    setTimeout(() => document.getElementById('grBandejaCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
}
// Los plazos cambian con la hora (a tiempo → vence hoy → vencido): se revisa cada 5 minutos
setInterval(() => { if (document.visibilityState === 'visible') renderAlertaReclamos(); }, 5 * 60 * 1000);

// Configuración de las alertas por mail (las envía el script de la hoja; se guarda en la configuración compartida)
function grConfigAlertasHtml(marcas) {
    if (!sheetsConfig()) return `<h4 class="gr-sub">📧 Alertas por mail</h4><p class="cruce-nota">Conectá Google Sheets (☁️) para que la hoja avise por mail de los reclamos sin primera instancia, aunque nadie tenga el tablero abierto.</p>`;
    const cfg = (typeof sheetsConfigCompartida !== 'undefined' && sheetsConfigCompartida) || {};
    const al = cfg.alertas || {}, est = cfg.alertasEstado || {};
    const elegidas = (al.marcas || []).map(m => String(m).toUpperCase());
    const hora = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); };
    const estado = est.activas
        ? `✅ Activas · última revisión ${hora(est.ultima) || '—'} · ${est.pendientes ?? '—'} sin primera instancia${est.enviado ? ' · último mail ' + hora(est.enviado) : ''}${est.aviso ? ' · ⚠️ ' + escHtml(est.aviso) : ''}`
        : '⚪ Todavía no están activas: en Apps Script elegí la función <strong>activarAlertas</strong> y tocá ▶ Ejecutar (una sola vez, autoriza el envío de mails).';
    return `<h4 class="gr-sub">📧 Alertas por mail</h4>
        <p class="cruce-nota">La hoja revisa cada hora (y un minuto después de cada carga de encuestas) y manda un mail cuando entran reclamos sin primera instancia;
            además, un resumen diario a partir de las 9 con los vencidos y los que vencen hoy. ${estado}</p>
        <label class="gr-alertas-campo">Destinatarios (separados por coma)<input type="text" id="grAlertasEmails" value="${escHtml(al.emails || '')}" placeholder="nombre@empresa.com, otro@empresa.com"></label>
        <div class="gr-alertas-marca"><span>Marcas (ninguna marcada = todas):</span>${marcas.map(m => `<label><input type="checkbox" value="${escHtml(String(m).toUpperCase())}"${elegidas.includes(String(m).toUpperCase()) ? ' checked' : ''}> ${escHtml(m)}</label>`).join('')}</div>
        <button type="button" class="btn-secondary" id="grAlertasGuardar">Guardar alertas</button> <span class="cruce-nota" id="grAlertasMsg"></span>`;
}

// ═══════════════ Módulo oculto de administración ═══════════════
// Se abre con Ctrl+Alt+A o con #admin en la dirección; pide la clave de ADMINISTRADOR, que valida el script de la
// hoja (no está en el tablero). Permite corregir la fecha de carga, corregir la fecha de una acción, borrar una
// acción y anular o restaurar un caso. Nada se borra en silencio: cada corrección es una acción más de la bitácora
// (quién, cuándo y motivo) y el script rechaza las que lleguen sin la clave de administrador.
const GR_ADMIN_TIPOS = ['ajuste_carga', 'edicion', 'borrado', 'anulado', 'restaurado'];
function grAdminClave() { try { return sessionStorage.getItem('cxAdminClave') || ''; } catch (e) { return ''; } }
function grEsAdmin() { return !!grAdminClave(); }

function grAplicarAdmin(entradas) {
    const base = new Map(), auditoria = [];
    let anulado = false, carga = '';
    [...entradas].sort((a, b) => String(a.f).localeCompare(String(b.f))).forEach(e => {
        if (!GR_ADMIN_TIPOS.includes(e.a)) { base.set(e.id, { ...e }); return; }
        auditoria.push(e);
        if (e.a === 'edicion' && base.has(e.ref)) { const x = base.get(e.ref); x.fOriginal = x.fOriginal || x.f; x.f = e.nf; x.editada = true; }
        if (e.a === 'borrado') base.delete(e.ref);
        if (e.a === 'anulado') anulado = true;
        if (e.a === 'restaurado') anulado = false;
        if (e.a === 'ajuste_carga') carga = e.fecha || '';
    });
    const efectivas = [...base.values()].sort((a, b) => String(a.f).localeCompare(String(b.f)));
    return { efectivas, auditoria, anulado, carga };
}

async function grAdminEntrar() {
    if (grEsAdmin()) { grAdminBarra(); return; }
    const cfg = sheetsConfig();
    if (!cfg) { alert('El módulo de administración necesita la conexión con Google Sheets (☁️ Conectar).'); return; }
    let ov = document.getElementById('grAdminLogin');
    if (!ov) { ov = document.createElement('div'); ov.id = 'grAdminLogin'; ov.className = 'dm-overlay'; document.body.appendChild(ov); }
    ov.innerHTML = `<div class="chart-card dm gr-admin-login" role="dialog" aria-modal="true" aria-labelledby="grAdmTit">
        <div class="chart-title dm-head"><span id="grAdmTit">🛠️ Administración</span><button type="button" class="btn-secondary dm-cerrar" id="grAdmX">✕</button></div>
        <form id="grAdmForm"><label class="gr-alertas-campo">Clave de administrador<input type="password" id="grAdmClave" autocomplete="off" required></label>
        <div class="gr-form-pie"><span class="cruce-nota" id="grAdmMsg"></span><button type="submit" class="btn-primary">Entrar</button></div></form></div>`;
    ov.hidden = false;
    document.body.classList.add('dm-abierto');
    const cerrar = () => { ov.hidden = true; if (!document.querySelector('.dm-overlay:not([hidden])')) document.body.classList.remove('dm-abierto'); };
    document.getElementById('grAdmX').onclick = cerrar;
    document.getElementById('grAdmClave').focus();
    document.getElementById('grAdmForm').onsubmit = async e => {
        e.preventDefault();
        const clave = document.getElementById('grAdmClave').value;
        const msg = document.getElementById('grAdmMsg');
        msg.textContent = 'Verificando…';
        try {
            await sheetsPedir(cfg, null, { accion: 'admin', adminClave: clave });
            try { sessionStorage.setItem('cxAdminClave', clave); } catch (err) { /* sin almacenamiento */ }
            cerrar();
            grAdminBarra();
            if (document.getElementById('tab13')?.classList.contains('active')) renderGestionReclamos();
        } catch (err) {
            msg.textContent = /admin/.test(err.message) ? 'Clave de administrador incorrecta (o todavía no se configuró con configurarClaveAdmin()).' : err.message;
        }
    };
}
function grAdminSalir() {
    try { sessionStorage.removeItem('cxAdminClave'); } catch (e) { /* sin almacenamiento */ }
    grAdminBarra();
    if (grFiltro.especial === 'anulados') grFiltro.especial = '';
    if (document.getElementById('tab13')?.classList.contains('active')) renderGestionReclamos();
}
function grAdminBarra() {
    let b = document.getElementById('grAdminBarra');
    if (!grEsAdmin()) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement('div'); b.id = 'grAdminBarra'; b.className = 'gr-admin-barra'; document.body.appendChild(b); }
    b.innerHTML = '🛠️ Modo administrador <button type="button" id="grAdmSalir">Salir</button>';
    document.getElementById('grAdmSalir').onclick = grAdminSalir;
}
document.addEventListener('keydown', e => { if (e.ctrlKey && e.altKey && (e.key === 'a' || e.key === 'A')) { e.preventDefault(); grAdminEntrar(); } });
window.addEventListener('hashchange', () => { if (/admin/.test(location.hash)) { history.replaceState(null, '', location.pathname + location.search); grAdminEntrar(); } });
window.addEventListener('load', () => {
    grAdminBarra();
    if (/admin/.test(location.hash)) { history.replaceState(null, '', location.pathname + location.search); setTimeout(grAdminEntrar, 800); }
});

function grAdminHtml(c) {
    const aLocal = iso => { const d = new Date(iso); return isNaN(d) ? '' : new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
    const nombre = e => e.a === 'derivacion' ? 'Derivación' : e.a === 'gestion' ? (e.tipo || 'Gestión') : e.a === 'cierre' ? 'Cierre' : e.a === 'reapertura' ? 'Reapertura' : 'Nota';
    const auditTxt = e => e.a === 'ajuste_carga' ? `Fecha de carga corregida a ${grFechaCorta(e.fecha)}` : e.a === 'edicion' ? `Fecha de una acción corregida a ${e.nf && e.nf.length > 10 ? grFechaHora({ f: e.nf }) : grFechaCorta(e.nf)}`
        : e.a === 'borrado' ? 'Acción borrada' : e.a === 'anulado' ? 'Caso anulado' : 'Caso restaurado';
    return `<details class="gr-admin" open><summary>🛠️ Administración</summary>
        <div class="gr-admin-fila"><label>Fecha de carga del reclamo<input type="date" id="grAdmCarga" value="${c.carga}"></label>
            <span class="cruce-nota">${c.cargaCorregida ? 'Corregida (original ' + grFechaCorta(c.cargaOriginal) + ')' : 'Según el reporte'}</span>
            <button type="button" class="btn-secondary" id="grAdmCargaBtn">Corregir fecha de carga</button></div>
        <table class="cruce-table gr-admin-tabla"><thead><tr><th>Acción</th><th>Fecha y hora</th><th>Registró</th><th></th></tr></thead><tbody>
            ${c.entradas.map(e => `<tr data-ref="${escHtml(e.id)}"><td>${escHtml(nombre(e))}${e.origen === 'reporte' ? ' <span class="vb-pct">(reporte)</span>' : ''}${e.editada ? ' <span class="vb-pct">✏️ corregida</span>' : ''}</td>
                <td>${e.origen === 'reporte' || String(e.f).length <= 10 ? `<input type="date" class="gr-adm-f" value="${escHtml(String(e.f).slice(0, 10))}">` : `<input type="datetime-local" class="gr-adm-f" value="${aLocal(e.f)}">`}</td>
                <td>${escHtml(e.u || '')}</td>
                <td class="gr-admin-btns"><button type="button" class="btn-secondary gr-adm-guardar">Guardar fecha</button><button type="button" class="btn-secondary gr-adm-borrar">🗑️ Borrar</button></td></tr>`).join('') || '<tr><td colspan="4" class="no-data">Sin acciones.</td></tr>'}
        </tbody></table>
        <div class="gr-admin-fila">${c.anulado
            ? '<button type="button" class="btn-primary" id="grAdmRestaurar">♻️ Restaurar caso</button>'
            : '<button type="button" class="btn-secondary gr-admin-peligro" id="grAdmAnular">🚫 Anular caso</button><span class="cruce-nota">Sale de los indicadores, la bandeja y las alertas (por ejemplo, un reclamo cargado por error o duplicado). Se puede restaurar.</span>'}</div>
        <p class="cruce-nota" id="grAdmMsg2"></p>
        ${c.auditoria.length ? `<h4 class="gr-sub">Auditoría</h4><ol class="gr-bitacora gr-auditoria">${c.auditoria.map(e => `<li><span class="gr-bit-fecha">${grFechaHora(e)}</span>
            <span class="gr-bit-acc">${escHtml(auditTxt(e))}</span><span class="gr-bit-quien">por ${escHtml(e.u || '')}</span>${e.n ? `<span class="gr-bit-nota">Motivo: ${escHtml(e.n)}</span>` : ''}</li>`).join('')}</ol>` : ''}
    </details>`;
}

function grAdminEventos(c, ov) {
    const registrar = async (entrada) => {
        const motivo = (window.prompt('Motivo (queda en la auditoría del caso):') || '').trim();
        if (!motivo) return;
        let u = grUsuario();
        if (!u) { u = (window.prompt('Tu nombre:') || '').trim(); if (!u) return; grSetUsuario(u); }
        const e = { id: 'adm-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), f: new Date().toISOString(), u, n: motivo, ...entrada };
        const msg = document.getElementById('grAdmMsg2');
        if (msg) msg.textContent = 'Guardando…';
        const antes = grBitacora[c.clave] || [];
        grBitacora[c.clave] = grUnirEntradas(antes, [e]);
        const ok = await grGuardarEnHoja([c.clave], true);
        if (!ok) {   // la hoja no lo aceptó (p. ej. clave de administrador vencida): no queda guardado
            grBitacora[c.clave] = antes;
            if (msg) msg.textContent = 'No se guardó: la hoja rechazó la corrección. Volvé a entrar como administrador.';
            return;
        }
        grGuardarLocal();
        renderGestionReclamos();
        const nuevo = grUltimosCasos.find(x => x.clave === c.clave);
        if (nuevo) grAbrirCaso(nuevo); else grCerrarCaso();
    };
    ov.querySelector('#grAdmCargaBtn').onclick = () => {
        const v = ov.querySelector('#grAdmCarga').value;
        if (!v) return;
        registrar({ a: 'ajuste_carga', fecha: v });
    };
    ov.querySelectorAll('.gr-admin-tabla tr[data-ref]').forEach(tr => {
        const ref = tr.dataset.ref;
        tr.querySelector('.gr-adm-guardar').onclick = () => {
            const inp = tr.querySelector('.gr-adm-f');
            if (!inp.value) return;
            const nf = inp.type === 'date' ? inp.value : new Date(inp.value).toISOString();
            registrar({ a: 'edicion', ref, nf });
        };
        tr.querySelector('.gr-adm-borrar').onclick = () => registrar({ a: 'borrado', ref });
    });
    const an = ov.querySelector('#grAdmAnular'), re = ov.querySelector('#grAdmRestaurar');
    if (an) an.onclick = () => registrar({ a: 'anulado' });
    if (re) re.onclick = () => registrar({ a: 'restaurado' });
}
