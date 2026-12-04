/* Horgászidő – számítás. A halfajok a fish-data.js fájlban vannak. */
(function (root) {
  "use strict";

  var MONTHS = [
    "január", "február", "március", "április", "május", "június",
    "július", "augusztus", "szeptember", "október", "november", "december"
  ];

  var SEASON_SHALLOW = [4, 4, 7, 12, 17, 21, 24, 23, 19, 14, 9, 6];
  var SEASON_BIG = [5, 4, 6, 11, 16, 21, 24, 24, 20, 16, 11, 7];

  var CLOSED_TIP = "Tilalmi idő – nem fogható, vissza kell engedni.";

  function AppError(message) {
    this.name = "AppError";
    this.message = message;
    this.hungarian = true;
  }
  AppError.prototype = Object.create(Error.prototype);

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function num(value, fallback) {
    return typeof value === "number" && isFinite(value) ? value : fallback;
  }

  function pad2(value) {
    return (value < 10 ? "0" : "") + value;
  }

  function formatClock(totalMinutes) {
    var normalized = ((totalMinutes % 1440) + 1440) % 1440;
    return pad2(Math.floor(normalized / 60)) + ":" + pad2(normalized % 60);
  }

  function formatMonthDay(pair) {
    return MONTHS[pair[0] - 1] + " " + pair[1] + ".";
  }

  function formatRange(range) {
    return formatMonthDay(range.from) + " – " + formatMonthDay(range.to);
  }

  function includesMonthDay(range, month, day) {
    var cur = month * 100 + day;
    var start = range.from[0] * 100 + range.from[1];
    var end = range.to[0] * 100 + range.to[1];
    if (start <= end) return cur >= start && cur <= end;
    return cur >= start || cur <= end;
  }

  function matchingClosure(fish, month, day) {
    var ranges = fish.closed || [];
    for (var i = 0; i < ranges.length; i += 1) {
      if (includesMonthDay(ranges[i], month, day)) return ranges[i];
    }
    return null;
  }

  function closedDetail(fish, closure) {
    var text = formatRange(closure);
    var others = [];
    var ranges = fish.closed || [];
    for (var i = 0; i < ranges.length; i += 1) {
      if (ranges[i] !== closure) others.push(formatRange(ranges[i]));
    }
    if (others.length) text += " (másik időszaka: " + others.join(", ") + ")";
    if (fish.minCm) text += " · méretkorlát " + fish.minCm + " cm";
    return text;
  }

  function rulesLine(fish) {
    var parts = [];
    if (fish.minCm) parts.push("Méretkorlát: " + fish.minCm + " cm");
    if (fish.closed && fish.closed.length) {
      var ranges = [];
      for (var i = 0; i < fish.closed.length; i += 1) ranges.push(formatRange(fish.closed[i]));
      parts.push("Tilalmi idő: " + ranges.join(" és "));
    }
    return parts.join(" · ");
  }

  function speciesVisible(fish, ctx) {
    if (fish.id === "tilapia") {
      return !!ctx.thermal && (ctx.waterType === "to" || ctx.waterType === "balaton");
    }
    return fish.waters.indexOf(ctx.waterType) !== -1;
  }

  function suggestWaterType(latitude, longitude, name) {
    var label = (name || "").toLowerCase();
    var inBalaton = latitude >= 46.62 && latitude <= 47.05 && longitude >= 17.24 && longitude <= 18.2;
    if (inBalaton || label.indexOf("balaton") !== -1) return "balaton";
    return null;
  }

  function average(values) {
    var sum = 0;
    for (var i = 0; i < values.length; i += 1) sum += values[i];
    return sum / values.length;
  }

  function estimateWaterTemp(daily, waterType, elevation, month) {
    var means = [];
    for (var i = 0; i < daily.length; i += 1) means.push((daily[i].tMin + daily[i].tMax) / 2);
    var recent = average(means.slice(-3));
    var week = average(means);
    var shallow = SEASON_SHALLOW[month - 1];
    var big = SEASON_BIG[month - 1];
    var temp;
    if (waterType === "patak") {
      temp = recent * 0.78 + shallow * 0.08;
      temp -= Math.max(0, (elevation || 0) - 200) * 0.005;
    } else if (waterType === "balaton") {
      temp = week * 0.35 + big * 0.65;
    } else if (waterType === "folyo") {
      temp = recent * 0.55 + week * 0.2 + shallow * 0.22;
    } else {
      temp = recent * 0.42 + week * 0.22 + shallow * 0.36;
    }
    return Math.round(clamp(temp, -1, 32) * 10) / 10;
  }

  function tempFit(temp, range) {
    var cold = range[0];
    var optLo = range[1];
    var optHi = range[2];
    var hot = range[3];
    if (temp >= optLo && temp <= optHi) return 1;
    if (temp <= cold || temp >= hot) return 0.06;
    if (temp < optLo) {
      if (optLo === cold) return 0.06;
      return 0.06 + 0.94 * ((temp - cold) / (optLo - cold));
    }
    if (hot === optHi) return 0.06;
    return 0.06 + 0.94 * ((hot - temp) / (hot - optHi));
  }

  function monthFit(fish, month) {
    if (fish.months && fish.months.indexOf(month) !== -1) return 1;
    if (fish.shoulder && fish.shoulder.indexOf(month) !== -1) return 0.62;
    return 0.34;
  }

  function partsOfDay(hour, sunrise, sunset) {
    var dawn = hour >= sunrise - 1.15 && hour < sunrise + 1.35;
    var dusk = hour >= sunset - 1.35 && hour < sunset + 1.15;
    var night = hour < sunrise - 0.2 || hour >= sunset + 0.35;
    return { dawn: dawn, dusk: dusk, night: night, day: !night };
  }

  function periodFit(fish, hour, sunrise, sunset) {
    var part = partsOfDay(hour, sunrise, sunset);
    var wants = fish.periods || [];
    function has(name) { return wants.indexOf(name) !== -1; }
    if (part.dawn && has("hajnal")) return 1;
    if (part.dusk && has("alkony")) return 1;
    if (part.night && !part.dawn && !part.dusk && has("ejjel")) return 1;
    if (part.day && !part.dawn && !part.dusk && has("nappal")) return 0.92;
    if ((part.dawn || part.dusk) && (has("nappal") || has("ejjel"))) return 0.68;
    if (part.night && (has("hajnal") || has("alkony"))) return 0.58;
    if (part.day && (has("hajnal") || has("alkony"))) return 0.5;
    return 0.4;
  }

  function periodName(hour, sunrise, sunset) {
    var part = partsOfDay(hour, sunrise, sunset);
    if (part.dawn) return "hajnal";
    if (part.dusk) return "alkonyat";
    if (part.night) return "éjszaka";
    return "nappal";
  }

  function pressureMultiplier(style, delta) {
    if (delta == null || !isFinite(delta)) return 1;
    var mag = Math.abs(delta);
    if (style === "catfish") {
      if (delta <= -0.5 && delta >= -2) return 1.08;
      if (delta < -2) return 0.9;
      if (mag < 0.4) return 1.03;
      if (delta > 1.6) return 0.86;
      return 0.98;
    }
    if (style === "predator" || style === "cold") {
      if (delta < -2) return 0.8;
      if (delta <= -0.4) return 1.08;
      if (mag < 0.4) return 1.04;
      if (delta > 1.6) return 0.82;
      return 0.96;
    }
    if (style === "trout") {
      if (mag < 0.5) return 1.06;
      if (delta < -1.6) return 0.78;
      if (delta > 1.4) return 0.86;
      return 0.95;
    }
    if (delta < -2) return 0.76;
    if (delta <= -0.4 && delta >= -1.3) return 1.05;
    if (mag < 0.4) return 1.05;
    if (delta > 1.5) return 0.84;
    return 0.94;
  }

  function windMultiplier(pref, speed) {
    var limits = pref || { good: 14, ok: 26, bad: 38 };
    if (speed <= limits.good) return 1.04;
    if (speed <= limits.ok) return 0.95;
    if (speed <= limits.bad) return 0.82;
    return 0.68;
  }

  function cloudMultiplier(pref, cloud, waterTemp) {
    var cover = clamp(cloud, 0, 100) / 100;
    if (pref === "overcast") return 0.9 + 0.16 * cover;
    if (pref === "bright") return 1.06 - 0.14 * cover;
    if (pref === "mixed") {
      if (cover > 0.9) return 0.94;
      if (cover > 0.3 && cover < 0.85) return 1.05;
      return 1;
    }
    if (waterTemp < 8 && cover < 0.4) return 1.05;
    if (cover > 0.85) return 0.98;
    return 1;
  }

  function rainMultiplier(style, mm) {
    if (mm <= 0.1) return 1;
    if (mm < 1.2 && (style === "predator" || style === "cold")) return 1.04;
    if (mm < 2) return 0.96;
    if (mm < 5) return 0.84;
    return 0.7;
  }

  function scoreSpecies(fish, cond) {
    var season = monthFit(fish, cond.month);
    if (fish.id === "tilapia" && cond.thermal) season = Math.max(season, 0.85);
    var climate =
      (0.2 + 0.8 * tempFit(cond.waterTemp, fish.temp)) *
      (0.4 + 0.6 * season) *
      (0.48 + 0.52 * periodFit(fish, cond.hour, cond.sunrise, cond.sunset));
    var weather =
      pressureMultiplier(fish.style, cond.pressureDelta) *
      windMultiplier(fish.wind, cond.windKmh) *
      cloudMultiplier(fish.cloud, cond.cloud, cond.waterTemp) *
      rainMultiplier(fish.style, cond.precipMm);
    return clamp(Math.round(74 * climate * weather), 4, 88);
  }

  function extraAdvice(cond) {
    if (!cond) return "";
    if (cond.pressureDelta != null && cond.pressureDelta <= -1.5) {
      return "A gyorsan csökkenő légnyomás rövid kapást hozhat, utána gyakran elcsendesül a hal.";
    }
    if (cond.pressureDelta != null && cond.pressureDelta >= 1.6) {
      return "Erősen emelkedő légnyomásnál a halak óvatosabbak lehetnek.";
    }
    if (cond.windKmh >= 36) return "Erős szélben a szélárnyékos partot érdemes választani.";
    return "";
  }

  function buildSlots(hourlyToday) {
    var slots = [];
    for (var i = 0; i < hourlyToday.length; i += 1) {
      var hour = hourlyToday[i];
      for (var add = 0; add <= 30; add += 30) {
        var startMin = hour.hour * 60 + add;
        var endMin = startMin + 30;
        slots.push({
          hourFloat: hour.hour + add / 60,
          minutes: startMin,
          endMinutes: endMin,
          start: formatClock(startMin),
          end: formatClock(endMin),
          pressureDelta: hour.pressureDelta,
          windKmh: hour.windKmh,
          cloud: hour.cloud,
          precipMm: hour.precipMm
        });
      }
    }
    return slots;
  }

  function pickWindows(slots) {
    if (!slots.length) return [];
    var max = slots[0].score;
    var min = slots[0].score;
    for (var i = 1; i < slots.length; i += 1) {
      if (slots[i].score > max) max = slots[i].score;
      if (slots[i].score < min) min = slots[i].score;
    }
    if (max < 28) return [];
    if (max - min < 6) {
      return [{
        start: slots[0].start,
        end: slots[slots.length - 1].end,
        endMinutes: slots[slots.length - 1].endMinutes,
        score: max,
        count: slots.length,
        allDay: true
      }];
    }
    var threshold = Math.max(max - 8, min + (max - min) * 0.7);
    var grouped = groupAbove(slots, threshold);
    if (grouped.length && grouped[0].count > 8) {
      var tighter = groupAbove(slots, Math.max(max - 4, max - 3));
      if (tighter.length) grouped = tighter;
    }
    return grouped.slice(0, 2);
  }

  function groupAbove(slots, threshold) {
    var groups = [];
    var current = null;
    for (var i = 0; i < slots.length; i += 1) {
      var slot = slots[i];
      if (slot.score >= threshold) {
        if (!current) {
          current = {
            start: slot.start,
            end: slot.end,
            endMinutes: slot.endMinutes,
            score: slot.score,
            count: 1,
            sum: slot.score,
            allDay: false,
            sample: slot
          };
        } else {
          current.end = slot.end;
          current.endMinutes = slot.endMinutes;
          current.count += 1;
          current.sum += slot.score;
          if (slot.score >= current.score) {
            current.score = slot.score;
            current.sample = slot;
          }
        }
      } else if (current) {
        groups.push(current);
        current = null;
      }
    }
    if (current) groups.push(current);
    groups.sort(function (a, b) { return (b.sum / b.count) - (a.sum / a.count); });
    return groups;
  }

  function formatBestWindows(windows) {
    if (!windows.length) return "Ma nincs kiemelkedő időszak.";
    var ordered = windows.slice().sort(function (a, b) {
      return a.endMinutes - b.endMinutes;
    });
    if (ordered[0].allDay) {
      if (ordered[0].past) return "Ma hasonló volt az esély.";
      if ((ordered[0].score || 0) >= 40) return "legjobb: " + windowSpan(ordered[0]);
      if (ordered[0].start === "00:00") return "Ma egész nap hasonló az esély.";
      return "A hátralévő órákban hasonló az esély.";
    }
    var parts = [];
    for (var i = 0; i < ordered.length; i += 1) {
      parts.push(windowSpan(ordered[i]) + (ordered[i].past ? " (már elmúlt)" : ""));
    }
    return "legjobb: " + parts.join(" és ");
  }

  function windowSpan(span) {
    var end = span.end === "00:00" && span.start !== "00:00" ? "éjfél" : span.end;
    return span.start + "–" + end;
  }

  function describeWindows(slots, nowMinutes) {
    var upcoming = [];
    for (var i = 0; i < slots.length; i += 1) {
      if (slots[i].endMinutes > nowMinutes) upcoming.push(slots[i]);
    }
    var pastOnly = upcoming.length === 0;
    var source = pastOnly ? slots : upcoming;
    if (!source.length) return { best: 0, label: "Ma nincs kiemelkedő időszak.", sample: null };
    var windows = pickWindows(source);
    for (var w = 0; w < windows.length; w += 1) windows[w].past = pastOnly;
    var best = source[0].score;
    var sample = source[0];
    for (var s = 1; s < source.length; s += 1) {
      if (source[s].score > best) {
        best = source[s].score;
        sample = source[s];
      }
    }
    return { best: best, label: formatBestWindows(windows), sample: sample };
  }

  function conditionFrom(base, slot) {
    return {
      waterTemp: base.waterTemp,
      month: base.month,
      hour: slot.hourFloat,
      sunrise: base.sunrise,
      sunset: base.sunset,
      pressureDelta: slot.pressureDelta,
      windKmh: slot.windKmh,
      cloud: slot.cloud,
      precipMm: slot.precipMm,
      thermal: base.thermal
    };
  }

  function evaluateAll(speciesList, ctx) {
    var results = [];
    for (var i = 0; i < speciesList.length; i += 1) {
      var fish = speciesList[i];
      if (!speciesVisible(fish, ctx)) continue;
      var closure = matchingClosure(fish, ctx.month, ctx.day);
      if (closure) {
        results.push({
          fish: fish,
          closed: true,
          score: 0,
          now: 0,
          windowLabel: "",
          tip: CLOSED_TIP,
          detail: closedDetail(fish, closure)
        });
        continue;
      }
      var scored = [];
      for (var s = 0; s < ctx.slots.length; s += 1) {
        var slot = ctx.slots[s];
        var copy = {
          hourFloat: slot.hourFloat,
          minutes: slot.minutes,
          endMinutes: slot.endMinutes,
          start: slot.start,
          end: slot.end,
          pressureDelta: slot.pressureDelta,
          windKmh: slot.windKmh,
          cloud: slot.cloud,
          precipMm: slot.precipMm,
          score: scoreSpecies(fish, conditionFrom(ctx, slot))
        };
        scored.push(copy);
      }
      var summary = describeWindows(scored, ctx.nowMinutes);
      var adviceCond = summary.sample ? conditionFrom(ctx, summary.sample) : ctx.now;
      var extra = extraAdvice(adviceCond);
      results.push({
        fish: fish,
        closed: false,
        score: summary.best,
        now: scoreSpecies(fish, ctx.now),
        windowLabel: summary.label,
        tip: extra ? fish.tip + " " + extra : fish.tip,
        detail: rulesLine(fish)
      });
    }
    results.sort(function (a, b) {
      if (a.closed !== b.closed) return a.closed ? 1 : -1;
      if (b.score !== a.score) return b.score - a.score;
      return a.fish.name.localeCompare(b.fish.name, "hu");
    });
    return results;
  }

  function pressureTrend(delta) {
    if (delta == null || !isFinite(delta)) return { id: "unknown", label: "nincs trend" };
    if (delta >= 1.5) return { id: "rising-fast", label: "erősen emelkedő" };
    if (delta >= 0.4) return { id: "rising", label: "emelkedő" };
    if (delta <= -1.5) return { id: "falling-fast", label: "erősen csökkenő" };
    if (delta <= -0.4) return { id: "falling", label: "csökkenő" };
    return { id: "stable", label: "stabil" };
  }

  function windName(degrees) {
    if (typeof degrees !== "number" || !isFinite(degrees)) return "";
    var deg = ((degrees % 360) + 360) % 360;
    var names = ["északi", "északkeleti", "keleti", "délkeleti", "déli", "délnyugati", "nyugati", "északnyugati"];
    var index = Math.round(deg / 45) % 8;
    return names[index];
  }

  function weatherLabel(code) {
    var map = {
      0: "derült",
      1: "többnyire derült",
      2: "részben felhős",
      3: "borult",
      45: "köd",
      48: "zúzmarás köd",
      51: "gyenge szitálás",
      53: "szitálás",
      55: "erős szitálás",
      56: "ónos szitálás",
      57: "erős ónos szitálás",
      61: "gyenge eső",
      63: "eső",
      65: "erős eső",
      66: "ónos eső",
      67: "erős ónos eső",
      71: "gyenge havazás",
      73: "havazás",
      75: "erős havazás",
      77: "hószemcsék",
      80: "gyenge zápor",
      81: "zápor",
      82: "erős zápor",
      85: "hózápor",
      86: "erős hózápor",
      95: "zivatar",
      96: "zivatar jéggel",
      99: "erős zivatar jéggel"
    };
    return map[code] || "változó";
  }

  function weatherGroup(code) {
    if (code === 0 || code === 1) return "clear";
    if (code === 2) return "partly";
    if (code === 3) return "cloud";
    if (code === 45 || code === 48) return "fog";
    if (code >= 71 && code <= 77 || code === 85 || code === 86) return "snow";
    if (code >= 95) return "storm";
    if (code >= 51) return "rain";
    return "cloud";
  }

  function parseIso(iso) {
    if (!iso || typeof iso !== "string" || iso.length < 10) {
      throw new AppError("Az időjárás időpontja nem értelmezhető.");
    }
    var hour = iso.length >= 13 ? Number(iso.slice(11, 13)) : 0;
    var minute = iso.length >= 16 ? Number(iso.slice(14, 16)) : 0;
    return {
      iso: iso,
      month: Number(iso.slice(5, 7)),
      day: Number(iso.slice(8, 10)),
      hour: hour,
      minute: minute,
      hourFloat: hour + minute / 60,
      minutes: hour * 60 + minute,
      dateKey: iso.slice(0, 10),
      clock: formatClock(hour * 60 + minute)
    };
  }

  function findHourIndex(times, currentIso) {
    var key = currentIso.slice(0, 13);
    for (var i = 0; i < times.length; i += 1) {
      if (times[i].slice(0, 13) === key) return i;
    }
    var found = -1;
    for (var j = 0; j < times.length; j += 1) {
      if (times[j] <= currentIso) found = j;
      else break;
    }
    return found;
  }

  function hourStripLabel(iso, todayKey) {
    var clock = iso.slice(11, 16);
    if (iso.slice(0, 10) === todayKey) return clock;
    return "holnap " + clock;
  }

  function normalizeForecast(data, options) {
    if (!data || !data.current || !data.hourly || !data.daily) {
      throw new AppError("Az időjárás válasz hiányos. Próbáld újra.");
    }
    var current = data.current;
    var todayKey = String(current.time || "").slice(0, 10);
    var now = parseIso(current.time);
    var dailyIndex = data.daily.time.indexOf(todayKey);
    if (dailyIndex < 0) throw new AppError("Az időjárás válaszból hiányzik a mai nap.");
    var sunrise = parseIso(data.daily.sunrise[dailyIndex]);
    var sunset = parseIso(data.daily.sunset[dailyIndex]);
    var means = [];
    for (var i = 0; i < data.daily.time.length; i += 1) {
      if (data.daily.time[i] > todayKey) break;
      var tMin = data.daily.temperature_2m_min[i];
      var tMax = data.daily.temperature_2m_max[i];
      if (typeof tMin === "number" && typeof tMax === "number") means.push({ tMin: tMin, tMax: tMax });
    }
    if (!means.length) throw new AppError("A hőmérséklet adat hiányzik.");
    var elevation = options.elevation != null ? options.elevation : data.elevation;
    var waterTemp = estimateWaterTemp(means, options.waterType, elevation || 0, now.month);
    var thermalFloor = false;
    if (options.thermal && waterTemp < 23) {
      waterTemp = 23;
      thermalFloor = true;
    }
    var times = data.hourly.time;
    var nowIndex = findHourIndex(times, current.time);
    var pressureDelta = null;
    if (
      nowIndex >= 3 &&
      typeof current.pressure_msl === "number" &&
      typeof data.hourly.pressure_msl[nowIndex - 3] === "number"
    ) {
      pressureDelta = current.pressure_msl - data.hourly.pressure_msl[nowIndex - 3];
    }
    var hourlyToday = [];
    for (var h = 0; h < times.length; h += 1) {
      if (times[h].slice(0, 10) !== todayKey) continue;
      var delta = null;
      if (
        h >= 3 &&
        typeof data.hourly.pressure_msl[h] === "number" &&
        typeof data.hourly.pressure_msl[h - 3] === "number"
      ) {
        delta = data.hourly.pressure_msl[h] - data.hourly.pressure_msl[h - 3];
      }
      hourlyToday.push({
        hour: Number(times[h].slice(11, 13)),
        pressureDelta: delta,
        windKmh: num(data.hourly.wind_speed_10m[h], 0),
        cloud: num(data.hourly.cloud_cover[h], 0),
        precipMm: num(data.hourly.precipitation[h], 0)
      });
    }
    var strip = [];
    var start = nowIndex >= 0 ? nowIndex : 0;
    var end = Math.min(times.length, start + 18);
    for (var n = start; n < end; n += 1) {
      strip.push({
        label: hourStripLabel(times[n], todayKey),
        temp: data.hourly.temperature_2m[n],
        code: data.hourly.weather_code[n],
        precip: num(data.hourly.precipitation[n], 0),
        pop: num(data.hourly.precipitation_probability[n], 0),
        wind: num(data.hourly.wind_speed_10m[n], 0)
      });
    }
    return {
      todayKey: todayKey,
      timezone: data.timezone || "",
      elevation: typeof data.elevation === "number" ? data.elevation : null,
      now: now,
      sunrise: sunrise,
      sunset: sunset,
      waterTemp: waterTemp,
      thermalFloor: thermalFloor,
      pressureDelta: pressureDelta,
      current: {
        temp: current.temperature_2m,
        pressure: current.pressure_msl,
        wind: current.wind_speed_10m,
        gust: current.wind_gusts_10m,
        direction: current.wind_direction_10m,
        cloud: current.cloud_cover,
        precip: current.precipitation,
        code: current.weather_code
      },
      todayRange: {
        min: data.daily.temperature_2m_min[dailyIndex],
        max: data.daily.temperature_2m_max[dailyIndex],
        precipSum: data.daily.precipitation_sum ? data.daily.precipitation_sum[dailyIndex] : null
      },
      slots: buildSlots(hourlyToday),
      strip: strip,
      nowCond: {
        waterTemp: waterTemp,
        month: now.month,
        hour: now.hourFloat,
        sunrise: sunrise.hourFloat,
        sunset: sunset.hourFloat,
        pressureDelta: pressureDelta,
        windKmh: num(current.wind_speed_10m, 0),
        cloud: num(current.cloud_cover, 0),
        precipMm: num(current.precipitation, 0),
        thermal: !!options.thermal
      }
    };
  }

  function contextFromModel(model, options) {
    return {
      waterType: options.waterType,
      waterTemp: model.waterTemp,
      thermal: !!options.thermal,
      month: model.now.month,
      day: model.now.day,
      sunrise: model.sunrise.hourFloat,
      sunset: model.sunset.hourFloat,
      nowMinutes: model.now.minutes,
      slots: model.slots,
      now: model.nowCond
    };
  }

  root.FishLogic = {
    MONTHS: MONTHS,
    CLOSED_TIP: CLOSED_TIP,
    AppError: AppError,
    formatClock: formatClock,
    formatRange: formatRange,
    matchingClosure: matchingClosure,
    closedDetail: closedDetail,
    rulesLine: rulesLine,
    speciesVisible: speciesVisible,
    suggestWaterType: suggestWaterType,
    estimateWaterTemp: estimateWaterTemp,
    scoreSpecies: scoreSpecies,
    partsOfDay: partsOfDay,
    periodName: periodName,
    buildSlots: buildSlots,
    describeWindows: describeWindows,
    formatBestWindows: formatBestWindows,
    evaluateAll: evaluateAll,
    pressureTrend: pressureTrend,
    windName: windName,
    weatherLabel: weatherLabel,
    weatherGroup: weatherGroup,
    normalizeForecast: normalizeForecast,
    contextFromModel: contextFromModel
  };
})(typeof window !== "undefined" ? window : globalThis);
