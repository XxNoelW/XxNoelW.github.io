# WayNow

A free map of every road, restaurant and shop, part of EDUW. It shows where you are and which way your phone points, finds places nearby, and gives walking or driving directions with spoken turn-by-turn guidance. English and Hungarian.

**Live:** https://xxnoelw.github.io/waynow/

## What it does

- **Map:** OpenStreetMap data drawn with MapLibre, in a light or dark style. Every restaurant, shop, stop and building on OpenStreetMap is on it.
- **Where you are:** a blue dot with an accuracy circle and a cone for the direction your phone points (compass).
  - Tap the location button once to follow you.
  - Tap it again and the map turns with your phone.
  - On iPhone the compass asks for permission the first time.
- **Nearby:** category buttons (restaurants, fast food, cafés, bars, groceries, fuel, EV charging, parking, pharmacy, hospital, ATM, hotels, stops, toilets) list the places around you, closest first. They come straight from the map data, so no extra service is called.
- **Places:** tap a place on the map, pick a search result, or press and hold anywhere to drop a pin.
  - The card shows the address, opening hours, phone, website and cuisine when OpenStreetMap has them.
  - It also has Walk, Drive and Share buttons.
  - A shared link (`#p=lat,lon&n=name`) opens the same place.
- **Directions:** walking and driving routes with time, distance, arrival time and every step.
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
| Walking and driving routes | [FOSSGIS OSRM](https://routing.openstreetmap.de) (`routed-foot`, `routed-car`) |

No AI model is used. Your location stays on the phone. Only route start and end points, searches and the chosen place are sent to the services above.

## Files

- `index.html`: the page.
- `css/app.css`: styles.
- `js/app.js`: map, location, compass, search, places, routes, navigation.
- `js/nav.js`: distances, route instructions, categories (tested).
- `js/i18n.js`: English and Hungarian text.
- `vendor/`: MapLibre GL JS 5.24.1 (BSD-3-Clause).
- `sw.js`: offline cache for the app files.

Static files only, no build step. Run `npm test` in this folder for the logic tests (Node 20+).
