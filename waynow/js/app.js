/* global maplibregl */
import { STRINGS } from './i18n.js';
import {
  haversine, nearestOnLine, lineLength, formatDistance, formatDuration, instruction, arrowAngle,
  osmIdFromTileId, CATEGORIES, placeLabel, photonAddress, safeUrl, transitItinerary, fastestMode,
} from './nav.js';

// ---------- Settings ----------
const KEY = 'waynow.v1';
const saved = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })();
const navLang = (navigator.language || 'en').toLowerCase().startsWith('hu') ? 'hu' : 'en';
const settings = {
  lang: saved.lang === 'hu' || saved.lang === 'en' ? saved.lang : navLang,
  units: saved.units === 'mi' ? 'mi' : saved.units === 'km' ? 'km' : /^en-(us|gb)/i.test(navigator.language || '') ? 'mi' : 'km',
  style: saved.style === 'dark' ? 'dark' : 'liberty',
  voice: saved.voice === 'off' ? 'off' : 'on',
  view: saved.view && Array.isArray(saved.view.c) ? saved.view : null,
};
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private mode */ } };

const t = (k, ...a) => (STRINGS[settings.lang][k] ?? STRINGS.en[k] ?? k).replace(/\{(\d)\}/g, (_, i) => a[i] ?? '');
const dist = (m) => formatDistance(m, settings.units);
const dur = (s) => formatDuration(s, settings.lang);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const $ = (id) => document.getElementById(id);
const clock = (date) => date.toLocaleTimeString(settings.lang === 'hu' ? 'hu-HU' : 'en-US', { hour: '2-digit', minute: '2-digit' });

const STYLE_URL = (s) => `https://tiles.openfreemap.org/styles/${s}`;
const PHOTON = 'https://photon.komoot.io';
const NOMINATIM = 'https://nominatim.openstreetmap.org';
const ROUTER = {
  walk: 'https://routing.openstreetmap.de/routed-foot/route/v1/foot/',
  bike: 'https://routing.openstreetmap.de/routed-bike/route/v1/bike/',
  drive: 'https://routing.openstreetmap.de/routed-car/route/v1/driving/',
};
const TRANSIT = 'https://api.transitous.org/api/v6/plan';
const MODES = ['walk', 'bike', 'drive', 'transit'];
const MODE_ICON = { walk: '🚶', bike: '🚲', drive: '🚗', transit: '🚌' };

// ---------- State ----------
const S = {
  me: null,          // { c: [lon, lat], acc, speed, course, time }
  heading: null,     // degrees from the compass
  mode: 'off',       // location button: off | wait | shown | follow | compass
  watchId: null,
  compassOn: false,
  place: null,       // place shown in the sheet
  cat: null,         // active category
  catMarkers: [],
  destMarker: null,
  route: null,       // { mode, dest, data, coords, stepStarts, total }
  nav: null,         // navigation state while driving / walking
  waiters: [],       // callbacks waiting for the first location fix
};

// ---------- Map ----------
const startView = settings.view || { c: [10, 30], z: 1.6 };
const map = new maplibregl.Map({
  container: 'map',
  style: STYLE_URL(settings.style),
  center: startView.c,
  zoom: startView.z,
  attributionControl: { compact: true },
  maxPitch: 70,
});
map.touchPitch.disable();
map.addControl(new maplibregl.ScaleControl({ unit: settings.units === 'mi' ? 'imperial' : 'metric' }), 'bottom-left');

const meEl = document.createElement('div');
meEl.className = 'me';
meEl.innerHTML = '<div class="cone"></div><div class="dot"></div>';
const meMarker = new maplibregl.Marker({ element: meEl, rotationAlignment: 'map', pitchAlignment: 'map' });

function addOverlays() {
  // Some styles (dark) leave out shops and restaurants, so draw them ourselves.
  const layers = map.getStyle().layers;
  if (!layers.some((l) => l['source-layer'] === 'poi') && !map.getLayer('wn-poi')) {
    const font = (layers.find((l) => l.layout && Array.isArray(l.layout['text-font'])) || { layout: { 'text-font': ['Noto Sans Regular'] } }).layout['text-font'];
    const before = layers.find((l) => l.type === 'symbol')?.id;
    map.addLayer({ id: 'wn-poi', type: 'circle', source: 'openmaptiles', 'source-layer': 'poi', minzoom: 15, filter: ['has', 'name'],
      paint: { 'circle-radius': 4, 'circle-color': '#b07cff', 'circle-stroke-color': '#0d0f14', 'circle-stroke-width': 1 } }, before);
    map.addLayer({ id: 'wn-poi-label', type: 'symbol', source: 'openmaptiles', 'source-layer': 'poi', minzoom: 16, filter: ['has', 'name'],
      layout: { 'text-field': ['coalesce', ['get', `name:${settings.lang}`], ['get', 'name']], 'text-font': font, 'text-size': 11, 'text-offset': [0, 0.9], 'text-anchor': 'top', 'text-max-width': 8, 'text-optional': true },
      paint: { 'text-color': '#c9cdf7', 'text-halo-color': '#0d0f14', 'text-halo-width': 1.2 } });
  }
  if (!map.getSource('acc')) {
    map.addSource('acc', { type: 'geojson', data: empty() });
    map.addLayer({ id: 'acc-fill', type: 'fill', source: 'acc', paint: { 'fill-color': '#4c8dff', 'fill-opacity': 0.12 } });
    map.addLayer({ id: 'acc-line', type: 'line', source: 'acc', paint: { 'line-color': '#4c8dff', 'line-opacity': 0.4, 'line-width': 1 } });
  }
  if (!map.getSource('route')) {
    map.addSource('route', { type: 'geojson', data: empty() });
    map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#1e2a8a', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 6, 17, 14] } });
    map.addLayer({ id: 'route-line', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['match', ['get', 'mode'], 'walk', '#7c83ff', 'bike', '#34d399', 'transit', '#f5b942', '#4c8dff'], 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3.5, 17, 9],
        'line-dasharray': ['match', ['get', 'mode'], 'walk', ['literal', [0.2, 1.6]], ['literal', [1, 0]]] } });
  }
  if (S.me) drawAccuracy();
  if (S.route) drawRoute();
}
map.on('style.load', addOverlays);

function empty() { return { type: 'FeatureCollection', features: [] }; }

let saveTimer;
map.on('moveend', () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const c = map.getCenter();
    settings.view = { c: [+c.lng.toFixed(5), +c.lat.toFixed(5)], z: +map.getZoom().toFixed(2) };
    save();
  }, 600);
  $('northBtn').hidden = Math.abs(map.getBearing()) < 1 && map.getPitch() < 1;
  $('northIcon').style.transform = `rotate(${-map.getBearing()}deg)`;
});
map.on('rotate', () => { $('northIcon').style.transform = `rotate(${-map.getBearing()}deg)`; $('northBtn').hidden = false; });

// A drag by the user stops following.
for (const ev of ['dragstart', 'rotatestart', 'zoomstart']) {
  map.on(ev, (e) => {
    if (!e.originalEvent) return;
    if (ev === 'zoomstart' && e.originalEvent.type === 'wheel' && !S.nav) return;
    if (ev === 'zoomstart' && !S.nav) return; // pinch zoom keeps following
    if (S.nav) { S.nav.free = true; showRecenter(true); return; }
    if (S.mode === 'follow' || S.mode === 'compass') setMode('shown');
  });
}

// ---------- Text ----------
function applyLang() {
  document.documentElement.lang = settings.lang;
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t);
  for (const el of document.querySelectorAll('[data-ph]')) el.placeholder = t(el.dataset.ph);
  for (const el of document.querySelectorAll('[data-aria]')) el.setAttribute('aria-label', t(el.dataset.aria));
  renderChips();
  if (S.nav) updateNav(); else if (S.route) renderRoute(); else if (S.cat) renderCategory(); else if (S.place) renderPlace();
}

function toast(msg, ms = 3200) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.hidden = true; }, ms);
}

