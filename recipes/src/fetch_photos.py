#!/usr/bin/env python3
"""Find a freely licensed Wikimedia Commons photograph for every recipe,
download it, and write recipes/src/photos.json plus recipes/img/.

Only CC0, CC BY, CC BY-SA, public domain, GFDL and GPL are accepted
(no NC, no ND). Images are resized for the web.
"""
import glob, html, io, json, os, re, sys, time, unicodedata
from urllib.parse import quote

import requests
from PIL import Image, ImageOps

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, '..')
IMG_DIR = os.path.join(ROOT, 'img')
OUT_JSON = os.path.join(HERE, 'photos.json')
CACHE = '/tmp/commons_photo_cache.json'
UA = {'User-Agent': 'RecipeBoxBot/1.0 (https://xxnoelw.github.io/recipes/; educational recipe photos) python-requests'}

# filename fragments that are almost never a photo of the dish
BAN = [
    'ingredient', 'linguist', 'lightning', 'planting guide', 'uncooked', 'panorama',
    'schloss', 'statue', 'monument', 'portrait', 'cemetery', 'concert', 'krispy',
    'pixar', 'disney', 'coat of arms', 'flag of', 'diagram', 'wikidata',
    'map of', 'postage', 'banknote', 'illustration', 'drawing of', 'painting of',
    'engraving', 'watercolor', 'blank being', 'raw dough', 'clara ward',
    'michelle zauner', 'neptune theatre', 'galette des rois',
    'advertisement', 'book cover', 'street view', 'skyline', 'mosque',
    'aiguil', 'massif', 'summit', 'mont blanc du', 'chamonix', 'izmir',
]

OK_LIC = re.compile(
    r'(CC0|CC BY\b|CC BY-SA\b|Public domain|No restrictions|GFDL|GPL|Copyrighted free use|Attribution$)',
    re.I)
BAD_LIC = re.compile(r'(\bNC\b|NonCommercial|Non-Commercial|\bND\b|NoDeriv|Fair use|All rights reserved|Non-free)', re.I)


def norm(s):
    s = unicodedata.normalize('NFD', s or '')
    s = ''.join(c for c in s if not unicodedata.combining(c))
    s = s.replace('ø', 'o').replace('ł', 'l').replace('æ', 'ae').replace('œ', 'oe').replace('ß', 'ss')
    s = s.replace('đ', 'd').replace('ı', 'i')
    return s.lower()


def slugify(name):
    s = norm(name)
    s = s.encode('ascii', 'ignore').decode()
    s = re.sub(r'[^a-z0-9]+', '-', s).strip('-')
    return s[:72] or 'etel'


def parse_recipes():
    out = []
    for tab in ['breakfast', 'lunch', 'dessert']:
        for path in sorted(glob.glob(os.path.join(HERE, f'hu_{tab}*.txt'))):
            for line in open(path, encoding='utf-8'):
                line = line.strip()
                if line.startswith('@'):
                    f = [x.strip() for x in line[1:].split('|')]
                    out.append({'name': f[0], 'wiki': f[6] if len(f) > 6 else '', 'tab': tab})
    return out


def plain(fragment):
    text = re.sub(r'<br\s*/?>', ' ', fragment or '', flags=re.I)
    text = re.sub(r'<[^>]+>', ' ', text)
    text = html.unescape(text)
    text = re.sub(r'\b[\w.+-]+@[\w.-]+\b', '', text)
    text = re.sub(r'\(talk\)', '', text, flags=re.I)
    text = re.sub(r'\s+', ' ', text).strip(' ,;|-')
    if len(text) > 90:
        text = text[:90].rsplit(' ', 1)[0]
    return text or 'ismeretlen szerző'


