// Stiahne Heureka feed z každého e-shopu a vyrobí z neho malý JSON pre našeptávač.
// Spustenie: node scripts/build.mjs   (bez závislostí, Node 18+)
import { writeFile, mkdir } from 'node:fs/promises';

const SHOPS = [
  { id: 'sk', feed: 'https://www.stolnytenis.sk/heureka/export/products.xml', currency: 'EUR', locale: 'sk-SK' },
  { id: 'hu', feed: 'https://www.pingpongbolt.hu/heureka/export/products.xml', currency: 'HUF', locale: 'hu-HU' },
  { id: 'cz', feed: 'https://www.pingpongobchod.cz/heureka/export/products.xml', currency: 'CZK', locale: 'cs-CZ' },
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

export function buildProducts(xml, { currency = 'EUR', locale = 'sk-SK' } = {}) {
  const fmtWhole = new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: 0 });
  const fmtDec = new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmt = { format: (n) => (Number.isInteger(n) || currency !== 'EUR' ? fmtWhole : fmtDec).format(n) };
  const groups = new Map();

  for (const m of xml.matchAll(/<SHOPITEM>([\s\S]*?)<\/SHOPITEM>/g)) {
    const it = m[1];
    const id = tag(it, 'ITEM_ID');
    const gid = tag(it, 'ITEMGROUP_ID') || id;
    let name = tag(it, 'PRODUCTNAME') || tag(it, 'PRODUCT');
    // odrezať parametre variantu ("... Typ držania: Konkána / FL")
    for (const pm of tagsAll(it, 'PARAM')) {
      const pn = tag(pm, 'PARAM_NAME');
      if (!pn) continue;
      const idx = name.indexOf(' ' + pn + ':');
      if (idx > 0) name = name.slice(0, idx);
    }
    const price = parseFloat(tag(it, 'PRICE_VAT').replace(',', '.')) || 0;
    const delivery = tag(it, 'DELIVERY_DATE');
    const codes = [id, tag(it, 'EAN'), tag(it, 'PRODUCTNO')].filter(Boolean);

    let g = groups.get(gid);
    if (!g) {
      g = {
        n: name.trim(),
        u: tag(it, 'URL').replace(/\?.*$/, ''),
        i: tag(it, 'IMGURL'),
        m: tag(it, 'MANUFACTURER'),

        k: [gid],
        min: price, max: price,
        a: delivery === '0',
      };
      groups.set(gid, g);
    }
    for (const c of codes) if (!g.k.includes(c)) g.k.push(c);
    g.min = Math.min(g.min, price);
    g.max = Math.max(g.max, price);
    if (delivery === '0') g.a = true;
  }

  return [...groups.values()].map(({ min, max, ...g }) => ({
    ...g,
    p: fmt.format(min),
    v: max > min ? 1 : 0,
    a: g.a ? 1 : 0,
  }));
}

async function main() {
  await mkdir(new URL('../data/', import.meta.url), { recursive: true });
  let failed = 0;
  for (const shop of SHOPS) {
    try {
      const res = await fetch(shop.feed);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const xml = await res.text();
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
  if (failed === SHOPS.length) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
