// The price tracker page. Data comes from prices.json, written each day by collector.py.
const { html, render, Component } = htmPreact;

const STORES = ['Lancome.com', 'Sephora', 'Ulta Beauty', "Macy's", 'Nordstrom'];
const money = (v) => '$' + (v % 1 ? v.toFixed(2) : v);
const dayOf = (d) => { const [y, m, n] = d.split('-').map(Number); return new Date(y, m - 1, n); };
const fmt = (d) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
// One size of one product, with prices lined up by day
function build(id, name, type, z) {
  const keys = Object.keys(z.st).map(Number);
  const all = keys.flatMap((k) => z.st[k].h.map((x) => x[0])).sort();
  const first = dayOf(all[0]), at = (d) => Math.round((dayOf(d) - first) / 864e5), n = at(all[all.length - 1]) + 1;
  const hist = STORES.map((_, k) => {
    const row = Array(n).fill(null);
    if (z.st[k]) { z.st[k].h.forEach(([d, p]) => { row[at(d)] = p; }); for (let i = 1; i < n; i++) if (row[i] === null) row[i] = row[i - 1]; }
    return row;
  });
  const low = Array.from({ length: n }, (_, i) => Math.min(...keys.map((k) => hist[k][i]).filter((p) => p !== null)));
  const best = low[n - 1], where = keys.filter((k) => hist[k][n - 1] === best), yearLow = Math.min(...low), off = z.reg - best;
  const store = STORES[where[0]], names = where.length > 2 ? where.length + ' stores' : where.map((k) => STORES[k]).join(' and ');
  const pct = Math.round(off / z.reg * 100), sale = off >= 0.5;
  return {
    id, name, type, oz: z.oz, reg: z.reg, st: z.st, keys, hist, low, n, first, best, yearLow, off, store,
    bestText: money(best), lowText: money(yearLow), usualText: money(z.reg), days: n, at: 'at ' + names,
    verdict: sale ? 'On sale, ' + pct + '% off' : 'Regular price',
    vColor: sale ? '#00596a' : '#2a1020',
    reason: (sale ? 'You save ' + money(+off.toFixed(2)) + ' off the regular ' + money(z.reg) + '.' : 'No store we checked has it on sale.') +
      (n < 30 ? ' With ' + (n === 1 ? 'one day' : n + ' days') + ' of prices so far, it is too soon to say whether to wait.' : best <= yearLow ? ' That is the lowest price we have seen.' : ' It has been as low as ' + money(yearLow) + '.')
  };
}
// Names shown on the site, in display order. A product appears once prices.json has a price for it.
const NAMES = [
  ['genifique', 'Génifique Ultimate Recovery Serum', 'Serum'], ['triple', 'Rénergie H.C.F. Triple Serum', 'Serum'],
  ['lift', 'Rénergie Lift Multi-Action Day Cream SPF 15', 'Moisturizer'], ['absolue', 'Absolue Longevity Soft Cream', 'Moisturizer'],
  ['hydra', 'Hydra Zen Gel Cream', 'Moisturizer'], ['bifacil', 'Bi-Facil Eye Makeup Remover', 'Cleanser'],
  ['radiance', 'Crème Radiance Cream-to-Foam Cleanser', 'Cleanser'], ['tonique', 'Tonique Confort Hydrating Toner', 'Toner']
];
let PRODUCTS = [], newest = null;

// Turn the collector's prices.json into what the page shows
function load(json) {
  PRODUCTS = NAMES.map(([id, name, type]) => {
    const p = json.products.find((x) => x.id === id);
    const sizes = (p ? p.sizes : []).map((z) => {
      const st = {};
      z.stores.filter((x) => !x.stale).forEach((x) => {
        st[STORES.indexOf(x.store)] = { ship: x.shipping, over: x.free_shipping_over, reg: x.regular, h: z.history[x.store] };
      });
      return Object.keys(st).length ? build(id, name, type, { oz: z.size_oz, reg: z.regular, st }) : null;
    }).filter(Boolean);
    // Lead with the size most stores carry, and the larger one when tied
    const main = sizes.reduce((b, z, i) => z.keys.length >= sizes[b].keys.length ? i : b, 0);
    return { id, name, type, img: 'img/' + id + '.webp', sizes, main };
  }).filter((p) => p.sizes.length);
  newest = new Date(Math.max(...PRODUCTS.flatMap((p) => p.sizes).map((z) => new Date(z.first.getFullYear(), z.first.getMonth(), z.first.getDate() + z.n - 1))));
}
const otherStore = (z) => String(z.keys.find((k) => STORES[k] !== z.store) ?? z.keys[0]);
const saved = () => { try { return JSON.parse(localStorage.getItem('watching')) || []; } catch (e) { return []; } };
const keep = (list) => { try { localStorage.setItem('watching', JSON.stringify(list)); } catch (e) { /* private browsing */ } };

