// EDUW Account: one login for every EDUW site (optional on WayNow).
(function () {
  var L = {
    hu: { signin: "Belépés", signout: "Kilépés", failed: "Az EDUW-belépés nem sikerült." },
    en: { signin: "Sign in", signout: "Log out", failed: "EDUW sign-in didn't work." }
  };
  var w = EduwAccount.mount(document.getElementById("eduw-account"), {
    client: "waynow",
    buttonClass: "btn",
    labels: function () { return L[document.documentElement.lang === "hu" ? "hu" : "en"]; }
  });
  new MutationObserver(w.refresh).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
})();
