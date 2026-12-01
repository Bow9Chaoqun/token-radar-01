/* Token Radar dashboard — radar-2 model, all data from data.js, no network. */
const R = window.RADAR, D = document;
const $ = s => D.querySelector(s), $$ = s => [...D.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt$ = n => '$' + Math.round(n).toLocaleString('en-US');
const fmtT = n => n >= 1e9 ? '$' + (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? '$' + (n / 1e6).toFixed(1) + 'M' : '$' + Math.round(n / 1e3) + 'K';
const fmtP = n => n == null ? '—' : (n > 0 ? '+' : '') + n.toFixed(1) + '%';
const fmtAge = a => a == null ? '—' : a >= 365 ? (a / 365).toFixed(1) + 'y' : a + 'd';
const M = R.model;
/* Factory sandbox defaults, straight from the model's own constants. */
const FACT = { scale: M.base_scale, ratio: M.growth_down_weight / M.growth_up_weight, hl: M.maturity_half_life_days, per: M.breadth_per_chain };
const S = { tab: 'board', sort: 'rank', dir: 1, q: '', cat: '', chain: '', minTvl: 0, wl: false, pins: new Set(), cmp: new Set(), sb: { ...FACT }, sbOn: false, detail: null, dtab: 'ov' };
const bySlug = Object.fromEntries(R.rows.map(r => [r.slug, r]));
/* The radar-2 formula, re-run in-page so the sandbox can move the weights. */
function recompute(r, p) {
  const base = p.scale * Math.sqrt(Math.max(0, r.tvl_usd));
  let g = M.growth_unknown_multiplier, gp = null;
  if (r.change_7d != null) { gp = Math.min(M.growth_cap, Math.max(M.growth_floor, r.change_7d)); g = 1 + (gp / 100) * (gp >= 0 ? M.growth_up_weight : M.growth_up_weight * p.ratio); }
  const age = r.age_days;
  const m = age == null ? M.maturity_unknown : M.maturity_floor + (Math.max(0, age) / (Math.max(0, age) + p.hl)) * M.maturity_range;
  const br = 1 + Math.min(Math.max(r.chains.length - 1, 0), M.breadth_cap_chains) * p.per;
  return { imp: Math.max(1, Math.round(base * g * m * br)), base: Math.round(base), g, m, br, gp };
}
/* Hash state: #p=<slug> detail, #watchlist=1, #pins=a,b */
function readHash() {
  const h = {};
  location.hash.slice(1).split('&').forEach(kv => { const [k, v] = kv.split('='); if (k) h[k] = decodeURIComponent(v || ''); });
  S.wl = h.watchlist === '1'; S.detail = h.p || null;
  S.pins = new Set((h.pins || '').split(',').filter(s => bySlug[s]));
  $('#wl').checked = S.wl;
}
function writeHash() {
  const parts = [];
  if (S.detail) parts.push('p=' + S.detail);
  if (S.wl) parts.push('watchlist=1');
  if (S.pins.size) parts.push('pins=' + [...S.pins].join(','));
  history.replaceState(null, '', parts.length ? '#' + parts.join('&') : location.pathname + location.search);
}

/* The current view: filters, then sandbox re-rank (or factory rank), pins first. */
function viewRows() {
  let rows = R.rows.filter(r =>
    (!S.wl || r.watchlist) && (!S.q || (r.name + ' ' + r.slug).toLowerCase().includes(S.q)) &&
    (!S.cat || r.category === S.cat) && (!S.chain || r.chains.includes(S.chain)) && r.tvl_usd >= S.minTvl);
  if (S.sbOn) {
    rows = rows.map(r => ({ ...r, sb: recompute(r, S.sb) }));
    rows.sort((a, b) => b.sb.imp - a.sb.imp || (a.slug < b.slug ? -1 : 1));
    rows.forEach((r, i) => { r.viewRank = i + 1; r.imp = r.sb.imp; });
  } else rows.forEach(r => { r.viewRank = r.rank; r.imp = r.implied_value_usd; });
  const key = { rank: r => r.viewRank, name: r => r.name.toLowerCase(), cat: r => r.category || '', tvl: r => r.tvl_usd, chg: r => r.change_7d ?? -999, age: r => r.age_days ?? -1, imp: r => r.imp }[S.sort];
  rows.sort((a, b) => { const x = key(a), y = key(b); return (x < y ? -1 : x > y ? 1 : 0) * S.dir; });
  const pinned = rows.filter(r => S.pins.has(r.slug)), rest = rows.filter(r => !S.pins.has(r.slug));
  return [...pinned, ...rest];
}
/* One factor's mini bar: value mapped onto its model range. */
function fbar(v, lo, hi, cls) {
  const w = Math.max(4, Math.min(100, ((v - lo) / (hi - lo)) * 100));
  return `<i class="${cls}" style="width:${w.toFixed(0)}%"></i>`;
}
function rowHtml(r) {
  const sb = S.sbOn ? recompute(r, S.sb) : null;
  const g = sb ? sb.g : r.growth_multiplier, m = sb ? sb.m : r.maturity_multiplier, br = sb ? sb.br : r.breadth_multiplier;
  const delta = S.sbOn ? r.rank - r.viewRank : 0;
  const dTxt = !S.sbOn ? '' : delta > 0 ? ` <span class="pos">▲${delta}</span>` : delta < 0 ? ` <span class="neg">▼${-delta}</span>` : ' <span>–</span>';
  const chg = r.change_7d, chgCls = chg == null ? '' : chg >= 0 ? 'pos' : 'neg';
  return `<tr data-slug="${r.slug}" class="${S.pins.has(r.slug) ? 'pinned' : ''}"><td class="num">${r.viewRank}${dTxt}</td>` +
    `<td><button class="pin" data-pin="${r.slug}" title="Pin to top">${S.pins.has(r.slug) ? '★' : '☆'}</button></td>` +
    `<td><b>${esc(r.name)}</b>${r.watchlist ? '<span class="wl">WATCH</span>' : ''}<br><small style="color:var(--mut)">${esc(r.slug)}</small></td>` +
    `<td>${esc(r.category || '—')}</td><td class="chains">${esc(r.chains.join(', ') || '—')}</td>` +
    `<td class="num">${fmtT(r.tvl_usd)}</td><td class="num ${chgCls}">${fmtP(chg)}</td><td class="num">${fmtAge(r.age_days)}</td>` +
    `<td class="num"><b>${fmt$(r.imp)}</b></td>` +
    `<td><span class="fb" title="growth ×${g.toFixed(2)} · maturity ×${m.toFixed(2)} · breadth ×${br.toFixed(2)}">${fbar(g, 0.4, 1.6, 'g')}${fbar(m, 0.85, 1.25, 'm')}${fbar(br, 1, 1.1, 'b')}<span>×${g.toFixed(2)} · ×${m.toFixed(2)} · ×${br.toFixed(2)}</span></span></td>` +
    `<td><input type="checkbox" data-cmp="${r.slug}" ${S.cmp.has(r.slug) ? 'checked' : ''} aria-label="Compare ${esc(r.name)}"></td></tr>`;
}
function renderBoard() {
  const rows = viewRows();
  $('#rows').innerHTML = rows.map(rowHtml).join('') || '<tr><td colspan="11">No protocols match these filters.</td></tr>';
  $('#count').textContent = `${rows.length} of ${R.board_size} ranked · ${R.watchlist_size} on watchlist · ${S.pins.size} pinned` +
    (S.sbOn ? ' · sandbox active: values recomputed in-page, board.json unchanged' : '');
  $('#cmpBtn').textContent = `Compare (${S.cmp.size})`;
  $('#cmpBtn').disabled = S.cmp.size < 2;
}
function renderLive() {
  $('#liveRows').innerHTML = R.live.map((r, i) => `<tr data-slug="${r.slug}"><td class="num">${i + 1}</td><td><b>${esc(r.name)}</b><br><small style="color:var(--mut)">${esc(r.slug)}</small></td><td>${esc(r.category || '—')}</td><td class="chains">${esc(r.chains.join(', ') || '—')}</td><td class="num">${fmtT(r.tvl_usd)}</td><td class="num ${r.change_7d == null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'}">${fmtP(r.change_7d)}</td><td class="num"><b>${r.mcap_usd ? fmt$(r.mcap_usd) : '—'}</b></td></tr>`).join('');
  $('#count').textContent = `${R.live_size} live-token protocols, by market cap — shown with the market's own value, never mixed into the ranked board.`;
}

/* Detail drawer: Overview / Model factors / Farm plan. */
function openDetail(slug) {
  S.detail = slug; S.dtab = 'ov'; writeHash(); renderDrawer();
}
function closeDetail() { S.detail = null; $('#drawer').hidden = true; writeHash(); }
function barRow(label, val, lo, hi, cls, note) {
  return `<div>${label}: <b>${val}</b> <small style="color:var(--mut)">${note || ''}</small><div class="bar">${fbar(parseFloat(val), lo, hi, cls)}</div></div>`;
}
function renderDrawer() {
  const r = bySlug[S.detail];
  $('#drawer').hidden = !r;
  if (!r) return;
  $('#dTitle').textContent = r.name;
  $$('.dtabs button').forEach(b => b.classList.toggle('on', b.dataset.dtab === S.dtab));
  const body = $('#dBody'), sb = S.sbOn ? recompute(r, S.sb) : null;
  const imp = sb ? sb.imp : r.implied_value_usd;
  if (S.dtab === 'ov') {
    body.innerHTML = `<dl><dt>Rank</dt><dd>#${r.rank}${sb ? ` (sandbox #${[...R.rows].map(x => ({ ...x, v: recompute(x, S.sb).imp })).sort((a, b) => b.v - a.v).findIndex(x => x.slug === r.slug) + 1})` : ''}</dd>` +
      `<dt>Category</dt><dd>${esc(r.category || '—')}</dd><dt>Chains</dt><dd>${esc(r.chains.join(', ') || '—')}</dd>` +
      `<dt>TVL</dt><dd>${fmt$(r.tvl_usd)}</dd><dt>7-day change</dt><dd>${fmtP(r.change_7d)}${r.change_7d == null ? ' (unreported — scored flat, ×0.95)' : ''}</dd>` +
      `<dt>Age with no token</dt><dd>${fmtAge(r.age_days)}${r.listed_at ? ` · listed ${esc(r.listed_at)}` : ' · listing date unknown'}</dd>` +
      `<dt>Implied value</dt><dd><b>${fmt$(imp)}</b>${sb ? ' (sandbox)' : ''}</dd>` +
      `<dt>Watchlist</dt><dd>${r.watchlist ? 'Yes — house watchlist' : 'No'}</dd></dl>` +
      `<p style="color:var(--mut)">This row records no token: no market cap, CoinGecko id or symbol in the snapshot. The farm plan and factor breakdown are on the other tabs.</p>`;
  } else if (S.dtab === 'model') {
    const g = sb ? sb.g : r.growth_multiplier, m = sb ? sb.m : r.maturity_multiplier, br = sb ? sb.br : r.breadth_multiplier, base = sb ? sb.base : r.base_usd;
    body.innerHTML = `<p>implied = base × growth × maturity × breadth = <b>${fmt$(imp)}</b>${sb ? ' — sandbox weights, not the factory board' : ''}</p>` +
      barRow('Base — scale × √TVL', fmt$(base), 0, 2000000000, '') +
      barRow('Growth', '×' + g.toFixed(3), 0.4, 1.6, 'g', r.change_7d == null ? 'unreported 7d change' : fmtP(r.change_7d) + ' 7d, clamped −60…+120%') +
      barRow('Maturity', '×' + m.toFixed(3), 0.85, 1.25, 'm', r.age_days == null ? 'age unknown, neutral ×1.00' : fmtAge(r.age_days) + ' with no token') +
      barRow('Breadth', '×' + br.toFixed(3), 1, 1.1, 'b', r.chains.length + ' chain' + (r.chains.length === 1 ? '' : 's') + ', +2% each past the first, capped +10%') +
      `<p style="color:var(--mut)">Factory weights: base scale ${M.base_scale.toLocaleString('en-US')} · up +${M.growth_up_weight * 100}% per 100% · down −${M.growth_down_weight * 100}% per 100% · half-life ${M.maturity_half_life_days}d · breadth +${M.breadth_per_chain * 100}% per chain. Category is never a value input.</p>`;
  } else {
    body.innerHTML = `<ol>${r.farm_steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol><p style="color:var(--mut)">Every step carries its cost and time. Claim only from the protocol's own published link — never pay to claim.</p>`;
  }
}
/* Compare: 2–3 protocols side by side on every factor. */
function renderCompare() {
  const rs = [...S.cmp].map(s => bySlug[s]).filter(Boolean);
  $('#cmpBody').innerHTML = rs.length < 2 ? '<p>Pick 2 or 3 protocols with the Cmp checkboxes.</p>' :
    `<table><thead><tr><th></th>${rs.map(r => `<th>${esc(r.name)}</th>`).join('')}</tr></thead><tbody>` +
    [['Rank', r => '#' + r.rank], ['TVL', r => fmt$(r.tvl_usd)], ['7d change', r => fmtP(r.change_7d)], ['Age', r => fmtAge(r.age_days)],
     ['Implied value', r => '<b>' + fmt$(S.sbOn ? recompute(r, S.sb).imp : r.implied_value_usd) + '</b>'],
     ['Base', r => fmt$(S.sbOn ? recompute(r, S.sb).base : r.base_usd)],
     ['Growth ×', r => (S.sbOn ? recompute(r, S.sb).g : r.growth_multiplier).toFixed(3)],
     ['Maturity ×', r => (S.sbOn ? recompute(r, S.sb).m : r.maturity_multiplier).toFixed(3)],
     ['Breadth ×', r => (S.sbOn ? recompute(r, S.sb).br : r.breadth_multiplier).toFixed(3)],
     ['Chains', r => esc(r.chains.join(', ') || '—')], ['Watchlist', r => r.watchlist ? 'Yes' : 'No']]
      .map(([label, f]) => `<tr><td>${label}</td>${rs.map(r => `<td class="num">${f(r)}</td>`).join('')}</tr>`).join('') + '</tbody></table>';
  $('#cmpModal').hidden = false;
}

/* Model sandbox: four sliders over the radar-2 weights, live re-rank. */
const SLIDERS = [
  { k: 'scale', label: 'Base scale (× √TVL)', min: 5000, max: 50000, step: 1000, fmt: v => v.toLocaleString('en-US') },
  { k: 'ratio', label: 'Growth asymmetry (down ÷ up)', min: 0.5, max: 3, step: 0.1, fmt: v => v.toFixed(1) + '×' },
  { k: 'hl', label: 'Maturity half-life (days)', min: 90, max: 1800, step: 30, fmt: v => v + 'd' },
  { k: 'per', label: 'Multi-chain bonus per chain', min: 0, max: 0.05, step: 0.005, fmt: v => '+' + (v * 100).toFixed(1) + '%' },
];
function renderSliders() {
  $('#sliders').innerHTML = SLIDERS.map(s =>
    `<label>${s.label} <b id="sv-${s.k}">${s.fmt(S.sb[s.k])}</b><input type="range" data-sb="${s.k}" min="${s.min}" max="${s.max}" step="${s.step}" value="${S.sb[s.k]}"></label>`).join('');
  $$('#sliders input').forEach(inp => inp.addEventListener('input', () => {
    S.sb[inp.dataset.sb] = parseFloat(inp.value);
    $('#sv-' + inp.dataset.sb).textContent = SLIDERS.find(s => s.k === inp.dataset.sb).fmt(S.sb[inp.dataset.sb]);
    S.sbOn = true; updateSandboxNote(); renderBoard(); if (S.detail) renderDrawer();
  }));
}
function updateSandboxNote() {
  if (!S.sbOn) { $('#sbNote').textContent = ''; return; }
  const moved = R.rows.filter(r => recompute(r, S.sb).imp !== r.implied_value_usd).length;
  const top = [...R.rows].map(r => ({ r, v: recompute(r, S.sb).imp })).sort((a, b) => b.v - a.v)[0];
  $('#sbNote').textContent = `Sandbox on: ${moved} of ${R.board_size} values moved · new #1 is ${top.r.name} at ${fmt$(top.v)}. Factory board unchanged.`;
}
/* CSV export of the current filtered view. */
function exportCSV() {
  const rows = viewRows();
  const head = 'rank,slug,name,category,chains,tvl_usd,change_7d,age_days,implied_value_usd,watchlist\n';
  const csv = head + rows.map(r => [r.viewRank, r.slug, '"' + r.name.replace(/"/g, '""') + '"', r.category || '', '"' + r.chains.join(';') + '"', r.tvl_usd, r.change_7d ?? '', r.age_days ?? '', r.imp, r.watchlist ? 1 : 0].join(',')).join('\n');
  const a = D.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = 'token-radar-board.csv'; a.click(); URL.revokeObjectURL(a.href);
}
/* Command palette: Ctrl+K, type, Enter opens the protocol. */
let palSel = 0, palHits = [];
function palRender() {
  const q = $('#palInput').value.trim().toLowerCase();
  palHits = q ? R.rows.filter(r => (r.name + ' ' + r.slug).toLowerCase().includes(q)).slice(0, 8) : R.rows.slice(0, 8);
  palSel = Math.min(palSel, Math.max(0, palHits.length - 1));
  $('#palList').innerHTML = palHits.map((r, i) => `<li data-i="${i}" class="${i === palSel ? 'sel' : ''}"><b>${esc(r.name)}</b> <small>#${r.rank} · ${fmt$(r.implied_value_usd)} · ${esc(r.category || '')}</small></li>`).join('') || '<li>No match.</li>';
}
function palOpen() { $('#palette').hidden = false; $('#palInput').value = ''; palSel = 0; palRender(); $('#palInput').focus(); }
function palClose() { $('#palette').hidden = true; }

/* Wiring + init. */
function render() {
  $('#board').hidden = S.tab !== 'board'; $('#live').hidden = S.tab !== 'live';
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab));
  if (S.tab === 'board') renderBoard(); else renderLive();
  if (S.detail) renderDrawer(); else $('#drawer').hidden = true;
}
function init() {
  $('#ver').textContent = '· model ' + R.model_version;
  $('#meta').textContent = `${R.board_size} pre-token protocols ranked · ${R.watchlist_size} on watchlist · ${R.live_size} live-token set aside · snapshot ${R.as_of} · source ${R.source} · floor ${fmt$(R.floor_usd)}`;
  $('#formula').textContent = `Model ${R.model_version}: implied = ${M.base_scale.toLocaleString('en-US')} × √TVL × growth × maturity × breadth. Growth: 7d change clamped −60…+120%, up +50% per 100%, down −90% per 100% (unreported = ×0.95). Maturity: 0.85 at listing, rising to 1.25 with a ${M.maturity_half_life_days}-day half-life (unknown age = ×1.00). Breadth: +2% per chain past the first, capped +10%.`;
  $('#src').textContent = `Data: ${R.source} snapshot as of ${R.as_of}. Live-token tab shows market caps, never model values.`;
  const cats = [...new Set(R.rows.map(r => r.category).filter(Boolean))].sort();
  const chains = [...new Set(R.rows.flatMap(r => r.chains))].sort();
  cats.forEach(c => $('#cat').insertAdjacentHTML('beforeend', `<option>${esc(c)}</option>`));
  chains.forEach(c => $('#chain').insertAdjacentHTML('beforeend', `<option>${esc(c)}</option>`));
  readHash();
  $('#q').addEventListener('input', e => { S.q = e.target.value.trim().toLowerCase(); renderBoard(); });
  $('#cat').addEventListener('change', e => { S.cat = e.target.value; renderBoard(); });
  $('#chain').addEventListener('change', e => { S.chain = e.target.value; renderBoard(); });
  $('#minTvl').addEventListener('change', e => { S.minTvl = +e.target.value; renderBoard(); });
  $('#wl').addEventListener('change', e => { S.wl = e.target.checked; writeHash(); renderBoard(); });
  $$('#tabs button').forEach(b => b.addEventListener('click', () => { S.tab = b.dataset.tab; render(); }));
  $$('#board th[data-sort]').forEach(th => th.addEventListener('click', () => {
    const k = th.dataset.sort;
    if (S.sort === k) S.dir = -S.dir; else { S.sort = k; S.dir = k === 'name' || k === 'cat' ? 1 : -1; }
    renderBoard();
  }));
  $('#rows').addEventListener('click', e => {
    const pin = e.target.closest('[data-pin]');
    if (pin) { const s = pin.dataset.pin; S.pins.has(s) ? S.pins.delete(s) : S.pins.add(s); writeHash(); renderBoard(); return; }
    const cmp = e.target.closest('[data-cmp]');
    if (cmp) return; /* checkbox change handles it */
    const tr = e.target.closest('tr[data-slug]');
    if (tr) openDetail(tr.dataset.slug);
  });
  $('#rows').addEventListener('change', e => {
    const c = e.target.closest('[data-cmp]');
    if (!c) return;
    if (c.checked && S.cmp.size >= 3) { c.checked = false; return; }
    c.checked ? S.cmp.add(c.dataset.cmp) : S.cmp.delete(c.dataset.cmp);
    $('#cmpBtn').textContent = `Compare (${S.cmp.size})`; $('#cmpBtn').disabled = S.cmp.size < 2;
  });
  $('#liveRows').addEventListener('click', e => { const tr = e.target.closest('tr[data-slug]'); if (tr && bySlug[tr.dataset.slug]) openDetail(tr.dataset.slug); });
  $('#dClose').addEventListener('click', closeDetail);
  $$('.dtabs button').forEach(b => b.addEventListener('click', () => { S.dtab = b.dataset.dtab; renderDrawer(); }));
  $('#sbBtn').addEventListener('click', () => { const p = $('#sandbox'); p.hidden = !p.hidden; if (!p.hidden && !$('#sliders').children.length) renderSliders(); });
  $('#sbReset').addEventListener('click', () => { S.sb = { ...FACT }; S.sbOn = false; renderSliders(); updateSandboxNote(); renderBoard(); if (S.detail) renderDrawer(); });
  $('#csvBtn').addEventListener('click', exportCSV);
  $('#cmpBtn').addEventListener('click', renderCompare);
  $('#cmpClose').addEventListener('click', () => { $('#cmpModal').hidden = true; });
  $('#cmpModal').addEventListener('click', e => { if (e.target.id === 'cmpModal') $('#cmpModal').hidden = true; });
  $('#palInput').addEventListener('input', () => { palSel = 0; palRender(); });
  $('#palList').addEventListener('click', e => { const li = e.target.closest('li[data-i]'); if (li && palHits[+li.dataset.i]) { palClose(); openDetail(palHits[+li.dataset.i].slug); } });
  D.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('#palette').hidden ? palOpen() : palClose(); return; }
    if ($('#palette').hidden) { if (e.key === 'Escape') { if (!$('#cmpModal').hidden) $('#cmpModal').hidden = true; else if (S.detail) closeDetail(); } return; }
    if (e.key === 'Escape') palClose();
    else if (e.key === 'ArrowDown') { e.preventDefault(); palSel = Math.min(palSel + 1, palHits.length - 1); palRender(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); palSel = Math.max(palSel - 1, 0); palRender(); }
    else if (e.key === 'Enter' && palHits[palSel]) { palClose(); openDetail(palHits[palSel].slug); }
  });
  addEventListener('hashchange', () => { readHash(); render(); });
  render();
}
init();
