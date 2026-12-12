# WayNow

A free map of every road, restaurant and shop, part of EDUW. It shows where you are and which way your phone points, finds places nearby, and gives walking, cycling, driving and public transport directions with spoken turn-by-turn guidance. English and Hungarian.

**Live:** https://xxnoelw.github.io/waynow/

## What it does

- **Map:** OpenStreetMap data drawn with MapLibre, in a light or dark style. Every restaurant, shop, stop and building on OpenStreetMap is on it.
- **Where you are:** tap **Use my location**. The browser asks only after that tap. A blue dot, an accuracy circle, and a cone for the direction your phone points (compass).
  - If the precise fix times out, a coarse one is tried once.
  - If location is denied, unavailable, or it times out, the page says which, and how to turn it back on when it was denied.
  - Or type a start address (with suggestions) or tap the map. That point gets a start marker.
  - Tap the round location button to follow you, and again to turn the map with your phone.
  - On iPhone the compass asks for permission the first time.
- **Nearby:** category buttons (restaurants, fast food, cafés, bars, groceries, fuel, EV charging, parking, pharmacy, hospital, ATM, hotels, stops, toilets) list the places around you, closest first. They come straight from the map data, so no extra service is called.
- **Places:** tap a place on the map, pick a search result, or press and hold anywhere to drop a pin.
  - The card shows the address, opening hours, phone, website and cuisine when OpenStreetMap has them.
  - It also has Walk, Bike, Drive, Transit and Share buttons.
  - A shared link (`#p=lat,lon&n=name`) opens the same place.
- **Directions:** walking, cycling, driving and public transport. The four are compared, the fastest is highlighted, and every step is listed. If public transport cannot be reached from the browser, a Google Maps transit link is shown instead.
- **Start (turn-by-turn):**
  - Shows the next turn and the distance to it, and speaks the turns in English or Hungarian.
  - Keeps the screen on.
  - Tilts and turns the map in your direction of travel.
  - Plans a new route when you leave the planned one, and tells you when you have arrived.
- **Settings:** language, km or miles, light or dark map, voice on or off. They are remembered in the browser.
- **EDUW Account (optional):** sign in from the menu with the one EDUW Account used on every EDUW site. EDUW only notes that you used WayNow; your location and routes are never sent to EDUW.
- **Installable:** you can add it to your home screen. The app itself opens offline; map tiles need the internet.

## Free services it uses (no keys)

| What | Service |
|---|---|
| Map tiles and style | [OpenFreeMap](https://openfreemap.org) (OpenMapTiles schema, OpenStreetMap data) |
| Search and addresses | [Photon](https://photon.komoot.io) by Komoot |
| Place details (hours, phone, website) | [Nominatim](https://nominatim.openstreetmap.org), at most one request a second |
| Walking, cycling and driving routes | [FOSSGIS OSRM](https://routing.openstreetmap.de) (`routed-foot`, `routed-bike`, `routed-car`) |
| Public transport | [Transitous](https://transitous.org) MOTIS API (`api.transitous.org`, `/api/v6/plan`). [Sources](https://transitous.org/sources) |

No AI model is used. Your location stays on the phone. Only route start and end points, searches and the chosen place are sent to the services above. Nominatim is called at most once a second, and only when Photon does not answer. Transitous is one request per route.

## Why location detection failed

Checked on 12 December 2026 against the live page in Chrome 157.

It was not an insecure origin (`https://xxnoelw.github.io` is a secure context), not a Permissions-Policy block (GitHub Pages sends no such header, and `document.featurePolicy.allowsFeature('geolocation')` is true), not an iframe, and not the Content-Security-Policy. The Geolocation API is not a network request. With permission already granted, `navigator.geolocation` returned a fix and a driving route was drawn.

The page called `navigator.geolocation.getCurrentPosition` from `autoLocate()` as soon as it opened, with no user gesture (`navigator.userActivation.isActive` was false). The options left `timeout` unset, so it defaults to forever, and asked for a coarse cached fix.

- When the browser will not show a permission prompt without a gesture (Chrome's headless and quiet-block paths, and some in-app webviews), that call fails immediately with `PERMISSION_DENIED` ("User denied Geolocation") even though `permissions.query()` is still `"prompt"`. The page treated every code 1 as "you turned location off" and stopped.
- When the prompt does appear, the missing timeout means a fix that never arrives produces no error. The "Finding your location…" toast disappears and routing gives up.
- A later tap started a second `getCurrentPosition` while the first one cannot be cancelled. The first result was ignored because an internal run id had moved on. Overlapping requests are what make some phones refuse.

The map now asks only from **Use my location** (or immediately when permission is already granted), times out, falls back to a low-accuracy fix, and explains denied, unavailable and timeout separately.

## Files

- `index.html`: the page.
- `css/app.css`: styles.
- `js/app.js`: map, location, compass, search, places, routes, navigation.
- `js/nav.js`: distances, route instructions, categories (tested).
- `js/i18n.js`: English and Hungarian text.
- `vendor/`: MapLibre GL JS 5.24.1 (BSD-3-Clause).
- `sw.js`: offline cache for the app files.

Static files only, no build step. Run `npm test` in this folder for the logic tests (Node 20+).
