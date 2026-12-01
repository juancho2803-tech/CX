/**
 * Tablero CX — almacenamiento en Google Sheets.
 *
 * Guarda las bases del tablero en esta hoja, una pestaña por base: Postventa (encuestas, detalle de tipologías
 * y pasos por taller) y Ventas (control de encuestas, motivos de reclamos y circuito 0km).
 * Se las devuelve al tablero cuando se abre. Funciona como historial compartido entre varias personas:
 * lo que llega se UNE con lo que ya está en la hoja (sin duplicar registros), así dos personas que guardan
 * a la vez no se pisan. También guarda la configuración compartida del tablero (p. ej. ejecutivo por marca).
 *
 * Módulo oculto de administración (corregir fechas, borrar acciones, anular casos): ejecutar una vez
 * configurarClaveAdmin() con una clave distinta de la general.
 *
 * Alertas por mail de reclamos sin primera instancia (opcional): cargar los destinatarios en el tablero
 * (Gestión de reclamos → ⚙️) y ejecutar UNA VEZ la función activarAlertas() para autorizar el envío de mails.
 *
 * Instalación (una sola vez): ver apps-script/LEEME.md
 *  1. Crear una hoja de cálculo en Google Drive → Extensiones → Apps Script → pegar este archivo.
 *  2. Ejecutar la función configurarClave() (cambiá antes la clave de ejemplo).
 *  3. Implementar → Nueva implementación → Aplicación web → Ejecutar como: Yo · Acceso: Cualquier usuario.
 *  4. Copiar la URL de la aplicación web y pegarla en el tablero (☁️ Google Sheets → Conectar) junto con la clave.
 *
 * Seguridad: el tablero está en un repositorio público y los datos tienen información de clientes.
 * Por eso cada pedido debe traer la clave, que se guarda en las propiedades del script (no en el código
 * ni en el repositorio). Sin la clave correcta, el script no devuelve ni escribe nada.
 */

const HOJAS = { encuestas: 'Encuestas', tipologias: 'Tipologias', pasos: 'Pasos',
  encuestas_ventas: 'Encuestas Ventas', tipologias_ventas: 'Tipologias Ventas', circuito_ventas: 'Circuito Ventas',
  gestion_reclamos: 'Gestion Reclamos' };
const HOJA_INFO = 'Info';
// Registro único de cada base (mismos criterios que el tablero). En tipologías la unidad es la orden:
// las filas nuevas de una orden reemplazan a todas las anteriores de esa orden.
const CLAVES = {
  encuestas: c => [c.marca, c.orden, c.dominio || c.chasis, c.fechaStr].join('|'),
  pasos: c => [c.marca, c.orden].join('|'),
  circuito: c => [c.chasis, c.operacion].join('|'),
  tipologias: c => c.orden || [c.cliente, c.fechaStr].join('|'),
  // Gestión de reclamos: una fila por caso con su bitácora (JSON); si el caso ya estaba, se unen las acciones
  gestion_reclamos: c => c.clave
};
const MAX_FILAS_POR_PEDIDO = 5000;

// Ejecutar una vez desde el editor (cambiar la clave antes). Para cambiarla, volver a ejecutar.
function configurarClave() {
  const clave = 'CAMBIAR-POR-UNA-CLAVE-LARGA';
  if (clave.indexOf('CAMBIAR') === 0) throw new Error('Escribí tu propia clave en configurarClave() antes de ejecutarla.');
  PropertiesService.getScriptProperties().setProperty('CLAVE', clave);
  Logger.log('Clave guardada.');
}

