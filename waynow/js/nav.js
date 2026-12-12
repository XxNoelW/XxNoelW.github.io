// Pure helpers: distances, route instructions, place categories. No DOM, so Node tests can import it.

const R = 6371008.8; // mean Earth radius in metres
const rad = (d) => (d * Math.PI) / 180;

/** Distance in metres between two [lon, lat] points. */
export function haversine(a, b) {
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Compass bearing in degrees (0 = north) from a to b, both [lon, lat]. */
export function bearing(a, b) {
  const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1]));
  const x = Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/**
 * Closest point of a line to p. Returns { dist (m), index (segment start), along (m from line start) }.
 * Uses a flat projection around p, which is accurate for the short distances that matter here.
 */
export function nearestOnLine(p, coords) {
  const kx = Math.cos(rad(p[1])) * 111320;
  const ky = 110540;
  let best = { dist: Infinity, index: 0, along: 0 };
  let walked = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    const ax = (coords[i][0] - p[0]) * kx, ay = (coords[i][1] - p[1]) * ky;
    const bx = (coords[i + 1][0] - p[0]) * kx, by = (coords[i + 1][1] - p[1]) * ky;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 ? -(ax * dx + ay * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const cx = ax + t * dx, cy = ay + t * dy;
    const d = Math.hypot(cx, cy);
    const seg = Math.sqrt(len2);
    if (d < best.dist) best = { dist: d, index: i, along: walked + t * seg };
    walked += seg;
  }
  return best;
}

/** Length of a line in metres. */
export function lineLength(coords) {
  let m = 0;
  for (let i = 0; i < coords.length - 1; i++) m += haversine(coords[i], coords[i + 1]);
  return m;
}

