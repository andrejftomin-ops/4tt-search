/*!
 * 4TT našeptávač pre Shoptet
 * Načíta malý JSON s produktmi (generovaný z Heureka feedu) a hľadá priamo v prehliadači.
 * Vloženie: <script src="https://andrejftomin-ops.github.io/4tt-search/widget/search.js" data-feed="https://andrejftomin-ops.github.io/4tt-search/data/sk.json" data-lang="sk" defer></script>
 */
(function () {
  'use strict';

  var script = document.currentScript;
  var CFG = window.TT_SEARCH_CONFIG || {
    feed: script && script.getAttribute('data-feed'),
    lang: (script && script.getAttribute('data-lang')) || 'sk',
  };

  var T = {
    sk: { none: 'Nič sme nenašli pre', similar: 'Podobné produkty', all: 'Zobraziť všetky výsledky', from: 'od' },
    cz: { none: 'Nic jsme nenašli pro', similar: 'Podobné produkty', all: 'Zobrazit všechny výsledky', from: 'od' },
    hu: { none: 'Nincs találat erre:', similar: 'Hasonló termékek', all: 'Összes találat megtekintése', from: '' },
  }[CFG.lang] || {};

  var MAX = 8;
  var products = null;
  var loading = null;

  // ---------- normalizácia textu ----------
  function norm(s) {
    return String(s || '')
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9.+\-]+/g, ' ')
      .trim();
  }
  function tokens(s) {
    return norm(s).split(/\s+/).filter(Boolean);
  }

  // Damerau-Levenshtein so stropom (rýchle odmietnutie)
  function dist(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    var d = [], i, j;
    for (i = 0; i <= a.length; i++) { d[i] = [i]; }
    for (j = 0; j <= b.length; j++) { d[0][j] = j; }
    for (i = 1; i <= a.length; i++) {
      var rowMin = Infinity;
      for (j = 1; j <= b.length; j++) {
        var c = a[i - 1] === b[j - 1] ? 0 : 1;
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
          d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
        }
        if (d[i][j] < rowMin) rowMin = d[i][j];
      }
      if (rowMin > max) return max + 1;
    }
    return d[a.length][b.length];
  }

  // ---------- príprava indexu ----------
  function prepare(list) {
    return list.map(function (p) {
      var nameT = tokens(p.n);
      return {
        p: p,
        name: nameT,
        brand: tokens(p.m),
        codes: (p.k || []).map(norm),
        nameStr: nameT.join(' '),
      };
    });
  }

  // skóre jedného slova dopytu voči zoznamu slov
  function wordScore(q, words) {
    var best = 0;
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      if (w === q) return 10;
      if (w.indexOf(q) === 0) { best = Math.max(best, q.length >= 3 ? 7 : 5); continue; }
      // jednoduché skloňovanie: rakety ~ raketa, lopticky ~ loptička
      if (q.length >= 5 && w.indexOf(q.slice(0, -1)) === 0) { best = Math.max(best, 6); continue; }
      if (q.length >= 4) {
        var allowed = q.length >= 7 ? 2 : 1;
        // preklep v celom slove alebo v začiatku dlhšieho slova
        if (dist(q, w, allowed) <= allowed ||
            (w.length > q.length && dist(q, w.slice(0, q.length), allowed) <= allowed)) {
          best = Math.max(best, 4);
        }
      }
    }
    return best;
  }

  // Ak presné hľadanie (všetky slová) nič nenájde, vráti produkty,
  // ktoré sedia aspoň na časť slov, a označí výsledok ako "podobné".
  function search(query) {
    var res = searchStrict(query, false);
    if (res.length || tokens(query).length < 2) return res;
    res = searchStrict(query, true);
    res.relaxed = true;
    return res;
  }

  function searchStrict(query, relaxed) {
    var qt = tokens(query);
    if (!qt.length) return [];
    var qn = norm(query).replace(/\s+/g, '');
    var out = [];
    for (var i = 0; i < products.length; i++) {
      var x = products[i];
      var total = 0, ok = true, inName = 0;

      // presná zhoda kódu / EAN
      var codeHit = false;
      for (var c = 0; c < x.codes.length; c++) {
        var code = x.codes[c].replace(/\s+/g, '');
        if (code && (code === qn || (qn.length >= 4 && code.indexOf(qn) === 0))) { codeHit = true; break; }
      }
      if (codeHit) { out.push({ x: x, s: 1000 }); continue; }

      var matched = 0;
      for (var t = 0; t < qt.length; t++) {
        var q = qt[t];
        var sn = wordScore(q, x.name);
        var sb = wordScore(q, x.brand);
        var s = Math.max(sn, sb);
        if (!s) {
          if (!relaxed) { ok = false; break; } // každé slovo musí niekde sedieť
          continue;
        }
        matched++;
        if (sn) inName++;
        total += s;
      }
      if (!ok || !matched) continue;
      if (relaxed) total += matched * 20; // viac zhodných slov = vyššie
      if (inName === qt.length) total += 5;
      if (x.nameStr.indexOf(qt.join(' ')) !== -1) total += 8; // fráza v poradí
      if (x.p.a) total += 2; // skladom
      out.push({ x: x, s: total });
    }
    out.sort(function (a, b) { return b.s - a.s || a.x.name.length - b.x.name.length; });
    return out;
  }

  // Oprava preklepov pre stránku výsledkov Shoptetu (tá preklepy nezvláda):
  // slovo, ktoré sedí len "s preklepom", nahradí skutočným slovom z nájdených produktov.
  function correct(query) {
    var res = search(query);
    if (!res.length) return query;
    var qt = tokens(query);
    var orig = query.trim().split(/\s+/);
    var top = res.slice(0, MAX);
    var changed = false;
    var fixed = qt.map(function (t) {
      var keep = false, counts = {};
      top.forEach(function (r) {
        (r.x.p.n + ' ' + (r.x.p.m || '')).split(/\s+/).forEach(function (w) {
          var clean = w.replace(/^[^\w\u00C0-\u024F]+|[^\w\u00C0-\u024F+]+$/g, '');
          var nw = norm(clean);
          if (!nw) return;
          if (nw === t || nw.indexOf(t) === 0 || (t.length >= 5 && nw.indexOf(t.slice(0, -1)) === 0)) { keep = true; return; }
          if (t.length >= 4) {
            var al = t.length >= 7 ? 2 : 1;
            if (dist(t, nw, al) <= al) counts[clean] = (counts[clean] || 0) + 1;
          }
        });
      });
      if (keep) return null;
      var best = null, bc = 0;
      for (var w in counts) if (counts[w] > bc) { bc = counts[w]; best = w; }
      if (best) changed = true;
      return best;
    });
    if (!changed) return query;
    return qt.map(function (t, i) {
      return fixed[i] || (orig.length === qt.length ? orig[i] : t);
    }).join(' ');
  }

  // ---------- UI ----------
  var css =
    '.tts-box{position:absolute;z-index:99999;background:#fff;border:1px solid #ddd;border-radius:6px;box-shadow:0 8px 24px rgba(0,0,0,.15);max-height:70vh;overflow:auto;font-size:14px;text-align:left}' +
    '.tts-it{display:flex;align-items:center;gap:10px;padding:7px 10px;color:#222;text-decoration:none;border-bottom:1px solid #f1f1f1}' +
    '.tts-it:hover,.tts-it.tts-on{background:#f3f7fd}' +
    '.tts-it img{width:44px;height:44px;object-fit:contain;flex:none}' +
    '.tts-n{flex:1;line-height:1.25}.tts-n small{display:block;color:#888;font-size:12px}' +
    '.tts-p{font-weight:700;white-space:nowrap}' +
    '.tts-all{display:block;padding:9px 10px;text-align:center;font-weight:600;color:#0b62c4;text-decoration:none}' +
    '.tts-none{padding:12px 10px;color:#666}';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function load() {
    if (products) return Promise.resolve(products);
    if (!loading) {
      loading = (CFG.data ? Promise.resolve(CFG.data) : fetch(CFG.feed).then(function (r) { return r.json(); }))
        .then(function (d) { products = prepare(d.products || d); return products; });
    }
    return loading;
  }

  function attach(input) {
    if (input.__tts) return;
    input.__tts = true;
    input.setAttribute('autocomplete', 'off');

    var box = document.createElement('div');
    box.className = 'tts-box';
    box.style.display = 'none';
    document.body.appendChild(box);
    var active = -1, timer;

    function position() {
      var r = input.getBoundingClientRect();
      box.style.left = (r.left + window.scrollX) + 'px';
      box.style.top = (r.bottom + window.scrollY + 2) + 'px';
      box.style.width = Math.max(r.width, 380) + 'px';
    }
    function hide() { box.style.display = 'none'; active = -1; }

    function render(q) {
      var res = search(q);
      var html = '';
      if (!res.length) {
        html = '<div class="tts-none">' + esc(T.none) + ' „' + esc(q) + '“</div>';
      } else {
        if (res.relaxed) {
          html += '<div class="tts-none">' + esc(T.none) + ' „' + esc(q) + '“. ' + esc(T.similar) + ':</div>';
        }
        res.slice(0, MAX).forEach(function (r) {
          var p = r.x.p;
          html += '<a class="tts-it" href="' + esc(p.u) + '">' +
            (p.i ? '<img loading="lazy" src="' + esc(p.i) + '" alt="">' : '') +
            '<span class="tts-n">' + esc(p.n) + '<small>' + esc(p.m || '') + '</small></span>' +
            '<span class="tts-p">' + (p.v ? esc(T.from) + ' ' : '') + esc(p.p) + '</span></a>';
        });
        if (input.form) {
          // Shoptet hľadá cez POST formulár → odkaz len odošle pôvodný formulár
          html += '<a class="tts-all" href="#" data-tts-all="1">' + esc(T.all) + ' (' + res.length + ')</a>';
        }
      }
      box.innerHTML = html;
      position();
      box.style.display = 'block';
      active = -1;
    }

    input.addEventListener('focus', load, { once: true });
    input.addEventListener('input', function () {
      clearTimeout(timer);
      var q = input.value.trim();
      if (q.length < 2) return hide();
      timer = setTimeout(function () { load().then(function () { render(q); }); }, 120);
    });
    input.addEventListener('keydown', function (e) {
      var items = box.querySelectorAll('.tts-it');
      if (box.style.display === 'none' || !items.length) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items.forEach(function (el, i) { el.classList.toggle('tts-on', i === active); });
      } else if (e.key === 'Enter' && active >= 0) {
        e.preventDefault();
        location.href = items[active].href;
      } else if (e.key === 'Escape') hide();
    });
    box.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('[data-tts-all]');
      if (!a || !input.form) return;
      e.preventDefault();
      hide();
      if (input.form.requestSubmit) input.form.requestSubmit(); else input.form.submit();
    });
    // pred odoslaním na stránku výsledkov (Enter, lupa, "všetky výsledky") opraviť preklepy
    if (input.form) {
      document.addEventListener('submit', function (e) {
        if (e.target !== input.form || !products) return;
        var v = input.value.trim();
        var c = correct(v);
        if (c !== v) input.value = c;
      }, true);
    }
    document.addEventListener('click', function (e) {
      if (e.target !== input && !box.contains(e.target)) hide();
    });
    window.addEventListener('resize', function () { if (box.style.display !== 'none') position(); });
  }

  function init() {
    if (!document.getElementById('tts-css')) {
      var st = document.createElement('style');
      st.id = 'tts-css';
      st.textContent = css;
      document.head.appendChild(st);
    }
    document.querySelectorAll('input[name="string"]').forEach(function (inp) {
      attach(inp);
      // vypnúť pôvodný Shoptet našeptávač, ak existuje
      var form = inp.form;
      if (form) form.classList.remove('search-whisperer-form');
    });
    var st2 = document.getElementById('tts-hide-native') || document.createElement('style');
    st2.id = 'tts-hide-native';
    st2.textContent = '.search-whisperer{display:none!important}';
    document.head.appendChild(st2);
  }

  window.TTSearch = { search: function (q) { return search(q).map(function (r) { return r.x.p; }); }, correct: function (q) { return correct(q); }, load: load, init: init };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