// Clave de ADMINISTRADOR (distinta de la general): habilita el módulo oculto del tablero para corregir fechas,
// borrar acciones y anular casos de la gestión de reclamos. Ejecutar una vez (cambiar la clave antes).
function configurarClaveAdmin() {
  const clave = 'CAMBIAR-POR-OTRA-CLAVE-DE-ADMINISTRADOR';
  if (clave.indexOf('CAMBIAR') === 0) throw new Error('Escribí tu propia clave de administrador en configurarClaveAdmin() antes de ejecutarla.');
  PropertiesService.getScriptProperties().setProperty('ADMIN_CLAVE', clave);
  Logger.log('Clave de administrador guardada.');
}
function adminValida_(clave) {
  const guardada = PropertiesService.getScriptProperties().getProperty('ADMIN_CLAVE');
  return !!guardada && clave === guardada;
}
// Acciones de administración en la bitácora (solo con la clave de administrador)
const ADMIN_TIPOS = ['ajuste_carga', 'edicion', 'borrado', 'anulado', 'restaurado'];
// Aplica las acciones de administración: devuelve las acciones vigentes (con fechas corregidas y sin las borradas),
// si el caso está anulado y la fecha de carga corregida
function aplicarAdmin_(ents) {
  const orden = ents.slice().sort((a, b) => String(a.f).localeCompare(String(b.f)));
  const base = {}; let anulado = false, carga = '';
  orden.forEach(e => {
    if (ADMIN_TIPOS.indexOf(e.a) < 0) { base[e.id] = Object.assign({}, e); return; }
    if (e.a === 'edicion' && base[e.ref]) base[e.ref].f = e.nf;
    if (e.a === 'borrado') delete base[e.ref];
    if (e.a === 'anulado') anulado = true;
    if (e.a === 'restaurado') anulado = false;
    if (e.a === 'ajuste_carga') carga = e.fecha || '';
  });
  return { efectivas: Object.keys(base).map(k => base[k]), anulado: anulado, carga: carga };
}

function respuesta_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function claveValida_(clave) {
  const guardada = PropertiesService.getScriptProperties().getProperty('CLAVE');
  return !!guardada && clave === guardada;
}

function hojaDe_(base) {
  const nombre = HOJAS[base];
  if (!nombre) throw new Error('Base desconocida: ' + base);
  return nombre;
}

// ── Lectura ──
// ?clave=…&accion=info                              → total de filas y última actualización de cada base
// ?clave=…&base=encuestas&desde=0&cantidad=5000     → { campos, filas, total }
function doGet(e) {
  const p = e.parameter || {};
  if (!claveValida_(p.clave)) return respuesta_({ ok: false, error: 'clave' });
  try {
    const libro = SpreadsheetApp.getActiveSpreadsheet();
    if (p.accion === 'config') {
      return respuesta_({ ok: true, config: JSON.parse(PropertiesService.getScriptProperties().getProperty('CONFIG') || '{}') });
    }
    if (p.accion === 'info') {
      const info = {};
      Object.keys(HOJAS).forEach(base => {
        const hoja = libro.getSheetByName(HOJAS[base]);
        info[base] = { total: hoja ? Math.max(0, hoja.getLastRow() - 1) : 0, actualizado: leerInfo_(libro, base) };
      });
      return respuesta_({ ok: true, bases: info });
    }
    const hoja = libro.getSheetByName(hojaDe_(p.base));
    if (!hoja || hoja.getLastRow() < 1) return respuesta_({ ok: true, campos: [], filas: [], total: 0 });
    const ultimaCol = hoja.getLastColumn();
    const total = hoja.getLastRow() - 1;
    const campos = hoja.getRange(1, 1, 1, ultimaCol).getDisplayValues()[0];
    const desde = Math.max(0, parseInt(p.desde, 10) || 0);
    const cantidad = Math.min(MAX_FILAS_POR_PEDIDO, Math.max(1, parseInt(p.cantidad, 10) || MAX_FILAS_POR_PEDIDO));
    const n = Math.max(0, Math.min(cantidad, total - desde));
    const filas = n ? hoja.getRange(2 + desde, 1, n, ultimaCol).getDisplayValues() : [];
    return respuesta_({ ok: true, campos: campos, filas: filas, total: total });
  } catch (err) {
    return respuesta_({ ok: false, error: String(err.message || err) });
  }
}

