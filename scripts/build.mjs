// Stiahne Heureka feed z každého e-shopu a vyrobí z neho malý JSON pre našeptávač.
// Spustenie: node scripts/build.mjs   (bez závislostí, Node 18+)
import { writeFile, readFile, mkdir } from 'node:fs/promises';

const SHOPS = [
  { id: 'sk', feed: 'https://www.stolnytenis.sk/heureka/export/products.xml', currency: 'EUR', locale: 'sk-SK' },
  // HU e-shop nemá zapnutý Heureka feed → používame Google feed
  { id: 'hu', feed: 'https://www.pingpongbolt.hu/google/export/products.xml', format: 'google', currency: 'HUF', locale: 'hu-HU' },
  // CZ e-shop má feedy chránené (whitelist IP + bezpečnostný hash) → URL s hashom je v GitHub Secrets (FEED_CZ)
  { id: 'cz', feed: process.env.FEED_CZ || 'https://www.pingpongobchod.cz/heureka/export/products.xml', currency: 'CZK', locale: 'cs-CZ' },
];

const decode = (s) =>
  s
    .replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&amp;/g, '&')
    .trim();

const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return m ? decode(m[1]) : '';
};
const tagsAll = (xml, name) =>
  [...xml.matchAll(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'g'))].map((m) => decode(m[1]));

// Mapovanie polí pre Heureka a Google feed
const FORMATS = {
  heureka: {
    item: /<SHOPITEM>([\s\S]*?)<\/SHOPITEM>/g,
    id: 'ITEM_ID', group: 'ITEMGROUP_ID', name: ['PRODUCTNAME', 'PRODUCT'], url: 'URL', img: 'IMGURL',
    price: ['PRICE_VAT'], brand: 'MANUFACTURER', codes: ['EAN', 'PRODUCTNO'],
    param: 'PARAM', paramName: 'PARAM_NAME',
    inStock: (it) => tag(it, 'DELIVERY_DATE') === '0',
  },
  google: {
    item: /<item>([\s\S]*?)<\/item>/g,
    id: 'g:id', group: 'g:item_group_id', name: ['title', 'g:title'], url: 'link', img: 'g:image_link',
    price: ['g:sale_price', 'g:price'], brand: 'g:brand', codes: ['g:gtin', 'g:mpn'],
    param: 'g:product_detail', paramName: 'g:attribute_name',
    inStock: (it) => tag(it, 'g:availability') === 'in stock',
  },
};

export function buildProducts(xml, { currency = 'EUR', locale = 'sk-SK', format = 'heureka' } = {}) {
  const F = FORMATS[format];
  const first = (it, names) => { for (const n of names) { const v = tag(it, n); if (v) return v; } return ''; };
  const fmtWhole = new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: 0 });
  const fmtDec = new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmt = { format: (n) => (Number.isInteger(n) || currency !== 'EUR' ? fmtWhole : fmtDec).format(n) };
  const groups = new Map();

  for (const m of xml.matchAll(F.item)) {
    const it = m[1].replace(/<g:shipping>[\s\S]*?<\/g:shipping>/g, '');
    const id = tag(it, F.id);
    const gid = tag(it, F.group) || id;
    let name = first(it, F.name);
    // odrezať parametre variantu ("... Typ držania: Konkána / FL")
    for (const pm of tagsAll(it, F.param)) {
      const pn = tag(pm, F.paramName);
      if (!pn) continue;
      const idx = name.indexOf(' ' + pn + ':');
      if (idx > 0) name = name.slice(0, idx);
    }
    const price = parseFloat(first(it, F.price).replace(',', '.')) || 0;
    const inStock = F.inStock(it);
    const codes = [id, ...F.codes.map((c) => tag(it, c))].filter(Boolean);

    let g = groups.get(gid);
    if (!g) {
      g = {
        n: name.trim(),
        u: tag(it, F.url).replace(/\?.*$/, ''),
        i: tag(it, F.img),
        m: tag(it, F.brand),
        k: [gid],
        min: price, max: price,
        a: inStock,
      };
      groups.set(gid, g);
    }
    for (const c of codes) if (!g.k.includes(c)) g.k.push(c);
    g.min = Math.min(g.min, price);
    g.max = Math.max(g.max, price);
    if (inStock) g.a = true;
  }

  return [...groups.values()].map(({ min, max, ...g }) => ({
    ...g,
    p: fmt.format(min),
    v: max > min ? 1 : 0,
    a: g.a ? 1 : 0,
  }));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Stiahnutie feedu s opakovaním (Shoptet občas v noci krátko neodpovedá)
async function fetchFeed(url, tries = 3) {
  let last;
  for (let i = 1; i <= tries; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': '4tt-search-bot (+https://github.com/andrejftomin-ops/4tt-search)' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (e) {
      last = e;
      if (i < tries) { console.log(`  pokus ${i} zlyhal (${e.message}), skúšam znova o 30 s…`); await sleep(30000); }
    }
  }
  throw last;
}

async function main() {
  await mkdir(new URL('../data/', import.meta.url), { recursive: true });
  let failed = 0;
  for (const shop of SHOPS) {
    try {
      const xml = await fetchFeed(shop.feed);
      const products = buildProducts(xml, shop);
      if (products.length < 50) throw new Error(`podozrivo málo produktov (${products.length})`);
      const out = JSON.stringify({ updated: new Date().toISOString(), products });
      await writeFile(new URL(`../data/${shop.id}.json`, import.meta.url), out);
      console.log(`${shop.id}: ${products.length} produktov, ${(out.length / 1024).toFixed(0)} KB`);
    } catch (e) {
      failed++;
      console.error(`${shop.id}: CHYBA – ${e.message} (ponechávam starý súbor)`);
    }
  }
  if (failed === SHOPS.length) {
    // Chybu (a e-mail) hlásime, len ak sú dáta staršie ako 24 hodín – krátky výpadok nevadí.
    let ageH = Infinity;
    try {
      const old = JSON.parse(await readFile(new URL('../data/sk.json', import.meta.url), 'utf8'));
      ageH = (Date.now() - Date.parse(old.updated)) / 3600000;
    } catch {}
    if (ageH > 24) { console.error(`Dáta sú staré ${ageH.toFixed(0)} h – hlásim chybu.`); process.exit(1); }
    console.log(`Všetky feedy dočasne nedostupné, dáta sú staré ${ageH.toFixed(1)} h – skúsim pri ďalšom behu.`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();
