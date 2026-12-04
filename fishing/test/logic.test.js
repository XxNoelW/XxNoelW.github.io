/* Node-dal futtatható ellenőrzés: node fishing/test/logic.test.js */
var assert = require("assert");
var fs = require("fs");
var path = require("path");
var vm = require("vm");

var context = {};
vm.createContext(context);
["fish-data.js", "logic.js"].forEach(function (file) {
  var code = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
  vm.runInContext(code, context, { filename: file });
});

var FishLogic = context.FishLogic;
var species = context.FISH_SPECIES;
var byId = {};
species.forEach(function (fish) { byId[fish.id] = fish; });

function closed(id, month, day) {
  return FishLogic.matchingClosure(byId[id], month, day);
}

assert.strictEqual(species.length >= 18, true);
var ids = {};
species.forEach(function (fish) {
  assert.strictEqual(ids[fish.id], undefined, fish.id);
  ids[fish.id] = true;
  assert.ok(fish.name && fish.tip && fish.temp.length === 4, fish.id);
});

assert.ok(closed("csuka", 2, 2));
assert.ok(closed("csuka", 3, 31));
assert.strictEqual(closed("csuka", 2, 1), null);
assert.strictEqual(closed("csuka", 4, 1), null);
assert.ok(closed("sullo", 3, 2));
assert.ok(closed("sullo", 4, 30));
assert.strictEqual(closed("sullo", 5, 1), null);
assert.ok(closed("balin", 3, 15));
assert.ok(closed("ponty", 5, 4));
assert.ok(closed("ponty", 5, 29));
assert.strictEqual(closed("ponty", 5, 3), null);
assert.strictEqual(closed("ponty", 5, 30), null);
assert.ok(closed("harcsa", 5, 4));
assert.ok(closed("harcsa", 6, 15));
assert.strictEqual(closed("harcsa", 6, 16), null);
assert.ok(closed("compo", 6, 1));
assert.ok(closed("sebes-pisztrang", 12, 4));
assert.ok(closed("sebes-pisztrang", 1, 1));
assert.ok(closed("sebes-pisztrang", 10, 1));
assert.strictEqual(closed("sebes-pisztrang", 9, 30), null);
assert.strictEqual(closed("sebes-pisztrang", 4, 2), null);
assert.strictEqual(closed("szivarvanyos-pisztrang", 12, 4), null);
assert.strictEqual(FishLogic.CLOSED_TIP.indexOf("Tilalmi idő") !== -1, true);
assert.strictEqual(FishLogic.CLOSED_TIP.indexOf("vissza kell engedni") !== -1, true);

assert.strictEqual(FishLogic.suggestWaterType(46.91, 17.89, "Tihany"), "balaton");
assert.strictEqual(FishLogic.suggestWaterType(47.5, 19.04, "Budapest"), null);
assert.strictEqual(FishLogic.suggestWaterType(46.3, 20.1, "Balatonkenese"), "balaton");

var coldWeek = [];
for (var i = 0; i < 7; i += 1) coldWeek.push({ tMin: -2, tMax: 2 });
var stream = FishLogic.estimateWaterTemp(coldWeek, "patak", 120, 12);
var pond = FishLogic.estimateWaterTemp(coldWeek, "to", 120, 12);
var lake = FishLogic.estimateWaterTemp(coldWeek, "balaton", 120, 12);
assert.ok(stream < pond, "patak " + stream + " tó " + pond);
assert.ok(lake > stream, "balaton " + lake);
assert.ok(lake >= 3 && lake <= 8, "balaton télen " + lake);
assert.ok(stream < 3, "patak télen " + stream);

var july = [];
for (var j = 0; j < 7; j += 1) july.push({ tMin: 18, tMax: 30 });
var julyPond = FishLogic.estimateWaterTemp(july, "to", 100, 7);
assert.ok(julyPond > 18 && julyPond < 28, "nyári tó " + julyPond);

function winterCond(hour) {
  return {
    waterTemp: 5,
    month: 12,
    hour: hour,
    sunrise: 7.1,
    sunset: 15.9,
    pressureDelta: 0.1,
    windKmh: 8,
    cloud: 90,
    precipMm: 0,
    thermal: false
  };
}

