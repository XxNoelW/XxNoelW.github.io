/* Horgászidő – felület. A szöveg végig magyar. */
(function () {
  "use strict";

  var PLACE_KEY = "horgasz.hely.v1";
  var CATCH_KEY = "horgasz.naplo.v1";
  var OFFLINE_TEXT = "Nincs internetkapcsolat. Az időjárás és a helykeresés most nem elérhető. A mentett hely és a fogásnapló megmarad az eszközön.";
  var WATER_LABELS = {
    to: "Tó / állóvíz",
    folyo: "Folyó",
    patak: "Patak",
    balaton: "Nagy tó (Balaton-típus)"
  };

  var state = {
    location: null,
    waterType: "to",
    thermal: false,
    forecastJson: null,
    model: null,
    rows: [],
    catches: [],
    editingId: null,
    pendingPhoto: undefined,
    loadingWeather: false,
    loadingGeo: false,
    storageOk: true,
    autoPlace: ""
  };

  var weatherToken = 0;
  var searchToken = 0;
  var searchAbort = null;
  var activeResult = -1;
  var pendingDelete = null;

  var els = {};

  function main() {
    if (!window.FishLogic || !window.FISH_SPECIES) {
      var banner = document.getElementById("banner");
      banner.hidden = false;
      banner.className = "banner error";
      banner.textContent = "Az oldal fájljai nem töltődtek be. Frissítsd az oldalt.";
      return;
    }
    cacheElements();
    state.storageOk = detectStorage();
    buildSpeciesSelect();
    buildWhenFields();
    loadPlace();
    loadCatches();
    syncWaterUi();
    renderPlace();
    renderCatches();
    setToday(new Date());
    bindEvents();
    if (!state.storageOk) {
      setBanner("error", "A böngésző nem engedi a helyi mentést, ezért a hely és a fogásnapló frissítés után elveszik.");
    }
    if (state.location) loadWeather();
  }

  function cacheElements() {
    [
      "banner", "today-line", "place-name", "place-meta", "geo-btn", "place-search",
      "search-results", "thermal", "refresh-btn", "weather-mount", "foreign-note",
      "fish-context", "fish-mount", "stats", "catch-form", "form-heading", "catch-species",
      "custom-species-label", "catch-custom", "when-fields", "catch-place", "catch-weight",
      "catch-length", "catch-bait", "catch-notes", "catch-photo", "photo-preview",
      "form-error", "save-catch", "cancel-edit", "catch-empty", "catch-list",
      "confirm-modal", "modal-text", "modal-cancel", "modal-ok", "lightbox",
      "lightbox-img", "lightbox-close"
    ].forEach(function (id) {
      els[id] = document.getElementById(id);
    });
  }

  function detectStorage() {
    try {
      localStorage.setItem("horgasz.teszt", "1");
      localStorage.removeItem("horgasz.teszt");
      return true;
    } catch (err) {
      return false;
    }
  }

  function readJson(key) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (err) {
      return null;
    }
  }

  function writeJson(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }

  function setBanner(type, text) {
    els.banner.hidden = !text;
    els.banner.className = "banner " + (type || "info");
    els.banner.textContent = text || "";
  }

  function clearBanner() {
    if (!state.storageOk) return;
    setBanner("", "");
  }

  function setFormError(text) {
    els["form-error"].hidden = !text;
    els["form-error"].textContent = text || "";
  }

  function pad(value) {
    return (value < 10 ? "0" : "") + value;
  }

  function formatNumber(value, maxDigits, minDigits) {
    return new Intl.NumberFormat("hu-HU", {
      maximumFractionDigits: maxDigits,
      minimumFractionDigits: minDigits == null ? maxDigits : minDigits
    }).format(value);
  }

  function formatTemp(value, digits) {
    if (typeof value !== "number" || !isFinite(value)) return "–";
    var body = formatNumber(Math.abs(value), digits);
    return (value < 0 ? "−" : "") + body + " °C";
  }

  function formatPlain(value, digits) {
    if (typeof value !== "number" || !isFinite(value)) return "–";
    return formatNumber(value, digits, 0);
  }

  function formatDelta(delta) {
    var abs = formatNumber(Math.abs(delta), 1);
    if (delta >= 0.05) return "+" + abs;
    if (delta <= -0.05) return "−" + abs;
    return "0,0";
  }

  function formatDateKey(dateKey) {
    var parts = dateKey.split("-");
    var utc = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
    return new Intl.DateTimeFormat("hu-HU", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
      timeZone: "UTC"
    }).format(utc);
  }

  function formatCatchWhen(at) {
    var date = dateFromLocal(at);
    if (!date) return at || "";
    var day = new Intl.DateTimeFormat("hu-HU", {
      year: "numeric",
      month: "long",
      day: "numeric",
      weekday: "long"
    }).format(date);
    var time = new Intl.DateTimeFormat("hu-HU", {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    }).format(date);
    return day + ", " + time;
  }

  function dateFromLocal(value) {
    if (!value || value.length < 16) return null;
    var date = new Date(
      Number(value.slice(0, 4)),
      Number(value.slice(5, 7)) - 1,
      Number(value.slice(8, 10)),
      Number(value.slice(11, 13)),
      Number(value.slice(14, 16))
    );
    return isNaN(date.getTime()) ? null : date;
  }

  function setToday(date) {
    els["today-line"].textContent = new Intl.DateTimeFormat("hu-HU", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric"
    }).format(date);
  }

  function loadPlace() {
    var data = readJson(PLACE_KEY);
    if (!data || typeof data !== "object") return;
    if (WATER_LABELS[data.waterType]) state.waterType = data.waterType;
    state.thermal = !!data.thermal;
    if (typeof data.latitude === "number" && typeof data.longitude === "number") {
      state.location = {
        name: data.name || "Saját helyzet",
        admin1: data.admin1 || "",
        country: data.country || "",
        countryCode: data.countryCode || "",
        latitude: data.latitude,
        longitude: data.longitude,
        elevation: typeof data.elevation === "number" ? data.elevation : null,
        source: data.source || ""
      };
    }
  }

  function persistPlace() {
    if (!state.storageOk) return;
    var data = { waterType: state.waterType, thermal: state.thermal };
    if (state.location) {
      data.name = state.location.name;
      data.admin1 = state.location.admin1 || "";
      data.country = state.location.country || "";
      data.countryCode = state.location.countryCode || "";
      data.latitude = state.location.latitude;
      data.longitude = state.location.longitude;
      data.elevation = state.location.elevation;
      data.source = state.location.source || "";
    }
    try {
      writeJson(PLACE_KEY, data);
    } catch (err) {
      setBanner("error", "A helyet nem sikerült elmenteni ezen az eszközön.");
    }
  }

  function safePhoto(value) {
    if (typeof value !== "string") return null;
    if (
      value.indexOf("data:image/jpeg;base64,") === 0 ||
      value.indexOf("data:image/png;base64,") === 0 ||
      value.indexOf("data:image/webp;base64,") === 0
    ) return value;
    return null;
  }

  function loadCatches() {
    var data = readJson(CATCH_KEY);
    if (data == null) return;
    if (!Array.isArray(data)) {
      setBanner("info", "A fogásnaplót nem sikerült olvasni, üres naplóval indulunk.");
      return;
    }
    state.catches = data.filter(function (entry) {
      return entry && typeof entry.id === "string" && typeof entry.speciesName === "string" && typeof entry.at === "string";
    }).map(function (entry) {
      return {
        id: entry.id,
        speciesId: entry.speciesId || null,
        speciesName: String(entry.speciesName).slice(0, 80),
        at: entry.at,
        place: String(entry.place || "").slice(0, 160),
        weightKg: typeof entry.weightKg === "number" ? entry.weightKg : null,
        lengthCm: typeof entry.lengthCm === "number" ? entry.lengthCm : null,
        bait: String(entry.bait || "").slice(0, 120),
        notes: String(entry.notes || "").slice(0, 2000),
        photo: safePhoto(entry.photo),
        createdAt: entry.createdAt || entry.at,
        updatedAt: entry.updatedAt || entry.at
      };
    });
  }

  function persistCatches(list) {
    if (!state.storageOk) return false;
    try {
      writeJson(CATCH_KEY, list);
      return true;
    } catch (err) {
      return false;
    }
  }

  function syncWaterUi() {
    var radios = document.querySelectorAll('input[name="water"]');
    for (var i = 0; i < radios.length; i += 1) {
      radios[i].checked = radios[i].value === state.waterType;
      radios[i].parentNode.classList.toggle("is-selected", radios[i].checked);
    }
    els.thermal.checked = state.thermal;
    els["refresh-btn"].disabled = !state.location || state.loadingWeather;
    els["geo-btn"].disabled = state.loadingGeo;
    els["geo-btn"].textContent = state.loadingGeo ? "Helyzet meghatározása…" : "Saját helyzetem";
    els["geo-btn"].setAttribute("aria-busy", state.loadingGeo ? "true" : "false");
  }

  function renderPlace() {
    if (!state.location) {
      els["place-name"].textContent = "Még nincs helyszín";
      els["place-meta"].textContent = "Keress egy települést, vagy kérd a helyzetedet.";
      return;
    }
    var loc = state.location;
    els["place-name"].textContent = loc.name || "Saját helyzet";
    var bits = [];
    if (loc.admin1) bits.push(loc.admin1);
    if (loc.country) bits.push(loc.country);
    bits.push(formatCoords(loc.latitude, loc.longitude));
    if (state.waterType === "patak" && typeof loc.elevation === "number") {
      bits.push(formatPlain(loc.elevation, 0) + " m");
    }
    els["place-meta"].textContent = bits.join(" · ");
  }

  function formatCoords(lat, lon) {
    var fmt = new Intl.NumberFormat("hu-HU", { minimumFractionDigits: 4, maximumFractionDigits: 4 });
    return fmt.format(lat) + "°, " + fmt.format(lon) + "°";
  }

  function autofillPlace() {
    var next = state.location ? (state.location.name || "") : "";
    var input = els["catch-place"];
    if (!input.dataset.touched || input.value.trim() === "" || input.value === state.autoPlace) {
      input.value = next;
      delete input.dataset.touched;
    }
    state.autoPlace = next;
  }

  function applyLocation(place) {
    var suggestion = FishLogic.suggestWaterType(place.latitude, place.longitude, (place.name || "") + " " + (place.admin1 || ""));
    if (suggestion) state.waterType = suggestion;
    state.location = place;
    state.loadingGeo = false;
    persistPlace();
    syncWaterUi();
    renderPlace();
    autofillPlace();
    clearResults();
    els["place-search"].value = "";
    loadWeather();
  }

  function bindEvents() {
    els["geo-btn"].addEventListener("click", useMyLocation);
    els["place-search"].addEventListener("input", onSearchInput);
    els["place-search"].addEventListener("compositionstart", function () { els["place-search"].composing = true; });
    els["place-search"].addEventListener("compositionend", function () {
      els["place-search"].composing = false;
      onSearchInput();
    });
    els["place-search"].addEventListener("keydown", onSearchKey);
    document.addEventListener("click", function (event) {
      if (!event.target.closest(".search")) clearResults();
    });
    var radios = document.querySelectorAll('input[name="water"]');
    for (var i = 0; i < radios.length; i += 1) radios[i].addEventListener("change", onWaterChange);
    els.thermal.addEventListener("change", onWaterChange);
    els["refresh-btn"].addEventListener("click", loadWeather);
    els["catch-species"].addEventListener("change", toggleCustomSpecies);
    els["catch-form"].addEventListener("submit", onSaveCatch);
    els["cancel-edit"].addEventListener("click", resetForm);
    els["catch-place"].addEventListener("input", function () { els["catch-place"].dataset.touched = "1"; });
    els["catch-photo"].addEventListener("change", onPhoto);
    els["modal-cancel"].addEventListener("click", closeModal);
    els["modal-ok"].addEventListener("click", confirmDelete);
    els["confirm-modal"].addEventListener("click", function (event) {
      if (event.target === els["confirm-modal"]) closeModal();
    });
    els["lightbox-close"].addEventListener("click", closeLightbox);
    els.lightbox.addEventListener("click", function (event) {
      if (event.target === els.lightbox) closeLightbox();
    });
    document.addEventListener("keydown", onKeydown);
    window.addEventListener("offline", function () { setBanner("error", OFFLINE_TEXT); });
    window.addEventListener("online", function () {
      if (state.location && !state.model) loadWeather();
    });
  }

  function onWaterChange() {
    var selected = document.querySelector('input[name="water"]:checked');
    state.waterType = selected ? selected.value : "to";
    state.thermal = els.thermal.checked;
    persistPlace();
    syncWaterUi();
    if (state.forecastJson) recompute();
    else renderFish();
  }

  function useMyLocation() {
    if (!navigator.geolocation) {
      setBanner("error", "Ez a böngésző nem ad helyzetet. Keress helységnevet.");
      return;
    }
    state.loadingGeo = true;
    syncWaterUi();
    navigator.geolocation.getCurrentPosition(function (pos) {
      reverseGeocode(pos.coords.latitude, pos.coords.longitude);
    }, function (err) {
      state.loadingGeo = false;
      syncWaterUi();
      var message = "A helyzet most nem határozható meg. Keress helységnevet.";
      if (err && err.code === 1) {
        message = "A helymeghatározást a böngésző nem engedélyezte. Keress helységnevet, vagy engedélyezd a helyzetet a böngésző beállításaiban.";
      } else if (err && err.code === 3) {
        message = "A helyzet meghatározása túl sokáig tartott. Próbáld újra, vagy keress helységnevet.";
      }
      setBanner("error", message);
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  }

  function reverseGeocode(lat, lon) {
    var url = "https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=" +
      encodeURIComponent(lat) + "&longitude=" + encodeURIComponent(lon) + "&localityLanguage=hu";
    fetch(url, { cache: "no-store" }).then(function (res) {
      if (!res.ok) throw new Error("reverse");
      return res.json();
    }).then(function (data) {
      var name = (data.locality || data.city || "").trim();
      applyLocation({
        name: name || "Saját helyzet",
        admin1: data.principalSubdivision || "",
        country: data.countryName || "",
        countryCode: data.countryCode || "",
        latitude: lat,
        longitude: lon,
        elevation: null,
        source: "geo"
      });
    }).catch(function () {
      applyLocation({
        name: "Saját helyzet",
        admin1: "",
        country: "",
        countryCode: "",
        latitude: lat,
        longitude: lon,
        elevation: null,
        source: "geo"
      });
    });
  }

  function onSearchInput() {
    if (els["place-search"].composing) return;
    window.clearTimeout(onSearchInput.timer);
    var query = els["place-search"].value.trim();
    if (query.length < 2) {
      clearResults();
      return;
    }
    onSearchInput.timer = window.setTimeout(function () { runSearch(query); }, 350);
  }

  function runSearch(query) {
    var token = ++searchToken;
    if (searchAbort) searchAbort.abort();
    searchAbort = typeof AbortController === "function" ? new AbortController() : null;
    showSearchMessage("Keresés…");
    if (navigator.onLine === false) {
      showSearchMessage("Nincs internetkapcsolat, a keresés most nem megy.");
      return;
    }
    var url = "https://geocoding-api.open-meteo.com/v1/search?name=" +
      encodeURIComponent(query) + "&count=6&language=hu&format=json";
    fetch(url, { cache: "no-store", signal: searchAbort ? searchAbort.signal : undefined }).then(function (res) {
      if (!res.ok) throw new Error("search");
      return res.json();
    }).then(function (data) {
      if (token !== searchToken) return;
      var results = data && data.results ? data.results : [];
      if (!results.length) {
        showSearchMessage("Nincs találat erre a névre.");
        return;
      }
      renderResults(results);
    }).catch(function (err) {
      if (token !== searchToken || (err && err.name === "AbortError")) return;
      showSearchMessage(navigator.onLine === false
        ? "Nincs internetkapcsolat, a keresés most nem megy."
        : "A helykeresés most nem elérhető. Próbáld újra.");
    });
  }

  function showSearchMessage(text) {
    els["search-results"].hidden = false;
    els["place-search"].setAttribute("aria-expanded", "true");
    els["search-results"].replaceChildren();
    var li = document.createElement("li");
    var p = document.createElement("p");
    p.textContent = text;
    li.appendChild(p);
    els["search-results"].appendChild(li);
    activeResult = -1;
  }

  function renderResults(results) {
    els["search-results"].hidden = false;
    els["place-search"].setAttribute("aria-expanded", "true");
    els["search-results"].replaceChildren();
    activeResult = -1;
    results.forEach(function (result, index) {
      var li = document.createElement("li");
      var button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "option");
      button.id = "search-option-" + index;
      var bits = [result.name];
      if (result.admin1) bits.push(result.admin1);
      if (result.country) bits.push(result.country);
      button.textContent = bits.join(" · ");
      button.addEventListener("pointerdown", function (event) { event.preventDefault(); });
      button.addEventListener("click", function () { chooseResult(result); });
      li.appendChild(button);
      els["search-results"].appendChild(li);
    });
  }

  function chooseResult(result) {
    applyLocation({
      name: result.name,
      admin1: result.admin1 || "",
      country: result.country || "",
      countryCode: result.country_code || "",
      latitude: result.latitude,
      longitude: result.longitude,
      elevation: typeof result.elevation === "number" ? result.elevation : null,
      source: "search"
    });
  }

  function clearResults() {
    els["search-results"].hidden = true;
    els["search-results"].replaceChildren();
    els["place-search"].setAttribute("aria-expanded", "false");
    els["place-search"].removeAttribute("aria-activedescendant");
    activeResult = -1;
  }

  function onSearchKey(event) {
    var buttons = els["search-results"].querySelectorAll("button");
    if (event.key === "Escape") {
      clearResults();
      return;
    }
    if (!buttons.length || els["search-results"].hidden) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (event.key === "ArrowDown") activeResult = Math.min(buttons.length - 1, activeResult + 1);
      else activeResult = Math.max(0, activeResult - 1);
      for (var i = 0; i < buttons.length; i += 1) {
        buttons[i].setAttribute("aria-selected", i === activeResult ? "true" : "false");
      }
      els["place-search"].setAttribute("aria-activedescendant", buttons[activeResult].id);
    } else if (event.key === "Enter" && activeResult >= 0) {
      event.preventDefault();
      buttons[activeResult].click();
    }
  }

  function loadWeather() {
    if (!state.location) return;
    if (navigator.onLine === false) {
      setBanner("error", OFFLINE_TEXT);
      return;
    }
    var token = ++weatherToken;
    var hadModel = !!state.model;
    state.loadingWeather = true;
    syncWaterUi();
    if (!hadModel) {
      els["weather-mount"].replaceChildren(paragraph("Időjárás betöltése…", "muted"));
      els["fish-context"].textContent = "Időjárás betöltése, utána jönnek az esélyek.";
    }
    var loc = state.location;
    var params = new URLSearchParams({
      latitude: String(loc.latitude),
      longitude: String(loc.longitude),
      current: "temperature_2m,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,cloud_cover,precipitation,weather_code",
      hourly: "temperature_2m,pressure_msl,precipitation,precipitation_probability,cloud_cover,wind_speed_10m,wind_direction_10m,weather_code",
      daily: "temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_sum,weather_code",
      timezone: "auto",
      forecast_days: "2",
      past_days: "7",
      wind_speed_unit: "kmh"
    });
    fetch("https://api.open-meteo.com/v1/forecast?" + params.toString(), { cache: "no-store" }).then(function (res) {
      if (token !== weatherToken) return null;
      if (!res.ok) throw new FishLogic.AppError("Az időjárás-szolgáltatás most nem válaszol. Próbáld újra pár perc múlva.");
      return res.json();
    }).then(function (json) {
      if (!json || token !== weatherToken) return;
      state.forecastJson = json;
      state.loadingWeather = false;
      if (state.location && state.location.elevation == null && typeof json.elevation === "number") {
        state.location.elevation = json.elevation;
        persistPlace();
        renderPlace();
      }
      clearBanner();
      recompute();
    }).catch(function (err) {
      if (token !== weatherToken) return;
      state.loadingWeather = false;
      syncWaterUi();
      var offline = navigator.onLine === false;
      var text;
      if (offline) text = OFFLINE_TEXT;
      else if (err && err.hungarian) text = err.message;
      else text = "Az időjárás-szolgáltatás most nem válaszol. Próbáld újra pár perc múlva.";
      if (hadModel) text = "A frissítés nem sikerült. A korábbi időjárás még látható. " + text;
      else {
        els["weather-mount"].replaceChildren(paragraph(text, "muted"));
        els["fish-context"].textContent = "Az esélyekhez előbb kell az időjárás.";
        els["fish-mount"].replaceChildren();
      }
      setBanner("error", text);
    });
  }

  function recompute() {
    try {
      state.model = FishLogic.normalizeForecast(state.forecastJson, {
        waterType: state.waterType,
        thermal: state.thermal,
        elevation: state.location ? state.location.elevation : null
      });
      state.rows = FishLogic.evaluateAll(window.FISH_SPECIES, FishLogic.contextFromModel(state.model, {
        waterType: state.waterType,
        thermal: state.thermal
      }));
    } catch (err) {
      state.loadingWeather = false;
      syncWaterUi();
      setBanner("error", err && err.hungarian ? err.message : "Az időjárás adatot nem sikerült értelmezni.");
      return;
    }
    state.loadingWeather = false;
    if (state.model && state.model.todayKey) els["today-line"].textContent = formatDateKey(state.model.todayKey);
    syncWaterUi();
    renderWeather();
    renderFish();
  }

  function paragraph(text, className) {
    var p = document.createElement("p");
    if (className) p.className = className;
    p.textContent = text;
    return p;
  }

  function renderWeather() {
    var model = state.model;
    if (!model) return;
    var mount = els["weather-mount"];
    mount.replaceChildren();
    var current = model.current;
    var trend = FishLogic.pressureTrend(model.pressureDelta);
    var hero = document.createElement("div");
    hero.className = "temp-row";
    var tempHero = document.createElement("div");
    tempHero.className = "temp-hero";
    var icon = document.createElement("div");
    icon.className = "wx-icon";
    icon.appendChild(weatherSvg(FishLogic.weatherGroup(current.code)));
    var words = document.createElement("div");
    var condition = document.createElement("p");
    condition.className = "condition";
    condition.textContent = FishLogic.weatherLabel(current.code);
    var range = document.createElement("p");
    range.className = "range";
    range.textContent = "Ma " + formatTemp(model.todayRange.min, 1) + " és " + formatTemp(model.todayRange.max, 1) + " között";
    words.append(condition, range);
    tempHero.append(icon, words);
    var big = document.createElement("strong");
    big.textContent = formatTemp(current.temp, 1);
    hero.append(tempHero, big);

    var facts = document.createElement("dl");
    facts.className = "facts";
    var pressureFact = fact("Légnyomás", formatPlain(current.pressure, 1) + " hPa", "");
    if (trend.id !== "unknown") {
      var trendLine = document.createElement("p");
      var trendClass = trend.id.indexOf("falling") === 0 ? "falling" : trend.id.indexOf("rising") === 0 ? "rising" : trend.id === "stable" ? "stable" : "";
      trendLine.className = "hint trend-" + trendClass;
      var trendText = trend.label;
      if (model.pressureDelta != null) trendText += ", " + formatDelta(model.pressureDelta) + " hPa / 3 óra";
      trendLine.textContent = trendText;
      pressureFact.appendChild(trendLine);
    }
    facts.append(
      pressureFact,
      fact("Szél", windText(current), ""),
      fact("Felhőzet", Math.round(current.cloud) + "%", ""),
      fact("Csapadék", precipText(current.precip, model.todayRange.precipSum), "")
    );

    var sun = document.createElement("p");
    sun.className = "sun-line";
    sun.textContent = "Napkelte " + model.sunrise.clock + " · napnyugta " + model.sunset.clock;

    var callout = document.createElement("div");
    callout.className = "water-callout";
    var callText = document.createElement("div");
    var callLabel = document.createElement("p");
    callLabel.textContent = "Becsült vízhő";
    var callHint = document.createElement("p");
    callHint.className = "hint";
    callHint.textContent = model.thermalFloor
      ? "Termálvíz: a számításhoz 23 °C-ot vettünk, mert a levegőből ennél hidegebb jött ki."
      : "A levegő utóbbi napjaiból becsülve, nem mért vízhő.";
    callText.append(callLabel, callHint);
    var callValue = document.createElement("strong");
    callValue.textContent = formatTemp(model.waterTemp, 1);
    callout.append(callText, callValue);

    var hoursLabel = document.createElement("p");
    hoursLabel.className = "hours-label";
    hoursLabel.textContent = "Következő órák";
    var hours = document.createElement("div");
    hours.className = "hours";
    model.strip.forEach(function (item) {
      var cell = document.createElement("div");
      cell.className = "hour";
      var time = document.createElement("p");
      time.className = "hour-time";
      time.textContent = item.label;
      var temp = document.createElement("p");
      temp.className = "hour-temp";
      temp.textContent = formatTemp(item.temp, 0).replace(" °C", "°");
      var note = document.createElement("p");
      note.className = "hour-note";
      note.textContent = hourNote(item);
      cell.append(time, temp, note);
      hours.appendChild(cell);
    });

    mount.append(hero, facts, sun, callout, hoursLabel, hours);
  }

  function fact(label, value, extraClass) {
    var wrap = document.createElement("div");
    wrap.className = "fact";
    var dt = document.createElement("dt");
    dt.textContent = label;
    var dd = document.createElement("dd");
    dd.textContent = value;
    if (extraClass) dd.className = extraClass;
    wrap.append(dt, dd);
    return wrap;
  }

  function windText(current) {
    var text = formatPlain(current.wind, 1) + " km/h";
    var name = FishLogic.windName(current.direction);
    if (name) text += " · " + name;
    if (typeof current.gust === "number" && current.gust >= current.wind + 8) {
      text += " · lökés " + formatPlain(current.gust, 0) + " km/h";
    }
    return text;
  }

  function precipText(nowMm, dailySum) {
    var now = typeof nowMm === "number" ? nowMm : 0;
    var daily = typeof dailySum === "number" ? dailySum : 0;
    if (now <= 0.05) {
      if (daily > 0.2) return "most nincs · ma " + formatPlain(daily, 1) + " mm";
      return "nincs";
    }
    return formatPlain(now, 1) + " mm";
  }

  function hourNote(item) {
    if (item.precip >= 0.2) return formatPlain(item.precip, 1) + " mm";
    if (item.pop >= 40) return formatPlain(item.pop, 0) + "% esély";
    return FishLogic.weatherLabel(item.code);
  }

  function weatherSvg(group) {
    var paths = {
      clear: '<circle cx="12" cy="12" r="4" fill="currentColor"/><path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.1 5.1l1.6 1.6M17.3 17.3l1.6 1.6M18.9 5.1l-1.6 1.6M6.7 17.3l-1.6 1.6"/>',
      partly: '<circle cx="8.5" cy="10" r="3" fill="currentColor"/><path fill="currentColor" d="M9 16h8.2a3.2 3.2 0 0 0 .3-6.4 4.6 4.6 0 0 0-8.8 1.2A2.8 2.8 0 0 0 9 16z"/>',
      cloud: '<path fill="currentColor" d="M7.2 17.5h9.2a3.6 3.6 0 0 0 .4-7.2 5.2 5.2 0 0 0-10-1.1 3.2 3.2 0 0 0 .4 8.3z"/>',
      fog: '<path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" d="M4 9h16M3 12h18M5 15h14M7 18h10"/>',
      rain: '<path fill="currentColor" d="M7 13h9.2a3.3 3.3 0 0 0 .2-6.6 4.8 4.8 0 0 0-9.2 1.1A3 3 0 0 0 7 13z"/><path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" d="M8 16.5l-1 2.2M12 16.5l-1 2.2M16 16.5l-1 2.2"/>',
      snow: '<path fill="currentColor" d="M7 13h9.2a3.3 3.3 0 0 0 .2-6.6 4.8 4.8 0 0 0-9.2 1.1A3 3 0 0 0 7 13z"/><path fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" d="M8 16.2v3M6.6 17.7h2.8M12 16.2v3M10.6 17.7h2.8M16 16.2v3M14.6 17.7h2.8"/>',
      storm: '<path fill="currentColor" d="M7 12.5h8.8a3.2 3.2 0 0 0 .2-6.4 4.6 4.6 0 0 0-8.8 1A2.8 2.8 0 0 0 7 12.5z"/><path fill="currentColor" d="M11 13.2h2.2L10.6 20h1.8l3-4.2h-2.4l2-2.6z"/>'
    };
    var holder = document.createElement("div");
    holder.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + (paths[group] || paths.cloud) + "</svg>";
    return holder.firstChild;
  }

  function renderFish() {
    var foreign = els["foreign-note"];
    if (state.location && state.location.countryCode && state.location.countryCode !== "HU") {
      foreign.hidden = false;
      foreign.textContent = "A fajlista a közép-európai édesvizekre szól, a tilalmi idők a magyar országos rendet követik. Más országban a helyi szabály az irányadó.";
    } else {
      foreign.hidden = true;
      foreign.textContent = "";
    }
    if (!state.model) {
      els["fish-context"].textContent = state.location
        ? "Az esélyekhez előbb kell az időjárás."
        : "Válassz helyszínt a mai esélyekhez.";
      els["fish-mount"].replaceChildren();
      return;
    }
    var model = state.model;
    var part = FishLogic.periodName(model.now.hourFloat, model.sunrise.hourFloat, model.sunset.hourFloat);
    els["fish-context"].textContent = WATER_LABELS[state.waterType] + " · becsült vízhő " +
      formatTemp(model.waterTemp, 1) + " · " + part + " · frissítve " + model.now.clock;

    var mount = els["fish-mount"];
    mount.replaceChildren();
    if (!state.rows.length) {
      mount.appendChild(paragraph("Erre a víztípusra nincs a listában halfaj.", "muted"));
      return;
    }
    var order = ["jo", "szereny", "gyenge", "tilalom"];
    var titles = {
      jo: "Jobb esély ma",
      szereny: "Szerény esély",
      gyenge: "Gyenge esély",
      tilalom: "Tilalmi idő"
    };
    order.forEach(function (band) {
      var rows = state.rows.filter(function (row) { return bandOf(row) === band; });
      if (!rows.length) return;
      var heading = document.createElement("h3");
      heading.className = "band";
      heading.textContent = titles[band];
      var list = document.createElement("ol");
      list.className = "fish-group";
      rows.forEach(function (row) { list.appendChild(fishItem(row)); });
      mount.append(heading, list);
    });
  }

  function bandOf(row) {
    if (row.closed) return "tilalom";
    if (row.score >= 55) return "jo";
    if (row.score >= 30) return "szereny";
    return "gyenge";
  }

  function fishItem(row) {
    var li = document.createElement("li");
    var scoreClass = row.closed ? "is-closed" : row.score >= 55 ? "is-high" : row.score >= 30 ? "is-mid" : "is-low";
    li.className = "fish " + scoreClass;
    var score = document.createElement("div");
    score.className = "score-block";
    var num = document.createElement("span");
    num.className = "score-num";
    num.textContent = row.score + "%";
    var estimate = document.createElement("span");
    estimate.className = "estimate";
    estimate.textContent = "becslés";
    var meter = document.createElement("div");
    meter.className = "meter";
    var bar = document.createElement("span");
    bar.style.width = Math.max(0, Math.min(100, row.score)) + "%";
    meter.appendChild(bar);
    score.append(num, estimate, meter);

    var body = document.createElement("div");
    var name = document.createElement("h3");
    name.className = "fish-name";
    name.appendChild(document.createTextNode(row.fish.name));
    if (row.closed) {
      var badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = "Tilalmi idő";
      name.appendChild(badge);
    }
    body.appendChild(name);
    if (!row.closed) {
      var now = document.createElement("p");
      now.className = "now-line";
      now.textContent = "most " + row.now + "%";
      body.appendChild(now);
      if (row.windowLabel && row.windowLabel !== "Ma nincs kiemelkedő időszak.") {
        var windowLine = document.createElement("p");
        windowLine.className = "window-line";
        windowLine.textContent = row.windowLabel;
        body.appendChild(windowLine);
      }
    }
    var tip = document.createElement("p");
    tip.className = "tip";
    tip.textContent = row.tip;
    body.appendChild(tip);
    if (row.detail) {
      var detail = document.createElement("p");
      detail.className = "rules";
      detail.textContent = row.detail;
      body.appendChild(detail);
    }
    li.append(score, body);
    return li;
  }

  function buildSpeciesSelect() {
    var select = els["catch-species"];
    select.replaceChildren();
    var placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Válassz halfajt";
    select.appendChild(placeholder);
    window.FISH_SPECIES.forEach(function (fish) {
      var option = document.createElement("option");
      option.value = fish.id;
      option.textContent = fish.name;
      select.appendChild(option);
    });
    var custom = document.createElement("option");
    custom.value = "egyeb";
    custom.textContent = "Egyéb (saját megadás)";
    select.appendChild(custom);
  }

  function buildWhenFields() {
    var fields = [
      ["catch-year", "Év", "year"],
      ["catch-month", "Hónap", "month"],
      ["catch-day", "Nap", "day"],
      ["catch-hour", "Óra", "hour"],
      ["catch-minute", "Perc", "minute"]
    ];
    els["when-fields"].replaceChildren();
    fields.forEach(function (field) {
      var label = document.createElement("label");
      label.className = "when-field " + field[2];
      var span = document.createElement("span");
      span.textContent = field[1];
      var select = document.createElement("select");
      select.id = field[0];
      select.setAttribute("aria-label", field[1]);
      label.append(span, select);
      els["when-fields"].appendChild(label);
    });
    fillYearOptions(new Date().getFullYear());
    var month = document.getElementById("catch-month");
    FishLogic.MONTHS.forEach(function (name, index) {
      var option = document.createElement("option");
      option.value = String(index + 1);
      option.textContent = name;
      month.appendChild(option);
    });
    fillNumberOptions(document.getElementById("catch-hour"), 0, 23);
    fillNumberOptions(document.getElementById("catch-minute"), 0, 59);
    month.addEventListener("change", refillDays);
    document.getElementById("catch-year").addEventListener("change", refillDays);
    setWhen(new Date());
  }

  function fillYearOptions(extra) {
    var select = document.getElementById("catch-year");
    var now = new Date().getFullYear();
    var min = Math.min(now - 30, extra || now);
    var max = Math.max(now, extra || now);
    select.replaceChildren();
    for (var year = max; year >= min; year -= 1) {
      var option = document.createElement("option");
      option.value = String(year);
      option.textContent = String(year);
      select.appendChild(option);
    }
  }

  function fillNumberOptions(select, from, to) {
    select.replaceChildren();
    for (var value = from; value <= to; value += 1) {
      var option = document.createElement("option");
      option.value = String(value);
      option.textContent = pad(value);
      select.appendChild(option);
    }
  }

  function refillDays() {
    var year = Number(document.getElementById("catch-year").value);
    var month = Number(document.getElementById("catch-month").value);
    var day = document.getElementById("catch-day");
    var selected = Number(day.value || "1");
    var count = new Date(year, month, 0).getDate();
    fillNumberOptions(day, 1, count);
    day.value = String(Math.min(selected, count));
  }

  function setWhen(date) {
    fillYearOptions(date.getFullYear());
    document.getElementById("catch-year").value = String(date.getFullYear());
    document.getElementById("catch-month").value = String(date.getMonth() + 1);
    refillDays();
    document.getElementById("catch-day").value = String(date.getDate());
    document.getElementById("catch-hour").value = String(date.getHours());
    document.getElementById("catch-minute").value = String(date.getMinutes());
  }

  function readWhen() {
    return document.getElementById("catch-year").value + "-" +
      pad(Number(document.getElementById("catch-month").value)) + "-" +
      pad(Number(document.getElementById("catch-day").value)) + "T" +
      pad(Number(document.getElementById("catch-hour").value)) + ":" +
      pad(Number(document.getElementById("catch-minute").value));
  }

  function toggleCustomSpecies() {
    var custom = els["catch-species"].value === "egyeb";
    els["custom-species-label"].hidden = !custom;
    if (custom) els["catch-custom"].focus();
  }

  function parseDecimal(raw) {
    var value = String(raw || "").trim().replace(/\s/g, "").replace(",", ".");
    if (!value) return null;
    if (!/^\d+(\.\d+)?$/.test(value)) return NaN;
    return Number(value);
  }

  function onPhoto() {
    var file = els["catch-photo"].files && els["catch-photo"].files[0];
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      setFormError("A kép túl nagy, 15 MB alattit válassz.");
      els["catch-photo"].value = "";
      return;
    }
    if (file.type && file.type.indexOf("image/") !== 0) {
      setFormError("Csak képet lehet csatolni.");
      els["catch-photo"].value = "";
      return;
    }
    downscale(file).then(function (data) {
      state.pendingPhoto = data;
      showPreview(data);
      setFormError("");
    }).catch(function () {
      state.pendingPhoto = undefined;
      setFormError("Ezt a képet nem sikerült beolvasni. Próbálj JPEG vagy PNG képet.");
      els["catch-photo"].value = "";
    });
  }

  function canvasFrom(width, height, paint) {
    var scale = Math.min(1, 960 / Math.max(width, height));
    var w = Math.max(1, Math.round(width * scale));
    var h = Math.max(1, Math.round(height * scale));
    var canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    var ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    paint(ctx, w, h);
    var data = canvas.toDataURL("image/jpeg", 0.72);
    if (data.length > 450000) data = canvas.toDataURL("image/jpeg", 0.55);
    return data;
  }

  function bitmapOf(file) {
    if (!window.createImageBitmap) return Promise.reject(new Error("no-bitmap"));
    var oriented = { imageOrientation: "from-image" };
    return createImageBitmap(file, oriented).catch(function () { return createImageBitmap(file); });
  }

  function downscale(file) {
    return bitmapOf(file).then(function (bitmap) {
      var data = canvasFrom(bitmap.width, bitmap.height, function (ctx, w, h) {
        ctx.drawImage(bitmap, 0, 0, w, h);
      });
      if (bitmap.close) bitmap.close();
      return data;
    }).catch(function () {
      return readImageElement(file);
    });
  }

  function readImageElement(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        resolve(canvasFrom(img.naturalWidth, img.naturalHeight, function (ctx, w, h) {
          ctx.drawImage(img, 0, 0, w, h);
        }));
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error("image"));
      };
      img.src = url;
    });
  }

  function showPreview(data) {
    els["photo-preview"].hidden = false;
    els["photo-preview"].replaceChildren();
    var img = document.createElement("img");
    img.src = data;
    img.alt = "A kiválasztott kép előnézete";
    var clear = document.createElement("button");
    clear.type = "button";
    clear.className = "btn btn-ghost btn-small";
    clear.textContent = "Kép eltávolítása";
    clear.addEventListener("click", function () {
      state.pendingPhoto = null;
      els["photo-preview"].hidden = true;
      els["photo-preview"].replaceChildren();
      els["catch-photo"].value = "";
    });
    els["photo-preview"].append(img, clear);
  }

  function onSaveCatch(event) {
    event.preventDefault();
    var speciesValue = els["catch-species"].value;
    var speciesName = "";
    var speciesId = null;
    if (!speciesValue) {
      setFormError("Válassz halfajt, vagy írd be a nevét.");
      return;
    }
    if (speciesValue === "egyeb") {
      speciesName = els["catch-custom"].value.trim();
      if (!speciesName) {
        setFormError("Írd be a halfaj nevét.");
        return;
      }
    } else {
      var fish = window.FISH_SPECIES.filter(function (item) { return item.id === speciesValue; })[0];
      speciesId = speciesValue;
      speciesName = fish ? fish.name : speciesValue;
    }
    var weight = parseDecimal(els["catch-weight"].value);
    var length = parseDecimal(els["catch-length"].value);
    if (Number.isNaN(weight) || Number.isNaN(length) || (weight != null && weight > 200) || (length != null && length > 400)) {
      setFormError("A súly és a hossz csak szám lehet. Súly legfeljebb 200 kg, hossz legfeljebb 400 cm.");
      return;
    }
    var when = readWhen();
    if (!when || when.indexOf("NaN") !== -1) {
      setFormError("Add meg az időpontot.");
      return;
    }
    var existing = state.editingId ? state.catches.filter(function (item) { return item.id === state.editingId; })[0] : null;
    var photo;
    if (state.pendingPhoto === undefined) photo = existing ? existing.photo : null;
    else photo = state.pendingPhoto;
    var nowIso = new Date().toISOString();
    var entry = {
      id: existing ? existing.id : newId(),
      speciesId: speciesId,
      speciesName: speciesName,
      at: when,
      place: els["catch-place"].value.trim(),
      weightKg: weight,
      lengthCm: length,
      bait: els["catch-bait"].value.trim(),
      notes: els["catch-notes"].value.trim(),
      photo: photo,
      createdAt: existing ? existing.createdAt : nowIso,
      updatedAt: nowIso
    };
    var next = existing
      ? state.catches.map(function (item) { return item.id === entry.id ? entry : item; })
      : state.catches.concat([entry]);
    if (next.length > 200) {
      setFormError("Legfeljebb 200 fogás fér a naplóba ezen az eszközön. Törölj egy régit.");
      return;
    }
    if (!persistCatches(next)) {
      if (entry.photo) {
        entry.photo = null;
        var without = existing
          ? next.map(function (item) { return item.id === entry.id ? entry : item; })
          : state.catches.concat([entry]);
        if (persistCatches(without)) {
          state.catches = without;
          setBanner("info", "A kép nem fért el a böngésző tárhelyén, a fogást kép nélkül mentettem.");
          finishSave(existing);
          return;
        }
      }
      setFormError("A tárhely megtelt. Törölj egy korábbi, fényképes fogást.");
      return;
    }
    state.catches = next;
    setFormError("");
    setBanner("info", existing ? "Fogás frissítve." : "Fogás elmentve.");
    finishSave(existing);
  }

  function finishSave() {
    resetForm();
    renderCatches();
    var first = els["catch-list"].querySelector(".catch");
    if (first && first.scrollIntoView) first.scrollIntoView({ block: "nearest" });
  }

  function resetForm() {
    state.editingId = null;
    state.pendingPhoto = undefined;
    els["catch-form"].reset();
    els["form-heading"].textContent = "Új fogás";
    els["save-catch"].textContent = "Mentés";
    els["cancel-edit"].hidden = true;
    els["custom-species-label"].hidden = true;
    els["photo-preview"].hidden = true;
    els["photo-preview"].replaceChildren();
    setFormError("");
    setWhen(new Date());
    delete els["catch-place"].dataset.touched;
    autofillPlace();
  }

  function newId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "id-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
  }

  function sortedCatches() {
    return state.catches.slice().sort(function (a, b) {
      if (a.at === b.at) return (b.updatedAt || "").localeCompare(a.updatedAt || "");
      return a.at < b.at ? 1 : -1;
    });
  }

  function renderCatches() {
    var list = sortedCatches();
    renderStats(list);
    els["catch-empty"].hidden = list.length > 0;
    els["catch-list"].replaceChildren();
    list.forEach(function (entry) {
      els["catch-list"].appendChild(catchCard(entry));
    });
  }

  function renderStats(list) {
    if (!list.length) {
      els.stats.hidden = true;
      els.stats.replaceChildren();
      return;
    }
    var biggest = null;
    list.forEach(function (entry) {
      var weight = entry.weightKg > 0 ? entry.weightKg : 0;
      var length = entry.lengthCm > 0 ? entry.lengthCm : 0;
      if (weight <= 0 && length <= 0) return;
      if (!biggest) {
        biggest = entry;
        return;
      }
      var bestWeight = biggest.weightKg > 0 ? biggest.weightKg : 0;
      var bestLength = biggest.lengthCm > 0 ? biggest.lengthCm : 0;
      if (weight > 0 || bestWeight > 0) {
        if (weight > bestWeight) biggest = entry;
      } else if (length > bestLength) biggest = entry;
    });
    var counts = {};
    list.forEach(function (entry) {
      var key = entry.speciesName.trim().toLocaleLowerCase("hu-HU");
      if (!counts[key]) counts[key] = { name: entry.speciesName.trim(), count: 0, latest: entry.at };
      counts[key].count += 1;
      if (entry.at > counts[key].latest) counts[key].latest = entry.at;
    });
    var top = null;
    Object.keys(counts).forEach(function (key) {
      var item = counts[key];
      if (!top || item.count > top.count || (item.count === top.count && item.latest > top.latest)) top = item;
    });
    els.stats.hidden = false;
    els.stats.replaceChildren(
      stat("Fogások", String(list.length)),
      stat("Legnagyobb", biggest ? biggest.speciesName + " · " + sizeText(biggest) : "Még nincs méret a naplóban."),
      stat("Leggyakoribb faj", top ? top.name + " · " + top.count + " fogás" : "–")
    );
  }

  function stat(label, value) {
    var box = document.createElement("div");
    box.className = "stat";
    var span = document.createElement("span");
    span.textContent = label;
    var strong = document.createElement("strong");
    strong.textContent = value;
    box.append(span, strong);
    return box;
  }

  function sizeText(entry) {
    var parts = [];
    if (entry.weightKg > 0) parts.push(formatPlain(entry.weightKg, entry.weightKg % 1 === 0 ? 0 : 2).replace(/,00$/, "") + " kg");
    if (entry.lengthCm > 0) parts.push(formatPlain(entry.lengthCm, entry.lengthCm % 1 === 0 ? 0 : 1) + " cm");
    return parts.join(", ");
  }

  function catchCard(entry) {
    var article = document.createElement("article");
    article.className = "catch";
    if (entry.photo) {
      var thumb = document.createElement("button");
      thumb.type = "button";
      thumb.className = "thumb";
      thumb.setAttribute("aria-label", "Fénykép: " + entry.speciesName);
      var img = document.createElement("img");
      img.src = entry.photo;
      img.alt = "";
      thumb.appendChild(img);
      thumb.addEventListener("click", function () { openLightbox(entry.photo); });
      article.appendChild(thumb);
    }
    var body = document.createElement("div");
    var title = document.createElement("h3");
    title.textContent = entry.speciesName;
    var when = document.createElement("p");
    when.textContent = formatCatchWhen(entry.at);
    body.append(title, when);
    var metaBits = [];
    var size = sizeText(entry);
    if (size) metaBits.push(size);
    if (entry.place) metaBits.push(entry.place);
    if (entry.bait) metaBits.push("csali: " + entry.bait);
    if (metaBits.length) {
      var meta = document.createElement("p");
      meta.textContent = metaBits.join(" · ");
      body.appendChild(meta);
    }
    if (entry.notes) {
      var notes = document.createElement("p");
      notes.textContent = entry.notes;
      body.appendChild(notes);
    }
    var actions = document.createElement("div");
    actions.className = "catch-actions";
    var edit = document.createElement("button");
    edit.type = "button";
    edit.className = "btn btn-ghost btn-small";
    edit.textContent = "Szerkesztés";
    edit.setAttribute("aria-label", "Szerkesztés: " + entry.speciesName + ", " + formatCatchWhen(entry.at));
    edit.addEventListener("click", function () { startEdit(entry); });
    var remove = document.createElement("button");
    remove.type = "button";
    remove.className = "btn btn-ghost btn-small";
    remove.textContent = "Törlés";
    remove.setAttribute("aria-label", "Törlés: " + entry.speciesName + ", " + formatCatchWhen(entry.at));
    remove.addEventListener("click", function () { askDelete(entry); });
    actions.append(edit, remove);
    body.appendChild(actions);
    article.appendChild(body);
    return article;
  }

  function startEdit(entry) {
    state.editingId = entry.id;
    state.pendingPhoto = undefined;
    els["form-heading"].textContent = "Fogás szerkesztése";
    els["save-catch"].textContent = "Mentés";
    els["cancel-edit"].hidden = false;
    if (entry.speciesId && window.FISH_SPECIES.some(function (fish) { return fish.id === entry.speciesId; })) {
      els["catch-species"].value = entry.speciesId;
      els["custom-species-label"].hidden = true;
      els["catch-custom"].value = "";
    } else {
      els["catch-species"].value = "egyeb";
      els["custom-species-label"].hidden = false;
      els["catch-custom"].value = entry.speciesName;
    }
    var when = dateFromLocal(entry.at) || new Date();
    setWhen(when);
    els["catch-place"].value = entry.place || "";
    els["catch-place"].dataset.touched = "1";
    els["catch-weight"].value = entry.weightKg > 0 ? String(entry.weightKg).replace(".", ",") : "";
    els["catch-length"].value = entry.lengthCm > 0 ? String(entry.lengthCm).replace(".", ",") : "";
    els["catch-bait"].value = entry.bait || "";
    els["catch-notes"].value = entry.notes || "";
    els["catch-photo"].value = "";
    if (entry.photo) showPreview(entry.photo);
    else {
      els["photo-preview"].hidden = true;
      els["photo-preview"].replaceChildren();
    }
    setFormError("");
    els["catch-form"].scrollIntoView({ block: "start" });
  }

  function askDelete(entry) {
    pendingDelete = entry.id;
    els["modal-text"].textContent = entry.speciesName + " · " + formatCatchWhen(entry.at);
    els["confirm-modal"].hidden = false;
    document.body.classList.add("modal-open");
    els["modal-cancel"].focus();
  }

  function closeModal() {
    pendingDelete = null;
    els["confirm-modal"].hidden = true;
    if (els.lightbox.hidden) document.body.classList.remove("modal-open");
  }

  function confirmDelete() {
    if (!pendingDelete) return;
    var next = state.catches.filter(function (entry) { return entry.id !== pendingDelete; });
    if (!persistCatches(next) && state.storageOk) {
      setBanner("error", "A törlést nem sikerült elmenteni.");
      closeModal();
      return;
    }
    state.catches = next;
    if (state.editingId === pendingDelete) resetForm();
    closeModal();
    renderCatches();
    setBanner("info", "Fogás törölve.");
  }

  function openLightbox(src) {
    els["lightbox-img"].src = src;
    els.lightbox.hidden = false;
    document.body.classList.add("modal-open");
    els["lightbox-close"].focus();
  }

  function closeLightbox() {
    els.lightbox.hidden = true;
    els["lightbox-img"].removeAttribute("src");
    if (els["confirm-modal"].hidden) document.body.classList.remove("modal-open");
  }

  function onKeydown(event) {
    if (event.key !== "Escape" && event.key !== "Tab") return;
    if (!els["confirm-modal"].hidden) {
      if (event.key === "Escape") closeModal();
      else trapFocus(els["confirm-modal"], event);
    } else if (!els.lightbox.hidden) {
      if (event.key === "Escape") closeLightbox();
      else trapFocus(els.lightbox, event);
    }
  }

  function trapFocus(modal, event) {
    if (event.key !== "Tab") return;
    var items = modal.querySelectorAll("button, [href], input, select, textarea");
    if (!items.length) return;
    var first = items[0];
    var last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", main);
  else main();
})();