// ---------- Bottom sheet ----------
const sheet = $('sheet');
function openSheet(html) {
  S.helpOpen = false;
  $('sheetBody').innerHTML = `<button class="icon-btn close-sheet" data-act="close" aria-label="${esc(t('close'))}">✕</button>${html}`;
  sheet.hidden = false;
  sheet.classList.remove('small');
  sheetResized();
}
function closeSheet() {
  sheet.hidden = true;
  clearRoute();
  clearCategory();
  S.place = null;
  S.picking = false;
  if (S.destMarker) { S.destMarker.remove(); S.destMarker = null; }
  hideStartMarker();
  sheetResized();
}
function sheetResized() {
  const h = sheet.hidden ? 0 : sheet.getBoundingClientRect().height;
  const wide = innerWidth >= 800;
  const bottom = `calc(${wide ? 28 : h + 16}px + var(--safe-b))`;
  $('fabs').style.bottom = bottom;
  const cta = $('useLocBtn');
  if (cta) cta.style.bottom = bottom;
  syncLocCta();
}
new ResizeObserver(sheetResized).observe(sheet);
$('grab').onclick = () => { sheet.classList.toggle('small'); sheetResized(); };
$('sheetBody').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  if (b.tagName === 'A') e.preventDefault();
  const act = b.dataset.act;
  if (act === 'close') closeSheet();
  else if (act === 'walk' || act === 'bike' || act === 'drive' || act === 'transit') planRoute(act, S.place || (S.route && S.route.dest));
  else if (act === 'mode') selectMode(b.dataset.mode);
  else if (act === 'start') startNav();
  else if (act === 'share') sharePlace();
  else if (act === 'back') { clearRoute(); renderPlace(); }
  else if (act === 'pick') pickResult(S.catList[+b.dataset.i]);
  else if (act === 'rerun') runCategory(S.cat, true);
  else if (act === 'retryloc' || act === 'usemyloc') useMyLocation();
  else if (act === 'pickstart') pickStart();
  else if (act === 'lochelp') locationHelp(S.locKind || (S.locDenied ? 'denied' : 'unavailable'), true);
  else if (act === 'backroute') { if (S.route) renderRoute(); }
  else if (act === 'sugfrom') chooseStart((S.startHits || [])[+b.dataset.i]);
  else if (act === 'sugto') chooseDest((S.destHits || [])[+b.dataset.i]);
});
$('sheetBody').addEventListener('input', (e) => {
  if (e.target.id === 'fromQ') onEndpointType('from', e.target.value);
  if (e.target.id === 'toQ') onEndpointType('to', e.target.value);
});
$('sheetBody').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  if (e.target.id === 'fromQ' && S.startHits && S.startHits[0]) { e.preventDefault(); chooseStart(S.startHits[0]); }
  if (e.target.id === 'toQ' && S.destHits && S.destHits[0]) { e.preventDefault(); chooseDest(S.destHits[0]); }
});

// ---------- Location ----------
function setMode(mode) {
  S.mode = mode;
  $('locBtn').dataset.mode = mode;
}

function syncLocCta() {
  const btn = $('useLocBtn');
  if (!btn) return;
  btn.hidden = !!S.me || !sheet.hidden || !!S.nav;
}

function startCoord() {
  if (S.from) return S.from.c;
  if (S.me) return S.me.c;
  return null;
}

// A precise fix first. If that times out, one coarse fix (Wi-Fi / network), which may reuse
// a position from the last minute. Only one request is in flight: a second call while the
// first is still open is what makes some phones refuse.
const GEO_HIGH = { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 };
const GEO_LOW = { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 };

function requestLocation(opts = {}) {
  if (!('geolocation' in navigator)) { locationHelp('none'); return false; }
  if (!window.isSecureContext) { locationHelp('insecure'); return false; }
  stopWatch();
  const run = (S.locRun = (S.locRun || 0) + 1);
  S.locPending = true;
  S.locDenied = false;
  S.locKind = null;
  S.locAskedAt = Date.now();
  setMode('wait');
  if (!opts.quiet) toast(t('loc.wait'), 5000);
  const finish = (pos) => {
    if (run !== S.locRun) return;
    S.locPending = false;
    onPosition(pos);
    if (typeof S.watchId === 'number') navigator.geolocation.clearWatch(S.watchId);
    S.watchId = navigator.geolocation.watchPosition(
      (p) => { if (run === S.locRun) onPosition(p); },
      (err) => { if (run === S.locRun && err.code === 1) giveUp(run, err); },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 },
    );
  };
  navigator.geolocation.getCurrentPosition(finish, (err) => {
    if (run !== S.locRun) return;
    // Code 3 is a timeout. Try once more with a coarse, possibly cached fix.
    if (err.code === 3) {
      navigator.geolocation.getCurrentPosition(
        finish,
        (err2) => { if (run === S.locRun) giveUp(run, err2); },
        GEO_LOW,
      );
      return;
    }
    giveUp(run, err);
  }, GEO_HIGH);
  return true;
}

function stopWatch() {
  if (typeof S.watchId === 'number') navigator.geolocation.clearWatch(S.watchId);
  S.watchId = null;
}

function noteError(err) {
  S.locErr = { code: err.code, msg: String(err.message || '').slice(0, 120), after: Math.round((Date.now() - (S.locAskedAt || Date.now())) / 1000) };
}

function giveUp(run, err) {
  if (run !== S.locRun) return;
  S.locPending = false;
  noteError(err);
  // An answer that took a moment means the question was on screen. If the phone still
  // says no, an iPhone setting for Safari is ignoring the tap on Allow.
  S.locAfterAsk = !!(err.code === 1 && S.locErr && S.locErr.after >= 1);
  stopWatch();
  setMode('off');
  const kind = err.code === 1 ? 'denied' : err.code === 2 ? 'unavailable' : 'timeout';
  S.locKind = kind;
  S.locDenied = kind === 'denied';
  const routing = !!(S.route && S.route.dest && !startCoord());
  S.waiters.splice(0).forEach((w) => w(null));
  syncLocCta();
  if (S.nav) {
    toast(t(kind === 'denied' ? 'loc.denied' : kind === 'timeout' ? 'loc.timeout' : 'loc.unavail'), 6000);
    return;
  }
  if (routing) { S.route.needStart = true; renderRoute(); return; }
  locationHelp(kind);
}

