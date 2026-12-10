// Token Launch Radar page: renders window.RADAR (written by main.ts as data.js), no network.
// Views: the ranked board, a detail panel per protocol, and the already-trading set.
// Filters and the open detail live in the URL hash, so a view can be linked or screenshotted.
'use strict';

const R = window.RADAR;
const rows = R.rows;
const bySlug = new Map(rows.map((r) => [r.slug, r]));

const $ = (id) => document.getElementById(id);
const els = { q: $('q'), cat: $('cat'), chain: $('chain'), watch: $('watchOnly'), viewBtn: $('viewBtn'), count: $('count'), head: $('headRow'), body: $('rows'), empty: $('empty'), detail: $('detail'), scrim: $('scrim') };

const state = { view: 'board', sort: 'rank', dir: 1, cat: '', chain: '', q: '', watch: false };

/** $1,234,567 and $2.8B style figures. */
function money(v) {
  if (v === null || v === undefined) return '—';
  if (v >= 1e9) return '$' + trim((v / 1e9).toFixed(2)) + 'B';
  if (v >= 1e6) return '$' + trim((v / 1e6).toFixed(2)) + 'M';
  if (v >= 1e3) return '$' + trim((v / 1e3).toFixed(1)) + 'K';
  return '$' + v;
}
function moneyFull(v) { return v === null || v === undefined ? '—' : '$' + Math.round(v).toLocaleString('en-US'); }
function trim(s) { return s.replace(/\.?0+$/, ''); }
function pct(v) {
  if (v === null || v === undefined) return '<span class="flat">n/a</span>';
  const cls = v > 0.05 ? 'pos' : v < -0.05 ? 'neg' : 'flat';
  return `<span class="${cls}">${v > 0 ? '+' : ''}${v.toFixed(1)}%</span>`;
}
function ageText(days) {
  if (days === null || days === undefined) return 'unknown';
  if (days < 60) return `${days}d`;
  if (days < 730) return `${Math.round(days / 30.4)} mo`;
  return `${(days / 365.25).toFixed(1)} yr`;
}
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

/* ---------- header ---------- */
function renderHeader() {
  $('meta').innerHTML = [
    `<span class="chip">Snapshot <b>${esc(R.as_of)}</b></span>`,
    `<span class="chip"><b>${R.board_size}</b> pre-token protocols ranked</span>`,
    `<span class="chip"><b>${R.watchlist_size}</b> watchlist protocols, all covered</span>`,
    `<span class="chip"><b>${R.live.length}</b> already-trading shown apart</span>`,
    `<span class="chip">Model <b>${esc(R.model_version)}</b></span>`,
  ].join('');
  $('src').textContent = R.source;
  $('modelBody').innerHTML =
    `The multiple is fitted, not chosen: across the <b>${R.fit_samples}</b> protocols in this snapshot that already have a token, ` +
    `the median market-cap / TVL ratio is <code>${R.global_multiple.toFixed(3)}x</code>. Each category gets its own median, shrunk toward that global figure ` +
    `when its sample is thin and clamped to 0.02x–3x. A row's value is then ` +
    `<code>TVL x category multiple x growth x maturity x scale</code>, where growth reads the 7-day TVL change (clamped to −50%…+100%, weight 0.5), ` +
    `maturity climbs from 0.70 to 1.20 over four tokenless years, and scale runs 0.85 at $1M TVL to 1.15 at $10B. ` +
    `Open any row to see its own five numbers. Protocols whose token already trades are never ranked; they are listed apart at market prices.`;
}

/* ---------- filters ---------- */
function fillFilters() {
  const cats = [...new Set(rows.map((r) => r.category).filter(Boolean))].sort();
  for (const c of cats) els.cat.insertAdjacentHTML('beforeend', `<option value="${esc(c)}">${esc(c)}</option>`);
  const chains = [...new Set(rows.flatMap((r) => r.chains))].sort();
  for (const c of chains) els.chain.insertAdjacentHTML('beforeend', `<option value="${esc(c)}">${esc(c)}</option>`);
}
function visibleRows() {
  const q = state.q.trim().toLowerCase();
  return rows.filter((r) =>
    (state.cat === '' || r.category === state.cat) &&
    (state.chain === '' || r.chains.includes(state.chain)) &&
    (!state.watch || r.watchlist) &&
    (q === '' || r.name.toLowerCase().includes(q) || r.slug.includes(q)));
}
const SORTS = {
  rank: (r) => r.rank, name: (r) => r.name.toLowerCase(), tvl: (r) => r.tvl_usd,
  change: (r) => (r.change_7d === null ? -Infinity : r.change_7d), age: (r) => (r.age_days === null ? -1 : r.age_days),
  mult: (r) => r.model.multiple, implied: (r) => r.implied_value_usd,
};
function sortedRows(list) {
  const key = SORTS[state.sort] || SORTS.rank;
  return [...list].sort((a, b) => {
    const x = key(a), y = key(b);
    const d = typeof x === 'string' ? x.localeCompare(y) : x - y;
    return d * state.dir;
  });
}