var pike = FishLogic.scoreSpecies(byId.csuka, winterCond(15.6));
var carp = FishLogic.scoreSpecies(byId.ponty, winterCond(15.6));
var burbot = FishLogic.scoreSpecies(byId.menyhal, winterCond(21));
var burbotNoon = FishLogic.scoreSpecies(byId.menyhal, winterCond(12));
assert.ok(pike > carp + 25, "csuka " + pike + " ponty " + carp);
assert.ok(pike >= 50 && pike <= 88, "csuka tartomány " + pike);
assert.ok(carp < 30, "ponty télen " + carp);
assert.ok(burbot > burbotNoon, "menyhal éjjel " + burbot + " délben " + burbotNoon);

var slots = [
  slot("15:30", "16:00", 960, 20),
  slot("16:00", "16:30", 990, 70),
  slot("16:30", "17:00", 1020, 75),
  slot("17:00", "17:30", 1050, 30),
  slot("20:00", "20:30", 1230, 78),
  slot("20:30", "21:00", 1260, 76),
  slot("21:00", "21:30", 1290, 40)
];
var summary = FishLogic.describeWindows(slots, 15 * 60);
assert.strictEqual(summary.label, "legjobb: 16:00–17:00 és 20:00–21:00");
assert.strictEqual(summary.best, 78);

function slot(start, end, endMinutes, score) {
  return { start: start, end: end, endMinutes: endMinutes, score: score, hourFloat: 0, pressureDelta: 0, windKmh: 5, cloud: 50, precipMm: 0 };
}

var flatHours = [];
for (var h = 0; h < 24; h += 1) {
  flatHours.push({ hour: h, pressureDelta: 0, windKmh: 6, cloud: 80, precipMm: 0 });
}
var daySlots = FishLogic.buildSlots(flatHours);
assert.strictEqual(daySlots[0].start, "00:00");
assert.strictEqual(daySlots[1].start, "00:30");
assert.strictEqual(daySlots[daySlots.length - 1].end, "00:00");

var ctx = {
  waterType: "to",
  waterTemp: 5,
  thermal: false,
  month: 12,
  day: 4,
  sunrise: 7.1,
  sunset: 15.9,
  nowMinutes: 15 * 60 + 30,
  now: winterCond(15.5),
  slots: daySlots
};
var ranked = FishLogic.evaluateAll(species, ctx);
assert.strictEqual(ranked.some(function (row) { return row.fish.id === "sebes-pisztrang"; }), false);
assert.strictEqual(ranked.some(function (row) { return row.fish.id === "tilapia"; }), false);
assert.strictEqual(ranked.some(function (row) { return row.fish.id === "marna"; }), false);
var pikeRow = ranked.filter(function (row) { return row.fish.id === "csuka"; })[0];
var carpRow = ranked.filter(function (row) { return row.fish.id === "ponty"; })[0];
assert.ok(pikeRow && !pikeRow.closed && pikeRow.score > carpRow.score);
assert.ok(pikeRow.windowLabel.length > 0);
assert.strictEqual(ranked[ranked.length - 1].closed || ranked[0].score >= ranked[ranked.length - 1].score, true);

var mayCtx = Object.assign({}, ctx, { month: 5, day: 10, waterTemp: 16 });
mayCtx.now = Object.assign({}, winterCond(8), { month: 5, waterTemp: 16, hour: 8 });
var may = FishLogic.evaluateAll(species, mayCtx);
var mayCarp = may.filter(function (row) { return row.fish.id === "ponty"; })[0];
var mayPike = may.filter(function (row) { return row.fish.id === "csuka"; })[0];
var mayCat = may.filter(function (row) { return row.fish.id === "harcsa"; })[0];
assert.strictEqual(mayCarp.closed, true);
assert.strictEqual(mayCarp.score, 0);
assert.strictEqual(mayCarp.tip, FishLogic.CLOSED_TIP);
assert.strictEqual(mayPike.closed, false);
assert.strictEqual(mayCat.closed, true);