// Explains, step by step, how to turn location on for this page.
function locationHelp(kind, fromRoute = false) {
  if (S.nav) { toast(t(kind === 'denied' ? 'loc.denied' : 'loc.fail'), 6000); return; }
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /Android/.test(ua);
  // In-app browsers: Facebook/Instagram/etc., Android web views, and iPhone apps whose browser is not Safari.
  const inApp = /FBAN|FBAV|Instagram|Messenger|Line\/|TikTok|Snapchat|wv\)|GSA\//.test(ua) || (ios && !/Safari\//.test(ua));
  const afterAllow = kind === 'denied' && ios && S.locAfterAsk;
  const title = {
    denied: t(afterAllow ? 'loc.allowed.ios' : ios ? 'loc.denied.ios' : 'loc.denied.title'),
    unavailable: t('loc.unavail.title'),
    timeout: t('loc.timeout.title'),
    fail: t('loc.fail.title'),
    insecure: t('loc.insecure'),
    none: t('loc.none'),
  }[kind] || t('loc.fail.title');
  const steps = [];
  if (inApp && (kind === 'denied' || kind === 'unavailable' || kind === 'fail')) steps.push(t('loc.step.inapp'));
  if (kind === 'denied' || kind === 'fail') {
    if (ios && afterAllow) steps.push(t('loc.step.iosNever'), t('loc.step.ios1'), t('loc.step.ios0'), t('loc.step.ios4'));
    else if (ios) steps.push(t('loc.step.ios0'), t('loc.step.ios1'), t('loc.step.ios2'), t('loc.step.ios3'), t('loc.step.ios4'));
    else if (android) steps.push(t('loc.step.and1'), t('loc.step.and2'));
    else steps.push(t('loc.step.pc'));
  }
  if (kind === 'unavailable') steps.push(t('loc.unavail'), t('loc.step.outside'));
  if (kind === 'timeout') steps.push(t('loc.timeout'), t('loc.step.outside'));
  if (kind === 'fail') steps.push(t('loc.step.outside'));
  if (!fromRoute) S.place = null;
  $('toast').hidden = true;
  const manual = (kind === 'denied' || kind === 'unavailable' || kind === 'timeout' || kind === 'fail')
    ? `<p class="sub">${esc(t('loc.manual'))}</p>${startFields()}` : '';
  openSheet(`<h2>📍 ${esc(title)}</h2>${steps.length ? `<ol class="help">${steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}
    ${manual}
    <button class="btn primary wide" data-act="${fromRoute && S.route ? 'usemyloc' : 'retryloc'}">${esc(t('loc.use'))}</button>
    <a class="btn wide" href="check.html">${esc(t('loc.check'))}</a>
    ${fromRoute && S.route ? `<button class="btn wide" data-act="backroute">← ${esc(S.route.dest.name)}</button>` : ''}
    ${S.locErr ? `<p class="small muted" style="margin-top:12px">${esc(t('loc.details'))}: ${esc(['', 'PERMISSION_DENIED', 'POSITION_UNAVAILABLE', 'TIMEOUT'][S.locErr.code] || S.locErr.code)} · ${S.locErr.after}s${S.locErr.msg ? ' · ' + esc(S.locErr.msg) : ''}</p>` : ''}`);
  S.helpOpen = true;
}

function onPosition(pos) {
  const c = [pos.coords.longitude, pos.coords.latitude];
  const first = !S.me;
  S.me = { c, acc: pos.coords.accuracy, speed: pos.coords.speed, course: pos.coords.heading, time: pos.timestamp };
  meMarker.setLngLat(c);
  if (first) meMarker.addTo(map);
  meEl.classList.remove('stale');
  drawAccuracy();
  updateHeading();
  syncLocCta();
  if (first && (S.mode === 'wait' || (S.mode === 'shown' && !S.keepView && !map.getBounds().contains(c)))) {
    const routing = S.route && S.route.dest;
    if (S.helpOpen && !routing) closeSheet();
    if (routing) setMode('shown');
    else {
      setMode('follow');
      S.flyingUntil = Date.now() + 1400;
      map.flyTo({ center: c, zoom: Math.max(map.getZoom(), 16), duration: 1200 });
    }
  } else if (Date.now() < (S.flyingUntil || 0)) {
    // let the first jump to the user finish
  } else if (S.mode === 'follow' && !S.nav) {
    map.easeTo({ center: c, duration: 600 });
  } else if (S.mode === 'compass' && !S.nav) {
    map.easeTo({ center: c, duration: 600 });
  }
  S.waiters.splice(0).forEach((w) => w(S.me));
  if (S.nav) onNavPosition();
  else if (S.place && !S.route) updatePlaceDistance();
}

function waitForFix(timeoutMs = 22000) {
  if (startCoord()) return Promise.resolve(startCoord());
  return new Promise((res) => {
    const done = () => { clearTimeout(timer); res(startCoord()); };
    const timer = setTimeout(() => {
      const i = S.waiters.indexOf(done);
      if (i >= 0) S.waiters.splice(i, 1);
      res(startCoord());
    }, timeoutMs);
    S.waiters.push(done);
  });
}

function drawAccuracy() {
  const src = map.getSource('acc');
  if (!src || !S.me) return;
  const [lon, lat] = S.me.c;
  const r = Math.min(S.me.acc || 0, 2000);
  const pts = [];
  for (let i = 0; i <= 48; i++) {
    const a = (i / 48) * 2 * Math.PI;
    pts.push([lon + (r * Math.cos(a)) / (111320 * Math.cos((lat * Math.PI) / 180)), lat + (r * Math.sin(a)) / 110540]);
  }
  src.setData({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [pts] }, properties: {} });
}

// Compass: which way the phone points.
function startCompass(ask, quiet = false) {
  if (S.compassOn) return Promise.resolve(true);
  const DOE = window.DeviceOrientationEvent;
  if (!DOE) return Promise.resolve(false);
  const listen = () => {
    S.compassOn = true;
    const absolute = 'ondeviceorientationabsolute' in window;
    window.addEventListener(absolute ? 'deviceorientationabsolute' : 'deviceorientation', onOrientation, true);
    return true;
  };
  if (typeof DOE.requestPermission === 'function') {
    if (!ask) return Promise.resolve(false);
    return DOE.requestPermission().then((s) => (s === 'granted' ? listen() : (quiet || toast(t('compass.denied')), false))).catch(() => false);
  }
  return Promise.resolve(listen());
}

let lastHeadingAt = 0;
function onOrientation(e) {
  let h = null;
  if (typeof e.webkitCompassHeading === 'number' && !Number.isNaN(e.webkitCompassHeading)) h = e.webkitCompassHeading;
  else if (e.alpha != null && (e.absolute || e.type === 'deviceorientationabsolute')) h = 360 - e.alpha;
  if (h == null) return;
  const screenAngle = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
  h = (h + screenAngle + 360) % 360;
  // Smooth the needle a little.
  if (S.heading == null) S.heading = h;
  else {
    const diff = ((h - S.heading + 540) % 360) - 180;
    S.heading = (S.heading + diff * 0.3 + 360) % 360;
  }
  const now = performance.now();
  if (now - lastHeadingAt > 60) { lastHeadingAt = now; updateHeading(); }
}

/** Best guess of where the user faces: GPS course when moving, else the compass. */
function currentHeading() {
  if (S.me && S.me.speed > 1.5 && Number.isFinite(S.me.course)) return S.me.course;
  return S.heading;
}

let lastRotate = 0;
function updateHeading() {
  const h = currentHeading();
  if (h == null) { meEl.classList.remove('has-heading'); return; }
  meEl.classList.add('has-heading');
  meMarker.setRotation(h);
  const now = performance.now();
  const turnMap = (S.mode === 'compass' && !S.nav) || (S.nav && !S.nav.free);
  if (turnMap && now - lastRotate > 250 && Math.abs(((h - map.getBearing() + 540) % 360) - 180) > 2) {
    lastRotate = now;
    if (!S.nav) map.easeTo({ bearing: h, center: S.me ? S.me.c : undefined, duration: 250 });
  }
}

function locate() {
  startCompass(true, true);
  if (S.me && Date.now() - S.me.time < 120000) {
    if (typeof S.watchId !== 'number') requestLocation({ quiet: true });
    setMode('follow');
    map.flyTo({ center: S.me.c, zoom: Math.max(map.getZoom(), 16) });
    return;
  }
  // Ask from this tap. A request that is already in flight is replaced, so a
  // stuck prompt cannot block the next one.
  requestLocation();
}

$('locBtn').onclick = async () => {
  if (S.mode === 'off' || S.mode === 'wait' || !S.me) {
    locate();
  } else if (S.mode === 'shown') {
    if (S.nav) return recenterNav();
    setMode('follow');
    map.easeTo({ center: S.me.c, zoom: Math.max(map.getZoom(), 15), duration: 600 });
  } else if (S.mode === 'follow') {
    if (S.nav) return recenterNav();
    const ok = await startCompass(true);
    setMode('compass');
    toast(ok && S.heading != null ? t('compass.on') : ok ? t('compass.on') : t('compass.none'));
    map.easeTo({ center: S.me.c, pitch: 0, duration: 400 });
    updateHeading();
  } else {
    setMode('follow');
    map.easeTo({ bearing: 0, pitch: 0, center: S.me.c, duration: 500 });
    toast(t('follow.on'), 1800);
  }
};
$('useLocBtn').onclick = () => locate();
$('dirBtn').onclick = () => {
  const dest = (S.route && S.route.dest) || S.place || null;
  if (dest) planRoute(null, dest, { userPicked: false });
  else {
    clearCategory(true);
    S.route = { mode: null, dest: null, userPicked: false, results: {}, errors: {}, data: null };
    renderRoute();
  }
};
$('northBtn').onclick = () => {
  if (S.mode === 'compass') setMode('follow');
  map.easeTo({ bearing: 0, pitch: 0, duration: 500 });
};
$('styleBtn').onclick = () => setStyle(settings.style === 'dark' ? 'liberty' : 'dark');
function setStyle(s) {
  if (s === settings.style) return;
  settings.style = s;
  save();
  map.setStyle(STYLE_URL(s));
  syncMenu();
}

// Do not call getCurrentPosition here. With no user gesture, Chrome reports
// PERMISSION_DENIED at once when it will not show a prompt, and the old code
// treated that as the user turning location off. A granted permission needs no
// prompt, so it is safe to use immediately. Otherwise the Use my location button asks.
function bootLocation() {
  if (/[#&]p=/.test(location.hash)) S.keepView = true;
  syncLocCta();
  startCompass(false);
  if (!window.isSecureContext || !('geolocation' in navigator)) return;
  if (!(navigator.permissions && navigator.permissions.query)) return;
  navigator.permissions.query({ name: 'geolocation' }).then((p) => {
    if (p.state === 'granted') requestLocation({ quiet: true });
    p.onchange = () => { if (p.state === 'granted' && !S.me) requestLocation({ quiet: true }); };
  }).catch(() => {});
}
bootLocation();

// ---------- Search ----------
const q = $('q'), results = $('results');
let searchCtl = null, searchTimer = null, searchItems = [];

function biasPoint() {
  if (S.me) return S.me.c;
  const c = map.getCenter();
  return [c.lng, c.lat];
}

q.addEventListener('input', () => {
  $('clearQ').hidden = !q.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => runSearch(q.value.trim()), 280);
});
q.addEventListener('focus', () => { if (searchItems.length && q.value.trim()) results.hidden = false; });
q.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { results.hidden = true; q.blur(); }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const items = [...results.querySelectorAll('.result')];
    if (!items.length) return;
    e.preventDefault();
    let i = items.findIndex((x) => x.classList.contains('active'));
    items[i]?.classList.remove('active');
    i = e.key === 'ArrowDown' ? Math.min(items.length - 1, i + 1) : Math.max(0, i - 1);
    items[i].classList.add('active');
  }
});
$('searchForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const active = results.querySelector('.result.active') || results.querySelector('.result');
  if (active) { active.click(); return; }
  if (q.value.trim()) { await runSearch(q.value.trim()); results.querySelector('.result')?.click(); }
});
$('clearQ').onclick = () => { q.value = ''; $('clearQ').hidden = true; results.hidden = true; searchItems = []; q.focus(); };
results.addEventListener('click', (e) => {
  const b = e.target.closest('.result');
  if (!b) return;
  const item = searchItems[+b.dataset.i];
  results.hidden = true;
  q.blur();
  if (item.cat) runCategory(item.cat);
  else pickResult(item);
});
document.addEventListener('click', (e) => { if (!e.target.closest('.top')) results.hidden = true; });

function matchCategories(text) {
  const s = text.toLowerCase();
  if (s.length < 3) return [];
  return CATEGORIES.filter((c) => [c.en, c.hu, c.id, ...c.sub].some((w) => w.toLowerCase().startsWith(s) || s.startsWith(w.toLowerCase().replace(/s$/, ''))));
}

// fetch() with a time limit, so a slow or broken service never leaves the page waiting forever.
async function fetchJson(url, ms = 8000, outer) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  const stop = () => ctl.abort();
  if (outer) outer.addEventListener('abort', stop);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error(String(r.status));
    return await r.json();
  } finally {
    clearTimeout(timer);
    if (outer) outer.removeEventListener('abort', stop);
  }
}

async function nominatimTurn() {
  const wait = 1100 - (Date.now() - lastNominatim);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastNominatim = Date.now();
}

function nominatimToPlace(r) {
  const a = r.address || {};
  const kind = r.type;
  const label = r.category === 'place' || r.category === 'boundary' || r.category === 'highway' || r.category === 'building' ? '' : placeLabel(kind, settings.lang);
  const bb = (r.boundingbox || []).map(Number);
  return {
    name: r.name || String(r.display_name || '').split(',')[0],
    c: [+r.lon, +r.lat], kind, key: r.category, label,
    address: [[a.road, a.house_number].filter(Boolean).join(' '), [a.postcode, a.city || a.town || a.village].filter(Boolean).join(' '), a.country].filter(Boolean).join(', '),
    osm: r.osm_type && r.osm_id ? r.osm_type[0].toUpperCase() + r.osm_id : null,
    extent: bb.length === 4 ? [bb[2], bb[1], bb[3], bb[0]] : undefined,
  };
}

async function geocodePlaces(text, signal) {
  const [lon, lat] = biasPoint();
  const lang = settings.lang === 'en' ? 'en' : 'default';
  try {
    const url = `${PHOTON}/api/?q=${encodeURIComponent(text)}&limit=6&lang=${lang}&lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`;
    return ((await fetchJson(url, 6000, signal)).features || []).map(photonToPlace);
  } catch (err) {
    if (signal && signal.aborted) throw err;
    // Photon is down or slow: ask Nominatim instead (at most once a second).
    await nominatimTurn();
    if (signal && signal.aborted) throw new DOMException('aborted', 'AbortError');
    const box = [lon - 1, lat + 1, lon + 1, lat - 1].map((x) => x.toFixed(4)).join(',');
    const url = `${NOMINATIM}/search?q=${encodeURIComponent(text)}&format=jsonv2&limit=6&addressdetails=1&accept-language=${settings.lang}&viewbox=${box}`;
    return (await fetchJson(url, 8000, signal)).map(nominatimToPlace);
  }
}

async function runSearch(text) {
  if (searchCtl) searchCtl.abort();
  if (text.length < 2) { results.hidden = true; searchItems = []; return; }
  const cats = matchCategories(text).slice(0, 2).map((c) => ({ cat: c }));
  searchCtl = new AbortController();
  const ctl = searchCtl;
  let places = [];
  let failed = false;
  try {
    places = await geocodePlaces(text, ctl.signal);
  } catch {
    if (ctl.signal.aborted) return;
    failed = true;
  }
  searchItems = [...cats, ...places];
  renderResults(failed);
}

function photonToPlace(f) {
  const p = f.properties || {};
  const c = f.geometry.coordinates;
  const label = placeLabel(p.osm_value, settings.lang);
  const name = p.name || [p.street, p.housenumber].filter(Boolean).join(' ') || p.city || label;
  return {
    name, c,
    kind: p.osm_value, key: p.osm_key,
    label: p.osm_key === 'place' || p.osm_key === 'boundary' || p.osm_key === 'highway' || p.osm_key === 'building' ? '' : label,
    address: photonAddress(p),
    osm: p.osm_type && p.osm_id ? p.osm_type + p.osm_id : null,
    extent: p.extent,
  };
}

function iconFor(kind) {
  const c = CATEGORIES.find((x) => x.sub.includes(kind));
  return c ? c.icon : '📍';
}

function renderResults(failed) {
  if (!searchItems.length) {
    results.innerHTML = `<div class="result"><span class="ic">🔎</span><div>${esc(failed ? t('search.fail') : t('search.none'))}</div></div>`;
  } else {
    const from = S.me ? S.me.c : null;
    results.innerHTML = searchItems.map((it, i) => it.cat
      ? `<button type="button" class="result" data-i="${i}"><span class="ic">${it.cat.icon}</span><div><b>${esc(t('near.cat', it.cat[settings.lang]))}</b></div></button>`
      : `<button type="button" class="result" data-i="${i}"><span class="ic">${iconFor(it.kind)}</span><div><b>${esc(it.name)}</b><small>${esc([it.label, it.address].filter(Boolean).join(' · '))}</small></div>${from ? `<span class="d">${esc(dist(haversine(from, it.c)))}</span>` : ''}</button>`).join('');
  }
  results.hidden = false;
}

function pickResult(item) {
  clearCategory(true);
  clearRoute();
  showPlace(item, true);
}

// ---------- Categories (read from the map's own places) ----------
function renderChips() {
  $('chips').innerHTML = CATEGORIES.map((c) => `<button type="button" class="chip" data-cat="${c.id}" aria-pressed="${S.cat && S.cat.id === c.id}"><span>${c.icon}</span>${esc(c[settings.lang])}</button>`).join('');
}
$('chips').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (!b) return;
  const cat = CATEGORIES.find((c) => c.id === b.dataset.cat);
  if (S.cat && S.cat.id === cat.id) { closeSheet(); return; }
  runCategory(cat);
});

function idle() {
  return new Promise((res) => {
    const done = () => { clearTimeout(timer); res(); };
    const timer = setTimeout(res, 8000);
    if (!map.isMoving() && map.loaded() && map.areTilesLoaded()) done(); else map.once('idle', done);
  });
}

function queryCategory(cat) {
  return map.querySourceFeatures('openmaptiles', { sourceLayer: 'poi', filter: ['in', ['get', 'subclass'], ['literal', cat.sub]] });
}

async function runCategory(cat, here = false) {
  if (S.nav) return;
  clearRoute();
  S.cat = cat;
  S.place = null;
  if (S.destMarker) { S.destMarker.remove(); S.destMarker = null; }
  renderChips();
  openSheet(`<h2>${cat.icon} ${esc(t('near.title', cat[settings.lang]))}</h2><p class="loading">${esc(t('near.loading'))}</p>`);
  let center = map.getCenter().toArray();
  if (!here && S.me && (['wait', 'follow', 'compass'].includes(S.mode) || haversine(S.me.c, center) < 3000 || map.getBounds().contains(S.me.c))) center = S.me.c;
  if (!here && (map.getZoom() < 14.5 || haversine(center, map.getCenter().toArray()) > 50)) {
    map.easeTo({ center, zoom: Math.max(15, Math.min(map.getZoom(), 16)), bearing: S.mode === 'compass' ? map.getBearing() : 0, duration: 700 });
    await new Promise((r) => map.once('moveend', r));
  }
  await idle();
  if (S.cat !== cat) return;
  let raw = queryCategory(cat);
  // Tiles may still be arriving after the map moved: keep looking for a few seconds.
  for (let tries = 0, quiet = 0; !raw.length && tries < 20 && quiet < 3 && S.cat === cat; tries++) {
    await new Promise((r) => setTimeout(r, 300));
    raw = queryCategory(cat);
    quiet = !map.isMoving() && map.areTilesLoaded() ? quiet + 1 : 0;
  }
  if (S.cat !== cat) return;
  center = map.getCenter().toArray();
  const seen = new Set();
  const list = [];
  const b = map.getBounds();
  const pad = 0.5;
  const w = b.getEast() - b.getWest(), h = b.getNorth() - b.getSouth();
  for (const f of raw) {
    if (f.geometry.type !== 'Point') continue;
    const c = f.geometry.coordinates;
    if (c[0] < b.getWest() - w * pad || c[0] > b.getEast() + w * pad || c[1] < b.getSouth() - h * pad || c[1] > b.getNorth() + h * pad) continue;
    const name = f.properties[`name:${settings.lang}`] || f.properties.name || placeLabel(f.properties.subclass, settings.lang);
    const id = f.id ?? `${name}|${c[0].toFixed(5)}|${c[1].toFixed(5)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    list.push({ name, c, kind: f.properties.subclass, label: placeLabel(f.properties.subclass, settings.lang), osm: osmIdFromTileId(f.id), unnamed: !f.properties.name });
  }
  const from = S.me && haversine(S.me.c, center) < 5000 ? S.me.c : center;
  list.forEach((p) => { p.d = haversine(from, p.c); });
  list.sort((a, b2) => (a.unnamed - b2.unnamed) || a.d - b2.d);
  S.catList = list.slice(0, 60);
  S.catFrom = from;
  drawCategoryMarkers();
  renderCategory();
}

