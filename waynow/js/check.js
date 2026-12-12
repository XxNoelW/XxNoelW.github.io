/* WayNow location check: runs every location test one after another and explains the result.
   Nothing leaves the phone; the report is only shown so the person can copy it. */
(function () {
  'use strict';
  var saved = {};
  try { saved = JSON.parse(localStorage.getItem('waynow.v1')) || {}; } catch (e) { /* ignore */ }
  var hu = saved.lang ? saved.lang === 'hu' : /^hu/i.test(navigator.language || '');
  var T = hu ? {
    title: 'Helymeghatározás ellenőrzése', lead: 'Lépésről lépésre megnézi, meg tudja-e osztani ez a telefon a helyzetét a WayNow-val, és ha nem, mit kell átállítani. Semmit nem küld el sehova.',
    run: 'Ellenőrzés indítása', again: 'Újra', back: '← WayNow', open: 'Térkép megnyitása', copy: 'Másolás', copied: 'Kimásolva',
    reportLead: 'Ha még mindig nem működik, másold ki ezt, és küldd el az ügyfélszolgálatnak:',
    s1: 'Biztonságos (https) oldal', s2: 'A böngésző tud helyet adni', s3: 'Engedély ennél az oldalnál', s4: 'Gyors (hálózati) hely', s5: 'Pontos (GPS) hely',
    asking: 'Ha a telefon rákérdez, koppints az Engedélyezésre…', yes: 'rendben', no: 'nem', waiting: 'várakozás…',
    perm: { granted: 'engedélyezve', denied: 'tiltva', prompt: 'még nem kérdezte meg', unknown: 'nem tudni' },
    acc: 'pontosság', sec: 'mp',
    okT: 'Minden rendben', okB: 'Ez a telefon megtalálja magát. Nyisd meg a térképet; a kék pont ott lesz, ahol vagy.',
    neverT: 'Az Engedélyezésre koppintottál, de az iPhone tiltja a Safarit',
    neverS: ['Nyisd meg: Beállítások → Adatvédelem és biztonság → Helymeghatározás. Legyen bekapcsolva.', 'Ugyanitt görgess le: Safari-webhelyek → „Az app használata közben”, és kapcsold be a Pontos helyet.', 'Ha a Képernyőidő be van kapcsolva: Beállítások → Képernyőidő → Tartalmi és adatvédelmi korlátozások → Helymeghatározás → Engedélyezés.', 'Gyere vissza, és koppints az Újra gombra.'],
    deniedT: 'Ez az oldal le van tiltva', deniedS: ['Koppints a címsor bal oldalán lévő gombra (aA, újabb iPhone-on ⋯) → Webhely-beállítások → Hely → Engedélyezés.', 'Ha nincs ilyen: Beállítások → Appok → Safari → Hely → Kérdezzen.', 'Gyere vissza, és koppints az Újra gombra.'],
    inappT: 'Ezt az oldalt egy másik appon belül nyitottad meg', inappS: ['Koppints a ⋯ vagy a megosztás gombra → „Megnyitás Safariban”.', 'Ott futtasd újra az ellenőrzést.'],
    noFixT: 'A telefon engedi, de nem talál helyet', noFixS: ['Menj ablak közelébe vagy ki a szabadba, és kapcsold be a Wi-Fit (csatlakozni nem kell).', 'Beállítások → Adatvédelem és biztonság → Helymeghatározás → Rendszerszolgáltatások: legyen bekapcsolva a „Hálózat és vezeték nélküli kapcsolat”.', 'Indítsd újra a telefont, ha még mindig nem megy, majd koppints az Újra gombra.'],
    roughT: 'Csak hozzávetőleges helyet kap', roughS: ['Beállítások → Adatvédelem és biztonság → Helymeghatározás → Safari-webhelyek → kapcsold be a Pontos helyet.', 'Menj ki a szabadba; a GPS-nek égbolt kell.'],
    insecureT: 'Nem biztonságos oldal', insecureS: ['Nyisd meg ezt a címet: https://xxnoelw.github.io/waynow/'],
    noneT: 'Ez a böngésző nem tud helyet adni', noneS: ['Nyisd meg a WayNow-t Safariban vagy Chrome-ban.']
  } : {
    title: 'Location check', lead: 'This checks, step by step, whether this phone can share its location with WayNow, and tells you what to change if not. Nothing is sent anywhere.',
    run: 'Start the check', again: 'Check again', back: '← WayNow', open: 'Open the map', copy: 'Copy', copied: 'Copied',
    reportLead: 'If it still does not work, copy this and send it to support:',
    s1: 'Secure (https) page', s2: 'Browser can share location', s3: 'Permission for this site', s4: 'Quick (network) location', s5: 'Exact (GPS) location',
    asking: 'If your phone asks, tap Allow…', yes: 'yes', no: 'no', waiting: 'waiting…',
    perm: { granted: 'allowed', denied: 'blocked', prompt: 'not asked yet', unknown: 'unknown' },
    acc: 'accuracy', sec: 's',
    okT: 'Everything works', okB: 'This phone can find itself. Open the map; the blue dot will be where you are.',
    neverT: 'You tapped Allow, but your iPhone blocks Safari',
    neverS: ['Open Settings → Privacy & Security → Location Services. Make sure it is on.', 'On the same screen scroll down: Safari Websites → "While Using the App", and turn on Precise Location.', 'If Screen Time is on: Settings → Screen Time → Content & Privacy Restrictions → Location Services → Allow Changes.', 'Come back and tap Check again.'],
    deniedT: 'This site is blocked', deniedS: ['Tap the button at the left of the address bar (aA, or ⋯ on newer iPhones) → Website Settings → Location → Allow.', 'If you cannot find it: Settings → Apps → Safari → Location → Ask.', 'Come back and tap Check again.'],
    inappT: 'This page is open inside another app', inappS: ['Tap ⋯ or the share button → "Open in Safari".', 'Run the check again there.'],
    noFixT: 'Location is allowed, but no position arrives', noFixS: ['Go near a window or outside, and turn Wi-Fi on (you do not need to join a network).', 'Settings → Privacy & Security → Location Services → System Services: turn on "Networking & Wireless".', 'Restart the phone if it still fails, then tap Check again.'],
    roughT: 'Only a rough position arrives', roughS: ['Settings → Privacy & Security → Location Services → Safari Websites → turn on Precise Location.', 'Go outside; GPS needs open sky.'],
    insecureT: 'Not a secure page', insecureS: ['Open https://xxnoelw.github.io/waynow/'],
    noneT: 'This browser cannot share location', noneS: ['Open WayNow in Safari or Chrome.']
  };
  if (hu) document.documentElement.lang = 'hu';
  var $ = function (id) { return document.getElementById(id); };
  $('title').textContent = T.title; $('lead').textContent = T.lead; $('run').textContent = T.run;
  $('back').textContent = T.back; $('open').textContent = T.open; $('copy').textContent = T.copy; $('reportLead').textContent = T.reportLead;

  var ua = navigator.userAgent;
  var ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var inApp = /FBAN|FBAV|Instagram|Messenger|Line\/|TikTok|Snapchat|wv\)|GSA\//.test(ua) || (ios && !/Safari\//.test(ua));
  var report = [];

  function row(label) {
    var li = document.createElement('li');
    li.innerHTML = '<b></b><span class="wait"></span>';
    li.firstChild.textContent = label;
    li.lastChild.textContent = T.waiting;
    $('steps').appendChild(li);
    return function (text, good) {
      li.lastChild.textContent = text;
      li.lastChild.className = good === true ? 'ok' : good === false ? 'bad' : 'wait';
      if (text !== T.asking) report.push(label + ': ' + text);
    };
  }

  function permission() {
    if (!navigator.permissions || !navigator.permissions.query) return Promise.resolve('unknown');
    return navigator.permissions.query({ name: 'geolocation' }).then(function (p) { return p.state; }, function () { return 'unknown'; });
  }

  function locate(exact, waitMs) {
    var started = Date.now();
    return new Promise(function (done) {
      var finished = false;
      var finish = function (r) { if (finished) return; finished = true; r.secs = Math.round((Date.now() - started) / 100) / 10; done(r); };
      // Our own deadline, so a request that never answers (an iPhone bug) is reported too.
      setTimeout(function () { finish({ hang: true }); }, waitMs);
      navigator.geolocation.getCurrentPosition(
        function (pos) { finish({ pos: pos }); },
        function (err) { finish({ err: err }); },
        { enableHighAccuracy: exact, maximumAge: exact ? 0 : 600000, timeout: waitMs - 1000 }
      );
    });
  }

  function describe(r) {
    if (r.pos) return T.yes + ' · ' + T.acc + ' ±' + Math.round(r.pos.coords.accuracy) + ' m · ' + r.secs + ' ' + T.sec;
    if (r.hang) return T.no + ' · no answer · ' + r.secs + ' ' + T.sec;
    return T.no + ' · ' + (['', 'PERMISSION_DENIED', 'POSITION_UNAVAILABLE', 'TIMEOUT'][r.err.code] || r.err.code) + ' · ' + r.secs + ' ' + T.sec + (r.err.message ? ' · ' + r.err.message : '');
  }

  function verdict(titleText, steps, good) {
    var v = $('verdict');
    v.hidden = false;
    v.style.borderColor = good ? '#3ecf8e' : '#ff6b6b';
    v.innerHTML = '<h2></h2>';
    v.firstChild.textContent = (good ? '✅ ' : '⚠️ ') + titleText;
    if (typeof steps === 'string') { var p = document.createElement('p'); p.textContent = steps; v.appendChild(p); }
    else {
      var ol = document.createElement('ol');
      steps.forEach(function (s) { var li = document.createElement('li'); li.textContent = s; ol.appendChild(li); });
      v.appendChild(ol);
    }
    report.unshift('Result: ' + titleText);
  }

  function finishReport() {
    report.push('Device: ' + ua);
    report.push('Time: ' + new Date().toISOString());
    $('report').value = report.join('\n');
    $('reportBox').hidden = false;
    $('run').disabled = false;
    $('run').textContent = T.again;
  }

  function run() {
    $('run').disabled = true;
    $('steps').textContent = '';
    $('verdict').hidden = true;
    $('reportBox').hidden = true;
    report = [];
    var r1 = row(T.s1), r2 = row(T.s2);
    r1(window.isSecureContext ? T.yes : T.no, window.isSecureContext);
    if (!window.isSecureContext) { verdict(T.insecureT, T.insecureS, false); return finishReport(); }
    var has = 'geolocation' in navigator;
    r2(has ? T.yes : T.no, has);
    if (!has) { verdict(T.noneT, T.noneS, false); return finishReport(); }
    var r3 = row(T.s3);
    permission().then(function (before) {
      r3(T.perm[before] || before, before === 'granted' ? true : before === 'denied' ? false : undefined);
      var r4 = row(T.s4);
      r4(T.asking);
      return locate(false, 45000).then(function (quick) {
        r4(describe(quick), !!quick.pos);
        return permission().then(function (after) {
          if (after !== before) r3((T.perm[before] || before) + ' → ' + (T.perm[after] || after), after === 'granted');
          if (quick.err && quick.err.code === 1) {
            if (inApp) verdict(T.inappT, T.inappS, false);
            else if (ios && quick.secs >= 1) verdict(T.neverT, T.neverS, false); // answered the question, still refused
            else verdict(ios ? T.deniedT : T.deniedT, ios ? T.deniedS : [T.deniedS[2]], false);
            return finishReport();
          }
          var r5 = row(T.s5);
          return locate(true, 30000).then(function (exact) {
            r5(describe(exact), !!exact.pos);
            var best = exact.pos || quick.pos;
            if (!best) verdict(inApp ? T.inappT : T.noFixT, inApp ? T.inappS : T.noFixS, false);
            else if (best.coords.accuracy > 1500) verdict(T.roughT, T.roughS, false);
            else verdict(T.okT, T.okB, true);
            finishReport();
          });
        });
      });
    });
  }

  $('run').addEventListener('click', run);
  $('copy').addEventListener('click', function () {
    var box = $('report');
    box.select();
    var done = function () { $('copy').textContent = T.copied; setTimeout(function () { $('copy').textContent = T.copy; }, 1600); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(box.value).then(done, function () { document.execCommand('copy'); done(); });
    else { document.execCommand('copy'); done(); }
  });
})();