var streamCtx = Object.assign({}, ctx, { waterType: "patak", waterTemp: 3 });
streamCtx.now = Object.assign({}, winterCond(11), { waterTemp: 3, hour: 11 });
var streamRows = FishLogic.evaluateAll(species, streamCtx);
var brown = streamRows.filter(function (row) { return row.fish.id === "sebes-pisztrang"; })[0];
var rainbow = streamRows.filter(function (row) { return row.fish.id === "szivarvanyos-pisztrang"; })[0];
assert.strictEqual(brown.closed, true);
assert.strictEqual(brown.score, 0);
assert.ok(rainbow && !rainbow.closed && rainbow.score > 0);

var thermalCtx = Object.assign({}, ctx, { thermal: true, waterTemp: 23, waterType: "to" });
thermalCtx.now = Object.assign({}, winterCond(12), { thermal: true, waterTemp: 23, hour: 12 });
var thermalRows = FishLogic.evaluateAll(species, thermalCtx);
assert.ok(thermalRows.some(function (row) { return row.fish.id === "tilapia" && !row.closed; }));

assert.strictEqual(FishLogic.pressureTrend(0).label, "stabil");
assert.strictEqual(FishLogic.pressureTrend(-1.8).label, "erősen csökkenő");
assert.strictEqual(FishLogic.pressureTrend(0.8).label, "emelkedő");
assert.strictEqual(FishLogic.windName(239), "délnyugati");
assert.strictEqual(FishLogic.weatherLabel(3), "borult");
assert.strictEqual(FishLogic.weatherLabel(61), "gyenge eső");

var forecast = minimalForecast();
var model = FishLogic.normalizeForecast(forecast, { waterType: "to", thermal: false, elevation: 100 });
assert.strictEqual(model.todayKey, "2026-12-04");
assert.strictEqual(model.sunrise.clock, "07:08");
assert.strictEqual(model.now.clock, "15:30");
assert.ok(model.slots.length === 48);
assert.strictEqual(model.strip[0].label, "15:00");
assert.ok(model.waterTemp < 12);

console.log("logic ok");
console.log("téli alkony csuka", pike, "ponty", carp, "menyhal éjjel", burbot);
console.log("vízhő patak/tó/balaton", stream, pond, lake);

function minimalForecast() {
  var hourlyTime = [];
  var pressure = [];
  var temp = [];
  var zeros = [];
  var cloud = [];
  var codes = [];
  var wind = [];
  for (var day = 3; day <= 5; day += 1) {
    for (var hour = 0; hour < 24; hour += 1) {
      hourlyTime.push("2026-12-0" + day + "T" + (hour < 10 ? "0" : "") + hour + ":00");
      pressure.push(1030 + hour * 0.05);
      temp.push(2);
      zeros.push(0);
      cloud.push(80);
      codes.push(3);
      wind.push(8);
    }
  }
  var dailyTime = [];
  var tMin = [];
  var tMax = [];
  var sunrises = [];
  var sunsets = [];
  for (var d = 28; d <= 30; d += 1) {
    dailyTime.push("2026-11-" + d);
    tMin.push(1);
    tMax.push(4);
    sunrises.push("2026-11-" + d + "T07:00");
    sunsets.push("2026-11-" + d + "T16:00");
  }
  for (var dec = 1; dec <= 5; dec += 1) {
    var key = "2026-12-0" + dec;
    dailyTime.push(key);
    tMin.push(-1);
    tMax.push(3);
    sunrises.push(key + "T07:08");
    sunsets.push(key + "T15:56");
  }
  return {
    timezone: "Europe/Budapest",
    elevation: 110,
    current: {
      time: "2026-12-04T15:30",
      temperature_2m: -1.3,
      pressure_msl: 1039.7,
      wind_speed_10m: 7.6,
      wind_direction_10m: 239,
      wind_gusts_10m: 14,
      cloud_cover: 100,
      precipitation: 0,
      weather_code: 3
    },
    hourly: {
      time: hourlyTime,
      temperature_2m: temp,
      pressure_msl: pressure,
      precipitation: zeros,
      precipitation_probability: zeros,
      cloud_cover: cloud,
      wind_speed_10m: wind,
      wind_direction_10m: wind,
      weather_code: codes
    },
    daily: {
      time: dailyTime,
      temperature_2m_min: tMin,
      temperature_2m_max: tMax,
      sunrise: sunrises,
      sunset: sunsets,
      precipitation_sum: tMin.map(function () { return 0; })
    }
  };
}