function drawCategoryMarkers() {
  S.catMarkers.forEach((m) => m.remove());
  S.catMarkers = (S.catList || []).map((p) => {
    const el = document.createElement('button');
    el.className = 'pin';
    el.type = 'button';
    el.setAttribute('aria-label', p.name);
    el.innerHTML = `<span>${S.cat.icon}</span>`;
    el.addEventListener('click', (e) => { e.stopPropagation(); showPlace(p, false); });
    return new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -4] }).setLngLat(p.c).addTo(map);
  });
}

function renderCategory() {
  const cat = S.cat;
  if (!cat) return;
  const list = S.catList || [];
  const name = cat[settings.lang];
  const body = list.length
    ? `<p class="sub">${esc(t('near.count', list.length))}</p><div>${list.map((p, i) => `<button type="button" class="result" data-act="pick" data-i="${i}"><span class="ic">${cat.icon}</span><div><b>${esc(p.name)}</b><small>${esc(p.label)}</small></div><span class="d">${esc(dist(p.d))}</span></button>`).join('')}</div>`
    : `<p class="sub">${esc(t('near.none', name.toLowerCase()))}</p>`;
  openSheet(`<h2>${cat.icon} ${esc(t('near.title', name))}</h2>${body}<button class="btn wide" data-act="rerun">${esc(t('near.more'))}</button>`);
  if (list.length > 3) { sheet.classList.add('small'); sheetResized(); }
}