export function formatDistance(m, units = 'km') {
  if (!Number.isFinite(m)) return '';
  if (units === 'mi') {
    const ft = m * 3.28084;
    if (ft < 1000) return `${Math.max(10, Math.round(ft / 10) * 10)} ft`;
    const mi = m / 1609.344;
    return `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`;
  }
  if (m < 1000) return `${Math.max(5, Math.round(m / (m < 100 ? 5 : 10)) * (m < 100 ? 5 : 10))} m`;
  const km = m / 1000;
  return `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
}

export function formatDuration(s, lang = 'en') {
  const min = Math.max(1, Math.round(s / 60));
  if (min < 60) return lang === 'hu' ? `${min} perc` : `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  if (lang === 'hu') return m ? `${h} ó ${m} p` : `${h} óra`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

const MOD = {
  en: { uturn: 'Make a U-turn', 'sharp right': 'sharp right', right: 'right', 'slight right': 'slightly right', straight: 'straight', 'slight left': 'slightly left', left: 'left', 'sharp left': 'sharp left' },
  hu: { uturn: 'Fordulj vissza', 'sharp right': 'élesen jobbra', right: 'jobbra', 'slight right': 'enyhén jobbra', straight: 'egyenesen', 'slight left': 'enyhén balra', left: 'balra', 'sharp left': 'élesen balra' },
};

const ORD_EN = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'];

/** One OSRM step to a short sentence. */
export function instruction(step, lang = 'en') {
  const m = step.maneuver || {};
  const type = m.type || 'turn';
  const mod = m.modifier || 'straight';
  const name = step.name || step.ref || '';
  const hu = lang === 'hu';
  const words = MOD[hu ? 'hu' : 'en'];
  const onto = (s) => (name ? (hu ? `${s}: ${name}` : `${s} onto ${name}`) : s);
  const on = (s) => (name ? (hu ? `${s}: ${name}` : `${s} on ${name}`) : s);

  if (type === 'depart') return on(hu ? 'Indulj' : 'Head out');
  if (type === 'arrive') return hu ? 'Megérkeztél' : 'You have arrived';
  if (type === 'roundabout' || type === 'rotary' || type === 'exit roundabout' || type === 'exit rotary' || type === 'roundabout turn') {
    const n = m.exit;
    if (hu) return onto(n ? `A körforgalomban hajts ki a ${n}. kijáraton` : 'Hajts be a körforgalomba');
    return onto(n ? `At the roundabout, take the ${ORD_EN[n - 1] || n + 'th'} exit` : 'Enter the roundabout');
  }
  if (mod === 'uturn') return words.uturn;
  if (type === 'continue' || type === 'new name') {
    return mod === 'straight' ? on(hu ? 'Haladj tovább' : 'Continue') : onto(hu ? `Kanyarodj ${words[mod]}` : `Bear ${words[mod]}`);
  }
  if (type === 'merge') return onto(hu ? 'Sorolj be' : 'Merge');
  if (type === 'on ramp') return onto(hu ? 'Hajts fel a felhajtóra' : 'Take the ramp');
  if (type === 'off ramp') return onto(hu ? 'Hajts le a lehajtón' : 'Take the exit');
  if (type === 'fork') {
    const side = mod.includes('left') ? (hu ? 'balra' : 'left') : mod.includes('right') ? (hu ? 'jobbra' : 'right') : words.straight;
    return onto(hu ? `Az elágazásnál tarts ${side}` : `Keep ${side} at the fork`);
  }
  if (mod === 'straight') return onto(hu ? 'Haladj egyenesen' : 'Go straight');
  return onto(hu ? `Fordulj ${words[mod]}` : `Turn ${words[mod]}`);
}

/** Arrow angle for a maneuver (0 = straight up). */
export function arrowAngle(step) {
  const m = step.maneuver || {};
  if (m.type === 'arrive') return null;
  return { uturn: 180, 'sharp right': 135, right: 90, 'slight right': 45, straight: 0, 'slight left': -45, left: -90, 'sharp left': -135 }[m.modifier || 'straight'] ?? 0;
}

/** Turns an OpenFreeMap / OpenMapTiles feature id into an OSM id like "N123" (id = osm_id * 10 + type). */
export function osmIdFromTileId(id) {
  if (typeof id !== 'number' || !Number.isFinite(id) || id < 10) return null;
  const kind = { 1: 'N', 2: 'W', 3: 'R' }[id % 10];
  return kind ? kind + Math.floor(id / 10) : null;
}

// Categories, matched against the map's built-in places (OpenMapTiles "subclass" = the OSM value).
export const CATEGORIES = [
  { id: 'restaurant', icon: '🍽️', en: 'Restaurants', hu: 'Éttermek', sub: ['restaurant'] },
  { id: 'fast_food', icon: '🍔', en: 'Fast food', hu: 'Gyorsétterem', sub: ['fast_food', 'food_court'] },
  { id: 'cafe', icon: '☕', en: 'Cafés', hu: 'Kávézók', sub: ['cafe', 'ice_cream'] },
  { id: 'bar', icon: '🍺', en: 'Bars', hu: 'Bárok', sub: ['bar', 'pub', 'biergarten'] },
  { id: 'grocery', icon: '🛒', en: 'Groceries', hu: 'Bolt', sub: ['supermarket', 'convenience', 'greengrocer', 'grocery', 'bakery', 'deli'] },
  { id: 'fuel', icon: '⛽', en: 'Fuel', hu: 'Benzinkút', sub: ['fuel'] },
  { id: 'charging', icon: '🔌', en: 'EV charging', hu: 'Töltő', sub: ['charging_station'] },
  { id: 'parking', icon: '🅿️', en: 'Parking', hu: 'Parkoló', sub: ['parking', 'parking_space'] },
  { id: 'pharmacy', icon: '💊', en: 'Pharmacy', hu: 'Gyógyszertár', sub: ['pharmacy'] },
  { id: 'health', icon: '🏥', en: 'Hospital & doctor', hu: 'Kórház, orvos', sub: ['hospital', 'clinic', 'doctors'] },
  { id: 'atm', icon: '🏧', en: 'ATM & bank', hu: 'ATM, bank', sub: ['atm', 'bank'] },
  { id: 'hotel', icon: '🛏️', en: 'Hotels', hu: 'Szállás', sub: ['hotel', 'hostel', 'guest_house', 'motel', 'apartment'] },
  { id: 'transit', icon: '🚏', en: 'Bus & tram', hu: 'Megálló', sub: ['bus_stop', 'tram_stop', 'station', 'halt', 'subway', 'subway_entrance'] },
  { id: 'toilets', icon: '🚻', en: 'Toilets', hu: 'WC', sub: ['toilets'] },
];

const LABELS = {
  restaurant: ['Restaurant', 'Étterem'], fast_food: ['Fast food', 'Gyorsétterem'], food_court: ['Food court', 'Ételudvar'],
  cafe: ['Café', 'Kávézó'], ice_cream: ['Ice cream', 'Fagylaltozó'], bar: ['Bar', 'Bár'], pub: ['Pub', 'Söröző'], biergarten: ['Beer garden', 'Sörkert'],
  supermarket: ['Supermarket', 'Szupermarket'], convenience: ['Convenience store', 'Kisbolt'], greengrocer: ['Greengrocer', 'Zöldséges'],
  bakery: ['Bakery', 'Pékség'], deli: ['Deli', 'Csemege'], fuel: ['Fuel station', 'Benzinkút'], charging_station: ['EV charging', 'Elektromos töltő'],
  parking: ['Parking', 'Parkoló'], pharmacy: ['Pharmacy', 'Gyógyszertár'], hospital: ['Hospital', 'Kórház'], clinic: ['Clinic', 'Rendelő'],
  doctors: ['Doctor', 'Orvos'], atm: ['ATM', 'ATM'], bank: ['Bank', 'Bank'], hotel: ['Hotel', 'Szálloda'], hostel: ['Hostel', 'Hostel'],
  guest_house: ['Guest house', 'Vendégház'], motel: ['Motel', 'Motel'], bus_stop: ['Bus stop', 'Buszmegálló'], tram_stop: ['Tram stop', 'Villamosmegálló'],
  station: ['Station', 'Állomás'], toilets: ['Toilets', 'WC'], school: ['School', 'Iskola'], kindergarten: ['Kindergarten', 'Óvoda'],
  university: ['University', 'Egyetem'], park: ['Park', 'Park'], playground: ['Playground', 'Játszótér'], museum: ['Museum', 'Múzeum'],
  cinema: ['Cinema', 'Mozi'], theatre: ['Theatre', 'Színház'], post_office: ['Post office', 'Posta'], police: ['Police', 'Rendőrség'],
};

/** Human label for an OSM value such as "fast_food". */
export function placeLabel(value, lang = 'en') {
  const v = String(value || '').toLowerCase();
  const hit = LABELS[v];
  if (hit) return hit[lang === 'hu' ? 1 : 0];
  if (!v) return '';
  const s = v.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Address line from a Photon feature's properties. */
export function photonAddress(p) {
  const street = [p.street, p.housenumber].filter(Boolean).join(' ');
  return [street, p.postcode && p.city ? `${p.postcode} ${p.city}` : p.city || p.district, p.country].filter(Boolean).join(', ');
}

/**
 * Google-encoded polyline to [lon, lat] pairs.
 * Transitous / MOTIS v6 sends precision 6; the value is on each geometry.
 */
export function decodePolyline(encoded, precision = 5) {
  const factor = 10 ** precision;
  const coords = [];
  let index = 0, lat = 0, lng = 0;
  const n = encoded ? encoded.length : 0;
  while (index < n) {
    let result = 0, shift = 0, byte = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index <= n);
    lat += (result & 1) ? ~(result >> 1) : (result >> 1);
    result = 0;
    shift = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index <= n);
    lng += (result & 1) ? ~(result >> 1) : (result >> 1);
    coords.push([lng / factor, lat / factor]);
  }
  return coords;
}