// ── Escritura ──
// Cada guardado reemplaza la base completa. Se escribe primero en una pestaña temporal y recién al
// final se reemplaza la original: si el guardado se corta a mitad, la base anterior queda intacta.
// Cuerpo (texto JSON): { clave, accion: 'iniciar' | 'agregar' | 'cerrar', base, campos?, filas?, total? }
function doPost(e) {
  let pedido;
  try { pedido = JSON.parse(e.postData.contents); } catch (err) { return respuesta_({ ok: false, error: 'json' }); }
  if (!claveValida_(pedido.clave)) return respuesta_({ ok: false, error: 'clave' });
  // Verificar la clave de administrador (módulo oculto del tablero)
  if (pedido.accion === 'admin') return respuesta_(adminValida_(pedido.adminClave) ? { ok: true } : { ok: false, error: 'admin' });
  // Configuración compartida (no necesita la hoja)
  if (pedido.accion === 'config') {
    const actual = JSON.parse(PropertiesService.getScriptProperties().getProperty('CONFIG') || '{}');
    const nueva = Object.assign(actual, pedido.config || {});
    PropertiesService.getScriptProperties().setProperty('CONFIG', JSON.stringify(nueva));
    return respuesta_({ ok: true, config: nueva });
  }
  // Cada guardado usa su propia hoja temporal (id), así dos personas pueden guardar a la vez
  const id = String(pedido.id || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 12);
  const libro = SpreadsheetApp.getActiveSpreadsheet();
  let nombre;
  try { nombre = hojaDe_(pedido.base); } catch (err) { return respuesta_({ ok: false, error: String(err.message || err) }); }
  const tmp = '_tmp_' + nombre + (id ? '_' + id : '');
  // Solo crear y cerrar (unir con la hoja) se hacen de a uno; agregar filas a la temporal propia no espera
  const lock = pedido.accion === 'agregar' ? null : LockService.getScriptLock();
  if (lock && !lock.tryLock(120000)) return respuesta_({ ok: false, error: 'ocupado' });
  try {

    if (pedido.accion === 'iniciar') {
      let hoja = libro.getSheetByName(tmp);
      if (hoja) libro.deleteSheet(hoja);
      hoja = libro.insertSheet(tmp);
      const campos = pedido.campos || [];
      hoja.getRange(1, 1, 1, campos.length).setNumberFormat('@').setValues([campos]).setFontWeight('bold');
      hoja.setFrozenRows(1);
      return respuesta_({ ok: true });
    }

    if (pedido.accion === 'agregar') {
      const hoja = libro.getSheetByName(tmp);
      if (!hoja) return respuesta_({ ok: false, error: 'Guardado no iniciado' });
      const filas = pedido.filas || [];
      if (filas.length) {
        const cols = hoja.getLastColumn();
        const datos = filas.map(f => { const r = f.slice(0, cols).map(v => v == null ? '' : String(v)); while (r.length < cols) r.push(''); return r; });
        // Texto plano: así Sheets no convierte órdenes, patentes, rangos ("0 - 6") ni fechas
        hoja.getRange(hoja.getLastRow() + 1, 1, datos.length, cols).setNumberFormat('@').setValues(datos);
      }
      return respuesta_({ ok: true });
    }

    if (pedido.accion === 'cerrar') {
      const hoja = libro.getSheetByName(tmp);
      if (!hoja) return respuesta_({ ok: false, error: 'Guardado no iniciado' });
      const escritas = hoja.getLastRow() - 1;
      if (pedido.total != null && escritas !== Number(pedido.total)) {
        libro.deleteSheet(hoja);
        return respuesta_({ ok: false, error: 'Faltaron filas: se esperaban ' + pedido.total + ' y llegaron ' + escritas + '. No se modificó la base guardada.' });
      }
      const vieja = libro.getSheetByName(nombre);
      // Gestión de reclamos: corregir fechas, borrar acciones o anular casos requiere la clave de administrador
      if (pedido.base === 'gestion_reclamos' && hayAdminNuevo_(hoja, vieja) && !adminValida_(pedido.adminClave)) {
        libro.deleteSheet(hoja);
        return respuesta_({ ok: false, error: 'Solo un administrador puede corregir fechas, borrar acciones o anular casos.' });
      }
      // Se suman a la temporal los registros de la hoja que no llegaron en este guardado (por ejemplo, los que
      // otra persona guardó mientras tanto). Si un registro está en los dos, queda el que llegó (el más nuevo).
      if (vieja && vieja.getLastRow() > 1) unirConGuardadas_(pedido.base, hoja, vieja);
      if (vieja) libro.deleteSheet(vieja);
      hoja.setName(nombre);
      const total = hoja.getLastRow() - 1;
      escribirInfo_(libro, pedido.base, total);
      // Encuestas nuevas: en un minuto se revisa si hay reclamos que esperan la primera instancia
      if (/^encuestas/.test(pedido.base)) programarRevisionTrasCarga_();
      return respuesta_({ ok: true, total: total, recibidas: escritas });
    }

    return respuesta_({ ok: false, error: 'Acción desconocida' });
  } catch (err) {
    return respuesta_({ ok: false, error: String(err.message || err) });
  } finally {
    if (lock) lock.releaseLock();
  }
}