/* ---------- board ---------- */
const BOARD_COLS = [
  ['rank', '#'], ['name', 'Protocol'], ['cat', 'Category'], ['chains', 'Chains'],
  ['tvl', 'TVL'], ['change', '7d'], ['age', 'Age'], ['mult', 'FDV/TVL fit'], ['implied', 'Implied value'],
];
function renderBoard() {
  els.head.innerHTML = BOARD_COLS.map(([k, label]) => {
    const arrow = state.sort === k ? ` <span class="arrow">${state.dir === 1 ? '▲' : '▼'}</span>` : '';
    const sortable = SORTS[k] ? ` data-sort="${k}"` : '';
    return `<th${sortable}>${label}${arrow}</th>`;
  }).join('');
  const list = sortedRows(visibleRows());
  els.body.innerHTML = list.map((r) => `
    <tr data-slug="${esc(r.slug)}" class="${r.rank <= 3 ? 'top' + r.rank : ''}">
      <td class="rank num">${r.rank}</td>
      <td><span class="name">${esc(r.name)}${r.watchlist ? '<span class="star" title="On the snapshot watchlist">★ watchlist</span>' : ''}</span><br><span class="slug">${esc(r.slug)}</span></td>
      <td class="cat">${esc(r.category ?? '—')}</td>
      <td class="cat">${esc(r.chains.slice(0, 2).join(', '))}${r.chains.length > 2 ? ` +${r.chains.length - 2}` : ''}</td>
      <td class="num">${money(r.tvl_usd)}</td>
      <td class="num">${pct(r.change_7d)}</td>
      <td class="num">${ageText(r.age_days)}</td>
      <td class="num mult">${r.model.multiple.toFixed(2)}x</td>
      <td class="num implied">${money(r.implied_value_usd)}</td>
    </tr>`).join('');
  els.empty.hidden = list.length > 0;
  els.count.textContent = `${list.length} of ${rows.length} protocols`;
}

/* ---------- already-trading view ---------- */
function renderLive() {
  els.head.innerHTML = ['Protocol', 'Category', 'Chains', 'TVL', 'Market cap', '7d'].map((h) => `<th>${h}</th>`).join('');
  els.body.innerHTML = R.live.map((r) => `
    <tr data-live="1">
      <td class="rank"></td>
      <td><span class="name">${esc(r.name)}</span><br><span class="slug">${esc(r.slug)} — token already trades, shown at the market's own value</span></td>
      <td class="cat">${esc(r.category ?? '—')}</td>
      <td class="cat">${esc(r.chains.slice(0, 2).join(', '))}</td>
      <td class="num">${money(r.tvl_usd)}</td>
      <td class="num">${money(r.mcap_usd)}</td>
      <td class="num">${pct(r.change_7d)}</td>
    </tr>`).join('');
  els.empty.hidden = true;
  els.count.textContent = `${R.live.length} already-trading protocols`;
}

function render() { state.view === 'board' ? renderBoard() : renderLive(); }