const MOTIS_MANEUVER = {
  DEPART: { type: 'depart', modifier: 'straight' },
  HARD_LEFT: { type: 'turn', modifier: 'sharp left' },
  LEFT: { type: 'turn', modifier: 'left' },
  SLIGHTLY_LEFT: { type: 'turn', modifier: 'slight left' },
  CONTINUE: { type: 'continue', modifier: 'straight' },
  SLIGHTLY_RIGHT: { type: 'turn', modifier: 'slight right' },
  RIGHT: { type: 'turn', modifier: 'right' },
  HARD_RIGHT: { type: 'turn', modifier: 'sharp right' },
  CIRCLE_CLOCKWISE: { type: 'roundabout', modifier: 'right' },
  CIRCLE_COUNTERCLOCKWISE: { type: 'roundabout', modifier: 'left' },
  ELEVATOR: { type: 'continue', modifier: 'straight' },
  STAIRS: { type: 'continue', modifier: 'straight' },
  UTURN_LEFT: { type: 'turn', modifier: 'uturn' },
  UTURN_RIGHT: { type: 'turn', modifier: 'uturn' },
};

/** Fastest successful mode, or null. `results` maps a mode name to { duration }. */
export function fastestMode(results) {
  let best = null;
  let time = Infinity;
  for (const [mode, route] of Object.entries(results || {})) {
    if (route && Number.isFinite(route.duration) && route.duration < time) {
      best = mode;
      time = route.duration;
    }
  }
  return best;
}

