// Turnos y Normativa Policial 1.0 — aplicación Android.
'use strict';
const $ = s => document.querySelector(s), main = $('#main');
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } },
  set(k, v) { localStorage.setItem(k, JSON.stringify(v)); }
};

let ESTATAL = window.ESTATAL || [], CODIFICADO = window.CODIFICADO || [], ARTICULOS = window.ARTICULOS || [];
const ORDENANZAS = window.ORDENANZAS || [], ARTICULOS_ORD = window.ARTICULOS_ORDENANZAS || [];
let artCount = {}, ordArtCount = {};
function recalcularArtCount() {
  artCount = {};
  ARTICULOS.forEach(x => { if (x.normaId) artCount[x.normaId] = (artCount[x.normaId] || 0) + 1; });
  ordArtCount = {};
  ARTICULOS_ORD.forEach(x => { if (x.ordenanzaId) ordArtCount[x.ordenanzaId] = (ordArtCount[x.ordenanzaId] || 0) + 1; });
}
recalcularArtCount();

/* ---------- Actualización de la normativa en segundo plano ----------
   Solo se descarga el paquete si la normativa remota es DISTINTA de la ya
   instalada: versión mayor, o misma versión con otro hash SHA-256. Si es
   la misma (misma versión y mismo hash), no se descarga ni se aplica nada:
   la única conexión es el manifiesto de ~150 bytes, como máximo 1 vez al
   día al abrir la app (WiFi o datos móviles, sin bloquear la interfaz).
   El paquete (~116 KB comprimido) contiene solo normativa: nunca toca
   calendario, turnos, notas, favoritas ni personalización. Sin internet
   o si algo falla, se sigue con la normativa guardada o la embebida. */
// ÚNICO punto a configurar para activarla: URL pública HTTPS del manifiesto,
// p. ej. 'https://<usuario>.github.io/<repo>/manifiesto.json'.
// Mientras esté vacía no se hace ninguna conexión automática.
const URL_MANIFIESTO_NORMATIVA = 'https://davidzuil.github.io/turnos-normativa-policial/manifiesto.json';
// Normativa embebida en esta versión (generar-paquete-normativa.py la genera
// desde www/data.js; su hash permite detectar si la remota es la misma).
const NORMATIVA_EMBEBIDA = {
  version: 2, fecha: '2026-12-24',
  sha256: '7ce6f1bb6a3bada6083a13ec9820c6854a8fcd939d313e03248cbe15406defee'
};
let normativaActual = Object.assign({ origen: 'embebida' }, NORMATIVA_EMBEBIDA);
let comprobandoNormativa = false;

const fmtFechaIso = iso => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || '');
};
function mostrarAviso(texto) {
  const t = $('#toast'); if (!t) return;
  t.textContent = texto; t.classList.add('on');
  clearTimeout(mostrarAviso._h);
  mostrarAviso._h = setTimeout(() => t.classList.remove('on'), 4200);
}
function validarPaqueteNormativa(p) {
  return !!p && Number.isInteger(p.version) && p.version > 0 &&
    Array.isArray(p.codificado) && p.codificado.length >= 100 &&
    Array.isArray(p.estatal) && p.estatal.length >= 10 &&
    Array.isArray(p.articulos) && p.articulos.length >= 10 &&
    p.codificado.every(x => x && typeof x === 'object') &&
    p.estatal.every(x => x && typeof x === 'object') &&
    p.articulos.every(x => x && typeof x === 'object');
}
function aplicarNormativa(paquete, meta) {
  CODIFICADO = paquete.codificado;
  ESTATAL = paquete.estatal;
  ARTICULOS = paquete.articulos;
  recalcularArtCount();
  normativaActual = {
    version: paquete.version,
    fecha: paquete.fecha || meta.fecha || '',
    sha256: meta.sha256 || '',
    origen: meta.origen || 'descargada'
  };
}
function refrescarTrasNormativa() {
  const y = window.scrollY || 0;
  render();
  window.scrollTo(0, y);
  actualizarInfoNormativa();
}
async function sha256Hex(buffer) {
  const hash = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(hash))
    .map(b => b.toString(16).padStart(2, '0')).join('');
}
async function descomprimirGzip(buffer) {
  if (typeof DecompressionStream === 'undefined') throw new Error('sin-descompresor');
  const stream = new Blob([buffer]).stream()
    .pipeThrough(new DecompressionStream('gzip'));
  return await new Response(stream).text();
}
function bufferABase64(buffer) {
  const bytes = new Uint8Array(buffer); let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function base64ABuffer(b64) {
  const s = atob(b64), bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return bytes.buffer;
}
async function fetchConTimeout(url, ms) {
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const h = ctl ? setTimeout(() => ctl.abort(), ms || 12000) : null;
  try {
    return await fetch(url, { cache: 'no-store', signal: ctl ? ctl.signal : undefined });
  } finally { if (h) clearTimeout(h); }
}
/* Al abrir: si hay una normativa descargada más nueva que la embebida (o de
   la misma versión pero con otro hash), se aplica desde el móvil, sin red. */
async function cargarNormativaGuardada() {
  const g = store.get('normativaDescargada', null);
  if (!g || !g.paqueteB64 || !Number.isInteger(g.version)) return;
  const esDistinta = g.version > NORMATIVA_EMBEBIDA.version ||
    (g.version === NORMATIVA_EMBEBIDA.version && g.sha256 &&
     g.sha256 !== NORMATIVA_EMBEBIDA.sha256);
  if (!esDistinta) return;
  try {
    const buffer = base64ABuffer(g.paqueteB64);
    if (g.sha256 && await sha256Hex(buffer) !== g.sha256) return;
    const paquete = JSON.parse(await descomprimirGzip(buffer));
    if (!validarPaqueteNormativa(paquete) || paquete.version !== g.version) return;
    aplicarNormativa(paquete, { sha256: g.sha256, fecha: g.fecha, origen: 'descargada' });
    refrescarTrasNormativa();
  } catch (e) { /* guardada ilegible: se sigue con la embebida */ }
}
/* Comprueba el manifiesto y solo descarga si la normativa remota difiere
   de la instalada (versión mayor, o misma versión con hash distinto).
   Devuelve {estado}: 'sin-activar' | 'reciente' | 'sin-novedades' |
   'actualizada' | 'error'. Nunca bloquea la interfaz. */
async function comprobarActualizacionNormativa(manual) {
  if (!URL_MANIFIESTO_NORMATIVA) return { estado: 'sin-activar' };
  if (comprobandoNormativa) return { estado: 'en-curso' };
  const meta = store.get('normativaMeta', {}) || {};
  if (!manual && meta.ultimaComprobacion &&
      Date.now() - Date.parse(meta.ultimaComprobacion) < 24 * 3600 * 1000)
    return { estado: 'reciente' };
  comprobandoNormativa = true;
  try {
    const r = await fetchConTimeout(URL_MANIFIESTO_NORMATIVA);
    if (!r.ok) throw new Error('manifiesto-http-' + r.status);
    const manifiesto = await r.json();
    if (!manifiesto || !Number.isInteger(manifiesto.version) ||
        typeof manifiesto.url !== 'string' ||
        !/^[0-9a-f]{64}$/i.test(manifiesto.sha256 || ''))
      throw new Error('manifiesto-invalido');
    store.set('normativaMeta', { ultimaComprobacion: new Date().toISOString() });
    actualizarInfoNormativa();
    const remota = manifiesto.version, instalada = normativaActual.version;
    const mismoHash = !!normativaActual.sha256 &&
      manifiesto.sha256.toLowerCase() === normativaActual.sha256.toLowerCase();
    // Misma normativa que la ya instalada: no descargar ni aplicar nada.
    if (remota < instalada || (remota === instalada && mismoHash) ||
        (remota > instalada && mismoHash))
      return { estado: 'sin-novedades', version: instalada };
    const urlPaquete = new URL(manifiesto.url, URL_MANIFIESTO_NORMATIVA).href;
    if (!/^https:/i.test(urlPaquete)) throw new Error('url-no-https');
    const rp = await fetchConTimeout(urlPaquete, 30000);
    if (!rp.ok) throw new Error('paquete-http-' + rp.status);
    const buffer = await rp.arrayBuffer();
    if (manifiesto.tamano && buffer.byteLength !== manifiesto.tamano)
      throw new Error('tamano-no-coincide');
    if (await sha256Hex(buffer) !== manifiesto.sha256.toLowerCase())
      throw new Error('hash-no-coincide');
    const paquete = JSON.parse(await descomprimirGzip(buffer));
    if (!validarPaqueteNormativa(paquete) || paquete.version !== remota)
      throw new Error('paquete-invalido');
    try {
      store.set('normativaDescargada', {
        version: remota, fecha: paquete.fecha || manifiesto.fecha || '',
        sha256: manifiesto.sha256.toLowerCase(),
        paqueteB64: bufferABase64(buffer)
      });
    } catch (e) { /* sin espacio local: se aplica ahora, no persiste */ }
    aplicarNormativa(paquete, {
      sha256: manifiesto.sha256.toLowerCase(),
      fecha: manifiesto.fecha, origen: 'descargada'
    });
    refrescarTrasNormativa();
    mostrarAviso(`Normativa actualizada a la versión ${remota}` +
      (normativaActual.fecha ? ` (${fmtFechaIso(normativaActual.fecha)})` : ''));
    return { estado: 'actualizada', version: remota };
  } catch (e) {
    return { estado: 'error', error: String(e && e.message || e) };
  } finally {
    comprobandoNormativa = false;
  }
}
function textoInfoNormativa() {
  const meta = store.get('normativaMeta', {}) || {};
  let t = `Normativa instalada: versión ${normativaActual.version}` +
    (normativaActual.fecha ? ` (${fmtFechaIso(normativaActual.fecha)})` : '') +
    ` · ${ESTATAL.length} normas, ${ARTICULOS.length} artículos, ` +
    `${CODIFICADO.length} infracciones.`;
  if (!URL_MANIFIESTO_NORMATIVA)
    t += ' La actualización automática aún no está activada en esta versión.';
  else if (meta.ultimaComprobacion)
    t += ` Última comprobación: ${fmtFechaIso(meta.ultimaComprobacion)}.`;
  else
    t += ' Todavía no se ha comprobado si hay novedades.';
  t += ' Solo se descarga normativa nueva si cambia respecto a la instalada' +
    ' (unos 116 KB, con WiFi o datos); tu calendario no se toca.';
  return t;
}
function actualizarInfoNormativa() {
  const el = $('#normInfo'); if (el) el.textContent = textoInfoNormativa();
}
// Gancho de prueba/verificación (sin datos personales).
window.__actualizacionNormativa = {
  comprobar: comprobarActualizacionNormativa,
  cargarGuardada: cargarNormativaGuardada,
  estado: () => ({
    version: normativaActual.version, fecha: normativaActual.fecha,
    sha256: normativaActual.sha256, origen: normativaActual.origen,
    normas: ESTATAL.length, articulos: ARTICULOS.length,
    infracciones: CODIFICADO.length
  })
};

/* ---------- Tipos de turno y días (calendario vacío en instalación nueva) ---------- */
const TIPOS_DEF = [
  { id: 'manana', nombre: 'Mañana', sigla: 'M', color: '#e67e22', horas: 8, horasAuto: true, inicio: '07:00', fin: '15:00', servicio: true },
  { id: 'tarde', nombre: 'Tarde', sigla: 'T', color: '#2980b9', horas: 8, horasAuto: true, inicio: '15:00', fin: '23:00', servicio: true },
  { id: 'noche', nombre: 'Noche', sigla: 'N', color: '#2c3e70', horas: 8, horasAuto: true, inicio: '23:00', fin: '07:00', servicio: true },
  { id: 'refuerzo', nombre: 'Refuerzo', sigla: 'R', color: '#c2185b', horas: 0, inicio: '', fin: '', servicio: true, refuerzo: true },
  { id: 'libre', nombre: 'Libre', sigla: 'L', color: '#27ae60', horas: 0, inicio: '', fin: '', servicio: false },
  { id: 'vacaciones', nombre: 'Vacaciones', sigla: 'V', color: '#16a085', horas: 0, inicio: '', fin: '', servicio: false },
  { id: 'asunto', nombre: 'Asuntos propios', sigla: 'AP', color: '#8e44ad', horas: 0, inicio: '', fin: '', servicio: false },
  { id: 'baja', nombre: 'Baja', sigla: 'B', color: '#c0392b', horas: 0, inicio: '', fin: '', servicio: false }
];
const colorOk = c => /^#[0-9a-f]{6}$/i.test(c || '') ? c : '#1565c0';
function minutosHora(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim()); if (!m) return null;
  const h = +m[1], mi = +m[2]; return h < 24 && mi < 60 ? h * 60 + mi : null;
}
function calcHoras(inicio, fin) { // {horas,cruza} | {iguales:true} | null si falta alguna hora
  const a = minutosHora(inicio), b = minutosHora(fin);
  if (a == null || b == null) return null;
  if (a === b) return { iguales: true };
  let d = b - a; const cruza = d < 0; if (cruza) d += 1440;
  return { horas: Math.round(d / 60 * 100) / 100, cruza };
}
function normalizarTipo(t) {
  t = t || {};
  const inicio = /^\d{2}:\d{2}$/.test(t.inicio || '') ? t.inicio : '';
  const fin = /^\d{2}:\d{2}$/.test(t.fin || '') ? t.fin : '';
  const c = calcHoras(inicio, fin), auto = (c && !c.iguales) ? c.horas : null;
  let horas = Math.max(0, parseFloat(t.horas) || 0);
  const horasAuto = auto !== null &&
    (typeof t.horasAuto === 'boolean' ? t.horasAuto : Math.abs(horas - auto) < 0.005);
  if (horasAuto) horas = auto;
  return {
    id: String(t.id || ('t' + Date.now())),
    nombre: String(t.nombre || 'Turno'),
    sigla: String(t.sigla || '?').toUpperCase().slice(0, 4),
    color: colorOk(t.color), horas, horasAuto, inicio, fin,
    servicio: t.servicio !== undefined ? !!t.servicio : horas > 0,
    refuerzo: !!t.refuerzo || t.id === 'refuerzo'
  };
}
let tipos = store.get('tipos', null);
if (!Array.isArray(tipos) || !tipos.length) tipos = TIPOS_DEF.map(normalizarTipo);
else {
  tipos = tipos.map(normalizarTipo);
  // El tipo de asunto por defecto va en plural.
  // (mismo id/sigla/color/horas; los días asignados no se tocan). Si el
  // usuario le puso otro nombre, se respeta.
  const asunto = tipos.find(t => t.id === 'asunto' && t.nombre === 'Asunto propio');
  if (asunto) { asunto.nombre = 'Asuntos propios'; try { store.set('tipos', tipos); } catch (e) {} }
  if (!tipos.some(t => t.id === 'refuerzo')) {
    const i = tipos.findIndex(t => t.id === 'libre');
    tipos.splice(i < 0 ? tipos.length : i, 0, normalizarTipo(TIPOS_DEF.find(t => t.id === 'refuerzo')));
  }
}
let dias = store.get('dias', {});
if (!dias || typeof dias !== 'object' || Array.isArray(dias)) dias = {};
/* Limpieza única del calendario al abrir esta versión: borra los días,
   notas y horas de refuerzo añadidos hasta ahora y deja el calendario
   limpio. Se marca como hecha para no repetirla en aperturas futuras:
   lo que el usuario añada después se conserva. No toca tipos/ajustes,
   favoritas ni personalización. */