/* ---------- detail ---------- */
function factorRow(label, value, note) {
  return `<tr><td>${label}</td><td class="num">${value}</td><td>${note}</td></tr>`;
}
function openDetail(slug, push = true) {
  const r = bySlug.get(slug);
  if (!r) return;
  const m = r.model;
  const base = r.tvl_usd * m.multiple;
  els.detail.innerHTML = `
    <button class="closeBtn" id="closeBtn" aria-label="Close detail">×</button>
    <h2>${esc(r.name)}${r.watchlist ? '<span class="badge">watchlist</span>' : ''}</h2>
    <p class="sub">${esc(r.slug)} · ${esc(r.category ?? 'Uncategorised')} · records no token in the snapshot of ${esc(R.as_of)}</p>
    <div class="stats">
      <div class="stat"><div class="k">Rank</div><div class="v num">#${r.rank} of ${R.board_size}</div></div>
      <div class="stat"><div class="k">Implied value</div><div class="v num" style="color:var(--mint)">${moneyFull(r.implied_value_usd)}</div></div>
      <div class="stat"><div class="k">TVL</div><div class="v num">${moneyFull(r.tvl_usd)}</div></div>
      <div class="stat"><div class="k">7-day TVL change</div><div class="v num">${r.change_7d === null ? 'not reported' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(1) + '%'}</div></div>
      <div class="stat"><div class="k">Tokenless for</div><div class="v num">${r.age_days === null ? 'unknown' : r.age_days.toLocaleString('en-US') + ' days'}</div></div>
      <div class="stat"><div class="k">Listed on DefiLlama</div><div class="v num">${esc(r.listed_at ?? 'not recorded')}</div></div>
      <div class="stat"><div class="k">Chains</div><div class="v" style="font-size:14px">${esc(r.chains.join(', ') || '—')}</div></div>
      <div class="stat"><div class="k">Implied FDV / TVL</div><div class="v num">${(r.implied_value_usd / Math.max(r.tvl_usd, 1)).toFixed(2)}x</div></div>
    </div>
    <h3>Valuation breakdown</h3>
    <table class="break">
      ${factorRow('TVL base', moneyFull(r.tvl_usd), 'the snapshot\u2019s own figure')}
      ${factorRow('Category multiple', m.multiple.toFixed(3) + 'x', `${esc(r.category ?? 'uncategorised')} median ${m.category_median.toFixed(3)}x from ${m.category_samples} trading protocol${m.category_samples === 1 ? '' : 's'}, shrunk to the global fit`)}
      ${factorRow('= Base value', moneyFull(base), 'TVL x multiple')}
      ${factorRow('Growth factor', m.growth_multiplier.toFixed(3) + 'x', 'from the 7-day TVL change, clamped')}
      ${factorRow('Maturity factor', m.maturity_multiplier.toFixed(3) + 'x', 'from the tokenless track record')}
      ${factorRow('Scale factor', m.size_multiplier.toFixed(3) + 'x', 'from TVL depth, log scale')}
      <tr class="total"><td>Implied value</td><td class="num">${moneyFull(r.implied_value_usd)}</td><td>base x growth x maturity x scale</td></tr>
    </table>
    <h3>How to farm it</h3>
    <ol class="steps">${r.farm_steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>`;
  els.detail.hidden = false;
  els.scrim.hidden = false;
  $('closeBtn').addEventListener('click', () => closeDetail());
  if (push) history.replaceState(null, '', `#/p/${r.slug}`);
}
function closeDetail() {
  els.detail.hidden = true;
  els.scrim.hidden = true;
  history.replaceState(null, '', '#/board');
}

/* ---------- wiring ---------- */
els.head.addEventListener('click', (e) => {
  const th = e.target.closest('th[data-sort]');
  if (!th) return;
  const k = th.getAttribute('data-sort');
  if (state.sort === k) state.dir *= -1; else { state.sort = k; state.dir = k === 'name' ? 1 : -1; }
  if (k === 'rank') state.dir = 1;
  renderBoard();
});
els.body.addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-slug]');
  if (tr) openDetail(tr.getAttribute('data-slug'));
});
els.scrim.addEventListener('click', closeDetail);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDetail(); });
for (const [el, key] of [[els.q, 'q'], [els.cat, 'cat'], [els.chain, 'chain']]) {
  el.addEventListener('input', () => { state[key] = el.value; render(); });
}
els.watch.addEventListener('change', () => { state.watch = els.watch.checked; render(); });
els.viewBtn.addEventListener('click', () => {
  state.view = state.view === 'board' ? 'live' : 'board';
  els.viewBtn.textContent = state.view === 'board' ? 'Show already-trading' : 'Show the board';
  render();
});

/* ---------- hash: #/p/<slug> or #/board?cat=..&chain=..&q=..&watch=1 ---------- */
function applyHash() {
  const h = location.hash.replace(/^#\/?/, '');
  if (h.startsWith('p/')) { openDetail(decodeURIComponent(h.slice(2)), false); return; }
  if (h.startsWith('board')) {
    const params = new URLSearchParams(h.includes('?') ? h.slice(h.indexOf('?') + 1) : '');
    state.cat = params.get('cat') || ''; state.chain = params.get('chain') || '';
    state.q = params.get('q') || ''; state.watch = params.get('watch') === '1';
    els.cat.value = state.cat; els.chain.value = state.chain; els.q.value = state.q; els.watch.checked = state.watch;
    render();
  }
}

window.addEventListener('hashchange', applyHash);
renderHeader();
fillFilters();
render();
applyHash();