function clearCategory(keepSheet) {
  S.catMarkers.forEach((m) => m.remove());
  S.catMarkers = [];
  if (S.cat) { S.cat = null; renderChips(); }
  if (!keepSheet) S.catList = null;
}

// ---------- Places ----------
const POI_LAYERS = () => map.getStyle().layers.filter((l) => l['source-layer'] === 'poi' || l.id.startsWith('poi')).map((l) => l.id);

function pickStart() {
  S.picking = true;
  sheet.classList.add('small');
  sheetResized();
  toast(t('route.pickhint'), 8000);
}

map.on('click', (e) => {
  if (S.picking || (S.route && S.route.needStart)) {
    const feats = S.picking ? [] : map.queryRenderedFeatures([[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]], { layers: POI_LAYERS() });
    const poi = feats.find((x) => x.properties && x.properties.name);
    if (S.picking || !poi) {
      S.picking = false;
      $('toast').hidden = true;
      setManualStart([e.lngLat.lng, e.lngLat.lat], t('route.mapstart'));
      return;
    }
  }
  if (S.nav || S.longPressed) { S.longPressed = false; return; }
  const feats = map.queryRenderedFeatures([[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]], { layers: POI_LAYERS() });
  const f = feats.find((x) => x.properties && x.properties.name);
  if (!f) return;
  const c = f.geometry.type === 'Point' ? f.geometry.coordinates : [e.lngLat.lng, e.lngLat.lat];
  const kind = f.properties.subclass || f.properties.class;
  showPlace({ name: f.properties[`name:${settings.lang}`] || f.properties.name, c, kind, label: placeLabel(kind, settings.lang), osm: osmIdFromTileId(f.id) }, false);
});
map.on('mousemove', (e) => {
  if (matchMedia('(hover: none)').matches) return;
  const hit = map.queryRenderedFeatures(e.point, { layers: POI_LAYERS() }).some((x) => x.properties && x.properties.name);
  map.getCanvas().style.cursor = hit ? 'pointer' : '';
});

// Press and hold (or right-click) drops a pin.
let pressTimer = null, pressStart = null;
map.on('touchstart', (e) => {
  if (S.nav || e.originalEvent.touches.length !== 1) { clearTimeout(pressTimer); return; }
  pressStart = e.point;
  const at = e.lngLat;
  clearTimeout(pressTimer);
  pressTimer = setTimeout(() => { S.longPressed = true; dropPin(at); if (navigator.vibrate) navigator.vibrate(20); }, 550);
});
map.on('touchmove', (e) => { if (pressStart && (Math.abs(e.point.x - pressStart.x) > 10 || Math.abs(e.point.y - pressStart.y) > 10)) clearTimeout(pressTimer); });
map.on('touchend', () => clearTimeout(pressTimer));
map.on('touchcancel', () => clearTimeout(pressTimer));
map.on('contextmenu', (e) => { if (!S.nav) dropPin(e.lngLat); });

function dropPin(lngLat) {
  clearCategory(true);
  clearRoute();
  const c = [lngLat.lng, lngLat.lat];
  showPlace({ name: t('place.pin'), c, pin: true }, false);
}

function showPlace(place, fly) {
  S.place = place;
  if (!S.destMarker) {
    const el = document.createElement('div');
    el.className = 'pin dest';
    el.innerHTML = '<span>📍</span>';
    S.destMarker = new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -4] });
  }
  S.destMarker.setLngLat(place.c).addTo(map);
  if (fly) {
    if (place.extent && place.extent.length === 4 && !place.kind?.match(/^(house|restaurant)$/)) {
      map.fitBounds([[place.extent[0], place.extent[3]], [place.extent[2], place.extent[1]]], { padding: 60, maxZoom: 17, duration: 900 });
    } else map.flyTo({ center: place.c, zoom: Math.max(map.getZoom(), 16), duration: 1000 });
    if (S.mode === 'follow' || S.mode === 'compass') setMode('shown');
  }
  renderPlace();
  loadDetails(place);
}

function renderPlace() {
  const p = S.place;
  if (!p) return;
  const d = p.details || {};
  const facts = [];
  if (p.address) facts.push(['📫', esc(p.address)]);
  if (d.cuisine) facts.push(['🍴', esc(d.cuisine.split(';').map((s) => s.trim().replace(/_/g, ' ')).join(', '))]);
  if (d.hours) facts.push(['🕒', esc(d.hours)]);
  if (d.phone) facts.push(['📞', `<a href="tel:${esc(d.phone.replace(/[^\d+]/g, ''))}">${esc(d.phone)}</a>`]);
  if (d.web) facts.push(['🌐', `<a href="${esc(d.web)}" target="_blank" rel="noopener nofollow">${esc(d.web.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''))}</a>`]);
  if (p.osm) facts.push(['🗺️', `<a href="https://www.openstreetmap.org/${{ N: 'node', W: 'way', R: 'relation' }[p.osm[0]]}/${p.osm.slice(1)}" target="_blank" rel="noopener">${esc(t('place.osm'))}</a>`]);
  const away = S.me ? `<span id="placeAway">${esc(t('place.away', dist(haversine(S.me.c, p.c))))}</span>` : '';
  openSheet(`<h2>${esc(p.name)}</h2>
    <p class="sub">${esc(p.label || '')}${p.label && away ? ' · ' : ''}${away}</p>
    <div class="btns"><button class="btn primary" data-act="walk">🚶 ${esc(t('walk'))}</button><button class="btn primary" data-act="bike">🚲 ${esc(t('bike'))}</button><button class="btn primary" data-act="drive">🚗 ${esc(t('drive'))}</button><button class="btn primary" data-act="transit">🚌 ${esc(t('transit'))}</button><button class="btn" data-act="share">↗ ${esc(t('place.share'))}</button></div>
    ${facts.length ? `<ul class="facts">${facts.map(([i, h]) => `<li><span>${i}</span><span>${h}</span></li>`).join('')}</ul>` : ''}`);
}

function updatePlaceDistance() {
  const el = document.getElementById('placeAway');
  if (el && S.place) el.textContent = t('place.away', dist(haversine(S.me.c, S.place.c)));
}

const detailCache = new Map();
let lastNominatim = 0;
async function loadDetails(place) {
  try {
    if (!place.address) {
      // Address from Photon's reverse lookup.
      let f = null;
      try {
        f = (await fetchJson(`${PHOTON}/reverse?lat=${place.c[1]}&lon=${place.c[0]}&limit=1&lang=${settings.lang === 'en' ? 'en' : 'default'}`, 6000)).features?.[0] || null;
      } catch {
        await nominatimTurn();
        const r = await fetchJson(`${NOMINATIM}/reverse?lat=${place.c[1]}&lon=${place.c[0]}&format=jsonv2&addressdetails=1&accept-language=${settings.lang}`, 8000).catch(() => null);
        if (r && r.address) {
          const a = r.address;
          f = { properties: { name: r.name, street: a.road, housenumber: a.house_number, postcode: a.postcode, city: a.city || a.town || a.village, country: a.country } };
        }
      }
      if (f && S.place === place) {
        place.address = photonAddress(f.properties);
        if (place.pin && f.properties.name) place.name = f.properties.name;
        else if (place.pin && f.properties.street) place.name = [f.properties.street, f.properties.housenumber].filter(Boolean).join(' ');
        if (!S.route && !S.nav) renderPlace();
      }
    }
    if (place.osm && !place.pin) {
      let data = detailCache.get(place.osm);
      if (!data) {
        // Nominatim allows one request a second.
        await nominatimTurn();
        if (S.place !== place) return;
        data = (await fetchJson(`${NOMINATIM}/lookup?osm_ids=${place.osm}&format=jsonv2&extratags=1&addressdetails=1&accept-language=${settings.lang}`, 8000))[0] || null;
        detailCache.set(place.osm, data || null);
      }
      if (!data || S.place !== place) return;
      const x = data.extratags || {};
      place.details = {
        hours: x.opening_hours || null,
        phone: x.phone || x['contact:phone'] || null,
        web: safeUrl(x.website || x['contact:website'] || x.url),
        cuisine: x.cuisine || null,
      };
      if (!place.address && data.address) {
        const a = data.address;
        place.address = [[a.road, a.house_number].filter(Boolean).join(' '), [a.postcode, a.city || a.town || a.village].filter(Boolean).join(' '), a.country].filter(Boolean).join(', ');
      }
      if (!place.label && data.type) place.label = placeLabel(data.type, settings.lang);
      if (!S.route && !S.nav) renderPlace();
    }
  } catch { /* details are optional */ }
}