// true si lo que llegó trae acciones de administración que la hoja todavía no tenía
function hayAdminNuevo_(hoja, vieja) {
  const leer = h => {
    if (!h || h.getLastRow() < 2) return [];
    const cab = h.getRange(1, 1, 1, h.getLastColumn()).getDisplayValues()[0], i = cab.indexOf('bitacora');
    if (i < 0) return [];
    const out = [];
    h.getRange(2, i + 1, h.getLastRow() - 1, 1).getDisplayValues().forEach(f => { try { JSON.parse(f[0] || '[]').forEach(e => out.push(e)); } catch (e) { /* celda dañada */ } });
    return out;
  };
  const previos = {};
  leer(vieja).forEach(e => { previos[e.id] = true; });
  return leer(hoja).some(e => ADMIN_TIPOS.indexOf(e.a) >= 0 && !previos[e.id]);
}

// Agrega a la hoja temporal (lo que llegó) las filas guardadas cuyo registro no llegó
function unirConGuardadas_(base, hoja, vieja) {
  const clave = CLAVES[base.replace('_ventas', '')];
  const campos = hoja.getRange(1, 1, 1, hoja.getLastColumn()).getDisplayValues()[0];
  const objeto = (cab, fila) => { const o = {}; cab.forEach((c, i) => { o[c] = fila[i]; }); return o; };
  const llegadas = hoja.getRange(2, 1, hoja.getLastRow() - 1, campos.length).getDisplayValues();
  const fila = {};
  llegadas.forEach((f, i) => { fila[clave(objeto(campos, f))] = i; });
  const cabVieja = vieja.getRange(1, 1, 1, vieja.getLastColumn()).getDisplayValues()[0];
  const guardadas = vieja.getRange(2, 1, vieja.getLastRow() - 1, cabVieja.length).getDisplayValues();
  const quedan = [];
  const iBit = campos.indexOf('bitacora');
  guardadas.forEach(f => {
    const o = objeto(cabVieja, f);
    const k = clave(o);
    if (!(k in fila)) { quedan.push(campos.map(c => o[c] == null ? '' : o[c])); return; }
    // Gestión de reclamos: el caso llegó de nuevo; se suman las acciones que ya estaban (por id) para no perder
    // lo que otra persona registró en el mismo caso
    if (iBit >= 0 && o.bitacora) {
      const celda = hoja.getRange(2 + fila[k], iBit + 1);
      let nuevas = [], previas = [];
      try { nuevas = JSON.parse(llegadas[fila[k]][iBit] || '[]'); } catch (e) { nuevas = []; }
      try { previas = JSON.parse(o.bitacora || '[]'); } catch (e) { previas = []; }
      const ids = {};
      nuevas.forEach(x => { ids[x.id] = true; });
      previas.forEach(x => { if (!ids[x.id]) nuevas.push(x); });
      nuevas.sort((a, b) => String(a.f).localeCompare(String(b.f)));
      celda.setValue(JSON.stringify(nuevas));
    }
  });
  for (let i = 0; i < quedan.length; i += 5000) {
    const lote = quedan.slice(i, i + 5000);
    hoja.getRange(hoja.getLastRow() + 1, 1, lote.length, campos.length).setNumberFormat('@').setValues(lote);
  }
}

