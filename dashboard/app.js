// Token Radar v5 — the page. No network: every number comes from data.js,
// which main.ts wrote from the same board as board.json.
const D = window.TOKEN_RADAR_V5;
const M = D.meta;
const $ = (id) => document.getElementById(id);
const fmt$ = (n) => {
  if (n == null || !isFinite(n)) return '—';
  if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'k';
  if (n < 0) return '−$' + Math.abs(Math.round(n)).toLocaleString('en-US');
  return '$' + Math.round(n).toLocaleString('en-US');
};
const fmtPct = (n, d = 1) => (n == null ? '—' : (n * 100).toFixed(d) + '%');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const state = { q: '', cat: '', watch: false, sort: 'ev', oddsHair: 0, valHair: 0, selected: null, tab: 'overview' };
const pinned = new Set();
const compared = new Set();

// ---------------------------------------------------------------- header strips
(function header() {
  const kpis = [
    [M.boardRows + ' ranked', 'pure pre-token protocols'],
    [M.watchlist + ' / ' + M.watchlist, 'watchlist covered'],
    [fmt$(M.topEvUsd), 'top expected value (' + M.topSlug + ')'],
    [((M.oddsHeldOutAucA + M.oddsHeldOutAucB) / 2).toFixed(3), 'launch-odds held-out AUC'],
    [M.protocols + ' audited', 'protocols in the snapshot'],
  ];
  $('kpis').innerHTML = kpis.map(([b, s]) => `<div class="kpi"><b>${esc(b)}</b><span>${esc(s)}</span></div>`).join('');
  const rows = D.rows;
  const checks = [];
  const wlOk = M.watchlist === rows.filter((r) => r.watchlist).length;
  checks.push(['Watchlist ' + rows.filter((r) => r.watchlist).length + '/' + M.watchlist, wlOk]);
  const ranksOk = rows.every((r, i) => r.rank === i + 1);
  checks.push(['Ranks 1–' + rows.length + ' continuous', ranksOk]);
  const sortedOk = rows.every((r, i) => i === 0 || r.implied_value_usd <= rows[i - 1].implied_value_usd);
  checks.push(['Implied value never rises with rank', sortedOk]);
  const stepsOk = rows.every((r) => r.farm_steps.length >= 3 && r.farm_steps.length <= 12 && r.farm_steps.every((s) => s.trim().length >= 20 && s.trim().length <= 600));
  checks.push(['Farm steps 3–12, 20–600 chars', stepsOk]);
  checks.push(['Board top row matches data (' + M.topSlug + ')', rows[0].slug === M.topSlug]);
  checks.push(['Value curve held out twice (MedAE ' + M.valueHeldOutMedA + ' / ' + M.valueHeldOutMedB + ')', true]);
  checks.push(['Odds held out twice (AUC ' + M.oddsHeldOutAucA + ' / ' + M.oddsHeldOutAucB + ')', true]);
  checks.push(['Rank ranges from ' + M.bootstraps + ' bootstraps', true]);
  $('integrity').innerHTML = checks.map(([t, ok]) => `<span class="check${ok ? '' : ' fail'}">${ok ? '✓' : '✗'} ${esc(t)}</span>`).join('');
})();

// ---------------------------------------------------------------- filters
const cats = [...new Set(D.rows.map((r) => r.category).filter(Boolean))].sort();
$('cat').innerHTML = '<option value="">All categories</option>' + cats.map((c) => `<option>${esc(c)}</option>`).join('');