class App extends Component {
  state = { view: 'home', id: PRODUCTS[0].id, size: PRODUCTS[0].main, q: '', type: 'All', sort: 'save', pos: 9999, cmp: '0', target: '', msg: '', alerts: saved() };
  top() { try { window.scrollTo(0, 0); } catch (e) {} }
  showProduct(id, size) {
    const p = PRODUCTS.find((x) => x.id === id);
    this.pickSize(id, size ?? p.main, () => this.top());
  }
  pickSize(id, size, then) {
    const z = PRODUCTS.find((x) => x.id === id).sizes[size];
    this.setState({ view: 'product', id, size, target: String(Math.round(z.reg * 0.7)), pos: 9999, cmp: otherStore(z), msg: '' }, then);
  }
  watch(list, more) { keep(list); this.setState({ alerts: list, ...more }); }
  save(e) {
    e.preventDefault();
    const s = this.state, t = parseFloat(s.target);
    if (!(t > 0)) return this.setState({ msg: 'Enter a price above $0.' });
    const oz = PRODUCTS.find((p) => p.id === s.id).sizes[s.size].oz;
    this.watch(s.alerts.filter((a) => a.id !== s.id || a.oz !== oz).concat({ key: Date.now(), id: s.id, oz, target: String(t) }), { msg: 'Saved. See it under Watching.' });
  }
  renderVals() {
    const s = this.state, set = (k) => (e) => this.setState({ [k]: e.target.value });
    const plain = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const pill = (on) => ({ on, bg: on ? '#2a1020' : '#ffffff', fg: on ? '#ffffff' : '#2a1020' });
    const cards = PRODUCTS.filter((p) => (s.type === 'All' || p.type === s.type) && plain('Lancome ' + p.name + ' ' + p.type).includes(plain(s.q.trim())))
      .map((p) => ({ ...p.sizes[p.main], img: p.img, at: p.sizes[p.main].oz + ' oz, ' + p.sizes[p.main].at, go: () => this.showProduct(p.id) }))
      .sort((a, b) => s.sort === 'save' ? b.off - a.off : s.sort === 'low' ? a.best - b.best : a.name.localeCompare(b.name));
    const prod = PRODUCTS.find((p) => p.id === s.id), size = Math.min(s.size, prod.sizes.length - 1), cur = { ...prod.sizes[size], img: prod.img }, ci = +s.cmp, n = cur.n;
    const stores = cur.keys.map((k) => {
      const x = cur.st[k], price = cur.hist[k][n - 1];
      return { k, name: STORES[k], price: money(price), v: price, note: price < x.reg ? 'was ' + money(x.reg) : money(+(price / cur.oz).toFixed(2)) + '/oz',
        ship: x.ship === 0 ? 'Free shipping' : x.ship > 0 ? money(x.ship) + ' shipping' : x.over ? 'Free shipping over $' + x.over : 'Shipping not listed',
        url: 'https://www.google.com/search?udm=28&q=' + encodeURIComponent('Lancôme ' + cur.name + ' ' + cur.oz + ' oz ' + STORES[k]) };
    }).sort((a, b) => a.v - b.v || (a.ship === 'Free shipping' ? 0 : 1) - (b.ship === 'Free shipping' ? 0 : 1))
      .map((x) => { const top = x.v === cur.best && cur.off >= 0.5; return { ...x, cta: top ? 'Best price' : 'View', bg: top ? '#a30f55' : '#ffffff', fg: top ? '#ffffff' : '#a30f55' }; });
    const gone = STORES.filter((_, k) => !cur.st[k]);
    // The time axis shows at least two weeks, so a new chart has room to fill in
    const days = Math.max(n - 1, 13), cmp = cur.hist[ci], lo = Math.min(cur.yearLow, cur.reg) * 0.9, hi = Math.max(cur.reg, ...cur.low) * 1.05;
    const Y = (v) => 100 - (v - lo) / (hi - lo) * 100, X = (i) => i / days * 100;
    const line = (a) => a.map((v, i) => v === null ? '' : i && a[i - 1] !== null ? 'H' + X(i).toFixed(2) + 'V' + Y(v).toFixed(2) : 'M' + X(i).toFixed(2) + ' ' + Y(v).toFixed(2)).join('') || 'M0 0';
    const pos = Math.min(s.pos, n - 1), ticks = [0, 1, 2, 3].map((k) => lo + (hi - lo) * (k + 0.5) / 4);
    const on = (i) => new Date(cur.first.getFullYear(), cur.first.getMonth(), cur.first.getDate() + i);
    const dot = (v, color, round) => ({ left: X(n - 1) + '%', top: Y(v) + '%', color, round });
    return {
      ...s, cur, cards, stores, noCards: !cards.length, isHome: s.view === 'home', isProduct: s.view === 'product', isAlerts: s.view === 'alerts',
      goHome: () => this.setState({ view: 'home' }, () => this.top()), goAlerts: () => this.setState({ view: 'alerts' }, () => this.top()),
      types: ['All', 'Serum', 'Moisturizer', 'Cleanser', 'Toner'].map((label) => ({ label, ...pill(s.type === label), pick: () => this.setState({ type: label }) })),
      checked: fmt(newest), missing: gone.length ? 'No price found for ' + gone.join(', ') + '. ' : '',
      sizes: prod.sizes.map((z, i) => ({ label: z.oz + ' oz', ...pill(i === size), pick: () => this.pickSize(prod.id, i) })),
      setQ: set('q'), setSort: set('sort'), setCmp: set('cmp'), setTarget: set('target'),
      setPos: (e) => this.setState({ pos: +e.target.value }), save: (e) => this.save(e),
      presets: [0.2, 0.3].map((f) => { const v = +(cur.reg * (1 - f)).toFixed(2); return { label: f * 100 + '% off, ' + money(v), pick: () => this.setState({ target: String(v) }) }; }),
      chart: {
        lowD: line(cur.low), cmpD: line(cmp), areaD: n > 1 ? line(cur.low) + 'V100H0Z' : 'M0 0', regD: 'M0 ' + Y(cur.reg) + 'H100', gridD: ticks.map((t) => 'M0 ' + Y(t) + 'H100').join(''),
        ys: ticks.map((t) => ({ text: '$' + Math.round(t), top: Y(t) + '%' })), xs: [0, 1, 2, 3].map((k) => fmt(on(Math.round(k * days / 3)))),
        many: n > 1, span: X(n - 1) + '%', max: n - 1, pos, left: X(pos) + '%', date: fmt(on(pos)), lowNow: money(cur.low[pos]),
        cmpNow: cmp[pos] === null ? '(no price)' : money(cmp[pos]), cmpName: STORES[ci],
        dots: [dot(cur.low[n - 1], '#006c80', '50%')].concat(cmp[n - 1] === null ? [] : [dot(cmp[n - 1], '#c2126b', '2px')]),
        help: n > 1 ? 'Tap or drag across the chart to see any day.' : 'Tracking started ' + fmt(cur.first) + '. The lines fill in as prices are checked each day.',
        alt: 'Lowest price ' + cur.bestText + ' and regular price ' + cur.usualText + ', ' + n + ' day' + (n > 1 ? 's' : '') + ' tracked.'
      },
      alertCount: s.alerts.length, noAlerts: !s.alerts.length,
      alerts: s.alerts.map((a) => {
        const p = PRODUCTS.find((x) => x.id === a.id), i = p ? p.sizes.findIndex((z) => z.oz === a.oz) : -1, z = i < 0 ? null : p.sizes[i];
        return { ...a, name: (p ? p.name : (NAMES.find((x) => x[0] === a.id) || [])[1]) + ', ' + a.oz + ' oz', now: z ? z.bestText + ' ' + z.at : 'no price today',
          hit: z && z.best <= +a.target ? 'Price reached' : '', go: () => z && this.showProduct(a.id, i), remove: () => this.watch(s.alerts.filter((x) => x.key !== a.key)) };
      })
    };
  }
  render() { return page(this.renderVals()); }
}

