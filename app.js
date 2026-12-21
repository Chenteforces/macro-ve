/* Macro VE — app. Dibuja lo que define data/datos.json (generado por scripts/exportar_app.py). */
'use strict';

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const ROM = ['I', 'II', 'III', 'IV'];
const ICONOS = {
  home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
  precios: '<path d="M20 12l-8 8-9-9V3h8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  dinero: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 10v4M18 10v4"/>',
  bancos: '<path d="M3 10l9-6 9 6"/><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8"/><path d="M3 20h18"/>',
  economia: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  noticias: '<path d="M4 5h13v14a1 1 0 001 1H5a1 1 0 01-1-1z"/><path d="M17 9h3v10a1 1 0 01-2 0"/><path d="M7 9h7M7 12.5h7M7 16h4"/>',
};
const CATS = ['Cambiario', 'Precios', 'Petróleo y energía', 'Finanzas y banca', 'Fiscal', 'Comercio exterior',
  'Política económica', 'Empresas e inversión', 'Internacional'];

const S = { datos: null, sec: 0, sub: {}, rangos: {}, bancosTodos: false, noticias: [], notaAbierta: null, vistoPrevio: '' };

// ------------------------------------------------------------------ utilidades
const $ = (sel) => document.querySelector(sel);
const el = (tag, attrs = {}, html = '') => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (html) e.innerHTML = html;
  return e;
};
const svgEl = (tag, attrs = {}) => {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};
const nfCache = {};
const nf = (v, dec = 1) => {
  if (v === null || v === undefined || Number.isNaN(v)) return '–';
  const k = dec;
  nfCache[k] = nfCache[k] || new Intl.NumberFormat('es-VE', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  return nfCache[k].format(v).replace('-', '−');
};
const fecha = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
function etiqueta(d, freq, corto = false) {
  const y = d.getFullYear(), m = d.getMonth();
  if (freq === 'trimestral') return `${ROM[Math.floor(m / 3)]}T-${corto ? String(y).slice(2) : y}`;
  if (freq === 'mensual') return `${MESES[m]}-${corto ? String(y).slice(2) : y}`;
  return `${String(d.getDate()).padStart(2, '0')}-${MESES[m]}-${corto ? String(y).slice(2) : y}`;
}
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const color = (slot) => css(`--s${slot}`) || '#257de0';
const guardar = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* sin almacenamiento */ } };
const leer = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };

function ticksBonitos(min, max, n = 5) {
  if (min === max) { const d = Math.abs(min) || 1; min -= d * 0.1; max += d * 0.1; }
  const paso0 = (max - min) / n;
  const mag = Math.pow(10, Math.floor(Math.log10(paso0)));
  const f = paso0 / mag;
  const paso = (f >= 5 ? 10 : f >= 2 ? 5 : f >= 1 ? 2 : 1) * mag;
  const ini = Math.floor(min / paso) * paso, fin = Math.ceil(max / paso) * paso;
  const t = [];
  for (let x = ini; x <= fin + paso / 2; x += paso) t.push(Math.round(x / paso) * paso);
  return { ticks: t, min: ini, max: fin, paso };
}
const decEje = (paso) => (paso >= 1 ? 0 : paso >= 0.1 ? 1 : 2);

// ------------------------------------------------------------------ carga
// Datos: red (2 intentos) → copia del service worker → última copia guardada en el teléfono. Así la app abre
// aunque la conexión falle o GitHub responda mal un momento.
async function bajarDatos() {
  let ultimoError = '';
  for (const url of ['data/datos.json', `data/datos.json?r=${Date.now()}`]) {
    try {
      const r = await fetch(url, { cache: 'no-cache' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = await r.json();
      if (!d || !Array.isArray(d.secciones)) throw new Error('archivo incompleto');
      return { d };
    } catch (e) { ultimoError = e.message || String(e); }
  }
  return { error: ultimoError };
}
async function cargar() {
  const { d: deRed, error } = await bajarDatos();
  if (deRed) {
    S.datos = deRed;
    guardar('datos-copia', JSON.stringify(deRed));
  } else {
    try { S.datos = JSON.parse(leer('datos-copia') || 'null'); } catch (e) { S.datos = null; }
    if (!S.datos) {
      $('#contenido').innerHTML = `<div class="card"><h4>No se pudieron cargar los datos</h4><p class="fuente">Revisa la conexión a internet y toca Reintentar.<br>Detalle: ${esc(error)}</p><button type="button" class="btn-pri" id="reintentar" style="margin-top:12px;padding:0 20px">Reintentar</button></div>`;
      $('#reintentar').onclick = () => { $('#contenido').innerHTML = ''; cargar(); };
      return;
    }
    S.sinConexion = true;
  }
  const g = S.datos.generado || '';
  const [d, h] = g.split(' ');
  $('#actualizado').textContent = (d ? `Actualizado ${etiqueta(fecha(d), 'diaria')} ${(h || '').slice(0, 5)}` : '') + (S.sinConexion ? ' · sin conexión' : '');
  // sección de noticias (sus datos vienen aparte, de data/noticias.json, que actualiza la nube cada ~30 min)
  S.datos.secciones.splice(1, 0, { id: 'noticias', nombre: 'Noticias', icono: 'noticias', especial: true, subs: [{ id: 'todas', titulo: 'Todas' }] });
  S.vistoPrevio = leer('noticias-visto') || '';
  S.visto = S.vistoPrevio;
  leerRuta();
  dibujarNav();
  dibujar();
  cargarNoticias();
  cargarTasas(true).then(() => { if (S.tasas && S.vista !== 'noticias' && S.vista !== 'calculadora') dibujar(); });
}

async function cargarNoticias() {
  try {
    const r = await fetch('data/noticias.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error(r.status);
    S.noticias = (await r.json()).notas || [];
  } catch (e) { return; }
  S.noticias.sort((a, b) => (b.publicado || '').localeCompare(a.publicado || ''));
  const sec = S.datos.secciones.find((x) => x.id === 'noticias');
  const presentes = new Set(S.noticias.map((n) => n.categoria));
  sec.subs = [{ id: 'todas', titulo: 'Todas' }].concat(CATS.filter((c) => presentes.has(c)).map((c) => ({ id: slug(c), titulo: c, cat: c })));
  dibujarNav();
  if (enNoticias()) dibujar();
}
const slug = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
const enNoticias = () => S.datos && S.vista === 'noticias';
const noLeidas = () => (S.visto ? S.noticias.filter((n) => (n.generado || '') > S.visto).length : 0);
// al volver a la app (p. ej. desde un aviso) se buscan noticias nuevas
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !S.datos) return;
  cargarNoticias();
  cargarTasas(true).then(() => { if (S.tasas && S.vista !== 'noticias' && S.vista !== 'calculadora') dibujar(); });
});

