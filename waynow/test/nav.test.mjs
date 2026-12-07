import test from 'node:test';
import assert from 'node:assert/strict';
import { haversine, bearing, nearestOnLine, formatDistance, formatDuration, instruction, arrowAngle, osmIdFromTileId, placeLabel, safeUrl, photonAddress, CATEGORIES } from '../js/nav.js';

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