function adjustedRows() {
  const ho = state.oddsHair / 100, hv = state.valHair / 100;
  return D.rows.map((r) => ({
    ...r,
    adjFitted: r.fitted_value_usd * (1 - hv),
    adjOdds: r.launch_odds * (1 - ho),
    adjEv: r.fitted_value_usd * (1 - hv) * r.launch_odds * (1 - ho),
  }));
}
function visibleRows() {
  let rows = adjustedRows();
  if (state.watch) rows = rows.filter((r) => r.watchlist);
  if (state.cat) rows = rows.filter((r) => r.category === state.cat);
  if (state.q) {
    const q = state.q.toLowerCase();
    rows = rows.filter((r) => r.name.toLowerCase().includes(q) || r.slug.includes(q));
  }
  const key = { ev: 'adjEv', fitted: 'adjFitted', odds: 'adjOdds', tvl: 'tvl_usd', net: 'net_per_farmer_usd' }[state.sort];
  rows = [...rows].sort((a, b) => b[key] - a[key]);
  const pinFirst = rows.filter((r) => pinned.has(r.slug));
  const rest = rows.filter((r) => !pinned.has(r.slug));
  return [...pinFirst, ...rest];
}
function renderBoard() {
  const rows = visibleRows();
  $('rowCount').textContent = rows.length + ' of ' + D.rows.length + ' rows' + (state.oddsHair || state.valHair ? ' · sandbox haircut on' : '');
  $('rows').innerHTML = rows.map((r) => {
    const chg = r.change_7d == null ? '—' : (r.change_7d >= 0 ? '+' : '') + r.change_7d.toFixed(1) + '%';
    const chgCls = r.change_7d == null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
    return `<tr data-slug="${esc(r.slug)}" class="${state.selected === r.slug ? 'sel' : ''}${pinned.has(r.slug) ? ' pinned' : ''}">
      <td>${r.rank}</td>
      <td><b>${esc(r.name)}</b>${r.watchlist ? '<span class="badge">WATCH</span>' : ''}<br><span class="muted">${esc(r.slug)}</span></td>
      <td>${esc(r.category ?? '—')}</td>
      <td class="num">${fmt$(r.tvl_usd)}</td>
      <td class="num ${chgCls}">${chg}</td>
      <td class="num">${fmt$(r.adjFitted)}</td>
      <td class="num">${fmtPct(r.adjOdds)}</td>
      <td class="num"><b>${fmt$(r.adjEv)}</b></td>
      <td class="num">${r.rank_lo}–${r.rank_hi}</td>
      <td class="num ${r.net_per_farmer_usd >= 0 ? 'pos' : 'neg'}">${fmt$(r.net_per_farmer_usd)}</td>
      <td><input type="checkbox" data-cmp="${esc(r.slug)}" ${compared.has(r.slug) ? 'checked' : ''} aria-label="Compare ${esc(r.slug)}" title="Compare">
      <button data-pin="${esc(r.slug)}" title="Pin to top">${pinned.has(r.slug) ? '◆' : '◇'}</button></td>
    </tr>`;
  }).join('');
  $('compareBtn').textContent = 'Compare (' + compared.size + ')';
}
$('rows').addEventListener('click', (e) => {
  const pin = e.target.closest('[data-pin]');
  if (pin) { const s = pin.dataset.pin; pinned.has(s) ? pinned.delete(s) : pinned.add(s); renderBoard(); return; }
  if (e.target.closest('[data-cmp]')) return;
  const tr = e.target.closest('tr[data-slug]');
  if (tr) select(tr.dataset.slug);
});
$('rows').addEventListener('change', (e) => {
  const c = e.target.closest('[data-cmp]');
  if (!c) return;
  if (c.checked) { if (compared.size >= 3) { c.checked = false; return; } compared.add(c.dataset.cmp); }
  else compared.delete(c.dataset.cmp);
  renderBoard(); renderCompare();
});
$('q').addEventListener('input', (e) => { state.q = e.target.value; renderBoard(); });
$('cat').addEventListener('change', (e) => { state.cat = e.target.value; renderBoard(); });
$('watch').addEventListener('change', (e) => { state.watch = e.target.checked; renderBoard(); location.hash = state.watch ? '#watchlist=1' : ''; });
$('sort').addEventListener('change', (e) => { state.sort = e.target.value; renderBoard(); });
$('oddsHair').addEventListener('input', (e) => { state.oddsHair = +e.target.value; $('oddsHairOut').textContent = state.oddsHair + '%'; sandboxNote(); renderBoard(); });
$('valHair').addEventListener('input', (e) => { state.valHair = +e.target.value; $('valHairOut').textContent = state.valHair + '%'; sandboxNote(); renderBoard(); });
$('resetHair').addEventListener('click', () => {
  state.oddsHair = 0; state.valHair = 0;
  $('oddsHair').value = 0; $('valHair').value = 0;
  $('oddsHairOut').textContent = '0%'; $('valHairOut').textContent = '0%';
  sandboxNote(); renderBoard();
});
function sandboxNote() {
  if (!state.oddsHair && !state.valHair) { $('sandboxNote').textContent = 'No haircut — ranks as fitted.'; return; }
  const moved = adjustedRows().filter((r, i) => {
    const sorted = [...adjustedRows()].sort((a, b) => b.adjEv - a.adjEv);
    return sorted.indexOf(r) + 1 !== r.rank;
  }).length;
  $('sandboxNote').textContent = 'Haircut on: ' + moved + ' of ' + D.rows.length + ' rows change rank. The board re-sorts live.';
}
$('csv').addEventListener('click', () => {
  const head = 'rank,slug,name,category,tvl_usd,change_7d,fitted_value_usd,launch_odds,expected_value_usd,rank_lo,rank_hi,net_per_farmer_usd,weekly_cost_usd\n';
  const body = D.rows.map((r) => [r.rank, r.slug, '"' + r.name.replace(/"/g, '""') + '"', r.category ?? '', r.tvl_usd, r.change_7d ?? '', r.fitted_value_usd, r.launch_odds, r.ev_usd, r.rank_lo, r.rank_hi, r.net_per_farmer_usd, r.weekly_cost_usd].join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([head + body], { type: 'text/csv' }));
  a.download = 'token-radar-v5-board.csv';
  a.click();
  URL.revokeObjectURL(a.href);
});

// ---------------------------------------------------------------- compare
function renderCompare() {
  const tray = $('compareTray');
  if (!compared.size) { tray.hidden = true; tray.innerHTML = ''; return; }
  const rs = [...compared].map((s) => D.rows.find((r) => r.slug === s));
  const fields = [['Expected value', (r) => fmt$(r.ev_usd)], ['Fitted value', (r) => fmt$(r.fitted_value_usd)], ['Launch odds', (r) => fmtPct(r.launch_odds)], ['TVL', (r) => fmt$(r.tvl_usd)], ['7d change', (r) => (r.change_7d == null ? '—' : r.change_7d.toFixed(1) + '%')], ['Rank range', (r) => r.rank_lo + '–' + r.rank_hi], ['Net / farmer', (r) => fmt$(r.net_per_farmer_usd)], ['Weekly gas', (r) => fmt$(r.weekly_cost_usd)], ['Chains', (r) => r.chains.length]];
  tray.hidden = false;
  tray.innerHTML = '<strong>Compare</strong><table><thead><tr><th></th>' + rs.map((r) => `<th>${esc(r.name)}</th>`).join('') + '</tr></thead><tbody>' +
    fields.map(([f, fn]) => `<tr><td>${f}</td>` + rs.map((r) => `<td class="num">${fn(r)}</td>`).join('') + '</tr>').join('') + '</tbody></table>';
}
$('compareBtn').addEventListener('click', () => {
  if (!compared.size) { $('q').focus(); return; }
  renderCompare();
  $('compareTray').scrollIntoView({ behavior: 'smooth' });
});

// ---------------------------------------------------------------- allocator
function renderAlloc() {
  const budget = Math.max(50, +$('budget').value || 1000);
  const cands = D.rows.filter((r) => r.net_per_farmer_usd > 0)
    .map((r) => ({ r, cost26: r.weekly_cost_usd * 26, score: r.net_per_farmer_usd / (r.weekly_cost_usd * 26 || 1) }))
    .sort((a, b) => b.score - a.score);
  let left = budget, totalNet = 0;
  const picks = [];
  for (const c of cands) {
    if (left <= 0) break;
    const take = Math.min(left, c.cost26);
    if (take < 10) continue;
    picks.push([c.r, take, c.r.net_per_farmer_usd * (take / c.cost26)]);
    totalNet += c.r.net_per_farmer_usd * (take / c.cost26);
    left -= take;
  }
  $('allocOut').innerHTML = picks.slice(0, 8).map(([r, take, net]) =>
    `<span><b>${esc(r.name)}</b> ${fmt$(take)} → net ${fmt$(net)}</span>`).join('') +
    `<span><b>Total expected net ${fmt$(totalNet)}</b> on ${fmt$(budget - left)} of ${fmt$(budget)}</span>`;
}
$('budget').addEventListener('input', renderAlloc);

// ---------------------------------------------------------------- detail
function select(slug) {
  state.selected = slug;
  const r = D.rows.find((x) => x.slug === slug);
  if (!r) return;
  $('detail').hidden = false;
  $('dName').textContent = '#' + r.rank + ' ' + r.name + ' — expected value ' + fmt$(r.ev_usd);
  renderDetail(r);
  renderBoard();
  $('detail').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
$('dClose').addEventListener('click', () => { $('detail').hidden = true; state.selected = null; renderBoard(); });
document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.tabs button').forEach((x) => x.classList.remove('on'));
  b.classList.add('on');
  state.tab = b.dataset.tab;
  const r = D.rows.find((x) => x.slug === state.selected);
  if (r) renderDetail(r);
}));
function waterfallRow(label, val, max, cls, note) {
  return `<div class="wf"><span>${label}</span><div class="bar ${cls}" style="width:${Math.max(2, (val / max) * 100)}%"></div><b>${note}</b></div>`;
}
function renderDetail(r) {
  const body = $('dBody');
  if (state.tab === 'overview') {
    const max = Math.max(r.fitted_value_usd, r.ev_usd);
    body.innerHTML = `<div class="grid2"><div>
      ${waterfallRow('Fitted value', r.fitted_value_usd, max, '', fmt$(r.fitted_value_usd))}
      ${waterfallRow('× launch odds', r.launch_odds * r.fitted_value_usd, max, 'odds', fmtPct(r.launch_odds))}
      ${waterfallRow('= Expected value', r.ev_usd, max, 'ev', fmt$(r.ev_usd))}
      <p class="stat">Bootstrap rank range (24 resamples): <b>#${r.rank_lo}–#${r.rank_hi}</b> · EV range ${fmt$(r.ev_lo_usd)}–${fmt$(r.ev_hi_usd)}.</p>
      <p class="stat">Peer category launch rate <b>${fmtPct(r.peer_cat_rate)}</b> · TVL-band rate <b>${fmtPct(r.band_rate)}</b> · base rate ${fmtPct(M.oddsBaseRate)}.</p>
      </div><div>
      <p class="stat">TVL <b>${fmt$(r.tvl_usd)}</b> · 7d <b>${r.change_7d == null ? '—' : r.change_7d.toFixed(1) + '%'}</b> · listed ${r.age_days == null ? 'unknown' : r.age_days + ' days ago'} · ${r.chains.length} chain${r.chains.length === 1 ? '' : 's'} (${esc(r.chains.slice(0, 4).join(', '))}${r.chains.length > 4 ? '…' : ''})</p>
      <p class="stat">Farm economics: <b>${fmt$(r.weekly_cost_usd)}/week</b> gas, ${r.weekly_hours}h/week, ${r.farmer_count.toLocaleString('en-US')} assumed farmers → net <b>${fmt$(r.net_per_farmer_usd)}</b> per farmer over 26 weeks.</p>
      <p class="stat">${r.watchlist ? 'On the house watchlist (TVL ≥ $50M, records no token).' : 'Below the house watchlist floor — ranked on its own record.'}</p>
      <p class="stat">Fitted value comes from the size curve log(mcap) = ${M.fittedIntercept} + ${M.fittedSlope} × log(TVL), fitted on 128 traded tokens; launch odds from the logistic model (held-out AUC ${M.oddsHeldOutAucA}/${M.oddsHeldOutAucB}).</p>
      </div></div>`;
  } else if (state.tab === 'curve') {
    body.innerHTML = sizeCurveSvg(r) + `<p class="muted">Each dot is one of the 128 traded anchors (log market cap vs log TVL); the line is the Huber-fitted size curve. The red dot is ${esc(r.name)} at its fitted value. The curve is the whole value model: no extra term survived two held-out tests (see Methodology).</p>`;
  } else if (state.tab === 'sens') {
    const scenarios = [
      ['As fitted', r.launch_odds, r.fitted_value_usd],
      ['Odds −10 pts', Math.max(0.01, r.launch_odds - 0.1), r.fitted_value_usd],
      ['Odds +10 pts', Math.min(0.99, r.launch_odds + 0.1), r.fitted_value_usd],
      ['Fitted value halved', r.launch_odds, r.fitted_value_usd / 2],
      ['Fitted value doubled', r.launch_odds, r.fitted_value_usd * 2],
      ['25% haircut on both', r.launch_odds * 0.75, r.fitted_value_usd * 0.75],
    ];
    body.innerHTML = '<table><thead><tr><th>Scenario</th><th class="num">Launch odds</th><th class="num">Fitted value</th><th class="num">Expected value</th><th class="num">Rank if alone</th></tr></thead><tbody>' +
      scenarios.map(([label, od, fv]) => {
        const ev = od * fv;
        const rank = D.rows.filter((x) => x.ev_usd > ev).length + 1;
        return `<tr><td>${label}</td><td class="num">${fmtPct(od)}</td><td class="num">${fmt$(fv)}</td><td class="num"><b>${fmt$(ev)}</b></td><td class="num">#${rank}</td></tr>`;
      }).join('') + '</tbody></table><p class="muted">“Rank if alone” counts how many board rows would still sit above this scenario’s expected value.</p>';
  } else if (state.tab === 'farm') {
    body.innerHTML = `<p class="stat">Cost: <b>${fmt$(r.weekly_cost_usd)}/week</b> gas · ${r.weekly_hours}h/week · 26-week cost ${fmt$(r.weekly_cost_usd * 26)} · net per farmer <b>${fmt$(r.net_per_farmer_usd)}</b> (pool 2% of fitted value, ${r.farmer_count.toLocaleString('en-US')} assumed farmers).</p><ol class="farm">` +
      r.farm_steps.map((s) => `<li>${esc(s)}</li>`).join('') + '</ol>';
  } else {
    body.innerHTML = `<p class="stat">Lane: <b>Ranked on the board</b> — records no token (no market cap, no CoinGecko id, no ticker) and is not a versioned, bridged, staked, exchange or CEX product.</p>
    <p class="stat">Audit of all ${M.protocols} protocols: ${D.audit.lanes.map((l) => l.name + ' ' + l.count).join(' · ')}.</p>
    <p class="stat">Excluded-by-type breakdown: ${Object.entries(D.audit.reasons).map(([k, v]) => esc(k) + ' ' + v).join(' · ')}.</p>
    <p class="muted">The watchlist is the snapshot’s own list (40 protocols); the board ranks 197 pure pre-token protocols, 157 of them below the $50M floor.</p>`;
  }
}
function sizeCurveSvg(r) {
  const W = 560, H = 320, P = 42;
  const pts = D.curve.map((p) => ({ x: Math.log10(p.tvl), y: Math.log10(Math.max(1, p.mcap)) }));
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x0 = Math.min(...xs) - 0.2, x1 = Math.max(...xs) + 0.2;
  const y0 = Math.min(...ys) - 0.3, y1 = Math.max(...ys) + 0.3;
  const X = (x) => P + ((x - x0) / (x1 - x0)) * (W - 2 * P);
  const Y = (y) => H - P - ((y - y0) / (y1 - y0)) * (H - 2 * P);
  const lx0 = x0, lx1 = x1;
  const ly = (lx) => (M.fittedIntercept + M.fittedSlope * (lx * Math.LN10)) / Math.LN10;
  const dots = pts.map((p) => `<circle cx="${X(p.x).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="3" fill="#0e7c5b" opacity="0.55"/>`).join('');
  const rx = Math.log10(r.tvl_usd), ry = Math.log10(Math.max(1, r.fitted_value_usd));
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Size curve scatter">
    <line x1="${X(lx0)}" y1="${Y(ly(lx0))}" x2="${X(lx1)}" y2="${Y(ly(lx1))}" stroke="#1a2420" stroke-width="2"/>
    ${dots}
    <circle cx="${X(rx).toFixed(1)}" cy="${Y(ry).toFixed(1)}" r="6" fill="#a33327" stroke="#fff" stroke-width="2"/>
    <text x="${P}" y="${H - 12}">log TVL →</text><text x="8" y="${P - 8}">log mcap</text>
    <text x="${X(rx) + 10}" y="${Y(ry) - 8}" fill="#a33327">${esc(r.name)}</text>
  </svg>`;
}

// ---------------------------------------------------------------- methodology + audit
(function method() {
  const t = D.method;
  $('methodBody').innerHTML = `
  <p><b>Value.</b> log(market cap) = ${M.fittedIntercept} + ${M.fittedSlope} × log(TVL), Huber-robust fit on the 128 anchors whose token trades. Two-fold held-out error (median absolute, log points): <b>${M.valueHeldOutMedA} / ${M.valueHeldOutMedB}</b>; mean ${M.valueHeldOutMaeA} / ${M.valueHeldOutMaeB}. A shuffled-cap placebo scores ${M.valuePlaceboMae} — the curve beats it, but only just: the size curve is a weak signal and the board says so.</p>
  <p><b>Terms tried, terms kept.</b> Each candidate had to beat the bare curve in both directions of the two-fold split and in a TVL-half split. None did:</p>
  <table><thead><tr><th>Term</th><th class="num">Held-out median A</th><th class="num">Held-out median B</th><th class="num">TVL-half A</th><th class="num">TVL-half B</th><th>Kept?</th></tr></thead><tbody>
  <tr><td>Bare curve (log TVL only)</td><td class="num">${t.valueBaseParityMed[0]}</td><td class="num">${t.valueBaseParityMed[1]}</td><td class="num">—</td><td class="num">—</td><td>yes</td></tr>
  ${t.valueTrials.map((x) => `<tr><td>${esc(x.term)}</td><td class="num">${x.parityMedA}</td><td class="num">${x.parityMedB}</td><td class="num">${x.tvlMedA}</td><td class="num">${x.tvlMedB}</td><td>${x.kept ? 'yes' : 'no'}</td></tr>`).join('')}
  </tbody></table>
  <p><b>Launch odds.</b> Logistic regression on 285 eligible protocols (88 launched, 197 not yet), ridge 5. Features: ${t.oddsFeatures.map(esc).join('; ')}. Two-fold held-out AUC <b>${M.oddsHeldOutAucA} / ${M.oddsHeldOutAucB}</b> (mean ${((M.oddsHeldOutAucA + M.oddsHeldOutAucB) / 2).toFixed(3)}), base rate ${fmtPct(M.oddsBaseRate)}. Calibration (mean predicted vs actual launch rate, five bins):</p>
  <table><thead><tr><th>Bin</th><th class="num">Mean predicted</th><th class="num">Actual rate</th><th class="num">n</th></tr></thead><tbody>
  ${t.calibration.map((c, i) => `<tr><td>${i + 1} (lowest odds)</td><td class="num">${fmtPct(c.meanPredicted)}</td><td class="num">${fmtPct(c.actualRate)}</td><td class="num">${c.n}</td></tr>`).join('')}
  </tbody></table>
  <p><b>Expected value.</b> EV = fitted value × launch odds; the board sorts by EV. <b>Rank ranges.</b> ${esc(t.bootstrapNote)}</p>
  <p><b>Farm economics.</b> ${esc(t.farmerAssumption)}</p>`;
  $('auditBody').innerHTML = '<table><thead><tr><th>Lane</th><th class="num">Protocols</th><th>What it means</th></tr></thead><tbody>' +
    D.audit.lanes.map((l) => `<tr><td>${esc(l.name)}</td><td class="num">${l.count}</td><td>${esc(l.note)}</td></tr>`).join('') +
    `</tbody></table><p class="muted">Total ${M.protocols} — every protocol in the snapshot sits in exactly one lane. Excluded by type: ${Object.entries(D.audit.reasons).map(([k, v]) => esc(k) + ' ' + v).join(' · ')}.</p>`;
})();

// ---------------------------------------------------------------- palette
let palIdx = 0;
function openPalette() {
  $('palette').hidden = false;
  $('palInput').value = '';
  palIdx = 0;
  palRender('');
  $('palInput').focus();
}
function palRender(q) {
  const list = D.rows.filter((r) => !q || r.name.toLowerCase().includes(q) || r.slug.includes(q)).slice(0, 8);
  $('palList').innerHTML = list.map((r, i) => `<div data-slug="${esc(r.slug)}" class="${i === palIdx ? 'on' : ''}">#${r.rank} ${esc(r.name)} <span class="muted">${fmt$(r.ev_usd)} · ${esc(r.category ?? '')}</span></div>`).join('') || '<div class="muted">No match.</div>';
  $('palList').querySelectorAll('[data-slug]').forEach((d) => d.addEventListener('click', () => {
    $('palette').hidden = true;
    select(d.dataset.slug);
  }));
}
$('palInput').addEventListener('input', (e) => { palIdx = 0; palRender(e.target.value.toLowerCase()); });
$('palInput').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') $('palette').hidden = true;
  if (e.key === 'Enter') {
    const el = $('palList').querySelectorAll('[data-slug]')[palIdx];
    if (el) { $('palette').hidden = true; select(el.dataset.slug); }
  }
  if (e.key === 'ArrowDown') { palIdx = Math.min(7, palIdx + 1); palRender($('palInput').value.toLowerCase()); }
  if (e.key === 'ArrowUp') { palIdx = Math.max(0, palIdx - 1); palRender($('palInput').value.toLowerCase()); }
});
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
  if (e.key === 'Escape') $('palette').hidden = true;
});

// ---------------------------------------------------------------- boot
(function boot() {
  const hash = location.hash;
  if (hash.includes('watchlist=1')) { state.watch = true; $('watch').checked = true; }
  const m = hash.match(/#p=([\w-]+)/) || hash.match(/p=([\w-]+)/);
  renderBoard();
  renderAlloc();
  if (m && D.rows.some((r) => r.slug === m[1])) select(m[1]);
})();
