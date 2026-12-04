// Personal doctor calendar. Appointments and vitamins stay in localStorage.
(function () {
  "use strict";

  var STORAGE_KEY = "doctorCalendar.v1";
  var UPCOMING_LIMIT = 5;
  var TYPES = {
    surgery: "Műtét",
    examination: "Vizsgálat",
    "small-visit": "Kisebb vizit"
  };
  var STATUS_LABEL = {
    missed: "Kihagyva",
    due: "Most esedékes",
    upcoming: "Még hátravan",
    taken: "Bevéve"
  };
  var HISTORY = {
    taken: { symbol: "\u2713", label: "bevéve" },
    missed: { symbol: "\u00d7", label: "kihagyva" },
    pending: { symbol: "\u25cb", label: "még nem esedékes" },
    untracked: { symbol: "\u2014", label: "nincs követve" }
  };
  var MONTHS = ["január", "február", "március", "április", "május", "június", "július", "augusztus", "szeptember", "október", "november", "december"];
  var MONTHS_SHORT = ["jan.", "feb.", "márc.", "ápr.", "máj.", "jún.", "júl.", "aug.", "szept.", "okt.", "nov.", "dec."];
  var WEEKDAYS_LONG = ["vasárnap", "hétfő", "kedd", "szerda", "csütörtök", "péntek", "szombat"];
  var WEEK_SHORT = ["V", "H", "K", "Sze", "Cs", "P", "Szo"];

  var state = emptyState();
  var memoryOnly = false;
  var ui = {
    cursor: startOfMonth(new Date()),
    selected: dateKey(new Date()),
    todayKey: dateKey(new Date()),
    editingId: null,
    confirmDeleteAppt: null,
    confirmDeleteVit: null
  };
  var toastTimer = 0;

  var todayLine = document.getElementById("today-line");
  var monthLabel = document.getElementById("month-label");
  var grid = document.getElementById("calendar-grid");
  var prevBtn = document.getElementById("prev-month");
  var nextBtn = document.getElementById("next-month");
  var dayCard = document.getElementById("day-card");
  var selectedLabel = document.getElementById("selected-label");
  var dayCount = document.getElementById("day-count");
  var dayList = document.getElementById("day-list");
  var upcomingList = document.getElementById("upcoming-list");
  var reportSummary = document.getElementById("report-summary");
  var reportGroups = document.getElementById("report-groups");
  var historyEl = document.getElementById("history");
  var vitaminRows = document.getElementById("vitamin-rows");
  var vitaminForm = document.getElementById("vitamin-form");
  var vitaminName = document.getElementById("vitamin-name");
  var vitaminTime = document.getElementById("vitamin-time");
  var addVitaminBtn = document.getElementById("add-vitamin");
  var dialog = document.getElementById("appointment-dialog");
  var appointmentForm = document.getElementById("appointment-form");
  var dialogTitle = document.getElementById("appointment-dialog-title");
  var titleInput = document.getElementById("appt-title");
  var dateInput = document.getElementById("appt-date");
  var timeInput = document.getElementById("appt-time");
  var storageBanner = document.getElementById("storage-banner");
  var toastEl = document.getElementById("toast");

  function emptyState() {
    return { appointments: [], vitamins: [], taken: {} };
  }

  function uid() {
    try {
      if (window.crypto && typeof window.crypto.randomUUID === "function") {
        return window.crypto.randomUUID();
      }
    } catch (err) {
      /* fall through */
    }
    return "id-" + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  function dateKey(date) {
    var y = date.getFullYear();
    var m = String(date.getMonth() + 1).padStart(2, "0");
    var d = String(date.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + d;
  }

  function parseDate(value) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return null;
    var y = Number(match[1]);
    var m = Number(match[2]);
    var d = Number(match[3]);
    var date = new Date(y, m - 1, d);
    if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return null;
    return date;
  }

  function startOfMonth(date) {
    return new Date(date.getFullYear(), date.getMonth(), 1);
  }

  function addDays(date, amount) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + amount);
  }

  function addMonths(date, amount) {
    return new Date(date.getFullYear(), date.getMonth() + amount, 1);
  }

  function normalizeTime(value) {
    var match = /^(\d{2}):(\d{2})(?::\d{2})?$/.exec(value || "");
    if (!match) return null;
    var hours = Number(match[1]);
    var minutes = Number(match[2]);
    if (hours > 23 || minutes > 59) return null;
    return match[1] + ":" + match[2];
  }

  function minutesOf(time) {
    var parts = time.split(":");
    return Number(parts[0]) * 60 + Number(parts[1]);
  }

  function validType(type) {
    return Object.prototype.hasOwnProperty.call(TYPES, type);
  }

  function formatTime(time) {
    var parts = time.split(":");
    return String(Number(parts[0])).padStart(2, "0") + ":" + parts[1];
  }

  function formatDateHu(date) {
    return date.getFullYear() + ". " + MONTHS[date.getMonth()] + " " + date.getDate() + ".";
  }

  function monthName(date) {
    return date.getFullYear() + ". " + MONTHS[date.getMonth()];
  }

  function longDate(date) {
    return formatDateHu(date) + ", " + WEEKDAYS_LONG[date.getDay()];
  }

  function dayHeading(key, now) {
    var date = parseDate(key);
    var full = longDate(date);
    var today = dateKey(now);
    if (key === today) return "Ma \u00b7 " + full;
    if (key === dateKey(addDays(now, 1))) return "Holnap \u00b7 " + full;
    if (key === dateKey(addDays(now, -1))) return "Tegnap \u00b7 " + full;
    return full;
  }

  function relativeDay(key, now) {
    if (key === dateKey(now)) return "Ma";
    if (key === dateKey(addDays(now, 1))) return "Holnap";
    var date = parseDate(key);
    return WEEK_SHORT[date.getDay()] + ", " + MONTHS_SHORT[date.getMonth()] + " " + date.getDate() + ".";
  }

  function appointmentTime(item) {
    var date = parseDate(item.date);
    var parts = item.time.split(":");
    return new Date(date.getFullYear(), date.getMonth(), date.getDate(), Number(parts[0]), Number(parts[1]), 0, 0);
  }

  function compareAppointments(a, b) {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (a.time !== b.time) return a.time < b.time ? -1 : 1;
    return a.title.localeCompare(b.title, "hu");
  }

  function compareVitamins(a, b) {
    if (a.time !== b.time) return a.time < b.time ? -1 : 1;
    return a.name.localeCompare(b.name, "hu");
  }

  function appointmentsOn(key) {
    return state.appointments.filter(function (item) {
      return item.date === key;
    }).sort(compareAppointments);
  }

  function upcomingAppointments(now) {
    var cutoff = now.getTime();
    return state.appointments.filter(function (item) {
      return appointmentTime(item).getTime() >= cutoff;
    }).sort(compareAppointments);
  }

  function isTaken(id, day) {
    return Boolean(state.taken[day] && state.taken[day][id]);
  }

  function vitaminStatus(vitamin, now) {
    if (isTaken(vitamin.id, dateKey(now))) return "taken";
    var scheduled = minutesOf(vitamin.time);
    var current = now.getHours() * 60 + now.getMinutes();
    if (scheduled < current) return "missed";
    if (scheduled === current) return "due";
    return "upcoming";
  }

  function historyStatus(vitamin, day, now) {
    var today = dateKey(now);
    if (day < vitamin.createdOn) return "untracked";
    if (isTaken(vitamin.id, day)) return "taken";
    if (day < today) return "missed";
    var status = vitaminStatus(vitamin, now);
    if (status === "taken") return "taken";
    if (status === "missed") return "missed";
    return "pending";
  }

  function cleanAppointment(item) {
    if (!item || typeof item !== "object") return null;
    if (typeof item.id !== "string" || !item.id) return null;
    if (!parseDate(item.date)) return null;
    var time = normalizeTime(item.time);
    if (!time) return null;
    if (typeof item.title !== "string" || !item.title.trim()) return null;
    if (!validType(item.type)) return null;
    return {
      id: item.id,
      date: item.date,
      time: time,
      title: item.title.trim().slice(0, 400),
      type: item.type
    };
  }

  function cleanVitamin(item) {
    if (!item || typeof item !== "object") return null;
    if (typeof item.id !== "string" || !item.id) return null;
    if (typeof item.name !== "string" || !item.name.trim()) return null;
    var time = normalizeTime(item.time);
    if (!time) return null;
    var createdOn = parseDate(item.createdOn) ? item.createdOn : "1970-01-01";
    return {
      id: item.id,
      name: item.name.trim().slice(0, 80),
      time: time,
      createdOn: createdOn
    };
  }

  function normalize(data) {
    var next = emptyState();
    if (!data || typeof data !== "object") return next;
    if (Array.isArray(data.appointments)) {
      data.appointments.forEach(function (item) {
        var clean = cleanAppointment(item);
        if (clean) next.appointments.push(clean);
      });
    }
    if (Array.isArray(data.vitamins)) {
      data.vitamins.forEach(function (item) {
        var clean = cleanVitamin(item);
        if (clean) next.vitamins.push(clean);
      });
    }
    if (data.taken && typeof data.taken === "object") {
      Object.keys(data.taken).forEach(function (day) {
        if (!parseDate(day) || !data.taken[day] || typeof data.taken[day] !== "object") return;
        var bucket = {};
        Object.keys(data.taken[day]).forEach(function (id) {
          if (data.taken[day][id] === true) bucket[id] = true;
        });
        if (Object.keys(bucket).length) next.taken[day] = bucket;
      });
    }
    return next;
  }

  function load() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return emptyState();
      return normalize(JSON.parse(raw));
    } catch (err) {
      memoryOnly = true;
      return emptyState();
    }
  }

  function pruneTaken(now) {
    var cutoff = dateKey(addDays(now, -45));
    var ids = {};
    state.vitamins.forEach(function (vitamin) {
      ids[vitamin.id] = true;
    });
    Object.keys(state.taken).forEach(function (day) {
      if (day < cutoff || !state.taken[day] || typeof state.taken[day] !== "object") {
        delete state.taken[day];
        return;
      }
      Object.keys(state.taken[day]).forEach(function (id) {
        if (!ids[id] || state.taken[day][id] !== true) delete state.taken[day][id];
      });
      if (!Object.keys(state.taken[day]).length) delete state.taken[day];
    });
  }

  function save() {
    pruneTaken(new Date());
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        version: 1,
        appointments: state.appointments,
        vitamins: state.vitamins,
        taken: state.taken
      }));
      memoryOnly = false;
      storageBanner.hidden = true;
    } catch (err) {
      memoryOnly = true;
      showBanner("A böngésző nem engedte a mentést, ezért a változások csak addig maradnak meg, amíg ezen az oldalon vagy.");
    }
  }

  function showBanner(message) {
    storageBanner.hidden = false;
    storageBanner.textContent = message;
  }

  function toast(message) {
    toastEl.textContent = message;
    toastEl.classList.add("show");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      toastEl.classList.remove("show");
    }, 2400);
  }

  function h(tag, props) {
    var el = document.createElement(tag);
    var children = Array.prototype.slice.call(arguments, 2);
    Object.keys(props || {}).forEach(function (key) {
      var value = props[key];
      if (value == null || value === false) return;
      el.setAttribute(key, value === true ? "" : String(value));
    });
    children.flat().forEach(function (child) {
      if (child == null || child === false) return;
      el.append(child instanceof Node ? child : document.createTextNode(String(child)));
    });
    return el;
  }

  function fill(parent) {
    var nodes = Array.prototype.slice.call(arguments, 1).flat();
    parent.replaceChildren();
    nodes.forEach(function (node) {
      if (node) parent.append(node);
    });
  }

  function countLabel(count) {
    if (count === 0) return "Nincs időpont";
    if (count === 1) return "1 időpont";
    return count + " időpont";
  }

  function defaultTime(now) {
    var date = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), 0, 0, 0);
    date.setMinutes(Math.ceil((now.getMinutes() + 1) / 15) * 15);
    return String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0");
  }

  function uniqueTypes(items) {
    var present = {};
    items.forEach(function (item) {
      present[item.type] = true;
    });
    return ["surgery", "examination", "small-visit"].filter(function (type) {
      return present[type];
    });
  }

  function dayButtonLabel(day, items, isToday, isSelected) {
    var full = longDate(day);
    var count = items.length === 0
      ? "nincs időpont"
      : items.length === 1
        ? "1 időpont"
        : items.length + " időpont";
    var flags = [];
    if (isToday) flags.push("ma");
    if (isSelected) flags.push("kijelölve");
    return flags.length ? full + ", " + count + ", " + flags.join(", ") : full + ", " + count;
  }

  function renderTodayLine(now) {
    todayLine.textContent = longDate(now);
  }

  function renderCalendar(now) {
    var label = monthName(ui.cursor);
    monthLabel.textContent = label;
    grid.setAttribute("aria-label", label);
    prevBtn.setAttribute("aria-label", "Előző hónap, " + monthName(addMonths(ui.cursor, -1)));
    nextBtn.setAttribute("aria-label", "Következő hónap, " + monthName(addMonths(ui.cursor, 1)));
    var today = dateKey(now);
    var first = startOfMonth(ui.cursor);
    var start = addDays(first, -((first.getDay() + 6) % 7));
    var buttons = [];
    for (var i = 0; i < 42; i += 1) {
      var day = addDays(start, i);
      var key = dateKey(day);
      var items = appointmentsOn(key);
      var classes = ["day"];
      if (day.getMonth() !== ui.cursor.getMonth()) classes.push("is-outside");
      if (key === today) classes.push("is-today");
      if (key === ui.selected) classes.push("is-selected");
      if (items.length) classes.push("has-events");
      var dots = uniqueTypes(items).map(function (type) {
        return h("span", { class: "dot " + type });
      });
      var button = h(
        "button",
        {
          type: "button",
          class: classes.join(" "),
          "data-date": key,
          "aria-label": dayButtonLabel(day, items, key === today, key === ui.selected),
          "aria-pressed": key === ui.selected ? "true" : "false"
        },
        h("span", { class: "num" }, String(day.getDate())),
        h("span", { class: "dots", "aria-hidden": "true" }, dots)
      );
      if (key === today) button.setAttribute("aria-current", "date");
      buttons.push(button);
    }
    fill(grid, buttons);
  }

  function renderAppointment(item) {
    var confirming = ui.confirmDeleteAppt === item.id;
    var actions = confirming
      ? h(
        "div",
        { class: "confirm" },
        h("p", {}, "Törlöd ezt az időpontot?"),
        h("button", { type: "button", class: "btn small danger", "data-action": "confirm-delete", "data-id": item.id }, "Törlés"),
        h("button", { type: "button", class: "btn small ghost", "data-action": "cancel-delete", "data-id": item.id }, "Megtartás")
      )
      : h(
        "div",
        { class: "appt-actions" },
        h("button", { type: "button", class: "btn small ghost", "data-action": "edit", "data-id": item.id }, "Szerkesztés"),
        h("button", { type: "button", class: "btn small danger", "data-action": "delete", "data-id": item.id }, "Törlés")
      );
    return h(
      "article",
      { class: "appt " + item.type },
      h(
        "div",
        { class: "appt-top" },
        h("span", { class: "appt-time" }, formatTime(item.time)),
        h("span", { class: "pill" }, TYPES[item.type])
      ),
      h("p", { class: "appt-text" }, item.title),
      actions
    );
  }

  function renderDay(now) {
    selectedLabel.textContent = dayHeading(ui.selected, now);
    var items = appointmentsOn(ui.selected);
    if (ui.confirmDeleteAppt && !items.some(function (item) { return item.id === ui.confirmDeleteAppt; })) {
      ui.confirmDeleteAppt = null;
    }
    dayCount.textContent = countLabel(items.length);
    if (!items.length) {
      fill(dayList, h("p", { class: "empty" }, "Erre a napra nincs időpont."));
      return;
    }
    fill(dayList, h("div", { class: "day-list" }, items.map(renderAppointment)));
  }

  function renderUpcoming(now) {
    var items = upcomingAppointments(now);
    if (!items.length) {
      fill(upcomingList, h("p", { class: "empty" }, "Nincs közelgő időpont."));
      return;
    }
    var visible = items.slice(0, UPCOMING_LIMIT);
    var list = h("ul", { class: "upcoming-list" }, visible.map(function (item) {
      return h(
        "li",
        {},
        h(
          "button",
          { type: "button", class: "upcoming-item " + item.type, "data-date": item.date },
          h("span", { class: "bar", "aria-hidden": "true" }),
          h(
            "span",
            { class: "upcoming-copy" },
            h("span", { class: "when" }, relativeDay(item.date, now) + " \u00b7 " + formatTime(item.time)),
            h("span", { class: "what" }, item.title)
          ),
          h("span", { class: "pill" }, TYPES[item.type])
        )
      );
    }));
    var extra = items.length - visible.length;
    fill(
      upcomingList,
      list,
      extra > 0 ? h("p", { class: "legend-note" }, "És még " + extra + " a naptárban.") : null
    );
  }

  function groupVitamins(now) {
    var groups = { missed: [], due: [], upcoming: [], taken: [] };
    state.vitamins.slice().sort(compareVitamins).forEach(function (vitamin) {
      groups[vitaminStatus(vitamin, now)].push(vitamin);
    });
    return groups;
  }

  function summaryText(groups) {
    var total = groups.missed.length + groups.due.length + groups.upcoming.length + groups.taken.length;
    if (!total) return "Adj hozzá lent egy vitamint, és a mai jelentés itt fog megjelenni.";
    if (!groups.missed.length && !groups.due.length && !groups.upcoming.length) {
      return total === 1
        ? "Minden megvan. A mai vitamin be van véve."
        : "Minden megvan. Mind a " + total + " vitamin be van véve.";
    }
    var parts = [];
    if (groups.missed.length) parts.push("Kihagyva " + groups.missed.length);
    if (groups.due.length) parts.push("Most esedékes " + groups.due.length);
    if (groups.upcoming.length) parts.push("Még hátravan " + groups.upcoming.length);
    if (groups.taken.length) parts.push("Bevéve " + groups.taken.length);
    return "Ma: " + parts.join(" \u00b7 ") + ".";
  }

  function takeControls(vitamin) {
    if (isTaken(vitamin.id, dateKey(new Date()))) {
      return h(
        "span",
        { class: "take-slot" },
        h("span", { class: "taken-flag" }, "Bevéve \u2713"),
        h("button", {
          type: "button",
          class: "btn ghost undo",
          "data-action": "undo-take",
          "data-id": vitamin.id,
          "aria-label": "Visszavonás: " + vitamin.name
        }, "Visszavonás")
      );
    }
    return h("button", {
      type: "button",
      class: "btn take",
      "data-action": "take",
      "data-id": vitamin.id,
      "aria-label": "Bevettem: " + vitamin.name
    }, "Bevettem");
  }

  function renderCheck(vitamin, status) {
    return h(
      "div",
      { class: "vit-check " + status },
      h(
        "div",
        { class: "vit-meta" },
        h("span", { class: "name" }, vitamin.name),
        h("span", { class: "time" }, formatTime(vitamin.time)),
        status === "taken" ? null : h("span", { class: "status" }, STATUS_LABEL[status])
      ),
      h("div", { class: "vit-actions" }, takeControls(vitamin))
    );
  }

  function renderGroup(key, label, vitamins) {
    if (!vitamins.length) return null;
    return h(
      "section",
      { class: "group " + key },
      h("h3", {}, label),
      vitamins.map(function (vitamin) { return renderCheck(vitamin, key); })
    );
  }

  function historyCell(vitamin, day, now) {
    var key = dateKey(day);
    var status = historyStatus(vitamin, key, now);
    var info = HISTORY[status];
    var today = key === dateKey(now);
    return h(
      "td",
      { class: today ? "is-today" : "" },
      h("span", { class: "mark " + status, "aria-hidden": "true" }, info.symbol),
      h("span", { class: "sr-only" }, info.label)
    );
  }

  function renderHistory(now) {
    if (!state.vitamins.length) {
      fill(historyEl, h("p", { class: "empty" }, "A 7 napos előzmény, bevéve és kihagyva, itt fog megjelenni."));
      historyEl.className = "";
      return;
    }
    historyEl.className = "history";
    var days = [];
    for (var i = 6; i >= 0; i -= 1) days.push(addDays(now, -i));
    var vitamins = state.vitamins.slice().sort(compareVitamins);
    var today = dateKey(now);
    var table = h(
      "table",
      {},
      h("caption", {}, "Elmúlt 7 nap"),
      h(
        "thead",
        {},
        h(
          "tr",
          {},
          h("th", { scope: "col" }, "Vitamin"),
          days.map(function (day) {
            var key = dateKey(day);
            return h(
              "th",
              { scope: "col", class: key === today ? "is-today" : "" },
              h("span", { class: "wd", "aria-hidden": "true" }, WEEK_SHORT[day.getDay()]),
              h("span", { class: "sr-only" }, longDate(day)),
              h("span", { class: "dn" }, String(day.getDate()))
            );
          })
        )
      ),
      h(
        "tbody",
        {},
        vitamins.map(function (vitamin) {
          return h(
            "tr",
            {},
            h("th", { scope: "row", title: vitamin.name }, vitamin.name),
            days.map(function (day) { return historyCell(vitamin, day, now); })
          );
        })
      )
    );
    var key = h(
      "ul",
      { class: "key" },
      Object.keys(HISTORY).map(function (status) {
        var info = HISTORY[status];
        return h(
          "li",
          {},
          h("span", { class: "mark " + status, "aria-hidden": "true" }, info.symbol),
          info.label
        );
      })
    );
    fill(historyEl, h("div", { class: "history-scroll" }, table), key);
  }

  function renderReport(now) {
    var groups = groupVitamins(now);
    reportSummary.textContent = summaryText(groups);
    if (!state.vitamins.length) {
      fill(reportGroups, h("p", { class: "empty" }, "A lent felvett vitaminokat itt követjük minden nap."));
    } else {
      fill(
        reportGroups,
        renderGroup("missed", "Kihagyva", groups.missed),
        renderGroup("due", "Most esedékes", groups.due),
        renderGroup("upcoming", "Még hátravan", groups.upcoming),
        renderGroup("taken", "Ma bevéve", groups.taken)
      );
    }
    renderHistory(now);
  }

  function renderVitaminRow(vitamin) {
    var confirming = ui.confirmDeleteVit === vitamin.id;
    var trailing = confirming
      ? h(
        "div",
        { class: "confirm" },
        h("span", {}, "Törlöd ezt a vitamint?"),
        h("button", { type: "button", class: "btn small danger", "data-action": "confirm-delete-vitamin", "data-id": vitamin.id }, "Törlés"),
        h("button", { type: "button", class: "btn small ghost", "data-action": "cancel-delete-vitamin", "data-id": vitamin.id }, "Megtartás")
      )
      : h("span", { class: "row-actions" },
        takeControls(vitamin),
        h("button", {
          type: "button",
          class: "btn small danger",
          "data-action": "delete-vitamin",
          "data-id": vitamin.id,
          "aria-label": "Törlés: " + vitamin.name
        }, "Törlés")
      );
    return h(
      "li",
      { class: confirming ? "vit-row is-confirming" : "vit-row" },
      h("span", { class: "name", title: vitamin.name }, vitamin.name),
      h("span", { class: "time" }, formatTime(vitamin.time)),
      trailing
    );
  }

  function renderVitaminList() {
    var sorted = state.vitamins.slice().sort(compareVitamins);
    if (!sorted.length) {
      fill(vitaminRows, h("p", { class: "empty" }, "Még nincs vitamin. A plusz gombbal vehetsz fel egyet."));
      return;
    }
    fill(vitaminRows, h("ul", { class: "vitamin-rows" }, sorted.map(renderVitaminRow)));
  }

  function renderAll(now) {
    var current = now || new Date();
    renderTodayLine(current);
    renderCalendar(current);
    renderDay(current);
    renderUpcoming(current);
    renderReport(current);
    renderVitaminList();
  }

  function selectDate(key, options) {
    if (!parseDate(key)) return;
    ui.selected = key;
    var selected = parseDate(key);
    if (selected.getFullYear() !== ui.cursor.getFullYear() || selected.getMonth() !== ui.cursor.getMonth()) {
      ui.cursor = startOfMonth(selected);
    }
    ui.confirmDeleteAppt = null;
    var now = new Date();
    renderCalendar(now);
    renderDay(now);
    if (options && options.scroll) {
      var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      dayCard.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "nearest" });
    }
  }

  function eventTarget(event) {
    if (event.target instanceof Element) return event.target;
    return event.target && event.target.parentElement;
  }

  function openDialog(existing) {
    ui.editingId = existing ? existing.id : null;
    dialogTitle.textContent = existing ? "Időpont szerkesztése" : "Új időpont";
    titleInput.value = existing ? existing.title : "";
    dateInput.value = existing ? existing.date : ui.selected;
    timeInput.value = existing ? existing.time : defaultTime(new Date());
    titleInput.setCustomValidity("");
    dateInput.setCustomValidity("");
    timeInput.setCustomValidity("");
    var type = existing ? existing.type : "";
    Array.prototype.forEach.call(appointmentForm.querySelectorAll('input[name="type"]'), function (input) {
      input.checked = input.value === type;
    });
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    titleInput.focus();
  }

  function setVitaminForm(open) {
    vitaminForm.hidden = !open;
    addVitaminBtn.setAttribute("aria-expanded", open ? "true" : "false");
    addVitaminBtn.classList.toggle("is-open", open);
    addVitaminBtn.querySelector(".icon-plus").hidden = open;
    addVitaminBtn.querySelector(".icon-close").hidden = !open;
    addVitaminBtn.querySelector(".sr-only").textContent = open ? "Az új vitamin űrlap bezárása" : "Vitamin hozzáadása";
    if (open) vitaminName.focus();
  }

  function onAppointmentSubmit(event) {
    event.preventDefault();
    var title = titleInput.value.trim();
    var date = dateInput.value;
    var time = normalizeTime(timeInput.value);
    var checked = appointmentForm.querySelector('input[name="type"]:checked');
    var type = checked ? checked.value : "";
    titleInput.setCustomValidity(title ? "" : "Adj meg egy címet vagy jegyzetet");
    dateInput.setCustomValidity(parseDate(date) ? "" : "Válassz érvényes dátumot");
    timeInput.setCustomValidity(time ? "" : "Válassz időt");
    if (!title || !parseDate(date) || !time || !validType(type)) {
      appointmentForm.reportValidity();
      return;
    }
    var editingId = ui.editingId;
    if (editingId) {
      var existing = state.appointments.find(function (item) { return item.id === editingId; });
      if (!existing) {
        dialog.close();
        toast("Ez az időpont már nincs meg.");
        return;
      }
      existing.date = date;
      existing.time = time;
      existing.title = title;
      existing.type = type;
      toast("Időpont frissítve");
    } else {
      state.appointments.push({ id: uid(), date: date, time: time, title: title, type: type });
      toast("Időpont hozzáadva");
    }
    save();
    dialog.close();
    selectDate(date, { scroll: true });
    renderUpcoming(new Date());
  }

  function deleteAppointment(id) {
    state.appointments = state.appointments.filter(function (item) { return item.id !== id; });
    ui.confirmDeleteAppt = null;
    if (ui.editingId === id && dialog.open) dialog.close();
    save();
    toast("Időpont törölve");
    var now = new Date();
    renderCalendar(now);
    renderDay(now);
    renderUpcoming(now);
  }

  function deleteVitamin(id) {
    state.vitamins = state.vitamins.filter(function (item) { return item.id !== id; });
    Object.keys(state.taken).forEach(function (day) {
      if (state.taken[day]) delete state.taken[day][id];
    });
    ui.confirmDeleteVit = null;
    save();
    toast("Vitamin törölve");
    renderReport(new Date());
    renderVitaminList();
  }

  function setTaken(id, checked, origin) {
    var day = dateKey(new Date());
    if (!state.taken[day]) state.taken[day] = {};
    if (checked) state.taken[day][id] = true;
    else delete state.taken[day][id];
    save();
    var root = origin && origin.closest ? origin.closest("#vitamin-rows, #report-groups") : null;
    renderReport(new Date());
    renderVitaminList();
    toast(checked ? "Bevéve" : "Visszavonva");
    var action = checked ? "undo-take" : "take";
    var scope = root || document;
    var next = scope.querySelector('[data-action="' + action + '"][data-id="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"]');
    if (next) next.focus();
  }

  function focusedInside(element) {
    var active = document.activeElement;
    return Boolean(active && element && element.contains(active));
  }

  function tick() {
    if (document.visibilityState === "hidden") return;
    var now = new Date();
    var key = dateKey(now);
    if (key !== ui.todayKey) {
      ui.todayKey = key;
      ui.cursor = startOfMonth(now);
      ui.selected = key;
      renderAll(now);
      return;
    }
    if (focusedInside(reportGroups) || focusedInside(historyEl) || focusedInside(upcomingList) || focusedInside(vitaminForm) || (dialog.open && focusedInside(dialog))) {
      return;
    }
    renderTodayLine(now);
    renderUpcoming(now);
    renderReport(now);
  }

  function bind() {
    prevBtn.addEventListener("click", function () {
      ui.cursor = addMonths(ui.cursor, -1);
      renderCalendar(new Date());
    });
    nextBtn.addEventListener("click", function () {
      ui.cursor = addMonths(ui.cursor, 1);
      renderCalendar(new Date());
    });
    document.getElementById("jump-today").addEventListener("click", function () {
      var now = new Date();
      ui.cursor = startOfMonth(now);
      selectDate(dateKey(now), { scroll: true });
    });
    grid.addEventListener("click", function (event) {
      var target = eventTarget(event);
      if (!target) return;
      var button = target.closest("button[data-date]");
      if (!button) return;
      selectDate(button.dataset.date, { scroll: true });
    });
    document.getElementById("add-appointment").addEventListener("click", function () {
      openDialog(null);
    });
    dayList.addEventListener("click", function (event) {
      var target = eventTarget(event);
      if (!target) return;
      var button = target.closest("button[data-action]");
      if (!button) return;
      var id = button.dataset.id;
      var action = button.dataset.action;
      if (action === "edit") {
        var found = state.appointments.find(function (item) { return item.id === id; });
        if (found) openDialog(found);
      } else if (action === "delete") {
        ui.confirmDeleteAppt = id;
        renderDay(new Date());
      } else if (action === "cancel-delete") {
        ui.confirmDeleteAppt = null;
        renderDay(new Date());
      } else if (action === "confirm-delete") {
        deleteAppointment(id);
      }
    });
    upcomingList.addEventListener("click", function (event) {
      var target = eventTarget(event);
      if (!target) return;
      var button = target.closest("button[data-date]");
      if (!button) return;
      selectDate(button.dataset.date, { scroll: true });
    });
    reportGroups.addEventListener("click", function (event) {
      var target = eventTarget(event);
      if (!target) return;
      var button = target.closest("button[data-action]");
      if (!button) return;
      if (button.dataset.action === "take") setTaken(button.dataset.id, true, button);
      else if (button.dataset.action === "undo-take") setTaken(button.dataset.id, false, button);
    });
    addVitaminBtn.addEventListener("click", function () {
      setVitaminForm(vitaminForm.hidden);
    });
    document.getElementById("vitamin-cancel").addEventListener("click", function () {
      vitaminForm.reset();
      vitaminName.setCustomValidity("");
      setVitaminForm(false);
    });
    vitaminName.addEventListener("input", function () {
      vitaminName.setCustomValidity("");
    });
    vitaminForm.addEventListener("submit", function (event) {
      event.preventDefault();
      var name = vitaminName.value.trim();
      var time = normalizeTime(vitaminTime.value);
      vitaminName.setCustomValidity(name ? "" : "Adj meg egy nevet");
      if (!name || !time) {
        vitaminForm.reportValidity();
        return;
      }
      state.vitamins.push({
        id: uid(),
        name: name,
        time: time,
        createdOn: dateKey(new Date())
      });
      save();
      vitaminForm.reset();
      setVitaminForm(false);
      toast("Vitamin hozzáadva");
      renderReport(new Date());
      renderVitaminList();
    });
    vitaminRows.addEventListener("click", function (event) {
      var target = eventTarget(event);
      if (!target) return;
      var button = target.closest("button[data-action]");
      if (!button) return;
      var id = button.dataset.id;
      var action = button.dataset.action;
      if (action === "take") {
        setTaken(id, true, button);
      } else if (action === "undo-take") {
        setTaken(id, false, button);
      } else if (action === "delete-vitamin") {
        ui.confirmDeleteVit = id;
        renderVitaminList();
      } else if (action === "cancel-delete-vitamin") {
        ui.confirmDeleteVit = null;
        renderVitaminList();
      } else if (action === "confirm-delete-vitamin") {
        deleteVitamin(id);
      }
    });
    appointmentForm.addEventListener("submit", onAppointmentSubmit);
    titleInput.addEventListener("input", function () { titleInput.setCustomValidity(""); });
    dateInput.addEventListener("input", function () { dateInput.setCustomValidity(""); });
    timeInput.addEventListener("input", function () { timeInput.setCustomValidity(""); });
    document.getElementById("appointment-cancel").addEventListener("click", function () {
      dialog.close();
    });
    document.getElementById("appointment-close").addEventListener("click", function () {
      dialog.close();
    });
    dialog.addEventListener("click", function (event) {
      if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener("close", function () {
      ui.editingId = null;
    });
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") tick();
    });
    window.setInterval(tick, 30000);
  }

  state = load();
  if (memoryOnly) showBanner("A mentett adatokat nem sikerült beolvasni. Erre a látogatásra így is felvehetsz új tételeket.");
  bind();
  renderAll(new Date());
})();