// Pestaña Info: una fila por base con la cantidad de filas y la fecha del último guardado
function escribirInfo_(libro, base, total) {
  let hoja = libro.getSheetByName(HOJA_INFO);
  if (!hoja) {
    hoja = libro.insertSheet(HOJA_INFO, 0);
    hoja.getRange(1, 1, 1, 3).setValues([['base', 'filas', 'actualizado']]).setFontWeight('bold');
  }
  const datos = hoja.getRange(1, 1, Math.max(1, hoja.getLastRow()), 1).getValues().map(r => r[0]);
  let fila = datos.indexOf(base) + 1;
  if (!fila) fila = hoja.getLastRow() + 1;
  hoja.getRange(fila, 1, 1, 3).setValues([[base, total, new Date()]]);
  hoja.getRange(fila, 3).setNumberFormat('dd/mm/yyyy hh:mm');
}

function leerInfo_(libro, base) {
  const hoja = libro.getSheetByName(HOJA_INFO);
  if (!hoja || hoja.getLastRow() < 2) return '';
  const filas = hoja.getRange(2, 1, hoja.getLastRow() - 1, 3).getValues();
  const f = filas.find(r => r[0] === base);
  return f && f[2] instanceof Date ? f[2].toISOString() : '';
}


// ═══════════════ Alertas por mail: reclamos sin primera instancia ═══════════════
// Caso = encuesta COMPLETADA con puntaje distinto de 5. Base = carga del reclamo (fecha del último estado; si falta,
// la fecha de la encuesta). Plazo: 24 horas hábiles = hasta el final del día hábil siguiente (sin fines de semana
// ni feriados). Primera instancia = derivación, gestión o cierre registrado en la bitácora del tablero (o, en
// Ventas, una gestión o estado de resolución en el reporte de motivos).
// Avisa: 1) apenas se guardan encuestas nuevas y en la revisión de cada hora, si entraron reclamos nuevos sin
// primera instancia; 2) un resumen diario (primera revisión desde las 9 en día hábil) con vencidos y los que vencen hoy.

const ZONA = 'America/Argentina/Buenos_Aires';
const FERIADOS = ['2026-01-01', '2026-02-16', '2026-02-17', '2026-03-23', '2026-03-24', '2026-04-02', '2026-04-03', '2026-05-01',
  '2026-05-25', '2026-06-15', '2026-06-20', '2026-07-09', '2026-07-10', '2026-08-17', '2026-10-12', '2026-11-23',
  '2026-12-07', '2026-12-08', '2026-12-25'];
const TABLERO_URL = 'https://juancho2803-tech.github.io/CX/';

