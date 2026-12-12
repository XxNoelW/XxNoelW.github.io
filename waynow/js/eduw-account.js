/* EDUW Account: one login for every EDUW site.
   For sites with no login server: the page swaps the sign-in code itself
   (OAuth code + PKCE) and keeps a site token for /oauth/me.
   EduwAccount.mount(element, { client, labels, buttonClass }) draws the
   "Sign in with EDUW" button, or the signed-in name with a log-out button. */
(function (root) {
  var BASE = "https://eduw.knoel99-morcik.workers.dev";

  function b64url(bytes) {
    var bin = "";
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function create(clientId) {
    var TOKEN = "eduw." + clientId + ".token";
    var PENDING = "eduw." + clientId + ".pending";
    function token() { try { return localStorage.getItem(TOKEN) || ""; } catch (e) { return ""; } }
    function setToken(v) { try { if (v) localStorage.setItem(TOKEN, v); else localStorage.removeItem(TOKEN); } catch (e) { /* private mode */ } }

    // Sends the browser to the EDUW Account page; it comes back with ?code&state.
    function start() {
      var verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
      var state = b64url(crypto.getRandomValues(new Uint8Array(32)));
      var redirectUri = location.origin + location.pathname;
      return crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)).then(function (hash) {
        sessionStorage.setItem(PENDING, JSON.stringify({ verifier: verifier, state: state, redirectUri: redirectUri, hash: location.hash }));
        var q = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, state: state, code_challenge: b64url(new Uint8Array(hash)), code_challenge_method: "S256" });
        location.assign(BASE + "/oauth/authorize?" + q.toString());
      });
    }

    // Just back from EDUW? Finish the sign-in. null = nothing to do; true = signed in; false = failed.
    function finish() {
      var params = new URLSearchParams(location.search);
      var code = params.get("code"), st = params.get("state");
      if (!code || !st) return Promise.resolve(null);
      params.delete("code");
      params.delete("state");
      var pending = null;
      try { pending = JSON.parse(sessionStorage.getItem(PENDING) || "null"); } catch (e) { pending = null; }
      sessionStorage.removeItem(PENDING);
      var rest = params.toString();
      history.replaceState(null, "", location.pathname + (rest ? "?" + rest : "") + (location.hash || (pending && pending.hash) || ""));
      if (!pending || pending.state !== st) return Promise.resolve(false);
      return fetch(BASE + "/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ client_id: clientId, code: code, code_verifier: pending.verifier, redirect_uri: pending.redirectUri })
      }).then(function (r) { return r.json(); }).then(function (d) {
        if (!d || !d.access_token) return false;
        setToken(d.access_token);
        return true;
      }).catch(function () { return false; });
    }

    // The signed-in person (and membership), or null. Also counts the visit.
    function me() {
      var t = token();
      if (!t) return Promise.resolve(null);
      return fetch(BASE + "/oauth/me", { headers: { authorization: "Bearer " + t } }).then(function (r) {
        if (r.status === 401) { setToken(""); return null; }
        return r.ok ? r.json() : null;
      }).catch(function () { return null; });
    }

    function logout() {
      var t = token();
      setToken("");
      if (!t) return Promise.resolve();
      return fetch(BASE + "/oauth/logout", { method: "POST", headers: { authorization: "Bearer " + t } }).then(function () {}, function () {});
    }

    return { start: start, finish: finish, me: me, logout: logout, token: token };
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; });
  }

  // Header widget. labels() returns { signin, signout, failed }.
  function mount(el, opts) {
    var acc = create(opts.client);
    var who = null;
    var note = "";
    function draw() {
      var L = opts.labels();
      var cls = opts.buttonClass || "";
      if (who && who.account) {
        var tier = who.membership && who.membership.name ? ' <span class="eduw-tier">' + esc(who.membership.name.replace(/^EDUW /, "")) + "</span>" : "";
        el.innerHTML = '<span class="eduw-who" title="' + esc(who.account.email) + '">' + esc(who.account.name) + tier + "</span>" +
          '<button type="button" class="' + esc(cls) + '" data-eduw="out">' + esc(L.signout) + "</button>";
      } else {
        el.innerHTML = '<button type="button" class="' + esc(cls) + '" data-eduw="in">' + esc(L.signin) + "</button>" +
          (note ? '<span class="eduw-note" role="alert">' + esc(note) + "</span>" : "");
      }
    }
    el.addEventListener("click", function (e) {
      var b = e.target.closest("[data-eduw]");
      if (!b) return;
      b.disabled = true;
      if (b.getAttribute("data-eduw") === "in") {
        acc.start().catch(function () { note = opts.labels().failed; b.disabled = false; draw(); });
      } else {
        acc.logout().then(function () { who = null; note = ""; draw(); if (opts.onUser) opts.onUser(null); });
      }
    });
    // Back with the browser's Back button: make the button usable again.
    window.addEventListener("pageshow", function () { el.querySelectorAll("button").forEach(function (b) { b.disabled = false; }); });
    draw();
    acc.finish().then(function (ok) {
      if (ok === false) note = opts.labels().failed;
      return acc.me();
    }).then(function (data) { who = data; draw(); if (opts.onUser) opts.onUser(data); });
    return { refresh: draw };
  }

  root.EduwAccount = { create: create, mount: mount };
})(typeof globalThis !== "undefined" ? globalThis : this);
