// "Recommended" tab (EDUW members): the person types what kind of subscription
// they want and a monthly price range; we return the best fits from a hand-made
// list of well-known services. Prices are approximate US list prices for the
// monthly plan, so the app always says "check the price on the official page".

export const CATALOG_CHECKED = "2026";

type Cat = { id: string; en: string; hu: string; words: string[] };

export const CATEGORIES: Cat[] = [
  { id: "music", en: "Music", hu: "Zene", words: ["music", "zene", "song", "dal", "zenehallgatás", "podcast", "audio", "spotify"] },
  { id: "video", en: "Films & series", hu: "Filmek és sorozatok", words: ["video", "videó", "film", "movie", "series", "sorozat", "tv", "streaming", "stream", "mozi", "netflix"] },
  { id: "storage", en: "Cloud storage", hu: "Felhő tárhely", words: ["cloud", "felhő", "storage", "tárhely", "backup", "mentés", "photos", "fotók", "drive", "tarhely", "felho"] },
  { id: "vpn", en: "VPN & privacy", hu: "VPN és adatvédelem", words: ["vpn", "privacy", "adatvédelem", "anonymous", "névtelen", "proxy"] },
  { id: "passwords", en: "Password manager", hu: "Jelszókezelő", words: ["password", "jelszó", "jelszo", "jelszókezelő", "passkey", "login"] },
  { id: "ai", en: "AI assistant", hu: "MI-asszisztens", words: ["ai", "mi asszisztens", "chatbot", "chat", "assistant", "asszisztens", "gpt", "mesterséges intelligencia", "artificial intelligence"] },
  { id: "office", en: "Office & notes", hu: "Iroda és jegyzetek", words: ["office", "iroda", "notes", "jegyzet", "word", "excel", "documents", "dokumentum", "productivity", "produktivitás", "tanulás", "school", "iskola"] },
  { id: "games", en: "Games", hu: "Játékok", words: ["game", "games", "játék", "jatek", "gaming", "xbox", "playstation", "nintendo", "konzol", "console"] },
  { id: "reading", en: "Books & audiobooks", hu: "Könyvek és hangoskönyvek", words: ["book", "books", "könyv", "konyv", "ebook", "e-book", "audiobook", "hangoskönyv", "reading", "olvasás", "kindle"] },
  { id: "languages", en: "Language learning", hu: "Nyelvtanulás", words: ["language", "nyelv", "nyelvtanulás", "english", "angol", "german", "német", "learn", "tanul", "duolingo"] },
  { id: "design", en: "Design & photos", hu: "Tervezés és fotó", words: ["design", "tervezés", "photo", "fotó", "kép", "image", "edit", "szerkesztés", "canva", "photoshop", "grafika"] },
  { id: "fitness", en: "Fitness", hu: "Edzés", words: ["fitness", "edzés", "sport", "running", "futás", "workout", "gym", "egészség", "health"] },
];

export type Service = {
  id: string;
  name: string;
  plan: string;
  cat: string;
  usd: number; // approx. monthly US list price; 0 = free plan
  url: string;
  score: number; // 1–5: how well it suits most people (our own judgement)
  en: string;
  hu: string;
};

