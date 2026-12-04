/* Horgászidő – halfajok
 * Ezt a fájlt szabad kézzel szerkeszteni. Az oldal újratöltés után ezt használja.
 *
 * waters: mely víztípuson számoljuk
 *   "to"      tó / állóvíz
 *   "folyo"   folyó
 *   "patak"   patak
 *   "balaton" nagy tó (Balaton-típus)
 * closed: országos fajlagos tilalmi időszakok, a kezdő és záró nap is beleszámít.
 *   { from: [hó, nap], to: [hó, nap] }
 *   A 2026-os horgászév országos rendje szerint (helyi horgászrend szigorúbb lehet).
 * minCm: országos méretkorlát centiméterben, ha van
 * temp: [hideg határ, optimum eleje, optimum vége, meleg határ] °C vízhő
 * months: hónapok (1–12), amikor a faj jellemzően aktív
 * shoulder: vállszezon, gyengébb aktivitás
 * periods: "hajnal" | "nappal" | "alkony" | "ejjel"
 * style: "predator" | "bottom" | "trout" | "catfish" | "cold"
 * cloud: "overcast" | "either" | "mixed" | "bright"
 * wind.good / ok / bad: km/h határok
 * tip: rövid csalis, módszerbeli javaslat
 *
 * A süllő itt a fogassüllő. A kősüllő tilalma hosszabb: március 2. – június 30.
 */