function limpiezaUnicaCalendario() {
  try {
    if (store.get('calendarioLimpioV28', false)) return false;
    dias = {};
    store.set('dias', dias);
    store.set('calendarioLimpioV28', true);
    return true;
  } catch (e) { return false; }
}
limpiezaUnicaCalendario();
let favoritas = new Set(store.get('favoritas', []));
let favoritasArticulos = new Set(store.get('favoritasArticulos', []));
let favoritasNormas = new Set(store.get('favoritasNormas', []));
let favoritasOrdenanzas = new Set(store.get('favoritasOrdenanzas', []));
let favoritasArticulosOrd = new Set(store.get('favoritasArticulosOrd', []));
let tab = 'cal', calView = 'calendario', calAnim = '', suppressClickUntil = 0;
let showPattern = false, pattern = [], patternFrom = '', patternDays = 90, patternNotice = '';
let showBrush = false, brush; // undefined = sin pincel; null = Borrar; id = tipo
let estView = 'normas', artNormaFilter = '';
let ordView = 'ordenanzas', ordArtFilter = '';
const hoy = new Date(); let curY = hoy.getFullYear(), curM = hoy.getMonth();

const tipoPorId = id => tipos.find(t => t.id === id) || null;
const dayData = iso => dias[iso] || {};
const esRefuerzo = t => !!t && (!!t.refuerzo || norm(t.nombre).includes('refuerzo'));
function horasTipo(t) {
  if (!t) return 0;
  const c = calcHoras(t.inicio, t.fin);
  if (t.horasAuto && c && !c.iguales) return c.horas;
  return +t.horas || 0;
}
function horasDia(reg, t) {
  if (reg && esRefuerzo(t)) {
    const c = calcHoras(reg.inicioRefuerzo, reg.finRefuerzo);
    if (reg.horasRefuerzoAuto && c && !c.iguales) return c.horas;
    const h = reg.horasRefuerzo != null ? parseFloat(String(reg.horasRefuerzo).replace(',', '.')) : NaN;
    if (isFinite(h) && h >= 0) return h;
  }
  return horasTipo(t);
}
function modoHoras(inicio, fin, horas, autoFlag) {
  const c = calcHoras(inicio, fin);
  if (!c || c.iguales) return (inicio || fin) ? 'manual' : '';
  if (autoFlag != null) return autoFlag ? 'auto' : 'manual';
  const h = horas != null && horas !== '' ? parseFloat(String(horas).replace(',', '.')) : NaN;
  return isFinite(h) && Math.abs(h - c.horas) < 0.005 ? 'auto' : 'manual';
}
const fmtH = h => String(Math.round(h * 100) / 100).replace('.', ',');
const isoOf = (y, m, d) => y + '-' + String(m + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0');
const guardarTipos = () => store.set('tipos', tipos);
const guardarDias = () => store.set('dias', dias);
function textOn(hex) {
  const n = parseInt(colorOk(hex).slice(1), 16);
  return (0.299 * (n >> 16 & 255) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255)) > 165 ? '#152a44' : '#fff';
}
function tint(hex) {
  const n = parseInt(colorOk(hex).slice(1), 16);
  return `background:rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},.17)`;
}

function pintarTabs() {
  const nav = $('#tabs'); if (!nav) return;
  nav.innerHTML = '<button data-tab="cal">Calendario</button>' +
    '<button data-tab="ord">Ordenanzas</button>' +
    '<button data-tab="est">Estatal</button><button data-tab="tra">Tráfico</button>';
  nav.querySelectorAll('button').forEach(b => {
    b.classList.toggle('on', b.dataset.tab === tab);
    b.onclick = () => { tab = b.dataset.tab; render(); };
  });
}
function render() {
  pintarTabs();
  if (tab === 'cal') renderCal();
  else if (tab === 'ord') renderOrdenanzas();
  else if (tab === 'est') renderEstatal();
  else renderTrafico();
  window.scrollTo(0, 0);
}