/**
 * One Transitous / MOTIS itinerary as the same shape OSRM routes use here:
 * { duration (s), distance (m), coords: [[lon, lat]], steps }.
 * A transit step carries `transit`; stairs and elevators carry `note`.
 */
export function transitItinerary(itin) {
  const steps = [];
  const coords = [];
  let distance = 0;
  for (const leg of itin.legs || []) {
    const geom = leg.legGeometry;
    const line = geom && geom.points ? decodePolyline(geom.points, geom.precision || 6) : [];
    if (line.length) {
      const last = coords[coords.length - 1];
      const same = last && last[0] === line[0][0] && last[1] === line[0][1];
      coords.push(...(same ? line.slice(1) : line));
    }
    const legDist = Number(leg.distance) > 0 ? Number(leg.distance) : (line.length > 1 ? lineLength(line) : 0);
    distance += legDist;
    const personal = leg.mode === 'WALK' || leg.mode === 'BIKE' || leg.mode === 'CAR';
    if (personal && leg.steps && leg.steps.length) {
      for (const s of leg.steps) {
        const maneuver = MOTIS_MANEUVER[s.relativeDirection] || { type: 'continue', modifier: 'straight' };
        const step = { distance: Number(s.distance) || 0, name: s.streetName || '', maneuver: { ...maneuver } };
        if (s.relativeDirection === 'STAIRS') step.note = 'stairs';
        if (s.relativeDirection === 'ELEVATOR') step.note = 'elevator';
        steps.push(step);
      }
    } else if (personal) {
      steps.push({ distance: legDist, name: '', maneuver: { type: 'continue', modifier: 'straight' } });
    } else {
      steps.push({
        distance: legDist,
        name: '',
        maneuver: { type: 'continue', modifier: 'straight' },
        transit: {
          mode: leg.mode || '',
          line: leg.routeShortName || leg.displayName || '',
          headsign: leg.headsign || '',
          from: (leg.from && leg.from.name) || '',
          to: (leg.to && leg.to.name) || '',
        },
      });
    }
  }
  if (steps.length) steps.push({ distance: 0, name: '', maneuver: { type: 'arrive' } });
  return { duration: Number(itin.duration) || 0, distance, coords, steps };
}

/** Only http(s) links are shown, so a bad tag can never become a javascript: link. */
export function safeUrl(u) {
  if (!u) return null;
  let s = String(u).trim();
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s.replace(/^\/+/, '');
  try {
    const url = new URL(s);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}