export const CATALOG: Service[] = [
  // Music
  { id: "spotify", name: "Spotify", plan: "Premium Individual", cat: "music", usd: 11.99, url: "https://www.spotify.com/premium/", score: 5, en: "Biggest catalogue, podcasts and audiobooks, works on every device.", hu: "A legnagyobb kínálat, podcastok és hangoskönyvek, minden eszközön működik." },
  { id: "spotify-student", name: "Spotify", plan: "Premium Student", cat: "music", usd: 5.99, url: "https://www.spotify.com/premium/", score: 3, en: "Half price for university students (needs proof).", hu: "Fél áron egyetemistáknak (igazolni kell)." },
  { id: "spotify-free", name: "Spotify", plan: "Free (with ads)", cat: "music", usd: 0, url: "https://www.spotify.com/", score: 3, en: "Free with ads and limited skips.", hu: "Ingyenes, reklámokkal és korlátozott léptetéssel." },
  { id: "apple-music", name: "Apple Music", plan: "Individual", cat: "music", usd: 10.99, url: "https://www.apple.com/apple-music/", score: 4, en: "Lossless audio included; best on iPhone.", hu: "Veszteségmentes hang is benne van; iPhone-on a legjobb." },
  { id: "youtube-music", name: "YouTube Music", plan: "Premium", cat: "music", usd: 10.99, url: "https://www.youtube.com/musicpremium", score: 4, en: "Has remixes and live versions that others lack.", hu: "Olyan remixek és élő felvételek is, amik máshol nincsenek." },
  { id: "tidal", name: "TIDAL", plan: "Individual", cat: "music", usd: 10.99, url: "https://tidal.com/pricing", score: 3, en: "High-quality audio for good headphones.", hu: "Kiváló hangminőség jó fejhallgatóhoz." },

  // Films & series
  { id: "netflix-ads", name: "Netflix", plan: "Standard with ads", cat: "video", usd: 7.99, url: "https://www.netflix.com/signup/planform", score: 4, en: "Cheapest way into Netflix; some ads.", hu: "A legolcsóbb Netflix; néhány reklámmal." },
  { id: "netflix", name: "Netflix", plan: "Standard", cat: "video", usd: 17.99, url: "https://www.netflix.com/signup/planform", score: 4, en: "No ads, Full HD, 2 screens at once.", hu: "Reklám nélkül, Full HD, 2 képernyő egyszerre." },
  { id: "disney", name: "Disney+", plan: "Basic with ads", cat: "video", usd: 11.99, url: "https://www.disneyplus.com/", score: 4, en: "Marvel, Star Wars, Pixar.", hu: "Marvel, Star Wars, Pixar." },
  { id: "max", name: "HBO Max", plan: "Basic with ads", cat: "video", usd: 10.99, url: "https://www.max.com/", score: 4, en: "HBO series and Warner films.", hu: "HBO-sorozatok és Warner-filmek." },
  { id: "prime-video", name: "Prime Video", plan: "Standalone", cat: "video", usd: 8.99, url: "https://www.primevideo.com/", score: 3, en: "Amazon originals; cheaper outside the US.", hu: "Amazon saját gyártású tartalmai; az USA-n kívül olcsóbb." },
  { id: "youtube-premium", name: "YouTube Premium", plan: "Individual", cat: "video", usd: 13.99, url: "https://www.youtube.com/premium", score: 4, en: "No ads on YouTube, background play, includes YouTube Music.", hu: "Reklám nélküli YouTube, háttérlejátszás, a YouTube Music is benne van." },
  { id: "apple-tv", name: "Apple TV+", plan: "Monthly", cat: "video", usd: 12.99, url: "https://tv.apple.com/", score: 3, en: "Fewer shows, but well made.", hu: "Kevesebb műsor, de igényesek." },

  // Cloud storage
  { id: "google-one-100", name: "Google One", plan: "100 GB", cat: "storage", usd: 1.99, url: "https://one.google.com/about/plans", score: 5, en: "Cheap extra space for Gmail, Drive and Google Photos.", hu: "Olcsó extra hely a Gmailhez, Drive-hoz és Google Fotókhoz." },
  { id: "google-one-2tb", name: "Google One", plan: "2 TB", cat: "storage", usd: 9.99, url: "https://one.google.com/about/plans", score: 4, en: "Lots of space, shareable with family.", hu: "Sok hely, a családdal megosztható." },
  { id: "icloud-50", name: "iCloud+", plan: "50 GB", cat: "storage", usd: 0.99, url: "https://support.apple.com/en-us/108047", score: 4, en: "Enough to back up one iPhone.", hu: "Elég egy iPhone mentéséhez." },
  { id: "icloud-200", name: "iCloud+", plan: "200 GB", cat: "storage", usd: 2.99, url: "https://support.apple.com/en-us/108047", score: 5, en: "Best value for iPhone users; shareable with family.", hu: "iPhone-osoknak a legjobb ár-érték; a családdal megosztható." },
  { id: "m365", name: "Microsoft 365", plan: "Personal", cat: "storage", usd: 9.99, url: "https://www.microsoft.com/microsoft-365/buy/compare-all-microsoft-365-products", score: 4, en: "1 TB OneDrive plus Word, Excel and PowerPoint.", hu: "1 TB OneDrive, plusz Word, Excel és PowerPoint." },
  { id: "dropbox", name: "Dropbox", plan: "Plus", cat: "storage", usd: 11.99, url: "https://www.dropbox.com/plans", score: 3, en: "2 TB with very reliable file sync.", hu: "2 TB, nagyon megbízható fájlszinkronnal." },

  // VPN
  { id: "proton-vpn-free", name: "Proton VPN", plan: "Free", cat: "vpn", usd: 0, url: "https://protonvpn.com/pricing", score: 4, en: "Free with no data limit, fewer countries.", hu: "Ingyenes, adatkorlát nélkül, kevesebb országgal." },
  { id: "mullvad", name: "Mullvad VPN", plan: "Monthly", cat: "vpn", usd: 5.5, url: "https://mullvad.net/pricing", score: 5, en: "One flat price (€5), no account email needed.", hu: "Egy fix ár (5 €), e-mail-cím sem kell." },
  { id: "proton-vpn", name: "Proton VPN", plan: "Plus (monthly)", cat: "vpn", usd: 9.99, url: "https://protonvpn.com/pricing", score: 4, en: "Fast, many countries, works with streaming sites.", hu: "Gyors, sok ország, streamingoldalakkal is megy." },
  { id: "nordvpn", name: "NordVPN", plan: "Basic (monthly)", cat: "vpn", usd: 12.99, url: "https://nordvpn.com/pricing/", score: 3, en: "Popular; much cheaper on long plans.", hu: "Népszerű; hosszabb csomagban sokkal olcsóbb." },

  // Passwords
  { id: "bitwarden-free", name: "Bitwarden", plan: "Free", cat: "passwords", usd: 0, url: "https://bitwarden.com/pricing/", score: 5, en: "Free, unlimited passwords on all devices.", hu: "Ingyenes, korlátlan jelszó minden eszközön." },
  { id: "bitwarden", name: "Bitwarden", plan: "Premium ($10/year)", cat: "passwords", usd: 0.83, url: "https://bitwarden.com/pricing/", score: 5, en: "Adds 2FA codes and security reports.", hu: "Kétlépcsős kódok és biztonsági jelentések is." },
  { id: "1password", name: "1Password", plan: "Individual", cat: "passwords", usd: 2.99, url: "https://1password.com/pricing", score: 4, en: "Very easy to use; billed yearly.", hu: "Nagyon könnyen kezelhető; évente számláznak." },
  { id: "proton-pass", name: "Proton Pass", plan: "Free", cat: "passwords", usd: 0, url: "https://proton.me/pass/pricing", score: 4, en: "Free with email aliases to hide your address.", hu: "Ingyenes, e-mail-álnevekkel, hogy elrejtsd a címed." },

  // AI
  { id: "chatgpt-free", name: "ChatGPT", plan: "Free", cat: "ai", usd: 0, url: "https://chatgpt.com/pricing", score: 3, en: "Free with daily limits.", hu: "Ingyenes, napi korlátokkal." },
  { id: "claude-free", name: "Claude", plan: "Free", cat: "ai", usd: 0, url: "https://claude.ai/pricing", score: 3, en: "Free with daily limits; good at writing and long documents.", hu: "Ingyenes, napi korlátokkal; jó íráshoz és hosszú szövegekhez." },
  { id: "claude-pro", name: "Claude", plan: "Pro", cat: "ai", usd: 20, url: "https://claude.ai/pricing", score: 5, en: "Much more use per day; strong at writing and code.", hu: "Sokkal több használat naponta; erős írásban és kódban." },
  { id: "chatgpt-plus", name: "ChatGPT", plan: "Plus", cat: "ai", usd: 20, url: "https://chatgpt.com/pricing", score: 4, en: "Higher limits, image making.", hu: "Magasabb korlátok, képkészítés." },
  { id: "gemini", name: "Google AI Pro", plan: "Monthly", cat: "ai", usd: 19.99, url: "https://one.google.com/about/ai-premium", score: 4, en: "Gemini plus 2 TB Google storage.", hu: "Gemini, plusz 2 TB Google-tárhely." },

  // Office & notes
  { id: "notion-free", name: "Notion", plan: "Free", cat: "office", usd: 0, url: "https://www.notion.com/pricing", score: 4, en: "Notes, to-do lists and wikis; free for one person.", hu: "Jegyzetek, teendők, wikik; egy főnek ingyenes." },
  { id: "notion-plus", name: "Notion", plan: "Plus", cat: "office", usd: 12, url: "https://www.notion.com/pricing", score: 3, en: "For small teams sharing pages.", hu: "Kis csapatoknak, közös oldalakhoz." },
  { id: "m365-office", name: "Microsoft 365", plan: "Personal", cat: "office", usd: 9.99, url: "https://www.microsoft.com/microsoft-365/buy/compare-all-microsoft-365-products", score: 4, en: "Word, Excel, PowerPoint and 1 TB OneDrive.", hu: "Word, Excel, PowerPoint és 1 TB OneDrive." },
  { id: "google-docs", name: "Google Docs & Sheets", plan: "Free", cat: "office", usd: 0, url: "https://workspace.google.com/products/docs/", score: 4, en: "Free documents and spreadsheets in the browser.", hu: "Ingyenes dokumentumok és táblázatok a böngészőben." },

  // Games
  { id: "nintendo-online", name: "Nintendo Switch Online", plan: "Individual", cat: "games", usd: 3.99, url: "https://www.nintendo.com/switch/online/", score: 4, en: "Online play and classic games for Switch.", hu: "Online játék és klasszikus játékok Switchre." },
  { id: "ps-plus", name: "PlayStation Plus", plan: "Essential", cat: "games", usd: 9.99, url: "https://www.playstation.com/ps-plus/", score: 4, en: "Online play plus monthly free games.", hu: "Online játék, plusz havi ingyenes játékok." },
  { id: "pc-game-pass", name: "PC Game Pass", plan: "Monthly", cat: "games", usd: 16.49, url: "https://www.xbox.com/xbox-game-pass", score: 4, en: "Hundreds of PC games, new Xbox games on day one.", hu: "Több száz PC-s játék, az új Xbox-játékok már megjelenéskor." },
  { id: "game-pass-ultimate", name: "Xbox Game Pass", plan: "Ultimate", cat: "games", usd: 29.99, url: "https://www.xbox.com/xbox-game-pass", score: 3, en: "Console, PC and cloud play in one.", hu: "Konzol, PC és felhős játék egyben." },

  // Reading
  { id: "kindle-unlimited", name: "Kindle Unlimited", plan: "Monthly", cat: "reading", usd: 11.99, url: "https://www.amazon.com/kindle-dbs/hz/subscribe/ku", score: 4, en: "Read as many e-books as you like from its library.", hu: "Annyi e-könyvet olvasol a kínálatból, amennyit akarsz." },
  { id: "audible", name: "Audible", plan: "Premium Plus", cat: "reading", usd: 14.95, url: "https://www.audible.com/", score: 4, en: "One audiobook to keep each month, plus a free library.", hu: "Havonta egy megtartható hangoskönyv, plusz ingyenes könyvtár." },
  { id: "storytel", name: "Storytel", plan: "Monthly", cat: "reading", usd: 10.99, url: "https://www.storytel.com/", score: 4, en: "Audiobooks with many Hungarian titles.", hu: "Hangoskönyvek, sok magyar címmel." },

  // Languages
  { id: "duolingo-free", name: "Duolingo", plan: "Free", cat: "languages", usd: 0, url: "https://www.duolingo.com/", score: 4, en: "Short daily lessons, free with ads.", hu: "Rövid napi leckék, ingyen, reklámokkal." },
  { id: "duolingo", name: "Duolingo", plan: "Super (monthly)", cat: "languages", usd: 12.99, url: "https://www.duolingo.com/super", score: 3, en: "No ads, unlimited mistakes; cheaper yearly.", hu: "Reklám nélkül, korlátlan hiba; évesen olcsóbb." },
  { id: "babbel", name: "Babbel", plan: "Monthly", cat: "languages", usd: 17.95, url: "https://www.babbel.com/prices", score: 4, en: "More grammar and real conversations.", hu: "Több nyelvtan és valódi párbeszéd." },

  // Design
  { id: "canva-free", name: "Canva", plan: "Free", cat: "design", usd: 0, url: "https://www.canva.com/pricing/", score: 4, en: "Easy posters, slides and social posts.", hu: "Könnyű plakátok, diák és posztok." },
  { id: "canva-pro", name: "Canva", plan: "Pro", cat: "design", usd: 15, url: "https://www.canva.com/pricing/", score: 4, en: "All templates, background remover, brand kit.", hu: "Minden sablon, háttéreltávolító, márkakészlet." },
  { id: "adobe-photo", name: "Adobe", plan: "Photography plan", cat: "design", usd: 19.99, url: "https://www.adobe.com/creativecloud/plans.html", score: 3, en: "Photoshop and Lightroom for serious photo editing.", hu: "Photoshop és Lightroom komoly fotószerkesztéshez." },

  // Fitness
  { id: "strava", name: "Strava", plan: "Subscription", cat: "fitness", usd: 11.99, url: "https://www.strava.com/subscribe", score: 4, en: "Route planning and training stats for runners and cyclists.", hu: "Útvonaltervezés és edzésstatisztika futóknak, bringásoknak." },
  { id: "nike-training", name: "Nike Training Club", plan: "Free", cat: "fitness", usd: 0, url: "https://www.nike.com/ntc-app", score: 4, en: "Free home workouts with videos.", hu: "Ingyenes otthoni edzések videókkal." },
];

