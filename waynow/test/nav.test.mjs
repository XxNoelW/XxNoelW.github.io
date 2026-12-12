import test from 'node:test';
import assert from 'node:assert/strict';
import { haversine, bearing, nearestOnLine, formatDistance, formatDuration, instruction, arrowAngle, osmIdFromTileId, placeLabel, safeUrl, photonAddress, CATEGORIES, decodePolyline, fastestMode, transitItinerary } from '../js/nav.js';

test('distance and bearing', () => {
  const d = haversine([19.04, 47.49], [19.06, 47.50]);
  assert.ok(d > 1800 && d < 1900, String(d));
  assert.equal(Math.round(bearing([0, 0], [0, 1])), 0);
  assert.equal(Math.round(bearing([0, 0], [1, 0])), 90);
});

test('nearest point on a route', () => {
  const line = [[19.0, 47.5], [19.01, 47.5], [19.01, 47.51]];
  const on = nearestOnLine([19.005, 47.5], line);
  assert.ok(on.dist < 1);
  assert.ok(Math.abs(on.along - haversine([19.0, 47.5], [19.005, 47.5])) < 2);
  const off = nearestOnLine([19.005, 47.5009], line);
  assert.ok(off.dist > 90 && off.dist < 110, String(off.dist));
});

test('formats distances and times', () => {
  assert.equal(formatDistance(42), '40 m');
  assert.equal(formatDistance(234), '230 m');
  assert.equal(formatDistance(1534), '1.5 km');
  assert.equal(formatDistance(23400), '23 km');
  assert.equal(formatDistance(100, 'mi'), '330 ft');
  assert.equal(formatDistance(3218.7, 'mi'), '2.0 mi');
  assert.equal(formatDuration(30), '1 min');
  assert.equal(formatDuration(3900), '1 h 5 min');
  assert.equal(formatDuration(3900, 'hu'), '1 ó 5 p');
});

test('turn instructions in English and Hungarian', () => {
  const turn = { name: 'Fő utca', maneuver: { type: 'turn', modifier: 'left' } };
  assert.equal(instruction(turn), 'Turn left onto Fő utca');
  assert.equal(instruction(turn, 'hu'), 'Fordulj balra: Fő utca');
  assert.equal(instruction({ name: '', maneuver: { type: 'roundabout', exit: 2 } }), 'At the roundabout, take the second exit');
  assert.equal(instruction({ maneuver: { type: 'arrive' } }, 'hu'), 'Megérkeztél');
  assert.equal(instruction({ name: 'A', maneuver: { type: 'fork', modifier: 'slight right' } }), 'Keep right at the fork onto A');
  assert.equal(arrowAngle(turn), -90);
  assert.equal(arrowAngle({ maneuver: { type: 'arrive' } }), null);
});

test('map ids, labels and links', () => {
  assert.equal(osmIdFromTileId(60421483201), 'N6042148320');
  assert.equal(osmIdFromTileId(1737928172), 'W173792817');
  assert.equal(osmIdFromTileId(undefined), null);
  assert.equal(placeLabel('fast_food'), 'Fast food');
  assert.equal(placeLabel('pharmacy', 'hu'), 'Gyógyszertár');
  assert.equal(placeLabel('bicycle_rental'), 'Bicycle rental');
  assert.equal(safeUrl('javascript:alert(1)'), null);
  assert.equal(safeUrl('www.example.com'), 'https://www.example.com/');
  assert.equal(photonAddress({ street: 'Fő utca', housenumber: '1', postcode: '1011', city: 'Budapest', country: 'Hungary' }), 'Fő utca 1, 1011 Budapest, Hungary');
  assert.ok(CATEGORIES.find((c) => c.id === 'restaurant').sub.includes('restaurant'));
});

test('decodes polylines and picks the fastest mode', () => {
  // Google's documented example: (38.5, -120.2), (40.7, -120.95), (43.252, -126.453)
  const line = decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 5);
  assert.equal(line.length, 3);
  assert.ok(Math.abs(line[0][1] - 38.5) < 1e-4 && Math.abs(line[0][0] + 120.2) < 1e-3);
  assert.ok(Math.abs(line[2][1] - 43.252) < 1e-3 && Math.abs(line[2][0] + 126.453) < 1e-3);
  assert.equal(decodePolyline('', 5).length, 0);
  assert.equal(fastestMode({ walk: { duration: 2000 }, bike: { duration: 900 }, drive: null, transit: { duration: 840 } }), 'transit');
  assert.equal(fastestMode({}), null);
});

test('turns a transit itinerary into steps', () => {
  const route = transitItinerary({
    duration: 180,
    legs: [
      {
        mode: 'WALK', distance: 40,
        from: { name: 'A' }, to: { name: 'B' },
        legGeometry: { points: '_p~iF~ps|U', precision: 5, length: 1 },
        steps: [
          { relativeDirection: 'DEPART', distance: 20, streetName: 'Main St' },
          { relativeDirection: 'STAIRS', distance: 20, streetName: '' },
        ],
      },
      {
        mode: 'TRAM', distance: 500, routeShortName: '48', headsign: 'Savoya Park',
        from: { name: 'Deák Ferenc tér' }, to: { name: 'Astoria' },
        legGeometry: { points: '_p~iF~ps|U_ulLnnqC', precision: 5, length: 2 },
      },
    ],
  });
  assert.equal(route.duration, 180);
  assert.equal(route.distance, 540);
  assert.equal(route.steps[0].maneuver.type, 'depart');
  assert.equal(route.steps[1].note, 'stairs');
  assert.equal(route.steps[2].transit.line, '48');
  assert.equal(route.steps[2].transit.headsign, 'Savoya Park');
  assert.equal(route.steps.at(-1).maneuver.type, 'arrive');
  assert.ok(route.coords.length >= 2);
});