async function sharePlace() {
  const p = S.place;
  if (!p) return;
  const url = `${location.origin}${location.pathname}#p=${p.c[1].toFixed(6)},${p.c[0].toFixed(6)}&n=${encodeURIComponent(p.name)}`;
  try {
    if (navigator.share) await navigator.share({ title: p.name, url });
    else { await navigator.clipboard.writeText(url); toast(t('place.copied')); }
  } catch { /* cancelled */ }
}

function openFromHash() {
  const m = location.hash.match(/p=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:&n=([^&]*))?/);
  if (!m) return;
  const lat = +m[1], lon = +m[2];
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
  let name = t('place.pin');
  try { if (m[3]) name = decodeURIComponent(m[3]).slice(0, 120); } catch { /* bad link */ }
  map.jumpTo({ center: [lon, lat], zoom: 16 });
  showPlace({ name, c: [lon, lat], pin: !m[3] }, false);
}

// ---------- Routes ----------
function useMyLocation() {
  S.from = null;
  hideStartMarker();
  // Call this before any await so the permission prompt is tied to the tap.
  requestLocation();
  if (S.route && S.route.dest) planRoute(S.route.userPicked ? S.route.mode : null, S.route.dest, { userPicked: !!S.route.userPicked, alreadyAsked: true });
}

function showStartMarker(c) {
  if (!S.startMarker) {
    const el = document.createElement('div');
    el.className = 'pin start';
    el.innerHTML = '<span>▶</span>';
    S.startMarker = new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -4] });
  }
  S.startMarker.setLngLat(c).addTo(map);
}

function hideStartMarker() {
  if (S.startMarker) S.startMarker.remove();
}

function setManualStart(c, name) {
  S.from = { name, c, manual: true };
  S.route && (S.route.needStart = false);
  showStartMarker(c);
  if (S.mode === 'follow' || S.mode === 'compass') setMode('shown');
  map.flyTo({ center: c, zoom: Math.max(map.getZoom(), 15), duration: 700 });
  const input = document.getElementById('fromQ');
  if (input) input.value = name;
  toast(t('route.startset'), 2500);
  if (S.route && S.route.dest) planRoute(S.route.userPicked ? S.route.mode : null, S.route.dest, { userPicked: !!S.route.userPicked });
  else if (S.route) renderRoute();
}

function chooseStart(place) {
  if (!place) return;
  S.startHits = [];
  const box = document.getElementById('fromSug');
  if (box) box.innerHTML = '';
  setManualStart(place.c, place.name);
}

function chooseDest(place) {
  if (!place) return;
  S.destHits = [];
  showDestMarker(place);
  S.place = place;
  planRoute(S.route && S.route.userPicked ? S.route.mode : null, place, { userPicked: !!(S.route && S.route.userPicked) });
}

function showDestMarker(place) {
  if (!S.destMarker) {
    const el = document.createElement('div');
    el.className = 'pin dest';
    el.innerHTML = '<span>📍</span>';
    S.destMarker = new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -4] });
  }
  S.destMarker.setLngLat(place.c).addTo(map);
}

let endCtl = { from: null, to: null };
function onEndpointType(which, text) {
  const box = document.getElementById(which === 'from' ? 'fromSug' : 'toSug');
  if (!box) return;
  clearTimeout(S[which + 'Timer']);
  const qtext = text.trim();
  if (qtext.length < 2) { box.innerHTML = ''; if (which === 'from') S.startHits = []; else S.destHits = []; return; }
  S[which + 'Timer'] = setTimeout(async () => {
    if (endCtl[which]) endCtl[which].abort();
    const ctl = endCtl[which] = new AbortController();
    try {
      const places = await geocodePlaces(qtext, ctl.signal);
      if (ctl.signal.aborted) return;
      if (which === 'from') S.startHits = places; else S.destHits = places;
      const act = which === 'from' ? 'sugfrom' : 'sugto';
      box.innerHTML = places.length
        ? places.map((p, i) => `<button type="button" class="result" data-act="${act}" data-i="${i}"><span class="ic">${iconFor(p.kind)}</span><div><b>${esc(p.name)}</b><small>${esc(p.address || p.label || '')}</small></div></button>`).join('')
        : `<div class="result"><span class="ic">🔎</span><div>${esc(t('search.none'))}</div></div>`;
    } catch (err) {
      if (ctl.signal.aborted || (err && err.name === 'AbortError')) return;
      box.innerHTML = `<div class="result"><span class="ic">🔎</span><div>${esc(t('search.fail'))}</div></div>`;
    }
  }, 320);
}

async function planRoute(mode, dest, opts = {}) {
  if (!dest) return;
  const token = (S.planToken = (S.planToken || 0) + 1);
  const userPicked = opts.userPicked ?? !!mode;
  S.route = {
    mode: userPicked ? mode : null,
    dest,
    userPicked,
    results: {},
    errors: {},
    data: null,
    token,
  };
  if (S.from) showStartMarker(S.from.c);
  renderRoute();
  if (!startCoord()) {
    if (!opts.alreadyAsked) requestLocation();
    await waitForFix(22000);
    if (!S.route || S.route.token !== token) return;
    if (!startCoord()) { S.route.needStart = true; renderRoute(); return; }
  }
  await loadModes(token, startCoord(), dest.c);
}

async function loadModes(token, from, to) {
  await Promise.all(MODES.map(async (mode) => {
    try {
      const norm = await fetchRoute(mode, from, to);
      if (!S.route || S.route.token !== token) return;
      S.route.results[mode] = norm;
      S.route.errors[mode] = null;
    } catch {
      if (!S.route || S.route.token !== token) return;
      S.route.errors[mode] = true;
    }
    if (!S.route || S.route.token !== token) return;
    publishRoute(false);
  }));
  if (!S.route || S.route.token !== token) return;
  S.route.ready = true;
  publishRoute(true);
}

function publishRoute(finalPass) {
  const r = S.route;
  if (!r) return;
  const best = fastestMode(r.results);
  let show = r.userPicked ? r.mode : best;
  if (show && !r.results[show]) {
    if (r.errors[show] || finalPass) show = best;
    else { renderRoute(); return; }
  }
  if (show && r.results[show]) {
    const changed = r.mode !== show || !r.data;
    r.mode = show;
    r.error = null;
    r.needStart = false;
    setRouteData(r.results[show]);
    drawRoute();
    if (changed || finalPass) fitRoute();
  } else if (finalPass && !r.data) {
    r.error = t('route.fail');
    drawRoute();
  }
  renderRoute();
}

function selectMode(mode) {
  if (!S.route) return;
  S.route.mode = mode;
  S.route.userPicked = true;
  const hit = S.route.results[mode];
  if (hit) {
    S.route.error = null;
    S.route.needStart = false;
    setRouteData(hit);
    drawRoute();
    fitRoute();
  } else if (S.route.errors[mode]) {
    S.route.data = null;
    S.route.coords = null;
    S.route.steps = [];
    S.route.error = mode === 'transit' ? t('route.transit.none') : t('route.fail');
    drawRoute();
  }
  renderRoute();
}

async function fetchRoute(mode, from, to) {
  if (mode === 'transit') return fetchTransit(from, to);
  const url = `${ROUTER[mode]}${from[0].toFixed(6)},${from[1].toFixed(6)};${to[0].toFixed(6)},${to[1].toFixed(6)}?overview=full&geometries=geojson&steps=true`;
  const j = await fetchJson(url, 20000);
  if (j.code !== 'Ok' || !j.routes || !j.routes.length) throw new Error(j.code || 'NoRoute');
  const route = j.routes[0];
  return {
    duration: route.duration,
    distance: route.distance,
    coords: route.geometry.coordinates,
    steps: route.legs.flatMap((l) => l.steps),
  };
}

async function fetchTransit(from, to) {
  const url = `${TRANSIT}?fromPlace=${from[1].toFixed(5)},${from[0].toFixed(5)}&toPlace=${to[1].toFixed(5)},${to[0].toFixed(5)}&numItineraries=3`;
  const j = await fetchJson(url, 20000);
  const list = (j.itineraries || []).slice().sort((a, b) => a.duration - b.duration);
  if (!list.length) throw new Error('NoRoute');
  return transitItinerary(list[0]);
}

