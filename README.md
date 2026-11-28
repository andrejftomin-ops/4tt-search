# 4TT našeptávač pre Shoptet

Rýchly našeptávač produktov pre stolnytenis.sk, pingpongbolt.hu a pingpongobchod.cz.

- `scripts/build.mjs` – 4× denne stiahne Heureka feed každého e-shopu a vyrobí `data/sk.json`, `data/hu.json`, `data/cz.json`
- `widget/search.js` – skript, ktorý sa vloží do Shoptetu a zobrazuje výsledky pri písaní
- `.github/workflows/build.yml` – automatické spúšťanie (GitHub Actions)

## Vloženie do Shoptetu
Shoptet admin → Vzhľad a obsah → Editor → HTML kód → **Pred koncom tagu body**:

```html
<!-- stolnytenis.sk -->
<script src="https://andrejftomin-ops.github.io/4tt-search/widget/search.js"
        data-feed="https://andrejftomin-ops.github.io/4tt-search/data/sk.json"
        data-lang="sk" defer></script>
```
Pre HU použiť `data/hu.json` a `data-lang="hu"`, pre CZ `data/cz.json` a `data-lang="cz"`.

## Vypnutie
Stačí z HTML kódu v Shoptete zmazať riadok so `<script>` – vráti sa pôvodné vyhľadávanie.