// Ejecutar una vez (autoriza el envío de mails y deja la revisión de cada hora programada)
function activarAlertas() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'revisarReclamosPendientes').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('revisarReclamosPendientes').timeBased().everyHours(1).create();
  guardarEstadoAlertas_({ activas: true });
  const r = revisarReclamosPendientes();
  Logger.log('Alertas activadas. Reclamos sin primera instancia: ' + r.pendientes + ' · mail enviado: ' + (r.enviado ? 'sí' : 'no'));
}
function desactivarAlertas() {
  ScriptApp.getProjectTriggers().filter(t => /revisarReclamosPendientes|alertaTrasCarga_/.test(t.getHandlerFunction())).forEach(t => ScriptApp.deleteTrigger(t));
  guardarEstadoAlertas_({ activas: false });
}

function programarRevisionTrasCarga_() {
  try {
    const cfg = JSON.parse(PropertiesService.getScriptProperties().getProperty('CONFIG') || '{}');
    if (!cfg.alertasEstado || !cfg.alertasEstado.activas) return;
    if (ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'alertaTrasCarga_')) return;
    ScriptApp.newTrigger('alertaTrasCarga_').timeBased().after(60 * 1000).create();
  } catch (e) { /* sin permiso para programar: queda la revisión de cada hora */ }
}
function alertaTrasCarga_() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'alertaTrasCarga_').forEach(t => ScriptApp.deleteTrigger(t));
  revisarReclamosPendientes();
}

function guardarEstadoAlertas_(cambios) {
  const props = PropertiesService.getScriptProperties();
  const cfg = JSON.parse(props.getProperty('CONFIG') || '{}');
  cfg.alertasEstado = Object.assign(cfg.alertasEstado || {}, cambios);
  props.setProperty('CONFIG', JSON.stringify(cfg));
}

const iso_ = d => Utilities.formatDate(d, ZONA, 'yyyy-MM-dd');
const fechaDe_ = s => { const p = s.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2], 12); };
function esHabil_(s) { const dw = fechaDe_(s).getDay(); return dw !== 0 && dw !== 6 && FERIADOS.indexOf(s) < 0; }
function sumarDia_(s) { const d = fechaDe_(s); d.setDate(d.getDate() + 1); return Utilities.formatDate(d, ZONA, 'yyyy-MM-dd'); }
function habilSiguiente_(s) { let d = sumarDia_(s); while (!esHabil_(d)) d = sumarDia_(d); return d; }
function vence_(s) { return habilSiguiente_(esHabil_(s) ? s : habilSiguiente_(s)); }

function leerHoja_(libro, nombre) {
  const h = libro.getSheetByName(nombre);
  if (!h || h.getLastRow() < 2) return [];
  const v = h.getRange(1, 1, h.getLastRow(), h.getLastColumn()).getDisplayValues();
  const cab = v[0];
  return v.slice(1).map(f => { const o = {}; cab.forEach((c, i) => { o[c] = f[i]; }); return o; });
}