/* ---------- Calendario + Resumen + Turnos ---------- */
function renderCal() {
  let h = `<div class="subtabs">
    <button id="sv-cal" class="${calView === 'calendario' ? 'on' : ''}">Calendario</button>
    <button id="sv-res" class="${calView === 'resumen' ? 'on' : ''}">Resumen</button>
    <button id="sv-tur" class="${calView === 'turnos' ? 'on' : ''}">Turnos</button></div>`;
  h += calView === 'calendario' ? calHtml() : calView === 'resumen' ? resumenHtml() : turnosHtml();
  main.innerHTML = h; calAnim = '';
  $('#sv-cal').onclick = () => { calView = 'calendario'; renderCal(); };
  $('#sv-res').onclick = () => { calView = 'resumen'; renderCal(); };
  $('#sv-tur').onclick = () => { calView = 'turnos'; renderCal(); };
  if (calView === 'turnos') {
    $('#addType').onclick = () => editType(null);
    main.querySelectorAll('[data-edit-type]').forEach(b => b.onclick = () => editType(b.dataset.editType));
    main.querySelectorAll('[data-del-type]').forEach(b => b.onclick = () => deleteType(b.dataset.delType));
  }
  if (calView === 'calendario') {
    const goMonth = dir => {
      curM += dir; if (curM < 0) { curM = 11; curY--; } if (curM > 11) { curM = 0; curY++; }
      calAnim = dir > 0 ? 'slide-l' : 'slide-r'; renderCal();
    };
    $('#prev').onclick = () => goMonth(-1);
    $('#next').onclick = () => goMonth(1);
    bindPattern(); bindBrush();
    main.querySelectorAll('.cell[data-iso]').forEach(c => c.onclick = () => {
      if (Date.now() < suppressClickUntil) return;
      if (brush !== undefined) pintarDia(c.dataset.iso); else editDay(c.dataset.iso);
    });
    const grid = main.querySelector('.grid'); let tx = null, ty = null;
    if (grid) {
      grid.addEventListener('touchstart', e => { const t = e.changedTouches[0]; tx = t.clientX; ty = t.clientY; }, { passive: true });
      grid.addEventListener('touchend', e => {
        if (tx == null) return; const t = e.changedTouches[0];
        const dx = t.clientX - tx, dy = t.clientY - ty; tx = ty = null;
        if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
          suppressClickUntil = Date.now() + 400;
          goMonth(dx < 0 ? 1 : -1);
        }
      }, { passive: true });
    }
  } else {
    main.querySelectorAll('tr.mes').forEach(tr => tr.onclick = () => { curY = +tr.dataset.y; curM = +tr.dataset.m; calView = 'calendario'; renderCal(); });
    const yb = $('#resYear'); if (yb) yb.onchange = () => { curY = +yb.value; renderCal(); };
  }
}
function calHtml() {
  const first = new Date(curY, curM, 1), startDow = (first.getDay() + 6) % 7;
  const dim = new Date(curY, curM + 1, 0).getDate(), prevDim = new Date(curY, curM, 0).getDate();
  const todayIso = isoOf(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
  let h = `<div class="monthbar"><button id="prev">‹</button><b>${MESES[curM]} ${curY}</b><button id="next">›</button></div><div class="grid ${calAnim}">`;
  ['L', 'M', 'X', 'J', 'V', 'S', 'D'].forEach((d, i) => h += `<div class="dow${i >= 5 ? ' we' : ''}">${d}</div>`);
  for (let i = 0; i < 42; i++) {
    let d = i - startDow + 1, y = curY, m = curM, out = false;
    if (d < 1) { d = prevDim + d; m--; out = true; } else if (d > dim) { d = d - dim; m++; out = true; }
    if (m < 0) { m = 11; y--; } if (m > 11) { m = 0; y++; }
    const iso = isoOf(y, m, d), reg = dayData(iso), t = reg.tipo ? tipoPorId(reg.tipo) : null;
    h += `<div class="cell${out ? ' out' : ''}${iso === todayIso ? ' today' : ''}" data-iso="${iso}"${t ? ` style="${tint(t.color)};--tc:${colorOk(t.color)}"` : ''}>
      <span class="top"><span class="n">${d}</span>${t ? `<span class="sig" style="background:${colorOk(t.color)};color:${textOn(t.color)}">${esc(t.sigla || '')}</span>` : ''}</span>
      ${t ? `<span class="tn">${esc(t.nombre)}</span>` : ''}
      ${esRefuerzo(t) && reg.horasRefuerzo != null ? `<span class="hrs">${fmtH(horasDia(reg, t))} h</span>` : ''}
      ${reg.nota ? `<span class="note">${esc(reg.nota)}</span>` : ''}</div>`;
    if (i >= startDow + dim - 1 && (i + 1) % 7 === 0) break;
  }
  h += `</div>`;
  if (patternNotice) h += `<p class="patternmsg" role="status">${esc(patternNotice)}</p>`;
  h += `<div class="caltools">
    <button type="button" class="patternbtn${brush !== undefined ? ' activo' : ''}" id="brushToggle" aria-expanded="${showBrush}" aria-pressed="${brush !== undefined}">🖌 Pincel de turnos${brush !== undefined ? ' (activo: toca para desactivar)' : ''}</button>
    <button type="button" class="patternbtn" id="patternToggle" aria-expanded="${showPattern}">Aplicar rotación (patrón)</button>
  </div>`;
  if (showBrush) h += brushHtml();
  if (showPattern) h += patternHtml();
  return h;
}
/* ---------- Pincel de turnos ---------- */
function brushHtml() {
  const activo = brush === null ? 'Borrar' : (brush !== undefined && tipoPorId(brush) ? tipoPorId(brush).nombre : '');
  return `<div class="patternbox" id="brushBox">${aspaHtml('brushClose')}
    <h3>Pincel de turnos</h3>
    <p>Elige un turno y toca los días del calendario para pintarlos con ese turno. Con «Borrar» quitas el turno del día. Las notas se conservan.</p>
    <div class="patternadd" role="group" aria-label="Elegir turno del pincel">` +
    tipos.map(t => `<button type="button" data-brush="${esc(t.id)}" class="${brush === t.id ? 'sel' : ''}" style="background:${colorOk(t.color)};color:${textOn(t.color)}">${esc(t.sigla || '')} ${esc(t.nombre)}</button>`).join('') +
    `<button type="button" data-brush="" class="vacio${brush === null ? ' sel' : ''}">Borrar</button></div>
    ${brush !== undefined ? `<p class="cycle">Pincel activo: ${esc(activo)}. Toca días para pintarlos.</p>`
    : `<p>Sin pincel activo: tocar un día lo selecciona y abre su editor, como hasta ahora.</p>`}
  </div>`;
}
function pintarDia(iso) {
  const reg = dayData(iso), o = {};
  if (reg.nota) o.nota = reg.nota;
  if (brush) {
    o.tipo = brush;
    if (reg.tipo === brush && esRefuerzo(tipoPorId(brush))) {
      ['horasRefuerzo', 'inicioRefuerzo', 'finRefuerzo', 'horasRefuerzoAuto'].forEach(k => {
        if (reg[k] != null) o[k] = reg[k];
      });
    }
  }
  if (Object.keys(o).length) dias[iso] = o; else delete dias[iso];
  guardarDias(); renderCal();
}
function irAlPanel(id) {
  // Scroll suave hasta el panel recién abierto (pincel o patrón), para
  // que se vea dónde se elige el turno a pintar / se monta el patrón.
  requestAnimationFrame(() => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}
function bindBrush() {
  const toggle = $('#brushToggle'); if (!toggle) return;
  toggle.onclick = () => {
    if (brush !== undefined) {
      // Interruptor: con el pincel activo, repulsar «Pincel de turnos»
      // lo desactiva por completo (deja de pintar, cierra el panel y
      // vuelve la selección normal con editor).
      brush = undefined; showBrush = false; renderCal(); return;
    }
    showBrush = !showBrush; renderCal();
    if (showBrush) irAlPanel('brushBox');
  };
  if (!showBrush) return;
  const brushX = $('#brushClose');
  if (brushX) brushX.onclick = () => {
    // Cerrar el panel con el aspa también desactiva el pincel si estaba
    // activo, para que tocar un día vuelva a abrir su editor.
    brush = undefined; showBrush = false;
    const y = window.scrollY; renderCal(); window.scrollTo(0, y);
  };
  main.querySelectorAll('[data-brush]').forEach(b => b.onclick = () => {
    brush = b.dataset.brush === '' ? null : b.dataset.brush; renderCal();
  });
}
/* ---------- Rotación (patrón), como en la aplicación online ---------- */
function patternHtml() {
  const nameOf = id => id === null ? '—' : ((tipoPorId(id) || {}).sigla || '?');
  const fin = patternFrom && patternDays > 0 ? addDaysIso(patternFrom, patternDays - 1) : '';
  return `<div class="patternbox" id="patternBox">${aspaHtml('patternClose')}
    <h3>Rotación de turnos</h3>
    <p>Toca los turnos en orden para crear el ciclo (ej.: M, M, T, T, N, N, L, L) y se repetirá desde la fecha elegida. Sustituye los turnos de esos días; las notas se conservan.</p>
    <div class="patternadd" role="group" aria-label="Añadir turno al ciclo">` +
    tipos.map(t => `<button type="button" data-pattern-add="${esc(t.id)}" style="background:${colorOk(t.color)};color:${textOn(t.color)}">+ ${esc(t.sigla || '')}</button>`).join('') +
    `<button type="button" class="vacio" data-pattern-add="">+ vacío</button></div>
    <p class="cycle" aria-label="Ciclo actual">${pattern.length ? esc(pattern.map(nameOf).join(' → ')) : 'Ciclo vacío'}</p>
    <div class="patternfields">
      <label class="f-desde">Desde<input type="date" id="patternFrom" value="${esc(patternFrom)}"></label>
      <label class="f-dias">Días<input type="number" id="patternDays" min="1" max="366" value="${patternDays}"></label>
    </div>
    ${pattern.length && fin ? `<p>Se aplicará el ciclo de ${pattern.length} día${pattern.length === 1 ? '' : 's'} a ${patternDays} días, del ${esc(patternFrom.split('-').reverse().join('/'))} al ${esc(fin.split('-').reverse().join('/'))}.</p>` : ''}
    <div class="patternacts">
      <button type="button" class="ghost" id="patternUndo" ${pattern.length ? '' : 'disabled'}>Quitar último</button>
      <button type="button" class="primary" id="patternApply" ${pattern.length ? '' : 'disabled'}>Aplicar rotación</button>
    </div>
  </div>`;
}
function addDaysIso(iso, n) {
  const p = String(iso || '').split('-').map(Number);
  if (p.length !== 3 || p.some(x => !isFinite(x))) return '';
  const d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  if (d.getUTCFullYear() !== p[0] || d.getUTCMonth() !== p[1] - 1 || d.getUTCDate() !== p[2]) return '';
  return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10);
}
function aplicarRotacion(patron, desdeIso, numDias) {
  // Igual que online: repite el ciclo desde la fecha, sustituye los turnos
  // de esos días (vacío = sin turno) y conserva las notas. Si un día ya era
  // el mismo refuerzo, conserva también sus horas concretas.
  const diasN = Math.max(1, Math.min(366, Math.floor(+numDias) || 1));
  if (!Array.isArray(patron) || !patron.length || !addDaysIso(desdeIso, 0)) return 0;
  for (let i = 0; i < diasN; i++) {
    const iso = addDaysIso(desdeIso, i), id = patron[i % patron.length];
    const reg = dayData(iso), o = {};
    if (reg.nota) o.nota = reg.nota;
    if (id) {
      o.tipo = id;
      if (reg.tipo === id && esRefuerzo(tipoPorId(id))) {
        ['horasRefuerzo', 'inicioRefuerzo', 'finRefuerzo', 'horasRefuerzoAuto'].forEach(k => {
          if (reg[k] != null) o[k] = reg[k];
        });
      }
    }
    if (Object.keys(o).length) dias[iso] = o; else delete dias[iso];
  }
  guardarDias();
  return diasN;
}
function bindPattern() {
  const toggle = $('#patternToggle'); if (!toggle) return;
  toggle.onclick = () => {
    showPattern = !showPattern; patternNotice = '';
    if (showPattern && !patternFrom) {
      patternFrom = (curY === hoy.getFullYear() && curM === hoy.getMonth())
        ? isoOf(hoy.getFullYear(), hoy.getMonth(), hoy.getDate()) : isoOf(curY, curM, 1);
    }
    renderCal();
    if (showPattern) irAlPanel('patternBox');
  };
  if (!showPattern) return;
  const syncFields = () => {
    const f = $('#patternFrom'), d = $('#patternDays');
    if (f && f.value) patternFrom = f.value;
    if (d) patternDays = Math.max(1, Math.min(366, Math.floor(+d.value) || 1));
  };
  const patternX = $('#patternClose');
  if (patternX) patternX.onclick = () => {
    // Cierra el panel conservando el ciclo y las fechas a medias.
    syncFields(); showPattern = false;
    const y = window.scrollY; renderCal(); window.scrollTo(0, y);
  };
  main.querySelectorAll('[data-pattern-add]').forEach(b => b.onclick = () => {
    syncFields();
    pattern = [...pattern, b.dataset.patternAdd || null].slice(0, 31);
    renderCal();
  });
  const from = $('#patternFrom'); if (from) from.onchange = () => { syncFields(); renderCal(); };
  const days = $('#patternDays'); if (days) days.onchange = () => { syncFields(); renderCal(); };
  const undo = $('#patternUndo'); if (undo) undo.onclick = () => { syncFields(); pattern = pattern.slice(0, -1); renderCal(); };
  const apply = $('#patternApply');
  if (apply) apply.onclick = () => {
    syncFields();
    const n = aplicarRotacion(pattern, patternFrom, patternDays);
    if (n) {
      pattern = []; showPattern = false;
      patternNotice = `Rotación aplicada a ${n} días.`;
      const p = patternFrom.split('-').map(Number);
      if (p.length === 3) { curY = p[0]; curM = p[1] - 1; }
    } else {
      patternNotice = 'No se pudo aplicar la rotación.';
    }
    renderCal();
  };
}
function statsFor(y, m) {
  let horas = 0, servicios = 0, noches = 0, libres = 0; const porTipo = {}, horasPorTipo = {};
  const meses = m == null ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] : [m];
  meses.forEach(mm => {
    const dm = new Date(y, mm + 1, 0).getDate();
    for (let d = 1; d <= dm; d++) {
      const reg = dayData(isoOf(y, mm, d)); const t = reg.tipo ? tipoPorId(reg.tipo) : null;
      if (!t) continue; porTipo[t.id] = (porTipo[t.id] || 0) + 1;
      if (t.servicio) {
        servicios++; const hd = horasDia(reg, t); horas += hd; horasPorTipo[t.id] = (horasPorTipo[t.id] || 0) + hd;
        if (norm(t.nombre).includes('noche')) noches++;
      } else if (norm(t.nombre).includes('libre')) libres++;
    }
  });
  return { horas: Math.round(horas * 100) / 100, servicios, noches, libres, porTipo, horasPorTipo };
}
function resumenHtml() {
  const years = [...new Set(Object.keys(dias).map(k => +k.slice(0, 4)))].sort();
  if (!years.includes(curY)) years.push(curY);
  const a = statsFor(curY, null), m = statsFor(curY, curM);
  const stat = (v, l) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`;
  let h = `<select id="resYear">${years.map(y => `<option ${y === curY ? 'selected' : ''}>${y}</option>`).join('')}</select>
  <h2 class="sec">Año ${curY}</h2><div class="stats">${stat(fmtH(a.horas) + ' h', 'horas')}${stat(a.servicios, 'servicios')}${stat(a.noches, 'noches')}${stat(a.libres, 'libres')}</div>
  <h2 class="sec" style="text-transform:capitalize">${MESES[curM]} ${curY}</h2><div class="stats">${stat(fmtH(m.horas) + ' h', 'horas')}${stat(m.servicios, 'servicios')}${stat(m.noches, 'noches')}${stat(m.libres, 'libres')}</div>
  <h2 class="sec">Desglose por turno (${curY})</h2><table>` +
    tipos.filter(t => a.porTipo[t.id]).map(t => `<tr><td><i class="dot" style="background:${colorOk(t.color)}"></i>${esc(t.nombre)}</td><td>${a.porTipo[t.id]} días</td><td>${t.servicio ? (fmtH(a.horasPorTipo[t.id] || 0) + ' h') : ''}</td></tr>`).join('') +
    `</table><h2 class="sec">Totales por mes</h2><table><tr><th>Mes</th><th>Horas</th><th>Servicios</th><th>Noches</th></tr>` +
    MESES.map((mn, mm) => { const s = statsFor(curY, mm); return `<tr class="mes" data-y="${curY}" data-m="${mm}"><td style="text-transform:capitalize">${mn}</td><td>${fmtH(s.horas)} h</td><td>${s.servicios}</td><td>${s.noches}</td></tr>`; }).join('') +
    `</table><h2 class="sec">Notas cercanas</h2>`;
  const todayIso = isoOf(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
  const notas = Object.keys(dias).filter(k => k >= todayIso && dayData(k).nota).sort().slice(0, 15);
  h += notas.length ? notas.map(k => `<div class="row"><p><b>${k.split('-').reverse().join('/')}</b> · ${esc(dayData(k).nota)}</p></div>`).join('')
    : `<p class="count">Sin notas próximas.</p>`;
  return h;
}
/* Aspa ✕ de cierre (44×44, arriba a la derecha) para todas las
   ventanas/paneles que se abren y permiten volver atrás. Cerrar con el
   aspa equivale a cancelar/cerrar: no guarda cambios a medias y vuelve
   exactamente a donde se estaba (misma pestaña, scroll y filtros),
   porque el diálogo se cierra sin repintar la lista de debajo. */
const aspaHtml = id => `<button type="button" class="xclose" id="${id}" aria-label="Cerrar" title="Cerrar">✕</button>`;
function editDay(iso) {
  const reg = dayData(iso); let sel = reg.tipo || null;
  const dlg = $('#dayDlg');
  let refModo = modoHoras(reg.inicioRefuerzo, reg.finRefuerzo, reg.horasRefuerzo, reg.horasRefuerzoAuto);
  dlg.innerHTML = aspaHtml('dayClose') + `<h3>${iso.split('-').reverse().join('/')}</h3>
    <div class="typegrid">${tipos.map(t => `<button data-id="${esc(t.id)}" class="${sel === t.id ? 'sel' : ''}" style="background:${colorOk(t.color)};color:${textOn(t.color)}">${esc(t.sigla || '')} ${esc(t.nombre)}</button>`).join('')}
    <button data-id="" class="${sel == null ? 'sel' : ''}" style="background:#8fa3ba">Sin turno</button>
    <button id="newTypeBtn" style="background:#fff;color:var(--acc);border:2px dashed var(--acc)">＋ Nuevo turno</button></div>
    <div id="dayHoursInfo" class="calcinfo" style="display:none"></div>
    <div id="refHoras" style="display:none">
      <div class="two">
        <div><label class="flabel" for="refStart">Inicio (opcional)</label>
        <input type="time" id="refStart" value="${esc(reg.inicioRefuerzo || '')}"></div>
        <div><label class="flabel" for="refEnd">Fin (opcional)</label>
        <input type="time" id="refEnd" value="${esc(reg.finRefuerzo || '')}"></div>
      </div>
      <label class="flabel" for="hoursTxt">Horas de este refuerzo</label>
      <input type="text" id="hoursTxt" inputmode="decimal" placeholder="Ej. 4,5 — vacío = horas del tipo"
        value="${reg.horasRefuerzo != null ? esc(fmtH(reg.horasRefuerzo)) : ''}">
      <p class="calcinfo" id="refCalcInfo"></p>
      <button type="button" class="copy" id="refAutoBtn" style="display:none;margin:0 0 10px">Usar cálculo automático</button>
    </div>
    <textarea id="noteTxt" rows="3" placeholder="Nota del día">${esc(reg.nota || '')}</textarea>
    <div class="btnrow"><button class="ghost" id="dlgCancel">Cancelar</button><button class="primary" id="dlgSave">Guardar</button></div>`;
  const infoDia = () => {
    const t = sel ? tipoPorId(sel) : null, box = $('#dayHoursInfo');
    const c = t ? calcHoras(t.inicio, t.fin) : null;
    if (t && c && !c.iguales && !esRefuerzo(t)) {
      const auto = modoHoras(t.inicio, t.fin, t.horas, t.horasAuto) === 'auto';
      box.textContent = `${t.inicio}–${t.fin} · ${auto ? fmtH(c.horas) + ' h calculadas automáticamente' + (c.cruza ? ' (cruza medianoche)' : '') : fmtH(horasTipo(t)) + ' h manuales (el horario daría ' + fmtH(c.horas) + ' h)'}`;
      box.style.display = '';
    } else if (t && c && c.iguales && !esRefuerzo(t)) {
      box.textContent = `${t.inicio}–${t.fin}: inicio y fin iguales, cuentan las ${fmtH(horasTipo(t))} h guardadas del turno.`;
      box.style.display = '';
    } else box.style.display = 'none';
  };
  const infoRef = () => {
    const ini = $('#refStart').value, fin = $('#refEnd').value, c = calcHoras(ini, fin);
    const p = $('#refCalcInfo'), btn = $('#refAutoBtn');
    const t = sel ? tipoPorId(sel) : null, ct = t ? calcHoras(t.inicio, t.fin) : null;
    btn.style.display = 'none'; p.className = 'calcinfo';
    if (c && c.iguales) {
      p.className = 'calcinfo warn';
      p.textContent = '⚠ Inicio y fin iguales: no calculo 24 h. Ajusta las horas a mano si es un refuerzo de 24 h.';
    } else if (c && refModo === 'auto')
      p.textContent = `✓ Automático: ${ini}–${fin} = ${fmtH(c.horas)} h${c.cruza ? ' (cruza medianoche)' : ''}. Puedes ajustarlas a mano; no se sobrescriben salvo que cambies inicio/fin.`;
    else if (c) {
      p.textContent = `Manual: el horario ${ini}–${fin} daría ${fmtH(c.horas)} h${c.cruza ? ' (cruza medianoche)' : ''}; se respeta lo que pongas salvo que cambies inicio/fin.`;
      btn.textContent = `Usar cálculo automático (${fmtH(c.horas)} h)`; btn.style.display = '';
    } else if (ini || fin) p.textContent = 'Completa inicio y fin y las horas se calculan solas.';
    else p.textContent = 'Pon inicio y fin (opcional) y las horas se calculan solas, también cruzando medianoche; o escribe las horas a mano.'
      + (t && ct && !ct.iguales ? ` Si lo dejas vacío cuentan las ${fmtH(horasTipo(t))} h del turno (${t.inicio}–${t.fin}).` : ' Si lo dejas vacío cuentan las horas del tipo.');
  };
  const syncRef = () => { $('#refHoras').style.display = esRefuerzo(sel ? tipoPorId(sel) : null) ? '' : 'none'; infoDia(); infoRef(); };
  const recalcRef = () => {
    const c = calcHoras($('#refStart').value, $('#refEnd').value);
    if (c && !c.iguales) { $('#hoursTxt').value = fmtH(c.horas); refModo = 'auto'; }
    else if (c && c.iguales) refModo = 'manual';
    infoRef();
  };
  $('#refStart').oninput = recalcRef; $('#refStart').onchange = recalcRef;
  $('#refEnd').oninput = recalcRef; $('#refEnd').onchange = recalcRef;
  $('#hoursTxt').oninput = () => {
    const c = calcHoras($('#refStart').value, $('#refEnd').value);
    if (c && !c.iguales) {
      const h = parseFloat($('#hoursTxt').value.trim().replace(',', '.'));
      refModo = isFinite(h) && Math.abs(h - c.horas) < 0.005 ? 'auto' : 'manual';
    } else refModo = 'manual';
    infoRef();
  };
  $('#refAutoBtn').onclick = recalcRef;
  syncRef();
  $('#newTypeBtn').onclick = () => { dlg.close(); editType(null, iso); };
  dlg.querySelectorAll('.typegrid button[data-id]').forEach(b => b.onclick = () => {
    sel = b.dataset.id === '' ? null : b.dataset.id;
    dlg.querySelectorAll('.typegrid button').forEach(x => x.classList.toggle('sel', x === b)); syncRef();
  });
  $('#dlgCancel').onclick = () => dlg.close();
  $('#dayClose').onclick = () => dlg.close();
  $('#dlgSave').onclick = () => {
    const o = {};
    if (sel) o.tipo = sel;
    const nota = $('#noteTxt').value.trim(); if (nota) o.nota = nota;
    if (esRefuerzo(sel ? tipoPorId(sel) : null)) {
      const ini = $('#refStart').value, fin = $('#refEnd').value, c = calcHoras(ini, fin);
      let raw = $('#hoursTxt').value.trim().replace(',', '.'), h = parseFloat(raw);
      if (raw === '' && c && !c.iguales && refModo === 'auto') { h = c.horas; raw = String(h); }
      if (raw !== '' && isFinite(h) && h >= 0) o.horasRefuerzo = Math.min(24, Math.round(h * 100) / 100);
      if (ini) o.inicioRefuerzo = ini;
      if (fin) o.finRefuerzo = fin;
      if (ini || fin) o.horasRefuerzoAuto = refModo === 'auto' && !!c && !c.iguales;
    }
    if (Object.keys(o).length) dias[iso] = o; else delete dias[iso];
    guardarDias(); dlg.close(); renderCal();
  };
  dlg.showModal();
}

/* ---------- Gestión de tipos de turno ---------- */
const PALETTE = ['#1565c0', '#2b3a8f', '#0076a3', '#00838f', '#1d7a4f', '#43a047', '#9ccc65', '#f5b301', '#e8a020', '#ef6c00', '#c0392b', '#e53935', '#b03060', '#7a4fa3', '#831df0', '#5d4037', '#546e7a', '#263238', '#edbebe', '#90caf9'];
function usoTipo(id) { let n = 0; Object.values(dias).forEach(r => { if (r.tipo === id) n++; }); return n; }
function turnosHtml() {
  return `<button class="addbtn" id="addType">＋ Añadir turno nuevo</button>
  <p class="count">Toca «Editar» para cambiar el nombre, la sigla, el color, el horario o las horas de cada turno. Las horas por defecto se calculan solas desde la hora de inicio y fin (también cruzando medianoche) y se pueden ajustar a mano. Todo se guarda en tu móvil y se mantiene al actualizar la app.</p>` +
    tipos.map(t => {
      const uso = usoTipo(t.id), c = calcHoras(t.inicio, t.fin), ht = horasTipo(t); return `<div class="typerow">
    <div class="chip" style="background:${colorOk(t.color)};color:${textOn(t.color)}">${esc(t.sigla || '')}</div>
    <div class="info"><b>${esc(t.nombre)}</b>
    <span>${t.servicio ? 'Cuenta como servicio' : 'No cuenta como servicio'}${t.inicio ? ` · ${esc(t.inicio)}–${esc(t.fin)}` : ''}${ht ? ` · ${fmtH(ht)} h por defecto${c && !c.iguales ? (modoHoras(t.inicio, t.fin, t.horas, t.horasAuto) === 'auto' ? ' (automático)' : ' (manual)') : ''}` : ''}</span>
    <span>${uso ? uso + ' días con este turno' : 'Sin días asignados'}</span></div>
    <div class="acts"><button data-edit-type="${esc(t.id)}">Editar</button>
    <button class="del" data-del-type="${esc(t.id)}">Eliminar</button></div></div>`;
    }).join('');
}
function editType(id, backToDay) {
  const t = id ? tipoPorId(id) : null;
  const dlg = $('#typeDlg');
  let color = t ? colorOk(t.color) : '#1565c0';
  dlg.innerHTML = aspaHtml('typeClose') + `<h3>${t ? 'Editar turno' : 'Turno nuevo'}</h3>
    <label class="flabel" for="tpName">Nombre</label>
    <input type="text" id="tpName" maxlength="30" placeholder="Ej. Mañana larga" value="${esc(t ? t.nombre : '')}">
    <label class="flabel" for="tpShort">Sigla (se ve en el día)</label>
    <input type="text" id="tpShort" maxlength="4" placeholder="Ej. ML" value="${esc(t ? t.sigla || '' : '')}">
    <label class="flabel">Color</label>
    <div class="swatches" id="tpSwatches">${PALETTE.map(c =>
      `<button data-c="${c}" class="${c.toLowerCase() === color.toLowerCase() ? 'sel' : ''}" style="background:${c}" aria-label="Color ${c}"></button>`).join('')}</div>
    <div class="colorline"><input type="color" id="tpColor" value="${esc(color)}">
      <span>…o elige cualquier color aquí. Vista previa:</span>
      <span class="sig" id="tpPrev" style="background:${esc(color)};color:${textOn(color)};border-radius:999px;padding:3px 10px;font-weight:900">${esc(t ? t.sigla || 'AB' : 'AB')}</span></div>
    <div class="two">
      <div><label class="flabel" for="tpStart">Hora de inicio</label>
      <input type="time" id="tpStart" value="${esc(t ? t.inicio || '' : '')}"></div>
      <div><label class="flabel" for="tpEnd">Hora de fin</label>
      <input type="time" id="tpEnd" value="${esc(t ? t.fin || '' : '')}"></div>
    </div>
    <label class="flabel" for="tpHours">Horas por defecto (cuentan en el Resumen)</label>
    <input type="text" id="tpHours" inputmode="decimal" placeholder="Ej. 9 — vacío = 0" value="${t && +t.horas ? esc(fmtH(+t.horas)) : ''}">
    <p class="calcinfo" id="tpCalcInfo"></p>
    <button type="button" class="copy" id="tpAutoBtn" style="display:none;margin:0 0 10px">Usar cálculo automático</button>
    <label class="checkline"><input type="checkbox" id="tpWork" ${!t || t.servicio ? 'checked' : ''}> Cuenta como servicio (suma horas y servicios)</label>
    <div class="btnrow"><button class="ghost" id="tpCancel">Cancelar</button>
    <button class="primary" id="tpSave">${t ? 'Guardar cambios' : 'Añadir turno'}</button></div>`;
  const syncPrev = () => {
    const pv = $('#tpPrev'); pv.style.background = color; pv.style.color = textOn(color);
    pv.textContent = $('#tpShort').value.trim() || 'AB';
    dlg.querySelectorAll('#tpSwatches button').forEach(b => b.classList.toggle('sel', b.dataset.c.toLowerCase() === color.toLowerCase()));
    $('#tpColor').value = color;
  };
  dlg.querySelectorAll('#tpSwatches button').forEach(b => b.onclick = () => { color = b.dataset.c; syncPrev(); });
  $('#tpColor').oninput = e => { color = e.target.value; syncPrev(); };
  $('#tpShort').oninput = syncPrev;
  let tpModo = t ? modoHoras(t.inicio, t.fin, t.horas, t.horasAuto) : '';
  const infoTp = () => {
    const ini = $('#tpStart').value, fin = $('#tpEnd').value, c = calcHoras(ini, fin);
    const p = $('#tpCalcInfo'), btn = $('#tpAutoBtn');
    btn.style.display = 'none'; p.className = 'calcinfo';
    if (c && c.iguales) {
      p.className = 'calcinfo warn';
      p.textContent = '⚠ Inicio y fin iguales: no calculo 24 h. Ajusta las horas a mano si es un turno de 24 h.';
    } else if (c && tpModo === 'auto')
      p.textContent = `✓ Automático: ${ini}–${fin} = ${fmtH(c.horas)} h${c.cruza ? ' (cruza medianoche)' : ''}. Puedes ajustar las horas a mano; no se sobrescriben salvo que cambies inicio/fin.`;
    else if (c) {
      p.textContent = `Manual: el horario ${ini}–${fin} daría ${fmtH(c.horas)} h${c.cruza ? ' (cruza medianoche)' : ''}; se respeta lo que pongas salvo que cambies inicio/fin.`;
      btn.textContent = `Usar cálculo automático (${fmtH(c.horas)} h)`; btn.style.display = '';
    } else if (ini || fin) p.textContent = 'Completa inicio y fin y las horas por defecto se calculan solas.';
    else p.textContent = 'Pon hora de inicio y fin y las horas por defecto se calculan solas, también cruzando medianoche; o escribe las horas a mano.';
  };
  const recalcTp = () => {
    const c = calcHoras($('#tpStart').value, $('#tpEnd').value);
    if (c && !c.iguales) { $('#tpHours').value = fmtH(c.horas); tpModo = 'auto'; }
    else if (c && c.iguales) tpModo = 'manual';
    infoTp();
  };
  $('#tpStart').oninput = recalcTp; $('#tpStart').onchange = recalcTp;
  $('#tpEnd').oninput = recalcTp; $('#tpEnd').onchange = recalcTp;
  $('#tpHours').oninput = () => {
    const c = calcHoras($('#tpStart').value, $('#tpEnd').value);
    if (c && !c.iguales) {
      const h = parseFloat($('#tpHours').value.trim().replace(',', '.'));
      tpModo = isFinite(h) && Math.abs(h - c.horas) < 0.005 ? 'auto' : 'manual';
    } else tpModo = 'manual';
    infoTp();
  };
  $('#tpAutoBtn').onclick = recalcTp;
  infoTp();
  $('#tpCancel').onclick = () => { dlg.close(); if (backToDay) editDay(backToDay); };
  $('#typeClose').onclick = () => { dlg.close(); if (backToDay) editDay(backToDay); };
  $('#tpSave').onclick = () => {
    const nombre = $('#tpName').value.trim();
    if (!nombre) { $('#tpName').focus(); $('#tpName').style.borderColor = '#c0392b'; return; }
    const sigla = ($('#tpShort').value.trim() || nombre.slice(0, 2)).toUpperCase().slice(0, 4);
    const rawH = $('#tpHours').value.trim().replace(',', '.'), h = parseFloat(rawH);
    const cTp = calcHoras($('#tpStart').value, $('#tpEnd').value);
    const autoTp = tpModo === 'auto' && !!cTp && !cTp.iguales;
    const data = {
      nombre, sigla, color, inicio: $('#tpStart').value || '', fin: $('#tpEnd').value || '',
      horas: autoTp ? cTp.horas : (rawH !== '' && isFinite(h) && h >= 0 ? Math.min(24, Math.round(h * 100) / 100) : 0),
      horasAuto: autoTp, servicio: $('#tpWork').checked,
      refuerzo: t ? !!t.refuerzo : norm(nombre).includes('refuerzo')
    };
    if (t) Object.assign(t, data);
    else tipos.push({ id: 't' + Date.now(), ...data });
    guardarTipos(); dlg.close();
    if (backToDay) { renderCal(); editDay(backToDay); } else renderCal();
  };
  dlg.showModal();
}
function deleteType(id) {
  const t = tipoPorId(id); if (!t) return;
  const uso = usoTipo(id), dlg = $('#typeDlg');
  const otros = tipos.filter(x => x.id !== id);
  dlg.innerHTML = aspaHtml('delClose') + `<h3>Eliminar «${esc(t.nombre)}»</h3>
    ${uso ? `<p>Hay <b>${uso} días</b> con este turno. Elige qué turno les pongo en su lugar; las notas y horas de esos días se conservan.</p>
    <label class="flabel" for="delReasignar">Pasar esos días a…</label>
    <select id="delReasignar"><option value="">Sin turno</option>
      ${otros.map(x => `<option value="${esc(x.id)}">${esc(x.sigla || '')} · ${esc(x.nombre)}</option>`).join('')}</select>`
      : `<p>Este turno no está puesto en ningún día. Se eliminará de la lista.</p>`}
    <div class="btnrow"><button class="ghost" id="delCancel">Cancelar</button>
    <button class="danger" id="delOk">Eliminar turno</button></div>`;
  $('#delCancel').onclick = () => dlg.close();
  $('#delClose').onclick = () => dlg.close();
  $('#delOk').onclick = () => {
    if (uso) {
      const dest = $('#delReasignar').value || null;
      Object.keys(dias).forEach(k => {
        if (dias[k].tipo === id) {
          if (dest) dias[k] = { ...dias[k], tipo: dest };
          else { const o = { ...dias[k] }; delete o.tipo; if (Object.keys(o).length) dias[k] = o; else delete dias[k]; }
        }
      });
      guardarDias();
    }
    tipos = tipos.filter(x => x.id !== id);
    if (brush === id) brush = undefined;
    pattern = pattern.filter(x => x !== id);
    guardarTipos(); dlg.close(); renderCal();
  };
  dlg.showModal();
}

/* ---------- Favoritas + ficha completa ---------- */
function favBtn(id, set) { return `<button class="fav${set.has(id) ? ' on' : ''}" data-fav="${esc(id)}" title="Favorita">${set.has(id) ? '★' : '☆'}</button>`; }
function bindFavs(root, rerender, set, key) {
  root.querySelectorAll('[data-fav]').forEach(b => b.onclick = e => {
    e.stopPropagation();
    const id = b.dataset.fav; set.has(id) ? set.delete(id) : set.add(id); store.set(key, [...set]);
    if (rerender) rerender(); else { b.classList.toggle('on', set.has(id)); b.textContent = set.has(id) ? '★' : '☆'; }
  });
}
/* ---------- Compartir ficha ---------- */
async function compartirFicha(texto) {
  const t = String(texto || '').trim();
  if (!t) return 'vacio';
  if (navigator.share) {
    try { await navigator.share({ title: 'Turnos y Normativa Policial', text: t }); return 'share'; }
    catch (e) { if (e && e.name === 'AbortError') return 'cancelado'; }
  }
  const url = 'https://wa.me/?text=' + encodeURIComponent(t);
  const w = window.open(url, '_blank', 'noopener');
  if (!w) window.location.href = url;
  return 'whatsapp';
}
function showDetail(html, favSet, favKey) {
  const dlg = $('#detailDlg');
  dlg.innerHTML = aspaHtml('detailXClose') + html + `<div class="btnrow"><button class="primary" id="detailClose">Cerrar</button></div>`;
  $('#detailClose').onclick = () => dlg.close();
  $('#detailXClose').onclick = () => dlg.close();
  if (favSet) bindFavs(dlg, null, favSet, favKey);
  const cp = dlg.querySelector('[data-copy]');
  if (cp) cp.onclick = () => { navigator.clipboard && navigator.clipboard.writeText(cp.dataset.copy); cp.textContent = 'Copiado ✓'; };
  const sh = dlg.querySelector('[data-share]');
  if (sh) sh.onclick = () => compartirFicha(sh.dataset.share);
  dlg.showModal();
}

/* ---------- Estatal: Normas / Artículos ---------- */
function officialBtn(url, label) {
  return url ? `<a class="official" href="${esc(url)}" target="_blank" rel="noopener">${label || 'Ver texto oficial'} ↗</a>
    <p class="offnote">El enlace abre el navegador y necesita conexión; el resumen y las claves de esta ficha van descargados y se consultan sin internet.</p>` : '';
}
function normaDetail(x) {
  const nArt = artCount[x.id] || 0;
  showDetail(`${favBtn(x.id, favoritasNormas)}<h3>${esc(x.nombre)}</h3>
    <p><span class="badge">${esc(x.categoria || '')}</span>${x.aprobada ? `<span class="badge">${esc(x.aprobada)}</span>` : ''}</p>
    <p>${esc(x.resumen || '')}</p>
    ${(x.claves || []).length ? `<h2 class="sec">Claves de patrulla</h2><ul>${x.claves.map(c => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}
    ${x.fuente ? `<p><b>Fuente:</b> ${esc(x.fuente)}</p>` : ''}
    ${nArt ? `<button class="artbtn" id="verArticulos">Ver artículos sancionadores (${nArt})</button>` : ''}
    ${officialBtn(x.url)}`, favoritasNormas, 'favoritasNormas');
  const b = $('#verArticulos');
  if (b) b.onclick = () => { $('#detailDlg').close(); tab = 'est'; estView = 'articulos'; artNormaFilter = x.id; render(); };
}
function renderNormas(root) {
  const list = ESTATAL;
  root.innerHTML = `<input type="search" id="q" placeholder="Buscar en normas estatales…">
    <div class="filters"><select id="cat"><option value="">Todas las materias</option>${
      [...new Set(list.map(x => x.categoria).filter(Boolean))].sort().map(c => `<option>${esc(c)}</option>`).join('')}</select>
    <select id="onlyFav"><option value="">Todas</option><option value="1">★ Favoritas</option></select></div>
    <p class="count" id="cnt"></p><div id="list"></div>`;
  const draw = () => {
    const q = norm($('#q').value), cat = $('#cat').value, of = $('#onlyFav').value;
    const res = list.filter(x => (!cat || x.categoria === cat) && (!of || favoritasNormas.has(x.id)) &&
      (!q || norm([x.nombre, x.categoria, x.resumen, (x.claves || []).join(' ')].join(' ')).includes(q)));
    $('#cnt').textContent = res.length + ' de ' + list.length + ' normas estatales · toca una ficha para consultarla completa';
    $('#list').innerHTML = res.map(x => `<div class="row" data-i="${list.indexOf(x)}">${favBtn(x.id, favoritasNormas)}<h3>${esc(x.nombre)}</h3>
      <p><span class="badge">${esc(x.categoria || '')}</span>${esc(x.aprobada || '')}</p>
      <p>${esc(x.resumen || '')}</p></div>`).join('') || `<p>Sin resultados.</p>`;
    bindFavs(root, draw, favoritasNormas, 'favoritasNormas');
    root.querySelectorAll('.row[data-i]').forEach(r => r.onclick = () => normaDetail(list[+r.dataset.i]));
  };
  ['q', 'cat', 'onlyFav'].forEach(id => $('#' + id).oninput = draw); draw();
}
function renderEstatal() {
  main.innerHTML = `<div class="subtabs">
    <button id="ev-nor" class="${estView === 'normas' ? 'on' : ''}">Normas</button>
    <button id="ev-art" class="${estView === 'articulos' ? 'on' : ''}">Artículos</button></div>
    <div id="estBody"></div>`;
  $('#ev-nor').onclick = () => { estView = 'normas'; renderEstatal(); };
  $('#ev-art').onclick = () => { estView = 'articulos'; renderEstatal(); };
  if (estView === 'articulos') renderArticulos($('#estBody'));
  else renderNormas($('#estBody'));
}
/* ---------- Ordenanzas municipales ---------- */
function ordenanzaDetail(x) {
  const nArt = ordArtCount[x.id] || 0;
  showDetail(`${favBtn(x.id, favoritasOrdenanzas)}<h3>${esc(x.nombre)}</h3>
    <p><span class="badge">${esc(x.categoria || '')}</span>${x.aprobada ? `<span class="badge">${esc(x.aprobada)}</span>` : ''}</p>
    <p>${esc(x.resumen || '')}</p>
    ${(x.claves || []).length ? `<h2 class="sec">Claves de patrulla</h2><ul>${x.claves.map(c => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}
    ${x.fuente ? `<p><b>Fuente:</b> ${esc(x.fuente)}</p>` : ''}
    ${x.notaCatalogo ? `<p><b>Régimen sancionador:</b> ${esc(x.notaCatalogo)}</p>` : ''}
    ${nArt ? `<button class="artbtn" id="verArticulosOrd">Ver artículos sancionadores (${nArt})</button>` : ''}
    ${officialBtn(x.url, 'Ver texto oficial de la ordenanza')}`, favoritasOrdenanzas, 'favoritasOrdenanzas');
  const b = $('#verArticulosOrd');
  if (b) b.onclick = () => { $('#detailDlg').close(); tab = 'ord'; ordView = 'articulos'; ordArtFilter = x.id; render(); };
}
function renderOrdenanzasList(root) {
  const list = ORDENANZAS;
  root.innerHTML = `<input type="search" id="q" placeholder="Buscar en ordenanzas municipales…">
    <div class="filters"><select id="cat"><option value="">Todas las materias</option>${
      [...new Set(list.map(x => x.categoria).filter(Boolean))].sort().map(c => `<option>${esc(c)}</option>`).join('')}</select>
    <select id="onlyFav"><option value="">Todas</option><option value="1">★ Favoritas</option></select></div>
    <p class="count" id="cnt"></p><div id="list"></div>`;
  const draw = () => {
    const q = norm($('#q').value), cat = $('#cat').value, of = $('#onlyFav').value;
    const res = list.filter(x => (!cat || x.categoria === cat) && (!of || favoritasOrdenanzas.has(x.id)) &&
      (!q || norm([x.nombre, x.categoria, x.resumen, (x.claves || []).join(' ')].join(' ')).includes(q)));
    $('#cnt').textContent = res.length + ' de ' + list.length + ' ordenanzas municipales · toca una ficha para consultarla completa';
    $('#list').innerHTML = res.map(x => `<div class="row" data-i="${list.indexOf(x)}">${favBtn(x.id, favoritasOrdenanzas)}<h3>${esc(x.nombre)}</h3>
      <p><span class="badge">${esc(x.categoria || '')}</span>${esc(x.aprobada || '')}</p>
      <p>${esc(x.resumen || '')}</p></div>`).join('') || `<p>Sin resultados.</p>`;
    bindFavs(root, draw, favoritasOrdenanzas, 'favoritasOrdenanzas');
    root.querySelectorAll('.row[data-i]').forEach(r => r.onclick = () => ordenanzaDetail(list[+r.dataset.i]));
  };
  ['q', 'cat', 'onlyFav'].forEach(id => $('#' + id).oninput = draw); draw();
}
function artOrdDetail(x) {
  const ord = ORDENANZAS.find(n => n.id === x.ordenanzaId);
  showDetail(`${favBtn(x.codigo, favoritasArticulosOrd)}<h3>${esc(x.codigo)}</h3>
    <p><span class="badge ${gravCls(x.gravedad)}">${esc(x.gravedad || '')}</span><span class="badge">${esc(x.ordenanza || '')}</span></p>
    <p>${esc(x.conducta || '')}</p>
    <div class="kv">
      <b>Artículo</b><span>${esc(x.articulo || '—')}</span>
      <b>Ordenanza</b><span>${esc(x.ordenanza || '—')}</span>
      <b>Gravedad</b><span>${esc(x.gravedad || '—')}</span>
      <b>Sanción</b><span>${esc(x.sancion || '—')}</span>
      ${x.medidas ? `<b>Medidas</b><span>${esc(x.medidas)}</span>` : ''}
    </div>
    ${x.nota ? `<p>${esc(x.nota)}</p>` : ''}
    <button class="copy" data-copy="${esc(x.codigo + ' · ' + (x.ordenanza || '') + ' · art. ' + (x.articulo || '') + ' · ' + (x.conducta || '') + ' · ' + (x.gravedad || '') + ' · Sanción: ' + (x.sancion || '') + (x.medidas ? ' · Medidas: ' + x.medidas : '') + (x.nota ? ' · ' + x.nota : ''))}">Copiar ficha</button>
    <button class="copy" data-share="${esc(x.codigo + ' · ' + (x.ordenanza || '') + ' · art. ' + (x.articulo || '') + ' · ' + (x.conducta || '') + ' · ' + (x.gravedad || '') + ' · Sanción: ' + (x.sancion || '') + (x.medidas ? ' · Medidas: ' + x.medidas : '') + (x.nota ? ' · ' + x.nota : '') + '\n— Turnos y Normativa Policial')}">Compartir</button>
    ${ord ? officialBtn(ord.url, 'Ver texto oficial de la ordenanza') : ''}`, favoritasArticulosOrd, 'favoritasArticulosOrd');
}
function renderArticulosOrd(root) {
  const list = ARTICULOS_ORD;
  const ordsConArt = ORDENANZAS.filter(n => ordArtCount[n.id]).map(n => {
    const f = list.find(x => x.ordenanzaId === n.id);
    return { id: n.id, label: (f ? f.ordenanza : n.nombre) + ' (' + ordArtCount[n.id] + ')' };
  });
  root.innerHTML = `<input type="search" id="q" placeholder="Buscar código, artículo o hecho…">
    <div class="filters"><select id="ordArt"><option value="">Todas las ordenanzas</option>${
      ordsConArt.map(n => `<option value="${esc(n.id)}" ${n.id === ordArtFilter ? 'selected' : ''}>${esc(n.label)}</option>`).join('')}</select>
    <select id="ordGrav"><option value="">Toda gravedad</option><option>Leve</option><option>Grave</option><option>Muy grave</option><option>Sin clasificar</option></select>
    <select id="onlyFav"><option value="">Todas</option><option value="1">★ Favoritas</option></select></div>
    <p class="count" id="cnt"></p><div id="list"></div>`;
  const draw = () => {
    const q = norm($('#q').value), nf = $('#ordArt').value, g = $('#ordGrav').value, of = $('#onlyFav').value;
    ordArtFilter = nf;
    const res = list.filter(x => (!nf || x.ordenanzaId === nf) && gravMatch(x.gravedad, g) && (!of || favoritasArticulosOrd.has(x.codigo)) &&
      (!q || norm([x.codigo, x.articulo, x.conducta, x.ordenanza, x.gravedad, x.sancion, x.medidas, x.nota].join(' ')).includes(q)));
    $('#cnt').textContent = res.length + ' de ' + list.length + ' artículos sancionadores · toca una ficha para verla completa';
    $('#list').innerHTML = (res.slice(0, 300).map(x => `<div class="row" data-i="${list.indexOf(x)}">${favBtn(x.codigo, favoritasArticulosOrd)}<h3>${esc(x.codigo)}</h3>
      <p><span class="badge ${gravCls(x.gravedad)}">${esc(x.gravedad || '')}</span><span class="badge">${esc(x.ordenanza || '')}</span></p>
      <p>${esc(x.conducta || '')}</p>
      <p><b>Sanción:</b> ${esc(x.sancion || '—')}</p>
      ${x.medidas ? `<p><b>Medidas:</b> ${esc(x.medidas)}</p>` : ''}</div>`).join('')
      + (res.length > 300 ? `<p class="count">Mostrando 300; afina la búsqueda.</p>` : '')) || `<p>Sin resultados.</p>`;
    bindFavs(root, draw, favoritasArticulosOrd, 'favoritasArticulosOrd');
    root.querySelectorAll('.row[data-i]').forEach(r => r.onclick = () => artOrdDetail(list[+r.dataset.i]));
  };
  ['q', 'ordArt', 'ordGrav', 'onlyFav'].forEach(id => $('#' + id).oninput = draw); draw();
}
function renderOrdenanzas() {
  main.innerHTML = `<div class="subtabs">
    <button id="ov-ord" class="${ordView === 'ordenanzas' ? 'on' : ''}">Ordenanzas (${ORDENANZAS.length})</button>
    <button id="ov-art" class="${ordView === 'articulos' ? 'on' : ''}">Artículos (${ARTICULOS_ORD.length})</button></div>
    <div id="ordBody"></div>`;
  $('#ov-ord').onclick = () => { ordView = 'ordenanzas'; renderOrdenanzas(); };
  $('#ov-art').onclick = () => { ordView = 'articulos'; renderOrdenanzas(); };
  if (ordView === 'articulos') renderArticulosOrd($('#ordBody'));
  else renderOrdenanzasList($('#ordBody'));
}

function gravCls(g) {
  g = norm(g);
  return g.startsWith('muy grave') ? 'muy' : g.startsWith('grave') ? 'grave' :
    g.startsWith('leve') ? 'leve' : '';
}
function gravMatch(g, sel) {
  if (!sel) return true;
  g = norm(g);
  if (sel === 'Muy grave') return g.includes('muy grave');
  if (sel === 'Sin clasificar') return g.includes('sin clasificar');
  return new RegExp('(^|/ )' + norm(sel) + '(\\b| /)').test(g);
}
function artDetail(x) {
  const norma = ESTATAL.find(n => n.id === x.normaId);
  showDetail(`${favBtn(x.codigo, favoritasArticulos)}<h3>${esc(x.codigo)}</h3>
    <p><span class="badge ${gravCls(x.gravedad)}">${esc(x.gravedad || '')}</span><span class="badge">${esc(x.norma || '')}</span></p>
    <p>${esc(x.conducta || '')}</p>
    <div class="kv">
      <b>Artículo</b><span>${esc(x.articulo || '—')}</span>
      <b>Norma</b><span>${esc(x.norma || '—')}</span>
      <b>Gravedad</b><span>${esc(x.gravedad || '—')}</span>
      <b>Sanción</b><span>${esc(x.sancion || '—')}</span>
      ${x.medidas ? `<b>Medidas</b><span>${esc(x.medidas)}</span>` : ''}
    </div>
    ${x.nota ? `<p>${esc(x.nota)}</p>` : ''}
    <button class="copy" data-copy="${esc(x.codigo + ' · ' + (x.norma || '') + ' · art. ' + (x.articulo || '') + ' · ' + (x.conducta || '') + ' · ' + (x.gravedad || '') + ' · Sanción: ' + (x.sancion || '') + (x.medidas ? ' · Medidas: ' + x.medidas : '') + (x.nota ? ' · ' + x.nota : ''))}">Copiar ficha</button>
    <button class="copy" data-share="${esc(x.codigo + ' · ' + (x.norma || '') + ' · art. ' + (x.articulo || '') + ' · ' + (x.conducta || '') + ' · ' + (x.gravedad || '') + ' · Sanción: ' + (x.sancion || '') + (x.medidas ? ' · Medidas: ' + x.medidas : '') + (x.nota ? ' · ' + x.nota : '') + '\n— Turnos y Normativa Policial')}">Compartir</button>
    ${norma ? officialBtn(norma.url, 'Ver norma oficial en el BOE') : ''}`, favoritasArticulos, 'favoritasArticulos');
}
function renderArticulos(root) {
  const list = ARTICULOS;
  const normasConArt = ESTATAL.filter(n => artCount[n.id]).map(n => {
    const f = list.find(x => x.normaId === n.id);
    return { id: n.id, label: (f ? f.norma : n.nombre) + ' (' + artCount[n.id] + ')' };
  });
  root.innerHTML = `<input type="search" id="q" placeholder="Buscar código, artículo o hecho… (ej. SC 36.6)">
    <div class="filters"><select id="artNorma"><option value="">Todas las normas</option>${
      normasConArt.map(n => `<option value="${esc(n.id)}" ${n.id === artNormaFilter ? 'selected' : ''}>${esc(n.label)}</option>`).join('')}</select>
    <select id="artGrav"><option value="">Toda gravedad</option><option>Leve</option><option>Grave</option><option>Muy grave</option></select>
    <select id="onlyFav"><option value="">Todas</option><option value="1">★ Favoritas</option></select></div>
    <p class="count" id="cnt"></p><div id="list"></div>`;
  const draw = () => {
    const q = norm($('#q').value), nf = $('#artNorma').value, g = $('#artGrav').value, of = $('#onlyFav').value;
    artNormaFilter = nf;
    const res = list.filter(x => (!nf || x.normaId === nf) && gravMatch(x.gravedad, g) && (!of || favoritasArticulos.has(x.codigo)) &&
      (!q || norm([x.codigo, x.articulo, x.conducta, x.norma, x.gravedad, x.sancion, x.medidas, x.nota].join(' ')).includes(q)));
    $('#cnt').textContent = res.length + ' de ' + list.length + ' artículos sancionadores · toca una ficha para verla completa';
    $('#list').innerHTML = (res.slice(0, 300).map(x => `<div class="row" data-i="${list.indexOf(x)}">${favBtn(x.codigo, favoritasArticulos)}<h3>${esc(x.codigo)}</h3>
      <p><span class="badge ${gravCls(x.gravedad)}">${esc(x.gravedad || '')}</span><span class="badge">${esc(x.norma || '')}</span></p>
      <p>${esc(x.conducta || '')}</p>
      <p><b>Sanción:</b> ${esc(x.sancion || '—')}</p>
      ${x.medidas ? `<p><b>Medidas:</b> ${esc(x.medidas)}</p>` : ''}</div>`).join('')
      + (res.length > 300 ? `<p class="count">Mostrando 300; afina la búsqueda.</p>` : '')) || `<p>Sin resultados.</p>`;
    bindFavs(root, draw, favoritasArticulos, 'favoritasArticulos');
    root.querySelectorAll('.row[data-i]').forEach(r => r.onclick = () => artDetail(list[+r.dataset.i]));
  };
  ['q', 'artNorma', 'artGrav', 'onlyFav'].forEach(id => $('#' + id).oninput = draw); draw();
}

/* ---------- Codificado de tráfico ---------- */
function traDetail(x) {
  const pp = x.sancion && !/sin reducción/i.test(x.nota || '') ? fmtH(x.sancion / 2) + ' €' : '—';
  const cls = x.gravedad === 'Muy grave' ? 'muy' : x.gravedad === 'Grave' ? 'grave' : 'leve';
  showDetail(`${favBtn(x.codigo, favoritas)}<h3>${esc(x.codigo)}</h3>
    <p><span class="badge ${cls}">${esc(x.gravedad || '')}</span><span class="badge">${esc(x.categoria || '')}</span></p>
    <p>${esc(x.conducta || '')}</p>
    <div class="kv">
      <b>Artículo</b><span>${esc(x.articulo || '—')}</span>
      <b>Gravedad</b><span>${esc(x.gravedad || '—')}</span>
      <b>Sanción</b><span>${x.sancion ? x.sancion + ' €' : 'ver nota'}</span>
      <b>Pronto pago</b><span>${pp}</span>
      <b>Puntos</b><span>${x.puntos || 0}</span>
    </div>
    ${x.nota ? `<p>${esc(x.nota)}</p>` : ''}
    <button class="copy" data-copy="${esc(x.codigo + ' · ' + (x.conducta || '') + ' · ' + (x.gravedad || '') + ' ' + (x.sancion ? x.sancion + ' €' : '') + (x.puntos ? ' · ' + x.puntos + ' puntos' : ''))}">Copiar ficha</button>
    <button class="copy" data-share="${esc(x.codigo + ' · ' + (x.conducta || '') + ' · ' + (x.gravedad || '') + ' ' + (x.sancion ? x.sancion + ' €' : '') + (x.puntos ? ' · ' + x.puntos + ' puntos' : '') + (x.articulo ? ' · art. ' + x.articulo : '') + '\n— Turnos y Normativa Policial')}">Compartir</button>`, favoritas, 'favoritas');
}
function renderTrafico() {
  const list = CODIFICADO;
  main.innerHTML = `<input type="search" id="q" placeholder="Buscar código, artículo o hecho… (ej. 94.2 acera)">
    <div class="filters"><select id="cat"><option value="">Todas las normas</option>${
      [...new Set(list.map(x => x.categoria).filter(Boolean))].sort().map(c => `<option>${esc(c)}</option>`).join('')}</select>
    <select id="grav"><option value="">Toda gravedad</option><option>Leve</option><option>Grave</option><option>Muy grave</option></select>
    <select id="onlyFav"><option value="">Todas</option><option value="1">★ Favoritas</option></select></div>
    <p class="count" id="cnt"></p><div id="list"></div>`;
  const draw = () => {
    const q = norm($('#q').value), cat = $('#cat').value, g = $('#grav').value, of = $('#onlyFav').value;
    const res = list.filter(x => (!cat || x.categoria === cat) && (!g || x.gravedad === g) && (!of || favoritas.has(x.codigo)) &&
      (!q || norm([x.codigo, x.articulo, x.conducta, x.categoria].join(' ')).includes(q)));
    $('#cnt').textContent = res.length + ' de ' + list.length + ' infracciones · toca una ficha para verla completa';
    $('#list').innerHTML = res.slice(0, 300).map(x => {
      const cls = x.gravedad === 'Muy grave' ? 'muy' : x.gravedad === 'Grave' ? 'grave' : 'leve';
      return `<div class="row" data-i="${list.indexOf(x)}">${favBtn(x.codigo, favoritas)}<h3>${esc(x.codigo)}</h3>
      <p><span class="badge ${cls}">${esc(x.gravedad || '')}</span><span class="badge">${x.sancion ? x.sancion + ' €' : 'ver nota'}</span>${
        x.puntos ? `<span class="badge">${x.puntos} puntos</span>` : ''}<span class="badge">${esc(x.categoria || '')}</span></p>
      <p>${esc(x.conducta || '')}</p></div>`;
    }).join('')
      + (res.length > 300 ? `<p class="count">Mostrando 300; afina la búsqueda.</p>` : '') || `<p>Sin resultados.</p>`;
    bindFavs(main, draw, favoritas, 'favoritas');
    main.querySelectorAll('.row[data-i]').forEach(r => r.onclick = () => traDetail(list[+r.dataset.i]));
  };
  ['q', 'cat', 'grav', 'onlyFav'].forEach(id => $('#' + id).oninput = draw); draw();
}

/* ---------- Personalizar foto y título ---------- */
const DEFAULT_TITLE = 'Turnos y Normativa Policial', DEFAULT_PHOTO = 'cabecera.jpg';
const OLD_DEFAULT_TITLES = [];
function personalizacion() { const c = store.get('personalizacion', {}); return (c && typeof c === 'object') ? c : {}; }
function applyCustom() {
  const c = personalizacion();
  const saved = (c.titulo && String(c.titulo).trim()) ? String(c.titulo).trim() : '';
  const t = saved ? saved : DEFAULT_TITLE;
  const h = $('#appTitle'); if (h) h.textContent = t;
  document.title = t;
  const img = $('#headerImg'); if (img) { img.src = c.foto ? c.foto : DEFAULT_PHOTO; img.style.objectPosition = c.foto ? 'center 62%' : '67% center'; }
}
function saveCustom(patch) {
  const c = Object.assign({}, personalizacion(), patch);
  Object.keys(c).forEach(k => { if (!c[k]) delete c[k]; });
  store.set('personalizacion', c);
  applyCustom();
  return c;
}
function openCustomize() {
  const dlg = $('#customDlg'), c = personalizacion();
  dlg.innerHTML = aspaHtml('customXClose') + `<h3>Personalizar</h3>
  <p>Cambia la foto de cabecera y el título de la aplicación. Se guardan en tu móvil y se mantienen al instalar versiones nuevas.</p>
  <img id="customPreview" src="${c.foto ? esc(c.foto) : DEFAULT_PHOTO}" alt="Foto de cabecera actual">
  <label class="flabel" for="customTitle">Título de la aplicación</label>
  <input type="text" id="customTitle" maxlength="60" value="${esc((c.titulo && String(c.titulo).trim()) ? c.titulo : DEFAULT_TITLE)}">
  <label class="flabel" for="customPhoto">Foto de cabecera</label>
  <input type="file" id="customPhoto" accept="image/*" style="width:100%;padding:12px;border-radius:12px;border:1px solid var(--line);background:var(--card);font-size:15px;margin-bottom:10px">
  <p class="custommsg" id="customMsg"></p>
  <div class="btnrow"><button class="primary" id="customSaveTitle">Guardar título</button><button class="ghost" id="customClose">Cerrar</button></div>
  <div class="btnrow"><button class="ghost" id="customResetTitle">Restablecer título</button><button class="ghost" id="customResetPhoto">Restablecer foto</button></div>
  <h2 class="sec">Normativa</h2>
  <p id="normInfo">${esc(textoInfoNormativa())}</p>
  <div class="btnrow"><button class="ghost" id="normCheckBtn">Buscar actualizaciones</button></div>
  <p class="custommsg" id="normMsg"></p>
  <h2 class="sec">Aviso y privacidad</h2>
  <p>Aplicación no oficial, herramienta de apoyo. No representa a ningún cuerpo policial ni administración. El contenido es orientativo: contrasta siempre el texto oficial vigente en el BOE.</p>
  <div class="btnrow"><button class="ghost" id="privacyBtn">Política de privacidad</button></div>`;
  const msg = t => { const m = $('#customMsg'); if (m) m.textContent = t; };
  $('#customClose').onclick = () => dlg.close();
  $('#customXClose').onclick = () => dlg.close();
  $('#customSaveTitle').onclick = () => {
    const v = $('#customTitle').value.trim();
    try { saveCustom({ titulo: v && v !== DEFAULT_TITLE && !OLD_DEFAULT_TITLES.includes(v) ? v : null }); msg('Título guardado ✓'); }
    catch (e) { msg('No se pudo guardar el título en el móvil.'); }
  };
  $('#customResetTitle').onclick = () => {
    try { saveCustom({ titulo: null }); $('#customTitle').value = DEFAULT_TITLE; msg('Título original restablecido ✓'); }
    catch (e) { msg('No se pudo restablecer el título.'); }
  };
  $('#customResetPhoto').onclick = () => {
    try { saveCustom({ foto: null }); $('#customPreview').src = DEFAULT_PHOTO; msg('Foto original de la patrulla restablecida ✓'); }
    catch (e) { msg('No se pudo restablecer la foto.'); }
  };
  $('#normCheckBtn').onclick = async () => {
    const btn = $('#normCheckBtn'), nmsg = t => { const m = $('#normMsg'); if (m) m.textContent = t; };
    btn.disabled = true; nmsg('Comprobando si hay normativa nueva…');
    const r = await comprobarActualizacionNormativa(true);
    btn.disabled = false; actualizarInfoNormativa();
    if (r.estado === 'actualizada') nmsg(`Normativa actualizada a la versión ${r.version} ✓`);
    else if (r.estado === 'sin-novedades') nmsg('Ya tienes la normativa más reciente; no se ha descargado nada.');
    else if (r.estado === 'sin-activar') nmsg('La actualización automática aún no está activada en esta versión.');
    else if (r.estado === 'en-curso') nmsg('Ya hay una comprobación en curso.');
    else nmsg('No se pudo comprobar (¿sin conexión?). Se sigue con la normativa instalada.');
  };
  $('#privacyBtn').onclick = () => showDetail(`<h3>Política de privacidad</h3>
    <p>Esta aplicación no recopila, no transmite ni comparte datos personales. Tus turnos, notas y favoritas se guardan únicamente en el almacenamiento local de tu dispositivo y se eliminan al desinstalar la aplicación o borrar sus datos. Si personalizas la cabecera, el título y la foto que elijas se guardan también solo en tu dispositivo, sin subirse a ningún servidor.</p>
    <p>Responsable: David Zuil<br>Contacto: david.zuil.pl@gmail.com</p>`);
  $('#customPhoto').onchange = e => {
    const f = e.target.files && e.target.files[0]; if (!f) return;
    msg('Preparando la foto…');
    const url = URL.createObjectURL(f), im = new Image();
    im.onload = () => {
      URL.revokeObjectURL(url);
      const tries = [[1200, .82], [1000, .75], [800, .68], [640, .6], [480, .55]];
      let done = false;
      for (const [maxW, q] of tries) {
        const scale = Math.min(1, maxW / im.naturalWidth);
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(im.naturalWidth * scale));
        cv.height = Math.max(1, Math.round(im.naturalHeight * scale));
        cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
        const data = cv.toDataURL('image/jpeg', q);
        if (data.length > 1800000) continue;
        try { saveCustom({ foto: data }); $('#customPreview').src = data; msg('Foto guardada ✓'); done = true; break; }
        catch (err) { /* no cabe: probar más pequeña */ }
      }
      if (!done) msg('Esa foto es demasiado grande para guardarla en la app. Prueba con otra imagen.');
    };
    im.onerror = () => { URL.revokeObjectURL(url); msg('No se pudo leer esa imagen. Prueba con otra foto.'); };
    im.src = url;
  };
  if (!dlg.open) dlg.showModal();
}

/* ---------- Petición de valoración tras uso real ----------
   Nunca en la primera apertura. Se pide una vez cuando se cumplen
   5 días desde la primera apertura o 10 aperturas (lo primero que
   ocurra). «Ahora no» pospone 14 días y solo se vuelve a pedir una
   vez más; tras valorar o posponer la segunda vez no se molesta más.
   Todo se guarda solo en el móvil (clave 'valoracion'). */
const VALORACION_DIAS = 5, VALORACION_APERTURAS = 10, VALORACION_POSPONER_MS = 14 * 24 * 3600 * 1000;
function debePedirValoracion(v, ahora) {
  if (!v || v.estado === 'hecha') return false;
  if ((v.aperturas || 0) < 2) return false; // nunca en la primera apertura
  if (v.pospuestaHasta && ahora < v.pospuestaHasta) return false;
  const dias = (ahora - (v.primeraApertura || ahora)) / 86400000;
  return dias >= VALORACION_DIAS || (v.aperturas || 0) >= VALORACION_APERTURAS;
}
function registrarAperturaValoracion(ahora) {
  let v = store.get('valoracion', null);
  if (!v || typeof v !== 'object') v = { primeraApertura: ahora, aperturas: 0, estado: 'pendiente', vecesPospuesta: 0 };
  v.aperturas = (v.aperturas || 0) + 1;
  if (!v.primeraApertura) v.primeraApertura = ahora;
  try { store.set('valoracion', v); } catch (e) {}
  return v;
}
function abrirFichaPlay() {
  const market = 'market://details?id=es.turnosynormativa.policial';
  const web = 'https://play.google.com/store/apps/details?id=es.turnosynormativa.policial';
  const t0 = Date.now();
  try { window.location.href = market; } catch (e) {}
  setTimeout(() => { if (!document.hidden && Date.now() - t0 < 3000) window.open(web, '_blank', 'noopener'); }, 1200);
  return market;
}
function pedirValoracionSiToca() {
  const ahora = Date.now();
  const v = registrarAperturaValoracion(ahora);
  if (!debePedirValoracion(v, ahora)) return false;
  setTimeout(() => {
    const dlg = $('#detailDlg');
    if (!dlg || dlg.open) return;
    dlg.innerHTML = aspaHtml('valClose') + `<h3>¿Te está ayudando la app?</h3>
      <p>Si «Turnos y Normativa Policial» te sirve en el servicio, una valoración en Google Play ayuda a que otros compañeros la encuentren. Gracias.</p>
      <div class="btnrow"><button class="primary" id="valOk">Valorar en Google Play</button><button class="ghost" id="valLater">Ahora no</button></div>`;
    const guardar = patch => { try { store.set('valoracion', Object.assign({}, store.get('valoracion', v), patch)); } catch (e) {} };
    $('#valOk').onclick = () => { guardar({ estado: 'hecha' }); dlg.close(); abrirFichaPlay(); };
    const posponerValoracion = () => {
      const veces = (v.vecesPospuesta || 0) + 1;
      if (veces >= 2) guardar({ estado: 'hecha', vecesPospuesta: veces });
      else guardar({ vecesPospuesta: veces, pospuestaHasta: Date.now() + VALORACION_POSPONER_MS });
      dlg.close();
    };
    $('#valLater').onclick = posponerValoracion;
    $('#valClose').onclick = posponerValoracion;
    if (!dlg.open) dlg.showModal();
  }, 1500);
  return true;
}
window.__valoracion = { debePedirValoracion: debePedirValoracion, registrarAperturaValoracion: registrarAperturaValoracion, abrirFichaPlay: abrirFichaPlay, compartirFicha: compartirFicha };

const gear = $('#gearBtn'); if (gear) gear.onclick = openCustomize;
applyCustom();
render();
pedirValoracionSiToca();
// En segundo plano, sin bloquear: aplicar la normativa guardada si es
// distinta de la embebida y comprobar (máx. 1 vez/día) si hay una nueva.
cargarNormativaGuardada()
  .then(() => comprobarActualizacionNormativa(false))
  .catch(() => {});