// ------------------------------------------------------------------ navegación
// Tres vistas, como la app de indicadores de un banco central:
//   #inicio                 franja + resumen del día
//   #indicadores            lista de indicadores en mosaicos
//   #<seccion>/<indicador>  página de un indicador (con "volver a Indicadores")
//   #noticias[/<categoria|nota>]
const GRUPOS = [
  { titulo: 'Precios y tipo de cambio', ids: ['inflacion', 'cambio'] },
  { titulo: 'Monetario y financiero', ids: ['liquidez', 'credito', 'tasas', 'bancos'] },
  { titulo: 'Actividad, fiscal y sector externo', ids: ['pib', 'fiscal', 'reservas', 'externo'] },
];
const NOMBRES = { tasas: 'Tasas de interés', externo: 'Sector externo', fiscal: 'Recaudación fiscal', pib: 'PIB y actividad' };
const ICONOS_IND = {
  inflacion: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  cambio: '<path d="M12 2v20"/><path d="M17 6H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6"/>',
  liquidez: '<path d="M12 2.7l5.7 5.7a8 8 0 11-11.4 0z"/>',
  credito: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M6 15h4"/>',
  tasas: '<path d="M19 5L5 19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
  bancos: '<path d="M3 10l9-6 9 6"/><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8"/><path d="M3 20h18"/>',
  pib: '<path d="M2 20h20"/><path d="M4 20V10l5 3v-3l5 3V6h6v14"/>',
  fiscal: '<path d="M5 2h14v20l-3-2-2 2-2-2-2 2-2-2-3 2z"/><path d="M9 7h6M9 11h6M9 15h4"/>',
  reservas: '<path d="M3 20l2-6h6l2 6z"/><path d="M11 20l2-6h6l2 6z"/><path d="M7 14l2-6h6l2 6"/>',
  externo: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 010 18M12 3a14 14 0 000 18"/>',
};
const NAV = [
  { vista: 'inicio', nombre: 'Inicio', icono: ICONOS.home, hash: '#inicio' },
  { vista: 'indicadores', nombre: 'Indicadores', icono: '<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>', hash: '#indicadores' },
  { vista: 'noticias', nombre: 'Noticias', icono: ICONOS.noticias, hash: '#noticias' },
];
const idxSec = (id) => S.datos.secciones.findIndex((x) => x.id === id);

function leerRuta() {
  const [a, b] = location.hash.replace('#', '').split('/');
  const secs = S.datos.secciones;
  if (a === 'indicadores') { S.vista = 'indicadores'; return; }
  if (a === 'calculadora') { S.vista = 'calculadora'; return; }
  if (a === 'noticias') {
    S.vista = 'noticias'; S.sec = idxSec('noticias');
    const j = secs[S.sec].subs.findIndex((x) => x.id === b);
    if (j >= 0) S.sub.noticias = j;
    else if (b && b !== 'todas') { S.notaAbierta = b; S.sub.noticias = 0; } // enlace de un aviso
    return;
  }
  const i = idxSec(a);
  if (i > 0 && !secs[i].especial) {
    S.vista = 'detalle'; S.sec = i;
    const j = secs[i].subs.findIndex((x) => x.id === b);
    S.sub[a] = Math.max(0, j);
    return;
  }
  S.vista = 'inicio'; S.sec = idxSec('inicio');
}
// navegar: cambia el hash (el botón "atrás" del teléfono funciona); el evento hashchange dibuja
function navegar(hash) {
  if (location.hash === hash) { leerRuta(); dibujarNav(); dibujar(); return; }
  location.hash = hash;
}
function irA(i, j) {  // usado por las pestañas de categorías de noticias
  const sec = S.datos.secciones[i];
  const sub = sec.subs[j || 0];
  history.replaceState(null, '', sec.id === 'noticias' ? `#noticias/${sub.id}` : `#${sec.id}/${sub.id}`);
  leerRuta(); dibujarNav(); dibujar();
  window.scrollTo({ top: 0 });
}
function dibujarNav() {
  const nav = $('#nav');
  nav.innerHTML = '';
  const activa = S.vista === 'detalle' || S.vista === 'calculadora' ? 'indicadores' : S.vista;
  NAV.forEach((n) => {
    const b = el('button', { type: 'button', 'aria-label': n.nombre });
    if (n.vista === activa) b.setAttribute('aria-current', 'page');
    const nl = n.vista === 'noticias' && activa !== 'noticias' ? noLeidas() : 0;
    b.innerHTML = `<span class="pill"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${n.icono}</svg>${nl ? `<span class="badge">${nl > 9 ? '9+' : nl}</span>` : ''}</span>${n.nombre}`;
    b.onclick = () => navegar(n.hash);
    nav.appendChild(b);
  });
}

function dibujarIndicadores(cont) {
  cont.appendChild(el('section', { class: 'intro' }, '<h2>Indicadores</h2><p>Elige un indicador para ver su último dato, las claves del momento y su evolución histórica.</p>'));
  const porId = {};
  S.datos.secciones.forEach((s) => { if (!s.especial && s.id !== 'inicio') s.subs.forEach((sb) => { porId[sb.id] = { sec: s.id, sub: sb }; }); });
  GRUPOS.forEach((g, gi) => {
    const items = g.ids.filter((id) => porId[id]);
    if (!items.length) return;
    cont.appendChild(el('h3', { class: 'grupo' }, g.titulo));
    if (gi === 0 && S.datos.series.tc_d) {
      const c = el('button', { type: 'button', class: 'tile-calc' },
        '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h8M8 11h.01M12 11h.01M16 11h.01M8 15h.01M12 15h.01M16 15v4M8 19h.01M12 19h.01"/></svg>' +
        '<span><span class="tt">Calculadora cambiaria</span><span class="tn">Convierte Bs ↔ US$ al oficial BCV y al paralelo, en cualquier fecha</span></span>' +
        '<svg class="ir" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>');
      c.onclick = () => navegar('#calculadora');
      cont.appendChild(c);
    }
    const grid = el('div', { class: 'tiles' });
    items.forEach((id) => {
      const { sec, sub } = porId[id];
      const k = (sub.kpis || [])[0];
      const t = el('button', { type: 'button', class: 'tile' },
        `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONOS_IND[id] || ''}</svg>` +
        `<span class="tt">${NOMBRES[id] || sub.titulo}</span>` +
        (k && k.v !== '–' ? `<span class="tv num">${k.v} <small>${k.u || ''}</small></span><span class="tn">${k.t}</span>` : '') +
        '<svg class="ir" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>');
      t.onclick = () => navegar(`#${sec}/${id}`);
      grid.appendChild(t);
    });
    cont.appendChild(grid);
  });
}