function revisarReclamosPendientes() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(60000)) return { pendientes: 0, enviado: false };
  try {
    const props = PropertiesService.getScriptProperties();
    const cfg = JSON.parse(props.getProperty('CONFIG') || '{}');
    const alertas = cfg.alertas || {};
    const destinatarios = String(alertas.emails || '').split(/[,;\s]+/).filter(x => /@/.test(x));
    const marcas = (alertas.marcas || []).map(m => String(m).toUpperCase());
    const desde = cfg.gestionDesde || '2026-12-01';
    const hoy = iso_(new Date());
    const libro = SpreadsheetApp.getActiveSpreadsheet();

    // Bitácora: casos con primera instancia registrada
    const conInstancia = {}, anulados = {}, cargaAjustada = {};
    leerHoja_(libro, HOJAS.gestion_reclamos).forEach(f => {
      let ents = [];
      try { ents = JSON.parse(f.bitacora || '[]'); } catch (e) { ents = []; }
      const ad = aplicarAdmin_(ents);
      if (ad.anulado) anulados[f.clave] = true;
      if (ad.carga) cargaAjustada[f.clave] = ad.carga;
      if (ad.efectivas.some(e => /^(derivacion|gestion|cierre|contacto|intento|derivado|en_solucion|solucionado|cerrado)$/.test(e.a))) conInstancia[f.clave] = true;
    });
    // Ventas: gestiones del reporte de motivos, por operación
    const ventasGestionadas = {};
    leerHoja_(libro, HOJAS.tipologias_ventas).forEach(f => {
      if (/Fecha:\s*\d/.test(f.descResolucion || '') || String(f.estadoResolucion || '').trim()) ventasGestionadas[String(f.orden).replace(/^0+/, '')] = true;
    });

    const pendientes = [];
    [['postventa', HOJAS.encuestas], ['ventas', HOJAS.encuestas_ventas]].forEach(([area, hoja]) => {
      leerHoja_(libro, hoja).forEach(r => {
        if (String(r.estado || '').trim().toUpperCase() !== 'COMPLETADA' || r.csat === '' || r.csat === '5') return;
        if (marcas.length && marcas.indexOf(String(r.marca).toUpperCase()) < 0) return;
        const clave = [area, r.marca, r.orden, r.dominio || r.chasis, r.fechaStr].join('|');
        if (anulados[clave] || conInstancia[clave]) return;
        const carga = cargaAjustada[clave] || r.fechaCargaStr || r.fechaEncuestaStr;
        if (!carga || carga < desde) return;
        if (area === 'ventas' && ventasGestionadas[String(r.orden).replace(/^0+/, '')]) return;
        const vence = vence_(carga);
        pendientes.push({ clave, area, marca: r.marca, cliente: r.cliente, orden: r.orden, taller: r.taller, asesor: r.asesor,
          puntaje: r.csat, comentario: r.comentario, carga, vence, estado: hoy > vence ? 'Vencido' : hoy === vence ? 'Vence hoy' : 'A tiempo' });
      });
    });

    // Reclamos ya avisados (hoja oculta "Avisos")
    let avisos = libro.getSheetByName('Avisos');
    if (!avisos) { avisos = libro.insertSheet('Avisos'); avisos.hideSheet(); }
    const avisados = {};
    if (avisos.getLastRow() > 0) avisos.getRange(1, 1, avisos.getLastRow(), 1).getValues().forEach(f => { avisados[f[0]] = true; });
    const nuevos = pendientes.filter(p => !avisados[p.clave]);

    // Resumen diario: primera revisión desde las 9 en día hábil, si hay vencidos o que vencen hoy
    const hora = Number(Utilities.formatDate(new Date(), ZONA, 'H'));
    const urgentes = pendientes.filter(p => p.estado !== 'A tiempo');
    const tocaResumen = esHabil_(hoy) && hora >= 9 && (cfg.alertasEstado || {}).resumen !== hoy && urgentes.length > 0;

    let enviado = false;
    if (destinatarios.length && (nuevos.length || tocaResumen)) {
      const asunto = nuevos.length
        ? '🔔 ' + nuevos.length + ' reclamo' + (nuevos.length === 1 ? '' : 's') + ' nuevo' + (nuevos.length === 1 ? '' : 's') + ' sin primera instancia'
        : '⏰ Reclamos: ' + urgentes.filter(p => p.estado === 'Vencido').length + ' vencidos y ' + urgentes.filter(p => p.estado === 'Vence hoy').length + ' vencen hoy sin primera instancia';
      MailApp.sendEmail({ to: destinatarios.join(','), subject: asunto, htmlBody: mailAlerta_(nuevos, pendientes, hoy) });
      enviado = true;
    }
    // Se guardan como avisados los pendientes actuales (los que ya tienen instancia salen de la lista)
    avisos.clear();
    if (pendientes.length) avisos.getRange(1, 1, pendientes.length, 1).setValues(pendientes.map(p => [p.clave]));
    const estado = { ultima: new Date().toISOString(), pendientes: pendientes.length };
    if (enviado) estado.enviado = new Date().toISOString();
    if (enviado && tocaResumen) estado.resumen = hoy;
    if (!destinatarios.length) estado.aviso = 'Sin destinatarios: cargalos en el tablero (Gestión de reclamos → ⚙️).';
    else estado.aviso = '';
    guardarEstadoAlertas_(estado);
    return { pendientes: pendientes.length, enviado: enviado };
  } finally {
    lock.releaseLock();
  }
}