def author_url(fragment):
    m = re.search(r'href="(?:https?:)?//commons\.wikimedia\.org/wiki/(User:[^"#?]+)"', fragment or '')
    if not m:
        m = re.search(r'href="(?:https?:)?//commons\.wikimedia\.org/w/index\.php\?title=(User:[^"&]+)', fragment or '')
    if m and 'redlink' not in (fragment or '') and 'action=edit' not in m.group(0):
        return 'https://commons.wikimedia.org/wiki/' + m.group(1).replace(' ', '_')
    return ''


def license_ok(name):
    if not name or BAD_LIC.search(name):
        return False
    return bool(OK_LIC.search(name))


def tokens(q):
    stop = {'with', 'and', 'the', 'de', 'la', 'le', 'les', 'al', 'au', 'aux', 'des', 'du', 'of', 'a', 'style', 'food', 'dish', 'from', 'mit', 'und', 'alla', 'con'}
    raw = re.findall(r"[a-z0-9]{3,}", norm(q))
    return [t for t in raw if t not in stop]


def score_file(title, query, width, height, mime, lic):
    if not license_ok(lic):
        return -1
    if mime not in ('image/jpeg', 'image/png', 'image/webp'):
        return -1
    if not width or not height or width < 800 or height < 480:
        return -1
    ratio = width / height
    if ratio > 2.5 or ratio < 0.48:
        return -1
    tn = norm(title)
    if any(b in tn for b in BAN):
        return -1
    if tn.endswith('.gif') or '.svg' in tn or 'ingredients' in tn:
        return -1
    qtoks = tokens(query)
    if not qtoks:
        return -1
    hits = sum(1 for t in qtoks if t in tn)
    need = max(1, (len(qtoks) + 1) // 2)
    # single distinctive token must match; multi-word needs half
    if hits < need:
        return -1
    s = 100 * hits / len(qtoks)
    qn = norm(query)
    if qn and qn in tn:
        s += 35
    if mime == 'image/jpeg':
        s += 6
    if width >= 1200:
        s += 4
    if mime == 'image/png':
        s -= 4
    if len(title) > 100:
        s -= 6
    # prefer a filename that is mostly the dish, not a long event caption
    extra = max(0, len(tn) - len(qn) - 20)
    s -= min(12, extra / 30)
    return s


class Commons:
    def __init__(self):
        self.s = requests.Session()
        self.s.headers.update(UA)
        self.cache = {}
        if os.path.exists(CACHE):
            try:
                self.cache = json.load(open(CACHE, encoding='utf-8'))
            except Exception:
                self.cache = {}

    def save_cache(self):
        json.dump(self.cache, open(CACHE, 'w', encoding='utf-8'))

    def get(self, params):
        for attempt in range(5):
            r = self.s.get('https://commons.wikimedia.org/w/api.php', params=params, timeout=40)
            if r.status_code in (429, 503) or 'maxlag' in r.text[:300].lower() and r.status_code >= 400:
                time.sleep(2 + attempt * 2)
                continue
            r.raise_for_status()
            data = r.json()
            if 'error' in data and data['error'].get('code') == 'maxlag':
                time.sleep(2 + attempt * 2)
                continue
            return data
        r.raise_for_status()
        return r.json()

    def search(self, query):
        key = 's:' + query
        if key in self.cache:
            return self.cache[key]
        params = {
            'action': 'query', 'format': 'json', 'generator': 'search',
            'gsrsearch': 'filetype:bitmap ' + query,
            'gsrnamespace': 6, 'gsrlimit': 12,
            'prop': 'imageinfo',
            'iiprop': 'url|mime|size|mediatype|extmetadata',
            'iiextmetadatafilter': 'LicenseShortName|LicenseUrl|Artist|Restrictions|ObjectName',
            'iiurlwidth': 1600, 'maxlag': 5,
        }
        data = self.get(params)
        pages = (data.get('query') or {}).get('pages') or {}
        rows = []
        for p in pages.values():
            ii = (p.get('imageinfo') or [{}])[0]
            meta = ii.get('extmetadata') or {}
            def g(k):
                return (meta.get(k) or {}).get('value') or ''
            if g('Restrictions'):
                continue
            rows.append({
                'title': p.get('title') or '',
                'mime': ii.get('mime') or '',
                'width': ii.get('width') or 0,
                'height': ii.get('height') or 0,
                'thumb': ii.get('thumburl') or '',
                'license': g('LicenseShortName') or g('UsageTerms'),
                'licenseUrl': g('LicenseUrl'),
                'artist': g('Artist'),
                'object': g('ObjectName'),
            })
        self.cache[key] = rows
        return rows

    def info(self, title):
        key = 'i:' + title
        if key in self.cache:
            return self.cache[key]
        params = {
            'action': 'query', 'format': 'json', 'titles': title,
            'prop': 'imageinfo',
            'iiprop': 'url|mime|size|extmetadata',
            'iiextmetadatafilter': 'LicenseShortName|LicenseUrl|Artist|Restrictions',
            'iiurlwidth': 1600, 'maxlag': 5,
        }
        data = self.get(params)
        page = next(iter((data.get('query') or {}).get('pages', {'-1': {}}).values()))
        if 'missing' in page or page.get('pageid', 0) < 0 and 'imageinfo' not in page:
            self.cache[key] = None
            return None
        ii = (page.get('imageinfo') or [{}])[0]
        meta = ii.get('extmetadata') or {}
        def g(k):
            return (meta.get(k) or {}).get('value') or ''
        row = {
            'title': page.get('title') or title,
            'mime': ii.get('mime') or '',
            'width': ii.get('width') or 0,
            'height': ii.get('height') or 0,
            'thumb': ii.get('thumburl') or '',
            'license': g('LicenseShortName'),
            'licenseUrl': g('LicenseUrl'),
            'artist': g('Artist'),
            'object': '',
        }
        if g('Restrictions'):
            row = None
        self.cache[key] = row
        return row


def load_queries():
    path = os.path.join(HERE, 'photo_queries.json')
    return json.load(open(path, encoding='utf-8'))


def choose(api, recipe, spec, used):
    """Return (row, score, query) or (None, -1, '')."""
    pin = (spec or {}).get('pin')
    if pin:
        row = api.info(pin if pin.startswith('File:') else 'File:' + pin)
        if row and license_ok(row['license']) and row['width'] >= 700:
            # allow a pin even if another recipe uses it only when unique preferred
            return row, 1000, 'pin'
    queries = (spec or {}).get('q') or []
    best = None
    best_s = -1
    best_q = ''
    for q in queries:
        for row in api.search(q):
            sc = score_file(row['title'], q, row['width'], row['height'], row['mime'], row['license'])
            if sc < 0:
                continue
            title = row['title']
            if title in used:
                sc -= 25
            if sc > best_s:
                best, best_s, best_q = row, sc, q
    return best, best_s, best_q


def file_page(title):
    name = title.split(':', 1)[-1].replace(' ', '_')
    return 'https://commons.wikimedia.org/wiki/File:' + quote(name, safe='/:()%')


def download_thumb(session, row):
    url = row.get('thumb')
    if not url:
        name = row['title'].split(':', 1)[-1]
        url = 'https://commons.wikimedia.org/wiki/Special:FilePath/' + quote(name) + '?width=1600'
    r = session.get(url, timeout=60, allow_redirects=True)
    r.raise_for_status()
    if 'image' not in r.headers.get('content-type', '') and not r.content[:3] == b'\xff\xd8\xff' and r.content[:4] != b'\x89PNG' and r.content[:4] != b'RIFF':
        # still try to open
        pass
    im = Image.open(io.BytesIO(r.content))
    im = ImageOps.exif_transpose(im)
    return im.convert('RGB')


def save_pair(im, slug):
    os.makedirs(IMG_DIR, exist_ok=True)
    w, h = im.size
    if w > 1200:
        im = im.resize((1200, max(1, round(h * 1200 / w))), Image.Resampling.LANCZOS)
    jpg = os.path.join(IMG_DIR, slug + '.jpg')
    webp = os.path.join(IMG_DIR, slug + '.webp')
    jpg_bytes = None
    for q in (84, 76, 68, 60, 52, 44):
        buf = io.BytesIO()
        im.save(buf, 'JPEG', quality=q, optimize=True, progressive=True)
        jpg_bytes = buf.getvalue()
        if len(jpg_bytes) <= 250_000:
            break
    open(jpg, 'wb').write(jpg_bytes)
    webp_bytes = None
    for q in (78, 70, 62, 54, 46):
        buf = io.BytesIO()
        im.save(buf, 'WEBP', quality=q, method=6)
        webp_bytes = buf.getvalue()
        if len(webp_bytes) <= 220_000:
            break
    open(webp, 'wb').write(webp_bytes)
    return len(jpg_bytes), len(webp_bytes), im.size


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else 'select'
    recipes = parse_recipes()
    specs = load_queries()
    missing = [r['name'] for r in recipes if r['name'] not in specs]
    extra = [k for k in specs if k not in {r['name'] for r in recipes}]
    if missing or extra:
        print('QUERY MAP MISMATCH')
        for n in missing:
            print(' MISSING', n)
        for n in extra:
            print(' EXTRA', n)
        sys.exit(1)
    api = Commons()
    used = set()
    chosen = []
    try:
        for i, r in enumerate(recipes):
            row, sc, q = choose(api, r, specs[r['name']], used)
            if row:
                used.add(row['title'])
            slug = slugify(r['name'])
            chosen.append({'i': i, 'name': r['name'], 'tab': r['tab'], 'slug': slug, 'score': sc, 'query': q, 'row': row})
            title = row['title'] if row else 'NONE'
            print(f"{i:03d} {sc:6.1f} {title[:90]}")
            if i % 20 == 19:
                api.save_cache()
    finally:
        api.save_cache()
    bad = [c for c in chosen if not c['row'] or c['score'] < 40]
    print('WEAK', len(bad))
    if mode == 'select':
        json.dump([{k: v for k, v in c.items() if k != 'row'} | ({'file': c['row']['title'], 'license': c['row']['license'], 'w': c['row']['width']} if c['row'] else {}) for c in chosen],
                  open('/tmp/photo_selection.json', 'w'), ensure_ascii=False, indent=1)
        return
    if bad and mode != 'download':
        print('refusing to download with weak matches; pass download to force')
        sys.exit(2)
    session = requests.Session()
    session.headers.update(UA)
    manifest = []
    seen_slug = {}
    for c in chosen:
        row = c['row']
        if not row:
            print('SKIP', c['name'])
            continue
        slug = c['slug']
        if slug in seen_slug:
            slug = slug + '-' + str(c['i'])
        seen_slug[slug] = c['name']
        print('GET', slug)
        im = download_thumb(session, row)
        jb, wb, size = save_pair(im, slug)
        author = plain(row['artist'])
        manifest.append({
            'name': c['name'],
            'slug': slug,
            'alt': c['name'],
            'author': author,
            'authorUrl': author_url(row['artist']),
            'license': row['license'],
            'licenseUrl': row['licenseUrl'] or '',
            'source': file_page(row['title']),
            'file': row['title'],
            'jpgBytes': jb,
            'webpBytes': wb,
            'width': size[0],
            'height': size[1],
        })
        print(f"  {size[0]}x{size[1]} jpg {jb//1024}KB webp {wb//1024}KB {author[:40]} {row['license']}")
        time.sleep(0.15)
    json.dump(manifest, open(OUT_JSON, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    over = [m for m in manifest if m['jpgBytes'] > 250_000]
    print('WROTE', len(manifest), 'oversize', len(over))


if __name__ == '__main__':
    main()