(function (root) {
  "use strict";

  var calm = { good: 14, ok: 26, bad: 38 };
  var pike = { good: 18, ok: 32, bad: 45 };
  var trout = { good: 8, ok: 18, bad: 28 };
  var cat = { good: 22, ok: 36, bad: 52 };

  root.FISH_SPECIES = [
    {
      id: "ponty",
      name: "Ponty",
      latin: "Cyprinus carpio",
      waters: ["to", "folyo", "balaton"],
      closed: [{ from: [5, 4], to: [5, 29] }],
      minCm: 30,
      temp: [8, 16, 25, 30],
      months: [4, 5, 6, 7, 8, 9, 10],
      shoulder: [3, 11],
      periods: ["hajnal", "nappal", "alkony"],
      style: "bottom",
      cloud: "either",
      wind: calm,
      tip: "Kukorica, bojli vagy csontkukac etetőkosárral. Hideg vízben csak a napsütötte, sekélyebb part ígéretes."
    },
    {
      id: "amur",
      name: "Amur",
      latin: "Ctenopharyngodon idella",
      waters: ["to", "folyo", "balaton"],
      closed: [],
      minCm: null,
      temp: [16, 20, 28, 32],
      months: [5, 6, 7, 8, 9],
      shoulder: [4, 10],
      periods: ["nappal", "hajnal"],
      style: "bottom",
      cloud: "bright",
      wind: calm,
      tip: "Növényi csali: kukorica, nádhajtás, fű. Meleg, napos időben a hínár szélén érdemes."
    },
    {
      id: "sullo",
      name: "Süllő",
      latin: "Sander lucioperca",
      waters: ["to", "folyo", "balaton"],
      closed: [{ from: [3, 2], to: [4, 30] }],
      minCm: 30,
      temp: [4, 12, 21, 26],
      months: [5, 6, 9, 10, 11],
      shoulder: [7, 8, 12, 1],
      periods: ["alkony", "ejjel", "hajnal"],
      style: "predator",
      cloud: "overcast",
      wind: pike,
      tip: "Alkonyatkor és éjjel pergetve: gumihal vagy kis csalihal a töréseknél, padkán."
    },
    {
      id: "csuka",
      name: "Csuka",
      latin: "Esox lucius",
      waters: ["to", "folyo", "balaton"],
      closed: [{ from: [2, 2], to: [3, 31] }],
      minCm: 40,
      temp: [1, 5, 16, 22],
      months: [1, 4, 9, 10, 11, 12],
      shoulder: [5, 6, 8],
      periods: ["hajnal", "alkony", "nappal"],
      style: "predator",
      cloud: "overcast",
      wind: pike,
      tip: "Hajnalban és borult időben wobbler vagy gumihal a nádszegélynél, bedőlt fa mellett."
    },
    {
      id: "harcsa",
      name: "Harcsa",
      latin: "Silurus glanis",
      waters: ["to", "folyo", "balaton"],
      closed: [{ from: [5, 4], to: [6, 15] }],
      minCm: 60,
      temp: [15, 19, 27, 31],
      months: [6, 7, 8, 9],
      shoulder: [5, 10],
      periods: ["ejjel", "alkony"],
      style: "catfish",
      cloud: "either",
      wind: cat,
      tip: "Meleg éjszakán fenéken: kagyló, bojli vagy nagyobb halcsali a gödrökben."
    },
    {
      id: "dever",
      name: "Dévérkeszeg",
      latin: "Abramis brama",
      waters: ["to", "folyo", "balaton"],
      closed: [],
      minCm: null,
      temp: [8, 13, 22, 27],
      months: [4, 5, 6, 7, 8, 9, 10],
      shoulder: [3, 11],
      periods: ["hajnal", "nappal", "alkony"],
      style: "bottom",
      cloud: "either",
      wind: calm,
      tip: "Etetőkosár, csontkukac vagy giliszta. A rajt a meder élén, placc után keresd."
    },
    {
      id: "karasz",
      name: "Kárász",
      latin: "Carassius",
      waters: ["to", "balaton"],
      closed: [],
      minCm: null,
      temp: [10, 15, 26, 31],
      months: [4, 5, 6, 7, 8, 9, 10],
      shoulder: [3, 11],
      periods: ["nappal", "hajnal", "alkony"],
      style: "bottom",
      cloud: "either",
      wind: calm,
      tip: "Kukorica, kenyér vagy csontkukac a sekély, iszapos part közelében. Az ezüstkárász a gyakoribb."
    },
    {
      id: "bodorka",
      name: "Keszeg (bodorka)",
      latin: "Rutilus rutilus",
      waters: ["to", "folyo", "balaton", "patak"],
      closed: [],
      minCm: null,
      temp: [4, 10, 20, 26],
      months: [3, 4, 5, 6, 7, 8, 9, 10, 11],
      shoulder: [1, 2, 12],
      periods: ["hajnal", "nappal", "alkony"],
      style: "bottom",
      cloud: "either",
      wind: calm,
      tip: "Vékony előke, csontkukac vagy kenyérgolyó. Hidegebb vízben is mozog, gyakran az etetésen."
    },
    {
      id: "suger",
      name: "Sügér",
      latin: "Perca fluviatilis",
      waters: ["to", "folyo", "balaton", "patak"],
      closed: [{ from: [3, 2], to: [4, 30] }],
      minCm: 15,
      temp: [4, 9, 18, 24],
      months: [5, 6, 9, 10, 11],
      shoulder: [1, 7, 8, 12],
      periods: ["hajnal", "nappal", "alkony"],
      style: "predator",
      cloud: "overcast",
      wind: pike,
      tip: "Csontkukac vagy kis gumihal kövek, cölöpök és stégek tövében."
    },
    {
      id: "balin",
      name: "Balin",
      latin: "Leuciscus aspius",
      waters: ["to", "folyo", "balaton"],
      closed: [{ from: [3, 2], to: [4, 30] }],
      minCm: 40,
      temp: [6, 12, 21, 26],
      months: [5, 6, 7, 8, 9, 10],
      shoulder: [4, 11],
      periods: ["hajnal", "nappal", "alkony"],
      style: "predator",
      cloud: "overcast",
      wind: pike,
      tip: "Nappal a felszínen vadászik: kis wobbler vagy villantó a töréseknél, befolyók szájánál."
    },
    {
      id: "compo",
      name: "Compó",
      latin: "Tinca tinca",
      waters: ["to", "balaton"],
      closed: [{ from: [5, 4], to: [6, 15] }],
      minCm: 25,
      temp: [14, 17, 24, 28],
      months: [5, 6, 7, 8, 9],
      shoulder: [4, 10],
      periods: ["hajnal", "alkony", "ejjel"],
      style: "bottom",
      cloud: "either",
      wind: calm,
      tip: "Giliszta vagy csontkukac a hínár szélén, hajnalban és alkonyatkor."
    },
    {
      id: "tilapia",
      name: "Tilápia",
      latin: "Oreochromis",
      waters: ["to", "balaton"],
      closed: [],
      minCm: null,
      temp: [18, 22, 30, 34],
      months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
      shoulder: [],
      periods: ["nappal", "hajnal"],
      style: "bottom",
      cloud: "bright",
      wind: calm,
      tip: "Csak termálvízben vagy fűtött tóban reális: kukorica vagy csontkukac a meleg kifolyó közelében."
    },
    {
      id: "sebes-pisztrang",
      name: "Sebes pisztráng",
      latin: "Salmo trutta",
      waters: ["patak"],
      closed: [
        { from: [1, 1], to: [3, 31] },
        { from: [10, 1], to: [12, 31] }
      ],
      minCm: 22,
      temp: [2, 6, 14, 18],
      months: [4, 5, 6, 9],
      shoulder: [7, 8],
      periods: ["hajnal", "nappal", "alkony"],
      style: "trout",
      cloud: "mixed",
      wind: trout,
      tip: "Kis légy, wobbler vagy giliszta a sodrás mögötti pihenőben. Ősztől tavaszig tilalom védi."
    },
    {
      id: "szivarvanyos-pisztrang",
      name: "Szivárványos pisztráng",
      latin: "Oncorhynchus mykiss",
      waters: ["patak"],
      closed: [],
      minCm: null,
      temp: [3, 7, 16, 20],
      months: [3, 4, 5, 6, 9, 10, 11],
      shoulder: [1, 2, 7, 8, 12],
      periods: ["hajnal", "nappal", "alkony"],
      style: "trout",
      cloud: "mixed",
      wind: trout,
      tip: "Gyöngyhal vagy kis wobbler a patak gödreiben. Telepített vízen helyi méretkorlát is lehet."
    },
    {
      id: "marna",
      name: "Márna",
      latin: "Barbus barbus",
      waters: ["folyo"],
      closed: [{ from: [4, 15], to: [5, 29] }],
      minCm: 40,
      temp: [8, 13, 20, 25],
      months: [5, 6, 7, 8, 9],
      shoulder: [4, 10],
      periods: ["hajnal", "nappal", "alkony"],
      style: "bottom",
      cloud: "mixed",
      wind: calm,
      tip: "Sodrásos, kavicsos alj: sajtos giliszta vagy csontkukac a mederfenéken."
    },
    {
      id: "domolyko",
      name: "Domolykó",
      latin: "Squalius cephalus",
      waters: ["folyo", "patak"],
      closed: [{ from: [4, 15], to: [5, 29] }],
      minCm: 25,
      temp: [6, 11, 20, 25],
      months: [4, 5, 6, 7, 8, 9, 10],
      shoulder: [3, 11],
      periods: ["hajnal", "nappal", "alkony"],
      style: "trout",
      cloud: "mixed",
      wind: trout,
      tip: "Felszíni rovar, kis wobbler vagy kenyér a bedőlt fa és a bokor alatti vízen."
    },
    {
      id: "paduc",
      name: "Paduc",
      latin: "Chondrostoma nasus",
      waters: ["folyo"],
      closed: [{ from: [4, 15], to: [5, 29] }],
      minCm: 20,
      temp: [7, 11, 18, 23],
      months: [4, 5, 6, 7, 8, 9],
      shoulder: [3, 10],
      periods: ["nappal", "hajnal"],
      style: "bottom",
      cloud: "mixed",
      wind: calm,
      tip: "Finom szerelék az algás, kavicsos szakaszon, csontkukaccal vagy kenyérrel."
    },
    {
      id: "menyhal",
      name: "Menyhal",
      latin: "Lota lota",
      waters: ["folyo", "to", "balaton"],
      closed: [],
      minCm: 25,
      temp: [0, 2, 9, 14],
      months: [11, 12, 1, 2, 3],
      shoulder: [10, 4],
      periods: ["ejjel", "alkony"],
      style: "cold",
      cloud: "either",
      wind: cat,
      tip: "Éjjel, hideg vízben fenéken: halcsík, giliszta vagy kis hal a gödör szélén."
    },
    {
      id: "busa",
      name: "Busa",
      latin: "Hypophthalmichthys",
      waters: ["to", "folyo", "balaton"],
      closed: [],
      minCm: null,
      temp: [16, 20, 28, 32],
      months: [6, 7, 8, 9],
      shoulder: [5, 10],
      periods: ["nappal", "hajnal"],
      style: "bottom",
      cloud: "bright",
      wind: calm,
      tip: "Meleg víznél a felszín közelében, finom növényi etetéssel. Hidegben alig mozdul."
    },
    {
      id: "torpeharcsa",
      name: "Törpeharcsa",
      latin: "Ameiurus",
      waters: ["to", "balaton"],
      closed: [],
      minCm: null,
      temp: [12, 16, 26, 30],
      months: [5, 6, 7, 8, 9],
      shoulder: [4, 10],
      periods: ["alkony", "ejjel", "nappal"],
      style: "catfish",
      cloud: "either",
      wind: cat,
      tip: "Giliszta vagy máj a fenéken, alkonyattól. Zátonyos, iszapos állóvízben gyakori."
    },
    {
      id: "jasz",
      name: "Jászkeszeg",
      latin: "Leuciscus idus",
      waters: ["folyo", "to", "balaton"],
      closed: [{ from: [4, 15], to: [5, 29] }],
      minCm: 20,
      temp: [6, 11, 20, 25],
      months: [4, 5, 6, 9, 10],
      shoulder: [3, 7, 8, 11],
      periods: ["hajnal", "nappal", "alkony"],
      style: "bottom",
      cloud: "mixed",
      wind: calm,
      tip: "Csontkukac vagy kis gumihal a meder szélén, folyón a visszaforgókban."
    }
  ];
})(typeof window !== "undefined" ? window : globalThis);
