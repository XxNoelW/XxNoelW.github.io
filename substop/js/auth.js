(function (root, factory) {
  var api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SubStopAuth = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var PROD_API = "https://substop-api.knoel99-morcik.workers.dev";
  var LOCAL_API = "http://127.0.0.1:8787";
  var STORAGE_KEY = "substop.auth.v1";
  // EDUW Account: one login for every EDUW site.
  var EDUW_BASE = "https://eduw.knoel99-morcik.workers.dev";
  var EDUW_KEY = "substop.eduw.pending";

  function apiBase(hostname) {
    var host = hostname;
    if (!host && typeof location !== "undefined" && location.hostname) host = location.hostname;
    if (host === "localhost" || host === "127.0.0.1") return LOCAL_API;
    return PROD_API;
  }

  function AuthError(code, unreachable) {
    this.code = code || "failed";
    this.unreachable = !!unreachable;
  }
  AuthError.prototype = Object.create(Error.prototype);
  AuthError.prototype.name = "AuthError";

  function load() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      var data = JSON.parse(raw);
      if (!data || typeof data.token !== "string" || typeof data.email !== "string") return null;
      if (!/^[A-Za-z0-9_-]{20,200}$/.test(data.token)) return null;
      if (!data.email) return null;
      return { token: data.token, email: data.email, pro: data.pro === true, member: data.member === true };
    } catch (err) {
      return null;
    }
  }

  function save(session) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      token: session.token,
      email: session.email,
      pro: session.pro === true,
      member: session.member === true
    }));
  }

  function clear() {
    localStorage.removeItem(STORAGE_KEY);
  }

  function request(method, path, body, token) {
    var headers = { Accept: "application/json" };
    if (body) headers["Content-Type"] = "application/json";
    if (token) headers.Authorization = "Bearer " + token;
    return fetch(apiBase() + path, {
      method: method,
      headers: headers,
      body: body ? JSON.stringify(body) : undefined
    }).then(function (response) {
      if (response.status === 204) return null;
      return response.json().catch(function () { return null; }).then(function (data) {
        if (!response.ok) {
          var code = data && typeof data.error === "string" ? data.error : "failed";
          throw new AuthError(code, false);
        }
        return data;
      });
    }).catch(function (err) {
      if (err instanceof AuthError) throw err;
      throw new AuthError("unreachable", true);
    });
  }

  function logout(token) {
    return request("POST", "/api/logout", null, token);
  }

  function me(token) {
    return request("GET", "/api/me", null, token);
  }

  // Pro only: keeps SubStop's server copy up to date, so it can email you a day before a charge.
  function syncReminders(token, subs) {
    return request("PUT", "/api/reminders", { subs: subs }, token);
  }

  // EDUW members: best-fit subscriptions for a kind of service and a monthly price range.
  function recommend(token, query) {
    var qs = Object.keys(query).filter(function (k) { return query[k] != null && query[k] !== ""; })
      .map(function (k) { return encodeURIComponent(k) + "=" + encodeURIComponent(query[k]); }).join("&");
    return request("GET", "/api/recommend?" + qs, null, token);
  }

  function b64url(bytes) {
    var bin = "";
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function randomString() {
    return b64url(crypto.getRandomValues(new Uint8Array(32)));
  }

  // Sends the browser to the EDUW Account page. It comes back with ?code&state.
  function eduwStart() {
    var verifier = randomString();
    var state = randomString();
    var redirectUri = location.origin + location.pathname;
    return crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)).then(function (hash) {
      sessionStorage.setItem(EDUW_KEY, JSON.stringify({ verifier: verifier, state: state, redirectUri: redirectUri }));
      var query = new URLSearchParams({
        client_id: "substop",
        redirect_uri: redirectUri,
        state: state,
        code_challenge: b64url(new Uint8Array(hash)),
        code_challenge_method: "S256"
      });
      location.assign(EDUW_BASE + "/oauth/authorize?" + query.toString());
    });
  }

  // On page load: if we just came back from EDUW, finish the sign-in.
  // Returns null when there is nothing to do.
  function eduwFinish() {
    var params = new URLSearchParams(location.search);
    var code = params.get("code");
    var state = params.get("state");
    if (!code || !state) return null;
    params.delete("code");
    params.delete("state");
    var rest = params.toString();
    history.replaceState(null, "", location.pathname + (rest ? "?" + rest : "") + location.hash);
    var pending = null;
    try { pending = JSON.parse(sessionStorage.getItem(EDUW_KEY) || "null"); } catch (err) { pending = null; }
    sessionStorage.removeItem(EDUW_KEY);
    if (!pending || pending.state !== state) return Promise.reject(new AuthError("eduw_failed", false));
    return request("POST", "/api/eduw-login", {
      code: code,
      code_verifier: pending.verifier,
      redirect_uri: pending.redirectUri
    }, null);
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    EDUW_BASE: EDUW_BASE,
    eduwStart: eduwStart,
    eduwFinish: eduwFinish,
    apiBase: apiBase,
    load: load,
    save: save,
    clear: clear,
    logout: logout,
    me: me,
    syncReminders: syncReminders,
    recommend: recommend
  };
});