function setRouteData(norm) {
  const steps = norm.steps || [];
  const coords = norm.coords || [];
  const starts = [];
  let along = 0;
  for (const s of steps) { starts.push(along); along += s.distance || 0; }
  const lineLen = coords.length > 1 ? lineLength(coords) : 0;
  const scale = along > 0 ? lineLen / along : 1;
  S.route.data = { duration: norm.duration, distance: norm.distance };
  S.route.steps = steps;
  S.route.coords = coords;
  S.route.stepStarts = starts.map((x) => x * scale);
  S.route.total = lineLen || norm.distance || 0;
  S.route.error = null;
  S.route.needStart = false;
}

function drawRoute() {
  const src = map.getSource('route');
  if (!src) return;
  const coords = S.route && S.route.coords;
  src.setData(coords && coords.length >= 2 ? { type: 'Feature', properties: { mode: S.route.mode }, geometry: { type: 'LineString', coordinates: coords } } : empty());
}

function fitRoute() {
  if (!S.route || !S.route.coords || S.route.coords.length < 2) return;
  const token = S.route.token;
  cancelAnimationFrame(fitRoute.frame);
  fitRoute.frame = requestAnimationFrame(() => {
    if (!S.route || S.route.token !== token || !S.route.coords || S.route.coords.length < 2) return;
    const b = new maplibregl.LngLatBounds();
    S.route.coords.forEach((c) => b.extend(c));
    const sh = sheet.hidden ? 0 : sheet.getBoundingClientRect().height;
    const wide = innerWidth >= 800;
    if (S.mode === 'follow' || S.mode === 'compass') setMode('shown');
    map.fitBounds(b, { padding: { top: 130, bottom: wide ? 80 : Math.max(sh + 24, 220), left: wide ? 460 : 36, right: 56 }, maxZoom: 16, bearing: 0, pitch: 0, duration: 700 });
  });
}

function clearRoute() {
  if (!S.route) return;
  S.route = null;
  drawRoute();
}

function arrowSvg(step) {
  const a = arrowAngle(step);
  if (a === null) return '<svg viewBox="0 0 24 24"><path d="M6 21V4M6 4h11l-3 4 3 4H6"/></svg>';
  if (a === 180) return '<svg viewBox="0 0 24 24"><path d="M8 20V9a4 4 0 0 1 8 0v4M13 10l3 3 3-3"/></svg>';
  return `<svg viewBox="0 0 24 24" style="transform:rotate(${a}deg)"><path d="M12 21V4M6 10l6-6 6 6"/></svg>`;
}

function startFields() {
  const fromName = S.from ? S.from.name : '';
  const toName = S.route && S.route.dest ? S.route.dest.name : '';
  return `<div class="ends">
      <label>${esc(t('route.fromlabel'))}<input id="fromQ" type="search" enterkeyhint="search" autocomplete="off" placeholder="${esc(!fromName && S.me ? t('route.from') : t('route.startph'))}" value="${esc(fromName)}"></label>
      <div id="fromSug" class="sug"></div>
      <label>${esc(t('route.tolabel'))}<input id="toQ" type="search" enterkeyhint="search" autocomplete="off" placeholder="${esc(t('route.destph'))}" value="${esc(toName)}"></label>
      <div id="toSug" class="sug"></div>
    </div>
    <div class="btns">
      <button type="button" class="btn primary" data-act="usemyloc">📍 ${esc(t('loc.use'))}</button>
      <button type="button" class="btn" data-act="pickstart">${esc(t('route.pickstart'))}</button>
    </div>`;
}

function modeButtons() {
  const r = S.route;
  const best = fastestMode(r.results || {});
  return `<div class="modes" id="modeStrip">${MODES.map((m) => {
    const hit = r.results && r.results[m];
    const err = r.errors && r.errors[m];
    const time = hit ? dur(hit.duration) : (err ? '—' : '…');
    const tag = hit && m === best ? `<span class="tag">${esc(t('route.fastest'))}</span>` : '';
    return `<button type="button" data-act="mode" data-mode="${m}" aria-pressed="${r.mode === m}" class="${hit && m === best ? 'fastest' : ''}">${MODE_ICON[m]} ${esc(t(m))}<small>${esc(time)}</small>${tag}</button>`;
  }).join('')}</div>`;
}

function stepSentence(step) {
  if (!step) return '';
  if (step.note === 'stairs') return t('route.stairs');
  if (step.note === 'elevator') return t('route.elevator');
  if (step.transit) {
    let mode = t('mode.' + step.transit.mode);
    if (mode.startsWith('mode.')) mode = String(step.transit.mode || '').toLowerCase();
    const towards = step.transit.headsign || step.transit.to || '';
    return t('route.take', mode, step.transit.line || '', towards).replace(/\s{2,}/g, ' ').trim();
  }
  return instruction(step, settings.lang);
}

function stepIcon(step) {
  if (step.transit) {
    const emoji = { BUS: '🚌', TRAM: '🚊', SUBWAY: '🚇', RAIL: '🚆', FERRY: '⛴️', TROLLEYBUS: '🚎' }[step.transit.mode] || '🚌';
    return `<span class="ic">${emoji}</span>`;
  }
  return `<span class="arrow">${arrowSvg(step)}</span>`;
}

function transitOutLink() {
  const from = startCoord();
  const to = S.route && S.route.dest && S.route.dest.c;
  if (!from || !to) return '';
  const href = `https://www.google.com/maps/dir/?api=1&origin=${from[1]},${from[0]}&destination=${to[1]},${to[0]}&travelmode=transit`;
  return `<p class="small"><a href="${esc(href)}" target="_blank" rel="noopener">${esc(t('route.transit.out'))}</a></p>`;
}

function routeBody() {
  const r = S.route;
  if (!r.dest) return `<p class="sub">${esc(t('route.typeboth'))}</p>`;
  if (r.needStart && !r.data) {
    const key = S.locKind === 'denied' ? 'route.noloc.denied' : S.locKind === 'timeout' ? 'route.noloc.timeout' : S.locKind === 'unavailable' ? 'route.noloc.unavail' : 'route.noloc';
    return `<p class="err">${esc(t(key))}</p><button type="button" class="btn" data-act="lochelp">${esc(t('route.howloc'))}</button>`;
  }
  if (!r.data && !r.error) return `<p class="loading">${esc(startCoord() ? t('route.loading') : t('route.needloc'))}</p>`;
  if (!r.data && r.error) {
    const link = r.errors && r.errors.transit ? transitOutLink() : '';
    return `<p class="err">${esc(r.error)}</p>${link}`;
  }
  const d = r.data;
  const arrive = new Date(Date.now() + d.duration * 1000);
  const far = r.mode === 'walk' && d.distance > 15000 ? `<p class="small muted">${esc(t('route.far'))}</p>` : '';
  const steps = (r.steps || []).map((s) => `<li>${stepIcon(s)}<span>${esc(stepSentence(s))}</span><span class="dist">${s.distance > 0 ? esc(dist(s.distance)) : ''}</span></li>`).join('');
  const live = S.me && !S.from;
  const transitFail = r.errors && r.errors.transit && !r.results.transit ? transitOutLink() : '';
  const modeErr = r.error ? `<p class="err">${esc(r.error)}</p>${r.mode === 'transit' ? transitOutLink() : ''}` : '';
  return `${modeErr}<div class="route-sum"><strong>${esc(dur(d.duration))}</strong><span>${esc(dist(d.distance))}</span><span class="muted">${esc(t('route.arrive', clock(arrive)))}</span></div>
    <p class="from">${esc(S.from ? t('route.frommap') : t('route.from'))}</p>${far}
    ${live && r.coords && r.coords.length >= 2 ? `<button class="btn primary wide" data-act="start">▶ ${esc(t('route.start'))}</button>` : `<p class="small muted">${esc(t('route.nolive'))}</p>`}
    ${transitFail}
    <details open><summary class="small muted" style="margin-top:10px;cursor:pointer">${esc(t('route.steps'))}</summary><ol class="steps">${steps}</ol></details>
    <p class="small muted">${esc(t('route.credit'))} © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> · <a href="https://routing.openstreetmap.de" target="_blank" rel="noopener">FOSSGIS</a> · <a href="https://transitous.org" target="_blank" rel="noopener">Transitous</a></p>`;
}

function renderRoute() {
  const r = S.route;
  if (!r) return;
  const fromEl = document.getElementById('fromQ');
  const toEl = document.getElementById('toQ');
  const typing = document.activeElement === fromEl || document.activeElement === toEl;
  if (typing && document.getElementById('routeBody') && document.getElementById('modeStrip')) {
    document.getElementById('modeStrip').outerHTML = modeButtons();
    document.getElementById('routeBody').innerHTML = routeBody();
    return;
  }
  const title = r.dest ? r.dest.name : t('directions');
  openSheet(`<h2>${esc(title)}</h2>${startFields()}${r.dest ? modeButtons() : ''}<div id="routeBody">${routeBody()}</div>`);
  if (S.from) showStartMarker(S.from.c);
}