// Rough exchange rates (1 unit = this many US dollars). Only used to compare a
// budget with list prices, never to charge anything.
export const USD_PER: Record<string, number> = { USD: 1, EUR: 1.15, GBP: 1.33, HUF: 0.0029 };

function fold(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]+/g, " ").trim();
}

// "zenét" matches "zene" (Hungarian endings), "stor" matches "storage";
// two-letter words like "ai" or "tv" must match exactly.
function matches(word: string, key: string): boolean {
  if (word === key) return true;
  if (word.length < 3 || key.length < 3) return false;
  return key.startsWith(word) || word.startsWith(key);
}

export type Recommendation = Service & { price: number; currency: string; best: boolean; category: { en: string; hu: string } };

export function recommend(query: string, opts: { min?: number | null; max?: number | null; currency?: string } = {}): {
  categories: string[];
  results: Recommendation[];
} {
  const q = fold(String(query || "")).slice(0, 80);
  const currency = USD_PER[opts.currency || ""] ? (opts.currency as string) : "USD";
  if (q.length < 2) return { categories: [], results: [] };
  const words = q.split(/\s+/).filter((w) => w.length >= 2);
  const cats = new Set<string>();
  for (const c of CATEGORIES) {
    const keys = [c.id, c.en, c.hu, ...c.words].map(fold);
    if (keys.some((k) => (k.includes(" ") ? q.includes(k) : words.some((w) => matches(w, k))))) cats.add(c.id);
  }
  // Typing a service name ("netflix", "bitwarden") shows its whole category,
  // so cheaper alternatives come up too.
  for (const s of CATALOG) if (words.some((w) => w.length >= 3 && fold(s.name).split(" ").some((n) => n.startsWith(w)))) cats.add(s.cat);
  const rate = USD_PER[currency];
  const min = typeof opts.min === "number" && opts.min > 0 ? opts.min * rate : 0;
  const max = typeof opts.max === "number" && opts.max > 0 ? opts.max * rate : Infinity;
  const fits = CATALOG.filter((s) => cats.has(s.cat) && s.usd >= min - 0.005 && s.usd <= max + 0.005);
  // Best fit per category: the highest-rated plan inside the range; cheaper wins a tie.
  const best = new Set<string>();
  for (const c of cats) {
    const pick = fits.filter((s) => s.cat === c).sort((a, b) => b.score - a.score || a.usd - b.usd)[0];
    if (pick) best.add(pick.id);
  }
  const results = fits
    .sort((a, b) => Number(best.has(b.id)) - Number(best.has(a.id)) || b.score - a.score || a.usd - b.usd)
    .slice(0, 12)
    .map((s) => {
      const cat = CATEGORIES.find((c) => c.id === s.cat)!;
      const local = s.usd / rate;
      return {
        ...s,
        price: currency === "HUF" ? Math.round(local / 10) * 10 : Math.round(local * 100) / 100,
        currency,
        best: best.has(s.id),
        category: { en: cat.en, hu: cat.hu },
      };
    });
  return { categories: [...cats], results };
}