function mailAlerta_(nuevos, pendientes, hoy) {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const corta = s => s ? s.slice(8, 10) + '/' + s.slice(5, 7) : '';
  const color = { 'Vencido': '#c0392b', 'Vence hoy': '#d35400', 'A tiempo': '#1f4e79' };
  const orden = { 'Vencido': 0, 'Vence hoy': 1, 'A tiempo': 2 };
  const vw = p => String(p.marca).toUpperCase() === 'VOLKSWAGEN' ? 0 : 1;
  const tabla = (lista, titulo) => !lista.length ? '' : '<h3 style="font-family:Arial;color:#1f4e79;margin:18px 0 6px">' + titulo + '</h3>' +
    '<table cellpadding="6" style="border-collapse:collapse;font-family:Arial;font-size:13px"><tr style="background:#1f4e79;color:#fff">' +
    '<th align="left">Plazo</th><th>Carga</th><th>Vence</th><th align="left">Área</th><th align="left">Marca</th><th align="left">Cliente</th><th align="left">Orden / operación</th>' +
    '<th align="left">Taller / sucursal</th><th>Puntaje</th><th align="left">Comentario</th></tr>' +
    lista.slice().sort((a, b) => orden[a.estado] - orden[b.estado] || vw(a) - vw(b) || a.carga.localeCompare(b.carga)).slice(0, 60).map((p, i) =>
      '<tr style="background:' + (i % 2 ? '#fff' : '#eef4fb') + '"><td style="color:' + color[p.estado] + ';font-weight:bold">' + p.estado + '</td>' +
      '<td>' + corta(p.carga) + '</td><td>' + corta(p.vence) + '</td><td>' + (p.area === 'ventas' ? 'Ventas' : 'Postventa') + '</td><td>' + esc(p.marca) + '</td>' +
      '<td>' + esc(p.cliente) + '</td><td>' + esc(p.orden) + '</td><td>' + esc(p.taller) + '</td><td align="center">' + esc(p.puntaje) + '</td>' +
      '<td>' + esc(String(p.comentario || '').slice(0, 120)) + '</td></tr>').join('') +
    (lista.length > 60 ? '<tr><td colspan="10">… y ' + (lista.length - 60) + ' más en el tablero.</td></tr>' : '') + '</table>';
  const n = k => pendientes.filter(p => p.estado === k).length;
  return '<div style="font-family:Arial;font-size:14px;color:#1b1b1b">' +
    '<p><strong>Reclamos que esperan la primera instancia (derivación o gestión).</strong> Plazo: 24 horas hábiles desde la carga del reclamo.</p>' +
    '<p>🔴 ' + n('Vencido') + ' vencidos · 🟠 ' + n('Vence hoy') + ' vencen hoy · 🔵 ' + n('A tiempo') + ' a tiempo</p>' +
    tabla(nuevos, 'Nuevos') + tabla(pendientes.filter(p => p.estado !== 'A tiempo' && nuevos.indexOf(p) < 0), 'Vencidos y que vencen hoy') +
    '<p style="margin-top:18px"><a href="' + TABLERO_URL + '" style="background:#1f4e79;color:#fff;padding:8px 14px;border-radius:6px;text-decoration:none">Abrir el tablero</a> → solapa Gestión de reclamos.</p>' +
    '<p style="color:#777;font-size:12px">Aviso automático del Tablero CX (' + hoy + '). Para cambiar los destinatarios: Gestión de reclamos → ⚙️ en el tablero.</p></div>';
}