// ------------------------------------------------------------------ tasas en vivo (data/tasas.json, nube cada ~15 min)
// Binance P2P (promedio compra/venta) = dólar paralelo actual; BCV consultado 3 veces al día con su fecha valor.
const hoyCcs = () => diaCcs(new Date());
const URL_BINANCE = 'https://criptoya.com/api/binancep2p/USDT/VES/1';
async function cargarTasas(enVivo = false) {
  const pedidos = [fetch('data/tasas.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null)];
  if (enVivo) pedidos.push(fetch(URL_BINANCE, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  const [doc, vivo] = await Promise.all(pedidos);
  if (doc) S.tasas = doc;
  if (vivo && vivo.bid > 0 && vivo.ask > 0) {
    const hora = new Date((vivo.time ? vivo.time * 1000 : Date.now()));
    const b = { compra: vivo.bid, venta: vivo.ask, promedio: (vivo.bid + vivo.ask) / 2, hora: hora.toISOString(), vivo: true };
    if (vivo.ask < vivo.bid * 0.98) {  // puntas invertidas: anuncio atípico (mismo criterio que la nube)
      const ref = (S.tasas && S.tasas.binance && S.tasas.binance.promedio) || vivo.bid;
      b.promedio = Math.abs(vivo.bid - ref) <= Math.abs(vivo.ask - ref) ? vivo.bid : vivo.ask;
      b.atipico = true;
    }
    S.tasas = S.tasas || { bcv: [], binance_hist: [] };
    if (!S.tasas.binance || new Date(S.tasas.binance.hora) <= hora) S.tasas.binance = b;
  }
  aplicarTasas();
  return Boolean(doc || vivo);
}
// tasa oficial vigente en una fecha: la más reciente entre la serie de la base y las consultas al BCV de la nube
function oficialEn(iso) {
  const a = tasaEn('tc_d', iso);
  const lista = ((S.tasas && S.tasas.bcv) || []).filter((x) => x.fecha <= iso).sort((x, y) => (x.fecha < y.fecha ? 1 : -1));
  const b = lista[0] ? { f: lista[0].fecha, v: lista[0].valor } : null;
  if (a && b) return b.f >= a.f ? b : a;
  return a || b;
}
// tasa BCV ya publicada con fecha valor posterior a hoy (el BCV suele anunciar la del siguiente día hábil)
const proximaBCV = () => {
  const u = oficialEn('9999-12-31');
  return u && u.f > hoyCcs() ? { fecha: u.f, valor: u.v } : null;
};
// paralelo en una fecha: Binance P2P en vivo (hoy), su historial de la nube (últimos ~14 días) o la serie de la base
function paraleloEn(iso) {
  const t = S.tasas || {};
  const b = t.binance;
  if (b && iso >= diaCcs(new Date(b.hora))) return { f: diaCcs(new Date(b.hora)), v: b.promedio, bin: true, hora: new Date(b.hora), compra: b.compra, venta: b.venta, atipico: b.atipico };
  const h = (t.binance_hist || []).filter((p) => diaCcs(new Date(p[0])) <= iso);
  const serie = tasaEn('par_d', iso);
  if (h.length) {
    const p = h[h.length - 1], f = diaCcs(new Date(p[0]));
    if (!serie || f >= serie.f) return { f, v: p[1], bin: true, hora: new Date(p[0]) };
  }
  return serie;
}
const horaCorta = (d) => `${etiqueta(fecha(diaCcs(d)), 'diaria')} ${horaCcs(d)}`;
// los indicadores de Inicio y Tipo de cambio muestran las tasas más recientes de la nube
function aplicarTasas() {
  if (!S.datos || !S.tasas) return;
  const of = oficialEn('9999-12-31'), b = S.tasas.binance;  // última tasa BCV publicada, como en la base
  const ultimaBase = S.datos.series.tc_d.f[S.datos.series.tc_d.f.length - 1];
  S.datos.secciones.forEach((s) => (s.subs || []).forEach((sub) => (sub.kpis || []).forEach((k) => {
    if (!k._orig) k._orig = { v: k.v, n: k.n, d: k.d, s: k.s, g: k.g };
    if (/^(Dólar oficial BCV|Oficial BCV)$/.test(k.t) && of && of.f > ultimaBase) {
      Object.assign(k, { v: nf(of.v, 2), n: `valor ${etiqueta(fecha(of.f), 'diaria')}`, d: '', s: 0, g: 0 });
    }
    if (/^(Dólar paralelo|Paralelo)$/.test(k.t) && b) {
      Object.assign(k, { v: nf(b.promedio, 2), n: `Binance P2P · ${horaCorta(new Date(b.hora))}`, d: '', s: 0, g: 0 });
    }
    if (/^Brecha cambiaria$/.test(k.t) && b && of) {
      Object.assign(k, { v: nf((b.promedio / of.v - 1) * 100, 1), n: 'Binance P2P / oficial − 1', d: '', s: 0, g: 0 });
    }
  })));
}

// ------------------------------------------------------------------ calculadora cambiaria
// Tasa vigente en una fecha: el último dato publicado en esa fecha o antes (fines de semana y feriados).
function tasaEn(id, iso) {
  const s = S.datos.series[id];
  if (!s || !s.f.length || iso < s.f[0]) return null;
  let lo = 0, hi = s.f.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (s.f[m] <= iso) lo = m; else hi = m - 1; }
  return { f: s.f[lo], v: s.v[lo] };
}
// "1.234,56", "1234,56", "1234.56" y "18" se leen como números
function leerMonto(t) {
  t = String(t || '').trim().replace(/\s/g, '');
  if (!t) return null;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  const v = Number(t);
  return Number.isFinite(v) && v >= 0 ? v : null;
}
function dibujarCalculadora(cont) {
  const tc = S.datos.series.tc_d, hoy = hoyCcs();
  const tope = hoy > tc.f[tc.f.length - 1] ? hoy : tc.f[tc.f.length - 1];
  const C = S.calc = S.calc || { moneda: leer('calc-moneda') || 'usd', monto: '', fecha: hoy, fechaFija: false };
  if (!C.fechaFija) C.fecha = hoy;
  const v = el('button', { type: 'button', class: 'volver' }, '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>Indicadores');
  v.onclick = () => navegar('#indicadores');
  cont.appendChild(v);
  cont.appendChild(el('div', { class: 'sec-title' }, '<h2>Calculadora cambiaria</h2>'));
  const caja = el('section', { class: 'calc' }, `
    <div class="calc-fila">
      <label class="campo"><span>Fecha de consulta</span><input id="c-fecha" type="date" min="${tc.f[0]}" max="${tope}" value="${C.fecha}"></label>
      <div class="campo"><span>Moneda que tienes</span>
        <div class="seg" role="radiogroup" aria-label="Moneda que tienes">
          <button type="button" role="radio" data-m="bs">Bs</button><button type="button" role="radio" data-m="usd">US$</button>
        </div></div>
    </div>
    <label class="campo"><span id="c-lab">Monto</span><input id="c-monto" type="text" inputmode="decimal" autocomplete="off" placeholder="0" value="${esc(C.monto)}"></label>
    <div class="calc-res" aria-live="polite">
      <span class="res-lab" id="r-lab"></span>
      <div class="res-v"><span class="num" id="r-v">–</span><span class="res-u" id="r-u"></span></div>
      <p class="res-alt" id="r-alt"></p>
      <p class="res-alt" id="r-usdt"></p>
    </div>
    <p class="calc-tasas" id="c-tasas"></p>
    <div class="calc-bot"><button type="button" class="btn-pri" id="c-act">Actualizar tasas</button><button type="button" class="btn-sec" id="c-limpiar">Limpiar</button></div>
    <p class="fuente">Oficial: BCV (se consulta a las 9:00, 17:00 y 21:00). Paralelo: Binance P2P, promedio de compra y venta de USDT (vía CriptoYa), se actualiza cada ~15 min y en vivo al tocar «Actualizar tasas»; para fechas anteriores a las últimas dos semanas se usa el promedio de mercado de ve.dolarapi.com. Montos en bolívares actuales.</p>`);
  cont.appendChild(caja);
  const q = (s) => caja.querySelector(s);
  const calcular = () => {
    C.monto = q('#c-monto').value;
    caja.querySelectorAll('.seg button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.m === C.moneda)));
    const usd = C.moneda === 'usd';
    q('#c-lab').textContent = usd ? 'Monto en US$' : 'Monto en Bs';
    const of = oficialEn(C.fecha), pa = paraleloEn(C.fecha);
    const m = leerMonto(C.monto);
    if (!of) { q('#c-tasas').textContent = 'No hay tasas para esa fecha.'; return; }
    const nomPa = pa && pa.bin ? 'Binance P2P' : 'paralelo';
    let tasas = `Oficial BCV <b class="num">${nf(of.v, 2)}</b> (valor ${etiqueta(fecha(of.f), 'diaria')})`;
    if (pa) {
      tasas += pa.bin
        ? `<br>Binance P2P <b class="num">${nf(pa.v, 2)}</b> (${horaCorta(pa.hora)}${pa.compra ? `; compra ${nf(pa.compra, 2)} · venta ${nf(pa.venta, 2)}` : ''})` +
          (pa.atipico ? '<br><small>Las puntas de Binance están invertidas (posible anuncio atípico); se usa la más cercana a la última tasa válida.</small>' : '')
        : `<br>Paralelo <b class="num">${nf(pa.v, 2)}</b> (${etiqueta(fecha(pa.f), 'diaria')})`;
      tasas += `<br>Brecha ${nf((pa.v / of.v - 1) * 100, 1)}% · Bs por US$`;
    }
    const prox = proximaBCV();
    if (prox && C.fecha >= hoy) tasas += `<br>Nueva tasa BCV con valor ${etiqueta(fecha(prox.fecha), 'diaria')}: <b class="num">${nf(prox.valor, 2)}</b>`;
    q('#c-tasas').innerHTML = tasas;
    const base = pa || of, nomBase = pa ? nomPa : 'oficial BCV';
    q('#r-lab').textContent = usd ? `Resultado en Bs a ${nomBase}` : `Resultado en US$ a ${nomBase}`;
    q('#r-u').textContent = usd ? 'Bs' : 'US$';
    if (m === null) { q('#r-v').textContent = '–'; q('#r-alt').textContent = C.monto ? 'Escribe un monto válido, por ejemplo 1.250,50' : ''; q('#r-usdt').textContent = ''; return; }
    if (usd) {
      q('#r-v').textContent = nf(m * base.v, 2);
      q('#r-alt').innerHTML = pa ? `Al oficial BCV serían <b class="num">${nf(m * of.v, 2)} Bs</b> · diferencia ${nf(m * (pa.v - of.v), 2)} Bs` : '';
      q('#r-usdt').innerHTML = pa ? `Si te pagan esos US$ en bolívares al BCV, a ${nomPa} equivalen a <b class="num">${nf(m * of.v / pa.v, 2)} ${pa.bin ? 'USDT' : 'US$'}</b>` : '';
    } else {
      q('#r-v').textContent = nf(m / base.v, 2);
      q('#r-alt').innerHTML = pa ? `Al oficial BCV serían <b class="num">${nf(m / of.v, 2)} US$</b>` : '';
      q('#r-usdt').textContent = '';
    }
  };
  q('#c-monto').addEventListener('input', calcular);
  q('#c-fecha').addEventListener('change', (e) => { C.fecha = e.target.value || hoy; C.fechaFija = C.fecha !== hoy; calcular(); });
  caja.querySelectorAll('.seg button').forEach((b) => (b.onclick = () => { C.moneda = b.dataset.m; guardar('calc-moneda', C.moneda); calcular(); }));
  q('#c-limpiar').onclick = () => { C.monto = ''; C.fecha = hoy; C.fechaFija = false; q('#c-monto').value = ''; q('#c-fecha').value = hoy; calcular(); q('#c-monto').focus(); };
  const actualizar = async (manual) => {
    const b = q('#c-act');
    if (manual) { b.disabled = true; b.textContent = 'Actualizando…'; }
    const ok = await cargarTasas(true);
    if (!document.body.contains(caja)) return;
    if (manual && !ok) { b.disabled = false; b.textContent = 'Sin conexión, reintentar'; return; }
    b.disabled = false; b.textContent = 'Actualizar tasas';
    calcular();
  };
  q('#c-act').onclick = () => actualizar(true);
  calcular();
  actualizar(false);  // al abrir, la tasa de Binance en vivo
}

// ------------------------------------------------------------------ contenido
function dibujar() {
  const cont = $('#contenido');
  cont.innerHTML = '';
  cont.classList.remove('con-franja');
  const tabs = $('#subtabs'), tin = $('#subtabs-in');
  tin.innerHTML = '';
  tabs.hidden = true;
  if (S.vista === 'indicadores') { dibujarIndicadores(cont); return; }
  if (S.vista === 'calculadora') { dibujarCalculadora(cont); return; }
  const sec = S.datos.secciones[S.sec];
  const j = S.sub[sec.id] || 0;
  if (S.vista === 'noticias') {  // solo noticias usa pestañas (categorías)
    tabs.hidden = sec.subs.length < 2;
    sec.subs.forEach((sb, k) => {
      const c = el('button', { class: 'chip', role: 'tab', 'aria-selected': String(k === j), type: 'button' }, sb.titulo);
      c.onclick = () => irA(S.sec, k);
      tin.appendChild(c);
    });
  }
  const sub = sec.subs[j] || sec.subs[0];
  if (sec.especial) { dibujarNoticias(cont, sub); return; }
  if (S.vista === 'detalle') {
    const v = el('button', { type: 'button', class: 'volver' }, '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>Indicadores');
    v.onclick = () => navegar('#indicadores');
    cont.appendChild(v);
  }
  const t = el('div',{ class: 'sec-title' }, `<h2>${S.vista === 'detalle' ? (NOMBRES[sub.id] || sub.titulo) : sub.titulo}</h2>${sub.mes ? `<span>Ranking ${sub.mes}</span>` : ''}`);
  cont.appendChild(t);
  cont.appendChild(kpis(sub.kpis));
  cont.classList.toggle('con-franja', sec.id === 'inicio');
  if (sec.id === 'inicio') {
    cont.insertBefore(el('section', { class: 'franja' }, '<h2>Indicadores económicos de Venezuela</h2><p>El último dato de inflación, tipo de cambio, crédito, reservas y actividad, con su contexto. Toca una cifra para ver su detalle.</p>'), cont.firstChild);
    // cada cifra lleva a su sección
    const destino = [[/inflaci/i, 'precios', 'inflacion'], [/d[oó]lar|brecha/i, 'precios', 'cambio'], [/reservas/i, 'economia', 'reservas'],
      [/cr[eé]dito|cartera/i, 'dinero', 'credito'], [/pib/i, 'economia', 'pib'], [/seniat|recaud/i, 'economia', 'fiscal']];
    cont.querySelectorAll('.kpi').forEach((k) => {
      const t = k.querySelector('.kpi-t').textContent;
      const d = destino.find(([re]) => re.test(t));
      if (!d) return;
      k.dataset.ir = '1';
      k.insertAdjacentHTML('beforeend', '<svg class="ir" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>');
      k.onclick = () => navegar(`#${d[1]}/${d[2]}`);
    });
  }
  if (sub.claves && sub.claves.length) {
    cont.appendChild(el('section', { class: 'claves' }, `<h3>Claves</h3><ul>${sub.claves.map((c) => `<li>${c}</li>`).join('')}</ul>`));
  }
  if (sub.tabla) cont.appendChild(tablaBancos(sub.tabla));
  sub.graficos.forEach((g, k) => cont.appendChild(tarjeta(g, `${sub.id}-${k}`)));
  if (sub.fuente) cont.appendChild(el('p', { class: 'fuente' }, `Fuente: ${sub.fuente}`));
  requestAnimationFrame(redibujarGraficos);
}

// ------------------------------------------------------------------ noticias
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const diaCcs = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Caracas' }).format(d);
const horaCcs = (d) => new Intl.DateTimeFormat('es-VE', { timeZone: 'America/Caracas', hour: 'numeric', minute: '2-digit' }).format(d);
function etiquetaDia(d) {
  const hoy = diaCcs(new Date()), ayer = diaCcs(new Date(Date.now() - 864e5)), k = diaCcs(d);
  if (k === hoy) return 'Hoy';
  if (k === ayer) return 'Ayer';
  const [y, m, dd] = k.split('-').map(Number);
  return `${dd} de ${['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'][m - 1]}${y !== new Date().getFullYear() ? ' ' + y : ''}`;
}
function hace(d) {
  const min = (Date.now() - d.getTime()) / 6e4;
  if (min < 1) return 'ahora';
  if (min < 60) return `hace ${Math.round(min)} min`;
  if (min < 24 * 60) return `hace ${Math.round(min / 60)} h`;
  return horaCcs(d);
}

function dibujarNoticias(cont, sub) {
  cont.appendChild(el('div', { class: 'sec-title' }, `<h2>Noticias</h2><span>Más recientes primero</span>`));
  const lista = S.noticias.filter((n) => !sub.cat || n.categoria === sub.cat);
  if (!lista.length) {
    cont.appendChild(el('div', { class: 'vacio' }, S.noticias.length ? 'No hay noticias en esta categoría.'
      : 'Todavía no hay noticias publicadas.<br>El portal revisa las fuentes cada 15 minutos.'));
    return;
  }
  let diaActual = '';
  lista.forEach((n) => {
    const f = new Date(n.publicado);
    const dia = etiquetaDia(f);
    if (dia !== diaActual) { cont.appendChild(el('div', { class: 'dia' }, dia)); diaActual = dia; }
    const art = el('article', { class: `nota${n.puntaje >= 10 ? ' destacada' : ''}${S.notaAbierta === n.id ? ' abierta' : ''}`, id: `n-${n.id}` });
    const nueva = (n.generado || '') > S.vistoPrevio && S.vistoPrevio;
    const url = /^https?:\/\//.test(n.url || '') ? n.url : '';
    if (n.tipo === 'titular') {  // solo titular + enlace al medio
      art.classList.add('titular');
      art.innerHTML =
        `<div class="nota-meta"><span class="cat">${esc(n.categoria)}</span><span>${esc(hace(f))}</span>${nueva ? '<span class="nueva">Nueva</span>' : ''}</div>` +
        `<a class="tit-link" href="${esc(url || '#')}" target="_blank" rel="noopener"><h3>${esc(n.titular)}</h3>` +
        `<span class="src">${esc(n.fuente)} <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17L17 7M8 7h9v9"/></svg></span></a>`;
      cont.appendChild(art);
      return;
    }
    art.innerHTML =
      `<div class="nota-meta"><span class="cat">${esc(n.categoria)}</span><span>${esc(hace(f))} · ${esc(n.fuente)}</span>${nueva ? '<span class="nueva">Nueva</span>' : ''}</div>` +
      `<h3>${esc(n.titular)}</h3>` + (n.bajada ? `<p class="bajada">${esc(n.bajada)}</p>` : '') +
      (n.dato && n.dato.v ? `<div class="dato"><b>${esc(n.dato.v)}</b><span>${esc(n.dato.t)}</span></div>` : '') +
      `<div class="det">${(n.cuerpo || []).map((p) => `<p>${esc(p)}</p>`).join('')}` +
      (n.importa ? `<div class="importa"><b>Por qué importa</b>${esc(n.importa)}</div>` : '') +
      (url ? `<a class="src" href="${esc(url)}" target="_blank" rel="noopener">Leer en ${esc(n.fuente)} ↗</a>` : '') +
      `<p class="ia">Nota redactada con IA a partir de ${esc(n.fuente)}${n.solo_titular ? ' (solo con el titular disponible)' : ''}. Verifica las cifras en la fuente original.</p></div>` +
      `<button class="leer" type="button">${S.notaAbierta === n.id ? 'Cerrar' : 'Leer nota'}</button>`;
    art.querySelector('.leer').onclick = () => {
      const abierta = art.classList.toggle('abierta');
      art.querySelector('.leer').textContent = abierta ? 'Cerrar' : 'Leer nota';
    };
    cont.appendChild(art);
  });
  cont.appendChild(el('p', { class: 'fuente' }, 'Se revisan medios venezolanos y Google Noticias cada ~15 min; una IA elige hasta 5 titulares importantes por revisión. Toca un titular para leer la noticia en su medio. Las notas más antiguas fueron redactadas con IA.'));
  // marcar como leídas
  const max = S.noticias.reduce((a, n) => ((n.generado || '') > a ? n.generado : a), '');
  if (max) { S.visto = max; guardar('noticias-visto', max); }
  if (S.notaAbierta) {
    const destino = document.getElementById(`n-${S.notaAbierta}`);
    if (destino) requestAnimationFrame(() => destino.scrollIntoView({ block: 'start' }));
    S.notaAbierta = null;
  }
}

function kpis(lista) {
  const w = el('section', { class: 'kpis' });
  lista.forEach((k) => {
    const c = el('div', { class: `kpi${k.x ? ' hero' : ''}` });
    const cls = k.g === 1 ? 'good' : k.g === -1 ? 'bad' : '';
    const flecha = k.s === 1 ? '▲ ' : k.s === -1 ? '▼ ' : '';
    c.innerHTML = `<div class="kpi-t">${k.t}</div>` +
      (k.v !== '–' ? `<div class="kpi-v num">${k.v}<span class="u">${k.u || ''}</span></div>` : '') +
      (k.d ? `<div class="kpi-d ${cls}">${flecha}${k.d}</div>` : '') +
      (k.n ? `<div class="kpi-n">${k.n}</div>` : '');
    w.appendChild(c);
  });
  return w;
}

function tablaBancos(filas) {
  const card = el('section', { class: 'card' });
  card.innerHTML = '<div class="card-h"><div><h4>Ranking por cartera</h4><p>MM US$ · cuota de mercado · Δ cuota 12 meses</p></div></div>';
  const ul = el('ul', { class: 'bank-list' });
  const max = Math.max(...filas.map((f) => f.c || 0));
  const n = S.bancosTodos ? filas.length : 10;
  filas.slice(0, n).forEach((f) => {
    const dq = f.dq === null || f.dq === undefined ? '' : `<span class="${f.dq >= 0 ? 'pos' : 'neg'}">${f.dq >= 0 ? '▲' : '▼'} ${nf(Math.abs(f.dq), 1)} pp</span>`;
    const li = el('li', { class: 'bank' });
    li.innerHTML = `<span class="r">${f.r}</span><span class="nm">${f.b}</span><span class="val num">${nf(f.c, 1)}</span>` +
      `<span class="bar"><span style="width:${(100 * (f.c || 0) / max).toFixed(1)}%"></span></span>` +
      `<span class="meta num"><span>Cuota ${nf(f.q, 1)}%</span>${dq}<span>Real 12m ${f.vr === null ? '–' : nf(f.vr, 0) + '%'}</span><span>Cart./captac. ${f.ck === null ? '–' : nf(f.ck, 0) + '%'}</span></span>`;
    ul.appendChild(li);
  });
  card.appendChild(ul);
  if (filas.length > 10) {
    const b = el('button', { class: 'more', type: 'button' }, S.bancosTodos ? 'Ver menos' : `Ver los ${filas.length} bancos`);
    b.onclick = () => { S.bancosTodos = !S.bancosTodos; dibujar(); };
    card.appendChild(b);
  }
  return card;
}

// ------------------------------------------------------------------ tarjetas de gráficos
const RANGOS = { '1A': 1, '2A': 2, '3A': 3, '5A': 5, Todo: 100 };
function tarjeta(g, clave) {
  const card = el('section', { class: 'card' });
  const h = el('div', { class: 'card-h' }, `<div><h4>${g.titulo}</h4><p>${g.sub}</p></div>`);
  if (g.tipo !== 'hbar') {
    const r = el('div', { class: 'ranges', role: 'group', 'aria-label': 'Periodo' });
    const actual = S.rangos[clave] || g.rango || '3A';
    Object.keys(RANGOS).forEach((k) => {
      const b = el('button', { type: 'button', 'aria-pressed': String(k === actual) }, k);
      b.onclick = () => {
        S.rangos[clave] = k;
        r.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        dibujarGrafico(card.querySelector('.chart'), g, clave);
      };
      r.appendChild(b);
    });
    h.appendChild(r);
  }
  card.appendChild(h);
  const ch = el('div', { class: 'chart', 'data-clave': clave });
  ch._cfg = g;
  card.appendChild(ch);
  if (g.series && g.series.length > 1) {
    const lg = el('div', { class: 'legend' });
    g.series.forEach((s, i) => lg.appendChild(el('span', {}, `<i style="background:${color(s.color || i + 1)}"></i>${s.nombre}`)));
    card.appendChild(lg);
  }
  return card;
}
function redibujarGraficos() {
  document.querySelectorAll('.chart').forEach((c) => dibujarGrafico(c, c._cfg, c.dataset.clave));
}

function datosSerie(id, rango) {
  const s = S.datos.series[id];
  if (!s) return { x: [], y: [] };
  let x = s.f.map(fecha), y = s.v;
  const anios = RANGOS[rango] || 100;
  if (anios < 100 && x.length) {
    const fin = x[x.length - 1];
    const corte = new Date(fin.getFullYear() - anios, fin.getMonth(), fin.getDate());
    const i = x.findIndex((d) => d > corte);
    x = x.slice(Math.max(0, i)); y = y.slice(Math.max(0, i));
  }
  return { x, y };
}

function dibujarGrafico(cont, g, clave) {
  cont.innerHTML = '';
  if (g.tipo === 'hbar') return barrasH(cont, g);
  const rango = S.rangos[clave] || g.rango || '3A';
  const series = g.series.map((s, i) => ({ ...s, ...datosSerie(s.id, rango), col: color(s.color || i + 1) }))
    .filter((s) => s.x.length);
  if (!series.length) { cont.innerHTML = '<p class="fuente">Sin datos</p>'; return; }
  if (g.tipo === 'barra') barras(cont, g, series); else lineas(cont, g, series);
}

// ------------------------------------------------------------------ líneas
function lineas(cont, g, series) {
  const W = Math.max(280, cont.clientWidth), H = 230;
  const m = { l: 44, r: 52, t: 12, b: 26 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const xs = series.flatMap((s) => s.x.map((d) => d.getTime()));
  const ys = series.flatMap((s) => s.y);
  if (g.ref !== null && g.ref !== undefined) ys.push(g.ref);
  if (g.cero) ys.push(0);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const yt = ticksBonitos(Math.min(...ys), Math.max(...ys), 4);
  const X = (t) => m.l + (x1 === x0 ? iw / 2 : (t - x0) / (x1 - x0) * iw);
  const Y = (v) => m.t + ih - (v - yt.min) / (yt.max - yt.min) * ih;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': g.titulo });
  const dEje = decEje(yt.paso);
  yt.ticks.forEach((t) => {
    svg.appendChild(svgEl('line', { x1: m.l, x2: W - m.r, y1: Y(t), y2: Y(t), stroke: t === 0 && g.cero ? css('--axis') : css('--grid'), 'stroke-width': 1 }));
    const tx = svgEl('text', { x: m.l - 6, y: Y(t) + 4, 'text-anchor': 'end', 'font-size': 10.5, fill: css('--ink-3') });
    tx.textContent = nf(t, dEje); svg.appendChild(tx);
  });
  if (g.ref !== null && g.ref !== undefined) {
    svg.appendChild(svgEl('line', { x1: m.l, x2: W - m.r, y1: Y(g.ref), y2: Y(g.ref), stroke: css('--ink-3'), 'stroke-dasharray': '3 3' }));
    const tr = svgEl('text', { x: m.l + 4, y: Y(g.ref) - 4, 'font-size': 10, fill: css('--ink-3') });
    tr.textContent = g.refTxt || ''; svg.appendChild(tr);
  }
  // eje x: 4-5 marcas
  const nT = Math.max(2, Math.min(5, Math.floor(iw / 75)));
  const span = (x1 - x0) / 864e5 / 365;
  for (let k = 0; k <= nT; k++) {
    const t = x0 + (x1 - x0) * k / nT;
    const d = new Date(t);
    const lab = g.freq === 'trimestral' ? etiqueta(d, 'trimestral', true) : span > 3.5 ? String(d.getFullYear()) : etiqueta(d, 'mensual', true);
    const tx = svgEl('text', { x: X(t), y: H - 6, 'text-anchor': k === 0 ? 'start' : k === nT ? 'end' : 'middle', 'font-size': 10.5, fill: css('--ink-3') });
    tx.textContent = lab; svg.appendChild(tx);
  }
  // líneas + último valor
  const etiquetasY = [];
  series.forEach((s) => {
    const d = s.x.map((x, i) => `${i ? 'L' : 'M'}${X(x.getTime()).toFixed(1)},${Y(s.y[i]).toFixed(1)}`).join('');
    svg.appendChild(svgEl('path', { d, fill: 'none', stroke: s.col, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    const lx = X(s.x[s.x.length - 1].getTime()), ly = Y(s.y[s.y.length - 1]);
    svg.appendChild(svgEl('circle', { cx: lx, cy: ly, r: 3.5, fill: s.col, stroke: css('--surface'), 'stroke-width': 2 }));
    etiquetasY.push({ y: ly, v: s.y[s.y.length - 1], col: s.col, x: lx });
  });
  etiquetasY.sort((a, b) => a.y - b.y);
  for (let i = 1; i < etiquetasY.length; i++) if (etiquetasY[i].y - etiquetasY[i - 1].y < 13) etiquetasY[i].y = etiquetasY[i - 1].y + 13;
  etiquetasY.forEach((e) => {
    const t = svgEl('text', { x: e.x + 7, y: e.y + 4, 'font-size': 11, 'font-weight': 700, fill: css('--ink') });
    t.textContent = nf(e.v, g.dec); svg.appendChild(t);
  });
  cont.appendChild(svg);
  tooltip(cont, svg, g, series, (d) => X(d.getTime()), Y, m, H);
}

// ------------------------------------------------------------------ barras verticales (con etiqueta de valor)
function barras(cont, g, series) {
  const W = Math.max(280, cont.clientWidth), H = 250;
  const cats = [...new Set(series.flatMap((s) => s.x.map((d) => d.getTime())))].sort((a, b) => a - b);
  const nS = series.length, nB = cats.length * nS;
  const iw0 = W - 40 - 8;
  const anchoBarra = iw0 / cats.length / nS * 0.78;
  const rotar = nB > 12;
  const etiquetaTodas = anchoBarra >= 8.5;
  const m = { l: 40, r: 8, t: rotar ? 34 : 18, b: 30 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const ys = series.flatMap((s) => s.y).concat([0]);
  const yt = ticksBonitos(Math.min(...ys), Math.max(...ys), 4);
  const Y = (v) => m.t + ih - (v - yt.min) / (yt.max - yt.min) * ih;
  const banda = iw / cats.length, gap = banda * 0.22, bw = (banda - gap) / nS;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': g.titulo });
  const dEje = decEje(yt.paso);
  yt.ticks.forEach((t) => {
    svg.appendChild(svgEl('line', { x1: m.l, x2: W - m.r, y1: Y(t), y2: Y(t), stroke: t === 0 ? css('--axis') : css('--grid') }));
    const tx = svgEl('text', { x: m.l - 6, y: Y(t) + 4, 'text-anchor': 'end', 'font-size': 10.5, fill: css('--ink-3') });
    tx.textContent = nf(t, dEje); svg.appendChild(tx);
  });
  const fs = rotar ? 9.5 : 10.5;
  series.forEach((s, si) => {
    const mapa = new Map(s.x.map((d, i) => [d.getTime(), s.y[i]]));
    const ultimo = s.x[s.x.length - 1].getTime();
    cats.forEach((c, ci) => {
      const v = mapa.get(c);
      if (v === undefined || v === null) return;
      const x = m.l + ci * banda + gap / 2 + si * bw;
      const y0 = Y(0), y1 = Y(v);
      const alto = Math.abs(y1 - y0);
      const r = Math.min(3, bw / 2, alto / 2);
      const top = Math.min(y0, y1);
      // barra con extremo redondeado (lado del dato), base recta sobre el eje
      const p = v >= 0
        ? `M${x},${y0}V${top + r}Q${x},${top} ${x + r},${top}H${x + bw - r}Q${x + bw},${top} ${x + bw},${top + r}V${y0}Z`
        : `M${x},${y0}V${top + alto - r}Q${x},${top + alto} ${x + r},${top + alto}H${x + bw - r}Q${x + bw},${top + alto} ${x + bw},${top + alto - r}V${y0}Z`;
      svg.appendChild(svgEl('path', { d: p, fill: s.col }));
      if (etiquetaTodas || c === ultimo) {
        const cx = x + bw / 2;
        const ty = v >= 0 ? y1 - 4 : y1 + 4;
        const t = rotar
          ? svgEl('text', { x: cx, y: ty, transform: `rotate(-90 ${cx} ${ty})`, 'text-anchor': v >= 0 ? 'start' : 'end', 'dominant-baseline': 'central', 'font-size': fs, fill: css('--ink-2'), 'font-weight': 600 })
          : svgEl('text', { x: cx, y: v >= 0 ? ty : ty + 9, 'text-anchor': 'middle', 'font-size': fs, fill: css('--ink-2'), 'font-weight': 600 });
        t.textContent = nf(v, g.dec); svg.appendChild(t);
      }
    });
  });
  // etiquetas de categoría (saltando para que no se encimen)
  const cada = Math.max(1, Math.ceil(cats.length / Math.floor(iw / 46)));
  cats.forEach((c, ci) => {
    if ((cats.length - 1 - ci) % cada) return;
    const tx = svgEl('text', { x: m.l + ci * banda + banda / 2, y: H - 8, 'text-anchor': 'middle', 'font-size': 10, fill: css('--ink-3') });
    tx.textContent = etiqueta(new Date(c), g.freq, true); svg.appendChild(tx);
  });
  cont.appendChild(svg);
  tooltip(cont, svg, g, series, (d) => m.l + cats.indexOf(d.getTime()) * banda + banda / 2, Y, m, H, cats);
}

// ------------------------------------------------------------------ barras horizontales
function barrasH(cont, g) {
  const W = Math.max(280, cont.clientWidth), fila = 26;
  const H = g.cats.length * fila + 8;
  const lw = Math.min(170, W * 0.44);
  const vmin = Math.min(0, ...g.vals), vmax = Math.max(0, ...g.vals);
  const x0 = lw + 12, x1 = W - 46;
  const X = (v) => x0 + (v - vmin) / ((vmax - vmin) || 1) * (x1 - x0);
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': g.titulo });
  if (vmin < 0) svg.appendChild(svgEl('line', { x1: X(0), x2: X(0), y1: 0, y2: H, stroke: css('--axis') }));
  g.cats.forEach((c, i) => {
    const v = g.vals[i], y = 4 + i * fila;
    const nom = svgEl('text', { x: lw, y: y + fila / 2 + 1, 'text-anchor': 'end', 'dominant-baseline': 'central', 'font-size': 11.5, fill: css('--ink-2') });
    nom.textContent = c.length > 26 ? c.slice(0, 25) + '…' : c;
    const tt = svgEl('title'); tt.textContent = c; nom.appendChild(tt);
    svg.appendChild(nom);
    const xa = X(Math.min(0, v)), xb = X(Math.max(0, v));
    svg.appendChild(svgEl('rect', { x: xa, y: y + 5, width: Math.max(1, xb - xa), height: fila - 10, rx: 3, fill: v < 0 ? color(8) : color(1) }));
    // negativos: la etiqueta va a la derecha del eje cero para no encimarse con el nombre
    const t = svgEl('text', { x: v < 0 ? X(0) + 4 : xb + 4, y: y + fila / 2 + 1, 'text-anchor': 'start', 'dominant-baseline': 'central', 'font-size': 11, 'font-weight': 700, fill: v < 0 ? css('--down') : css('--ink') });
    t.textContent = nf(v, g.dec); svg.appendChild(t);
  });
  cont.appendChild(svg);
}

// ------------------------------------------------------------------ tooltip táctil
function tooltip(cont, svg, g, series, Xf, Y, m, H, cats) {
  const tip = el('div', { class: 'tip' });
  cont.appendChild(tip);
  const guia = svgEl('line', { y1: m.t, y2: H - m.b, stroke: css('--ink-3'), 'stroke-dasharray': '2 3', opacity: 0 });
  svg.appendChild(guia);
  const puntos = series.map((s) => { const c = svgEl('circle', { r: 4, fill: s.col, stroke: css('--surface'), 'stroke-width': 2, opacity: 0 }); svg.appendChild(c); return c; });
  const base = cats ? cats.map((t) => new Date(t)) : series.reduce((a, s) => (s.x.length > a.length ? s.x : a), []);
  const mover = (ev) => {
    const rect = svg.getBoundingClientRect();
    const px = (ev.clientX - rect.left) * (svg.viewBox.baseVal.width / rect.width);
    let best = 0, bd = Infinity;
    base.forEach((d, i) => { const dd = Math.abs(Xf(d) - px); if (dd < bd) { bd = dd; best = i; } });
    const d = base[best];
    const x = Xf(d);
    guia.setAttribute('x1', x); guia.setAttribute('x2', x); guia.setAttribute('opacity', 1);
    let html = `<b>${etiqueta(d, g.freq === 'semanal' ? 'diaria' : g.freq)}</b>`;
    series.forEach((s, i) => {
      let k = -1;
      for (let j = s.x.length - 1; j >= 0; j--) if (s.x[j] <= d) { k = j; break; }
      const exacto = k >= 0 && (cats ? s.x[k].getTime() === d.getTime() : true);
      if (exacto) {
        puntos[i].setAttribute('cx', cats ? x : Xf(s.x[k])); puntos[i].setAttribute('cy', Y(s.y[k])); puntos[i].setAttribute('opacity', cats ? 0 : 1);
        html += `<br><i style="background:${s.col}"></i>${s.nombre}: <b>${nf(s.y[k], g.dec)}</b>`;
      } else puntos[i].setAttribute('opacity', 0);
    });
    tip.innerHTML = html;
    tip.classList.add('on');
    const escala = rect.width / svg.viewBox.baseVal.width;
    const left = x * escala;
    const tw = tip.offsetWidth;
    tip.style.left = `${Math.min(Math.max(0, left - tw / 2), rect.width - tw)}px`;
    tip.style.top = '-6px';
  };
  const salir = () => { tip.classList.remove('on'); guia.setAttribute('opacity', 0); puntos.forEach((p) => p.setAttribute('opacity', 0)); };
  svg.addEventListener('pointermove', mover);
  svg.addEventListener('pointerdown', mover);
  svg.addEventListener('pointerleave', salir);
  svg.addEventListener('pointercancel', salir);
}

// ------------------------------------------------------------------ tema, instalación, offline
function aplicarTema(t) {
  if (t) document.documentElement.setAttribute('data-theme', t); else document.documentElement.removeAttribute('data-theme');
  const oscuro = t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  document.querySelector('meta[name="theme-color"]').setAttribute('content', oscuro ? '#07080d' : '#0b2a5b');
}
aplicarTema(leer('tema'));
$('#tema').onclick = () => {
  const actual = document.documentElement.getAttribute('data-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const nuevo = actual === 'dark' ? 'light' : 'dark';
  guardar('tema', nuevo); aplicarTema(nuevo); if (S.datos) redibujarGraficos();
};
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (S.datos) redibujarGraficos(); });

let eventoInstalar = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); eventoInstalar = e;
  if (leer('instalar-cerrado') !== '1') $('#instalar').classList.add('on');
});
$('#btn-instalar').onclick = async () => {
  if (eventoInstalar) { eventoInstalar.prompt(); await eventoInstalar.userChoice; eventoInstalar = null; }
  $('#instalar').classList.remove('on');
};
$('#cerrar-instalar').onclick = () => { $('#instalar').classList.remove('on'); guardar('instalar-cerrado', '1'); };
const esIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
const instalada = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
if (esIOS && !instalada && leer('instalar-cerrado') !== '1') {
  $('#instalar').querySelector('span').textContent = 'Para instalar: Compartir y luego Agregar a inicio';
  $('#btn-instalar').style.display = 'none';
  $('#instalar').classList.add('on');
}
const marcarOffline = () => $('#offline').classList.toggle('on', !navigator.onLine);
window.addEventListener('online', marcarOffline); window.addEventListener('offline', marcarOffline); marcarOffline();

let tRes;
window.addEventListener('resize', () => { clearTimeout(tRes); tRes = setTimeout(() => S.datos && redibujarGraficos(), 150); });
window.addEventListener('hashchange', () => { if (S.datos) { leerRuta(); dibujarNav(); dibujar(); if (!S.notaAbierta) window.scrollTo({ top: 0 }); } });

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
cargar();