// ---------- Turn-by-turn navigation ----------
let wakeLock = null;
async function startNav() {
  if (!S.route || !S.route.data) return;
  S.nav = { idx: -1, spoken: {}, off: 0, lastReroute: 0, free: false, arrived: false };
  document.body.classList.add('navigating');
  $('navTop').hidden = false;
  $('navBottom').hidden = false;
  sheet.hidden = true;
  sheetResized();
  $('fabs').style.bottom = 'calc(96px + var(--safe-b))';
  meEl.classList.add('nav');
  clearCategory();
  setMode('follow');
  startCompass(true, true);
  try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch { wakeLock = null; }
  syncVoice();
  speak(t('nav.started', S.route.dest.name));
  onNavPosition(true);
}

function endNav() {
  if (!S.nav) return;
  S.nav = null;
  document.body.classList.remove('navigating');
  $('navTop').hidden = true;
  $('navBottom').hidden = true;
  showRecenter(false);
  meEl.classList.remove('nav');
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  if (window.speechSynthesis) speechSynthesis.cancel();
  map.easeTo({ pitch: 0, bearing: 0, duration: 600 });
  if (S.route) { sheet.hidden = false; renderRoute(); fitRoute(); }
}
$('endBtn').onclick = endNav;

function showRecenter(on) {
  let b = document.getElementById('recenter');
  if (on && !b) {
    b = document.createElement('button');
    b.id = 'recenter';
    b.className = 'btn primary recenter';
    b.textContent = t('nav.recenter');
    b.onclick = recenterNav;
    document.body.appendChild(b);
  } else if (!on && b) b.remove();
}
function recenterNav() {
  if (!S.nav) return;
  S.nav.free = false;
  showRecenter(false);
  setMode('follow');
  onNavPosition(true);
}

function onNavPosition(force) {
  const n = S.nav, r = S.route;
  if (!n || !r || !S.me) return;
  const pos = S.me.c;
  const near = nearestOnLine(pos, r.coords);
  const walk = r.mode === 'walk' || r.mode === 'transit';
  // Arrived?
  if (haversine(pos, r.dest.c) < (walk ? 20 : 35) || (r.total - near.along < (walk ? 15 : 30) && near.dist < 40)) {
    if (!n.arrived) { n.arrived = true; speak(t('nav.arrived')); }
    $('navArrow').innerHTML = arrowSvg({ maneuver: { type: 'arrive' } });
    $('navDist').textContent = t('nav.arrived');
    $('navText').textContent = r.dest.name;
    $('navThen').textContent = '';
    $('navEta').textContent = '';
    $('navLeft').textContent = '';
    camera(pos);
    return;
  }
  // Off the route? Plan again (needs two bad fixes in a row and a decent GPS fix).
  const limit = (walk ? 35 : 60) + Math.min(S.me.acc || 0, 50) * 0.5;
  if (near.dist > limit && (S.me.acc || 0) < 100) n.off++;
  else n.off = 0;
  if (n.off >= 2 && Date.now() - n.lastReroute > 8000 && !n.rerouting) { reroute(); }
  n.along = near.along;
  updateNav();
  if (force || !n.free) camera(pos);
}

async function reroute() {
  const n = S.nav, r = S.route;
  n.rerouting = true;
  n.lastReroute = Date.now();
  $('navThen').textContent = t('nav.reroute');
  try {
    const data = await fetchRoute(r.mode, S.me.c, r.dest.c);
    if (S.nav !== n) return;
    setRouteData(data);
    drawRoute();
    n.idx = -1;
    n.spoken = {};
    n.off = 0;
    onNavPosition();
  } catch { /* keep the old route and try again later */ } finally { n.rerouting = false; }
}

function updateNav() {
  const n = S.nav, r = S.route;
  if (!n || !r || n.arrived) return;
  const along = n.along || 0;
  // The next maneuver is the first step that starts ahead of us.
  let next = r.steps.findIndex((s, i) => i > 0 && r.stepStarts[i] > along + 3);
  if (next < 0) next = r.steps.length - 1;
  const step = r.steps[next];
  const toTurn = Math.max(0, r.stepStarts[next] - along);
  $('navArrow').innerHTML = arrowSvg(step);
  $('navDist').textContent = dist(toTurn);
  $('navText').textContent = stepSentence(step);
  const after = r.steps[next + 1];
  const gap = after ? r.stepStarts[next + 1] - r.stepStarts[next] : Infinity;
  if (!n.rerouting) $('navThen').textContent = after && gap < 120 ? t('nav.then', stepSentence(after)) : '';
  const left = Math.max(0, r.total - along);
  const secs = r.data.duration * (left / (r.total || 1));
  $('navEta').textContent = clock(new Date(Date.now() + secs * 1000));
  $('navLeft').textContent = t('nav.left', dur(secs), dist(left));
  // Spoken prompts: when a new turn comes up, and again just before it.
  const walk = r.mode === 'walk' || r.mode === 'transit';
  const far = walk ? 60 : 400, soon = walk ? 15 : 80;
  const key = next;
  n.spoken[key] = n.spoken[key] || {};
  const text = stepSentence(step);
  if (next !== n.idx) {
    n.idx = next;
    if (toTurn > far * 1.5) { /* announced later */ } else if (toTurn > soon) { speak(t('nav.in', dist(toTurn), text)); n.spoken[key].far = true; }
  }
  if (!n.spoken[key].far && toTurn <= far && toTurn > soon) { n.spoken[key].far = true; speak(t('nav.in', dist(toTurn), text)); }
  if (!n.spoken[key].soon && toTurn <= soon) { n.spoken[key].soon = true; speak(text); }
}

function camera(pos) {
  if (!S.nav || S.nav.free) return;
  const walk = S.route.mode === 'walk' || S.route.mode === 'transit';
  const h = currentHeading();
  const topH = $('navTop').getBoundingClientRect().height;
  map.easeTo({
    center: pos, zoom: walk ? 18 : (S.me.speed > 20 ? 16 : 17), pitch: walk ? 30 : 55,
    bearing: h ?? map.getBearing(),
    padding: { top: topH + 20 + innerHeight * 0.25, bottom: 90, left: 0, right: 0 },
    duration: 900,
  });
}

// Voice
function speak(text) {
  if (settings.voice !== 'on' || !window.speechSynthesis || !S.nav) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = settings.lang === 'hu' ? 'hu-HU' : 'en-US';
    const v = speechSynthesis.getVoices().find((x) => x.lang && x.lang.toLowerCase().startsWith(settings.lang));
    if (v) u.voice = v;
    speechSynthesis.speak(u);
  } catch { /* no voice */ }
}
function syncVoice() {
  $('voiceBtn').textContent = settings.voice === 'on' ? '🔊' : '🔇';
  $('voiceBtn').setAttribute('aria-pressed', settings.voice === 'on');
}
$('voiceBtn').onclick = () => { settings.voice = settings.voice === 'on' ? 'off' : 'on'; save(); syncVoice(); syncMenu(); if (settings.voice === 'off' && window.speechSynthesis) speechSynthesis.cancel(); };

// ---------- Menu ----------
const menu = $('menu');
$('menuBtn').onclick = () => { syncMenu(); menu.showModal(); };
function syncMenu() {
  for (const seg of menu.querySelectorAll('.seg')) {
    const v = settings[seg.dataset.set];
    for (const b of seg.querySelectorAll('button')) b.setAttribute('aria-pressed', b.value === v);
  }
}
menu.addEventListener('click', (e) => {
  if (e.target === menu) { menu.close(); return; }
  const b = e.target.closest('.seg button');
  if (!b) return;
  const key = b.closest('.seg').dataset.set;
  if (key === 'style') { setStyle(b.value); return; }
  settings[key] = b.value;
  save();
  syncMenu();
  if (key === 'lang') applyLang();
  if (key === 'units') { scaleUnits(); applyLang(); }
  if (key === 'voice') syncVoice();
});
function scaleUnits() {
  const ctl = map._controls.find((c) => c instanceof maplibregl.ScaleControl);
  if (ctl) ctl.setUnit(settings.units === 'mi' ? 'imperial' : 'metric');
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !menu.open && document.activeElement !== q && !S.nav && !sheet.hidden) closeSheet();
});
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && S.nav && 'wakeLock' in navigator && !wakeLock) {
    try { wakeLock = await navigator.wakeLock.request('screen'); } catch { /* ignore */ }
  }
  if (document.visibilityState === 'visible' && S.me && Date.now() - S.me.time > 60000) meEl.classList.add('stale');
});

// ---------- Start ----------
applyLang();
syncVoice();
syncMenu();
map.once('load', openFromHash);
window.addEventListener('hashchange', openFromHash);

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// For automated checks.
window.__waynow = { map, S, settings };