// The page itself. Every name used here comes from renderVals() in App.
function page({ alertCount, alerts, cards, chart, checked, cmp, cur, goAlerts, goHome, isAlerts, isHome, isProduct, missing, msg, noAlerts, noCards, presets, q, save, setCmp, setPos, setQ, setSort, setTarget, sizes, sort, stores, target, types }) {
  return html`<div style="min-height: 100vh; background: #ffffff; color: #2a1020; font-family: 'Instrument Sans', system-ui, sans-serif; font-size: 16px; line-height: 1.5; display: flex; flex-direction: column">

<header style="background: #2a1020; color: #ffffff; padding: 12px max(5vw, 16px); display: flex; align-items: center; justify-content: space-between; gap: 16px">
<button onClick=${goHome} style="background: none; border: 0; padding: 0; min-height: 44px; color: #ffffff; font-family: Jost, sans-serif; font-weight: 500; font-size: 26px">Dropper</button>
<button onClick=${goAlerts} style="background: none; border: 1px solid #b796a7; border-radius: 22px; min-height: 44px; padding: 0 18px; color: #ffffff">Watching (${alertCount})</button>
</header>

${isHome && html`
<main style="flex: 1">
<section style="background: #fbd9e6; padding: 36px max(5vw, 16px) 28px">
<div style="max-width: 1160px; margin: 0 auto; display: flex; flex-direction: column; gap: 20px">
<h1 style="margin: 0; font-family: Jost, sans-serif; font-weight: 500; font-size: clamp(32px, 5vw, 50px); line-height: 1.08; max-width: 18ch">Is that Lancôme price a good one?</h1>
<p style="margin: 0; max-width: 56ch; font-size: 17px">Compare five stores, follow the price over time, and watch for the price you want.</p>
<div style="display: flex; flex-wrap: wrap; gap: 12px">
<div style="flex: 1 1 260px">
<label for="search" style="display: block; font-size: 14px; margin-bottom: 4px">Search products</label>
<input id="search" type="search" value=${q} onInput=${setQ} placeholder="Try Rénergie" style="width: 100%; height: 48px; border: 1px solid #7d5a6b; border-radius: 6px; background: #ffffff; padding: 0 14px" />
</div>
<div style="flex: 0 1 220px">
<label for="sort" style="display: block; font-size: 14px; margin-bottom: 4px">Sort by</label>
<select id="sort" value=${sort} onChange=${setSort} style="width: 100%; height: 48px; border: 1px solid #7d5a6b; border-radius: 6px; background: #ffffff; padding: 0 10px">
<option value="save">Biggest drop</option>
<option value="low">Lowest price</option>
<option value="name">Name</option>
</select>
</div>
</div>
</div>
</section>

<section style="padding: 24px max(5vw, 16px) 56px">
<div style="max-width: 1160px; margin: 0 auto">
<div style="display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px">
${types.map((t) => html`
<button onClick=${t.pick} aria-pressed=${t.on} style="min-height: 44px; border-radius: 22px; padding: 0 18px; border: 1px solid #2a1020; background: ${t.bg}; color: ${t.fg}">${t.label}</button>
`)}
</div>
<p style="margin: 0 0 24px; font-size: 14px; color: #6a4a5a">Real prices from Google Shopping, checked ${checked}. Confirm at the store before buying. Pictures are generic, not the real packaging.</p>
<div class="grid" style="display: grid; grid-template-columns: repeat(auto-fill, minmax(min(250px, 44%), 1fr)); gap: 36px 24px">
${cards.map((p) => html`
<button class="card" onClick=${p.go} style="background: none; border: 0; padding: 0; text-align: left; display: flex; flex-direction: column; gap: 10px">
<span class="pic" style="background: #fdebf2; border-radius: 6px; display: flex; justify-content: center; padding: 10px 0 4px; width: 100%">
<img src=${p.img} alt="" width="640" height="800" style="display: block; width: 100%; max-width: 220px; height: auto; aspect-ratio: 4 / 5" />
</span>
<span style="font-weight: 500; line-height: 1.3">${p.name}</span>
<span style="display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px"><span style="font-family: Jost, sans-serif; font-weight: 500; font-size: 26px; line-height: 1.1">${p.bestText}</span><span style="font-size: 14px; color: #6a4a5a">${p.at}</span></span>
<span style="font-size: 14px; font-weight: 600; color: ${p.vColor}">${p.verdict}</span>
</button>
`)}
</div>
${noCards && html`
<p style="margin: 0; font-size: 18px">No products match that. Try a shorter word or choose All.</p>
`}
</div>
</section>
</main>
`}

${isProduct && html`
<main style="flex: 1">
<section style="background: #fbd9e6; padding: 12px max(5vw, 16px) 32px">
<div style="max-width: 1160px; margin: 0 auto">
<button onClick=${goHome} style="background: none; border: 0; padding: 0; min-height: 44px; text-decoration: underline; text-underline-offset: 3px">All products</button>
<div style="display: flex; flex-wrap: wrap; align-items: center; gap: 20px 48px">
<img src=${cur.img} alt="" width="640" height="800" style="display: block; flex: 0 1 280px; width: 280px; height: auto; aspect-ratio: 4 / 5" />
<div style="flex: 1 1 300px">
<p style="margin: 0; font-size: 15px">Lancôme</p>
<h1 style="margin: 2px 0 14px; font-family: Jost, sans-serif; font-weight: 500; font-size: clamp(28px, 4vw, 42px); line-height: 1.1">${cur.name}</h1>
<div role="group" aria-label="Size" style="display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 18px">
${sizes.map((z) => html`
<button onClick=${z.pick} aria-pressed=${z.on} style="min-height: 44px; border-radius: 22px; padding: 0 16px; border: 1px solid #2a1020; background: ${z.bg}; color: ${z.fg}">${z.label}</button>
`)}
</div>
<p style="margin: 0; display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px"><span style="font-family: Jost, sans-serif; font-weight: 500; font-size: 52px; line-height: 1">${cur.bestText}</span><span>${cur.at}</span></p>
<p style="margin: 14px 0 0; font-size: 18px; max-width: 48ch"><strong style="font-weight: 600; color: ${cur.vColor}">${cur.verdict}.</strong> ${cur.reason}</p>
<a href="#alert" style="display: inline-flex; align-items: center; min-height: 48px; margin-top: 18px; padding: 0 24px; border-radius: 6px; background: #a30f55; color: #ffffff; font-weight: 600; text-decoration: none">Watch this price</a>
</div>
</div>
</div>
</section>

<div style="padding: 36px max(5vw, 16px) 48px">
<div style="max-width: 1160px; margin: 0 auto; display: flex; flex-wrap: wrap; gap: 48px 56px">

<section style="flex: 1 1 400px">
<h2 style="margin: 0 0 8px; font-family: Jost, sans-serif; font-weight: 500; font-size: 28px; line-height: 1.15">Prices on ${checked}</h2>
${stores.map((s) => html`
<div style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; padding: 14px 0; border-bottom: 1px solid #e3cfd8">
<div style="flex: 1 1 110px"><div style="font-weight: 600">${s.name}</div><div style="font-size: 14px; color: #6a4a5a">${s.ship}</div></div>
<div style="flex: 0 0 96px; text-align: right"><div style="font-family: Jost, sans-serif; font-weight: 500; font-size: 24px; line-height: 1.15">${s.price}</div><div style="font-size: 14px; color: #6a4a5a">${s.note}</div></div>
<a class="rowbtn" href=${s.url} style="flex: 0 0 96px; display: flex; align-items: center; justify-content: center; min-height: 44px; border: 1px solid #a30f55; border-radius: 6px; text-decoration: none; background: ${s.bg}; color: ${s.fg}">${s.cta}</a>
</div>
`)}
<p style="margin: 12px 0 0; font-size: 14px; color: #6a4a5a">${missing}Links search Google Shopping for that store. Promo codes and member prices are not included.</p>
</section>

<section style="flex: 1 1 480px">
<div style="display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px">
<h2 style="margin: 0; font-family: Jost, sans-serif; font-weight: 500; font-size: 28px; line-height: 1.15">Price history</h2>
</div>
<div style="margin: 14px 0 16px">
<label for="cmp" style="font-size: 14px">Compare the lowest price with</label>
<select id="cmp" value=${cmp} onChange=${setCmp} style="display: block; margin-top: 4px; width: 100%; max-width: 260px; height: 44px; border: 1px solid #7d5a6b; border-radius: 6px; background: #ffffff; padding: 0 10px">
<option value="0">Lancome.com</option><option value="1">Sephora</option><option value="2">Ulta Beauty</option><option value="3">Macy's</option><option value="4">Nordstrom</option>
</select>
</div>
<div style="display: flex; flex-wrap: wrap; gap: 4px 24px; margin-bottom: 12px; font-size: 15px" aria-live="polite">
<span style="font-weight: 600">${chart.date}</span>
<span style="display: inline-flex; align-items: center; gap: 8px"><svg width="26" height="6" aria-hidden="true"><path d="M0 3h26" stroke="#006c80" stroke-width="4"></path></svg>Lowest ${chart.lowNow}</span>
<span style="display: inline-flex; align-items: center; gap: 8px"><svg width="26" height="6" aria-hidden="true"><path d="M0 3h26" stroke="#c2126b" stroke-width="3" stroke-dasharray="6 4"></path></svg>${chart.cmpName} ${chart.cmpNow}</span>
<span style="display: inline-flex; align-items: center; gap: 8px"><svg width="26" height="6" aria-hidden="true"><path d="M0 3h26" stroke="#7d5a6b" stroke-width="1.5"></path></svg>Regular ${cur.usualText}</span>
</div>
<div style="display: flex; gap: 8px">
<div style="flex: 0 0 40px; height: 250px; position: relative; font-size: 13px; color: #6a4a5a">
${chart.ys.map((y) => html`<span style="position: absolute; right: 0; top: ${y.top}; transform: translateY(-50%)">${y.text}</span>`)}
</div>
<div style="flex: 1">
<div style="position: relative; height: 250px">
<svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label=${chart.alt} style="position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible">
<path d=${chart.gridD} stroke="#eadbe2" stroke-width="1" vector-effect="non-scaling-stroke" fill="none"></path>
<path d=${chart.regD} stroke="#7d5a6b" stroke-width="1.5" vector-effect="non-scaling-stroke" fill="none"></path>
<path d=${chart.areaD} fill="#d9eff3"></path>
<path d=${chart.cmpD} stroke="#c2126b" stroke-width="2.5" stroke-dasharray="6 4" vector-effect="non-scaling-stroke" fill="none"></path>
<path d=${chart.lowD} stroke="#006c80" stroke-width="3.5" vector-effect="non-scaling-stroke" fill="none"></path>
</svg>
${chart.many && html`
<input class="scrub" type="range" min="0" max=${chart.max} value=${chart.pos} onInput=${setPos} aria-label="Day shown on the price chart" style="position: absolute; top: 0; left: 0; width: ${chart.span}; height: 100%; margin: 0; z-index: 2" />
<div class="cursor" style="position: absolute; top: 0; bottom: 0; left: ${chart.left}; width: 2px; margin-left: -1px; background: #2a1020"></div>
`}
${chart.dots.map((d) => html`<span style="position: absolute; left: ${d.left}; top: ${d.top}; width: 14px; height: 14px; margin: -7px 0 0 -7px; border-radius: ${d.round}; border: 2px solid #ffffff; background: ${d.color}"></span>`)}
</div>
<div style="display: flex; justify-content: space-between; margin-top: 8px; font-size: 13px; color: #6a4a5a">
${chart.xs.map((x) => html`<span>${x}</span>`)}
</div>
</div>
</div>
<p style="margin: 10px 0 0; font-size: 14px; color: #6a4a5a">${chart.help}</p>
<dl style="margin: 20px 0 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px">
<div><dt style="font-size: 14px; color: #6a4a5a">Lowest seen</dt><dd style="margin: 0; font-family: Jost, sans-serif; font-weight: 500; font-size: 26px">${cur.lowText}</dd></div>
<div><dt style="font-size: 14px; color: #6a4a5a">Regular price</dt><dd style="margin: 0; font-family: Jost, sans-serif; font-weight: 500; font-size: 26px">${cur.usualText}</dd></div>
<div><dt style="font-size: 14px; color: #6a4a5a">Days tracked</dt><dd style="margin: 0; font-family: Jost, sans-serif; font-weight: 500; font-size: 26px">${cur.days}</dd></div>
</dl>
</section>
</div>
</div>

<section id="alert" style="background: #2a1020; color: #ffffff; padding: 40px max(5vw, 16px) 48px">
<div style="max-width: 1160px; margin: 0 auto; display: flex; flex-wrap: wrap; gap: 36px 64px">
<form onSubmit=${save} noValidate=${true} style="flex: 1 1 420px; display: flex; flex-direction: column; gap: 20px">
<h2 style="margin: 0; font-family: Jost, sans-serif; font-weight: 500; font-size: 32px; line-height: 1.1">Watch for a lower price</h2>
<div>
<label for="target" style="display: block; margin-bottom: 6px">Price I want to pay</label>
<div style="display: flex; flex-wrap: wrap; gap: 8px">
<div style="position: relative; flex: 0 0 130px"><span style="position: absolute; left: 14px; top: 11px; color: #2a1020">$</span><input id="target" inputmode="decimal" value=${target} onInput=${setTarget} style="width: 100%; height: 48px; border: 0; border-radius: 6px; padding: 0 12px 0 28px; background: #ffffff; color: #2a1020" /></div>
${presets.map((t) => html`<button type="button" onClick=${t.pick} style="min-height: 48px; padding: 0 16px; border-radius: 6px; border: 1px solid #b796a7; background: none; color: #ffffff">${t.label}</button>`)}
</div>
</div>
<button type="submit" style="align-self: flex-start; min-height: 50px; padding: 0 28px; border: 0; border-radius: 6px; background: #ff8dba; color: #2a1020; font-weight: 600">Watch</button>
<p role="status" style="margin: 0; min-height: 24px; font-weight: 500">${msg}</p>
</form>
<div style="flex: 1 1 300px; align-self: center">
<p style="margin: 0; max-width: 42ch; font-size: 17px; color: #fbd9e6">Your watch list is saved in this browser only. Open this page to see which prices have been reached. Emails and texts are not set up yet.</p>
</div>
</div>
</section>
</main>
`}

${isAlerts && html`
<main style="flex: 1; padding: 36px max(5vw, 16px) 64px">
<div style="max-width: 760px; margin: 0 auto">
<h1 style="margin: 0 0 16px; font-family: Jost, sans-serif; font-weight: 500; font-size: 40px; line-height: 1.1">Watching</h1>
${alerts.map((a) => html`
<div style="display: flex; flex-wrap: wrap; align-items: center; gap: 10px 20px; padding: 18px 0; border-bottom: 1px solid #e3cfd8">
<div style="flex: 1 1 240px"><div style="font-weight: 600">${a.name}</div><div style="color: #6a4a5a; font-size: 15px">You want $${a.target}. Now ${a.now}.</div><div style="font-weight: 600; color: #00596a">${a.hit}</div></div>
<button onClick=${a.go} style="min-height: 44px; padding: 0 16px; border: 1px solid #a30f55; border-radius: 6px; background: #ffffff; color: #a30f55">View</button>
<button onClick=${a.remove} aria-label="Stop watching ${a.name}" style="min-height: 44px; padding: 0 8px; border: 0; background: none; text-decoration: underline">Remove</button>
</div>
`)}
${noAlerts && html`<p style="margin: 0; font-size: 18px">Nothing here yet. Open a product and choose Watch this price.</p>`}
<button onClick=${goHome} style="margin-top: 28px; min-height: 48px; padding: 0 24px; border: 0; border-radius: 6px; background: #a30f55; color: #ffffff; font-weight: 600">Browse products</button>
</div>
</main>
`}

<footer style="background: #fbd9e6; padding: 24px max(5vw, 16px); font-size: 14px">
<div style="max-width: 1160px; margin: 0 auto">Prototype. Prices come from Google Shopping once a day and can be out of date. Dropper is a working name, not affiliated with Lancôme or any store shown.</div>
</footer>
</div>`;
}

const root = document.getElementById('app');
fetch('prices.json', { cache: 'no-cache' })
  .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
  .then((json) => {
    load(json);
    if (!PRODUCTS.length) throw new Error('no prices');
    root.textContent = '';
    render(html`<${App} />`, root);
  })
  .catch((e) => { console.error(e); root.innerHTML = '<p style="padding:32px;font:18px system-ui">Prices could not be loaded. Please try again in a few minutes.</p>'; });

