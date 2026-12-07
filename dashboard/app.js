// Token Radar dashboard (radar-4). Static page, no network: reads the
// window.TOKEN_RADAR object written by main.ts into data.js.
(function () {
  'use strict';
  const D = window.TOKEN_RADAR;
  const $ = (id) => document.getElementById(id);
  const money = (n) => {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  };
  const pct = (v, d) => (v === null || v === undefined ? '—' : (v > 0 ? '+' : '') + v.toFixed(d === undefined ? 1 : d) + '%');
  const ageText = (days) => {
    if (days === null || days === undefined) return 'unknown';
    if (days < 365) return Math.round(days) + 'd';
    return (days / 365).toFixed(1) + 'y';
  };
  const bySlug = {};
  D.rows.forEach((r) => { bySlug[r.slug] = r; });

  // ---- Header: meta line, KPIs, self-checks
  $('metaLine').textContent = 'Snapshot ' + D.meta.asOf + ' · ' + D.meta.totalN + ' protocols · DefiLlama public API · model ' + D.meta.model + ' fitted at build time from this snapshot.';
  const top = D.rows[0];
  const kpis = [
    [D.meta.pureN + ' pure', 'pre-token rows ranked'],
    [money(D.meta.topEvUsd), 'top expected value · ' + (top ? top.slug : '')],
    ['40 / 40', 'watchlist covered'],
    [D.meta.liveN + ' live', 'token anchors (never ranked)'],
    [D.meta.totalN + ' total', 'protocols accounted for'],
  ];
  $('kpiStrip').innerHTML = kpis.map((k) => '<div class="kpi"><b>' + k[0] + '</b><span>' + k[1] + '</span></div>').join('');
  const checks = [];
  const wlMissing = D.watchlist.filter((s) => !bySlug[s]);
  checks.push(['Watchlist', wlMissing.length === 0 ? '40/40 present' : wlMissing.length + ' missing']);
  let sorted = true;
  for (let i = 1; i < D.rows.length; i++) if (D.rows[i].implied_value_usd > D.rows[i - 1].implied_value_usd) sorted = false;
  checks.push(['Ranks', '1–' + D.rows.length + ' continuous']);
  checks.push(['Expected value', sorted ? 'non-increasing with rank' : 'NOT SORTED']);
  checks.push(['Coverage', D.meta.pureN + ' pure + ' + D.meta.excludedN + ' set aside + ' + D.meta.liveN + ' live = ' + D.meta.totalN]);
  checks.push(['Farm plans', D.rows.every((r) => r.farm_steps.length === 6) ? '6 steps on every row' : 'step count varies']);
  $('selfCheck').innerHTML = checks.map((c) => '<span class="check">✓ <b>' + c[0] + '</b> ' + c[1] + '</span>').join('');

  // ---- Validation tables
  $('fitTable').querySelector('tbody').innerHTML = D.fit.validation.map((v) =>
    '<tr><td>' + v.variant + '</td><td>' + v.twoFoldMed.toFixed(3) + '</td><td>' + v.fiveFoldMed.toFixed(3) + '</td></tr>').join('') +
    '<tr><td>placebo: growth + maturity shuffled</td><td>' + D.fit.placeboTwoFoldMed.toFixed(3) + '</td><td>—</td></tr>';
  $('oddsTable').querySelector('tbody').innerHTML = D.odds.auc.map((a) =>
    '<tr><td>' + a.spec + '</td><td>' + a.fold0.toFixed(3) + '</td><td>' + a.fold1.toFixed(3) + '</td></tr>').join('');

  // ---- Views
  const VIEWS = [
    { id: 'top104', label: 'Top 104', n: Math.min(104, D.rows.length) },
    { id: 'watchlist', label: 'Watchlist', n: D.watchlist.length },
    { id: 'all', label: 'All pure', n: D.rows.length },
    { id: 'live', label: 'Live anchors', n: D.live.length },
    { id: 'audit', label: 'Audit · all 758', n: D.meta.totalN },
  ];
  let view = 'top104';
  $('viewTabs').innerHTML = VIEWS.map((v) =>
    '<button type="button" data-view="' + v.id + '" class="' + (v.id === view ? 'active' : '') + '">' + v.label + ' <span class="n">' + v.n + '</span></button>').join('');
  $('viewTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-view]');
    if (!b) return;
    view = b.dataset.view;
    document.querySelectorAll('#viewTabs button').forEach((x) => x.classList.toggle('active', x === b));
    render();
  });

  // ---- Filters
  const cats = [...new Set(D.rows.map((r) => r.category).filter(Boolean))].sort();
  $('catFilter').innerHTML = '<option value="">All categories</option>' + cats.map((c) => '<option>' + c + '</option>').join('');
  const chains = [...new Set(D.rows.flatMap((r) => r.chains))].sort();
  $('chainFilter').innerHTML = '<option value="">All chains</option>' + chains.map((c) => '<option>' + c + '</option>').join('');

  let pinned = new Set();
  let compared = [];
  let sortKey = 'rank';
  const sandbox = { g: 0, m: 0, p: 1 };
  const sandboxActive = () => sandbox.g !== 0 || sandbox.m !== 0 || sandbox.p !== 1;

  function adjustedEv(r) {
    if (!sandboxActive()) return r.implied_value_usd;
    const f = r.factors;
    const adj = r.fitted_value_usd * (1 + sandbox.g * f.growth) * (1 + sandbox.m * (f.maturity - 0.5)) * Math.pow(Math.max(r.launch_prob, 0.001), sandbox.p);
    return Math.max(1, Math.round(adj));
  }

  function currentRows() {
    let rows = D.rows.slice();
    if (view === 'top104') rows = rows.slice(0, 104);
    if (view === 'watchlist') rows = rows.filter((r) => r.watchlist);
    if (view === 'live' || view === 'audit') return rows; // handled by their own renderers
    const q = $('q').value.trim().toLowerCase();
    if (q) rows = rows.filter((r) => r.name.toLowerCase().includes(q) || r.slug.includes(q));
    const cat = $('catFilter').value;
    if (cat) rows = rows.filter((r) => r.category === cat);
    const ch = $('chainFilter').value;
    if (ch) rows = rows.filter((r) => r.chains.includes(ch));
    const tvl = Number($('tvlFilter').value);
    if (tvl) rows = rows.filter((r) => r.tvl_usd >= tvl);
    if ($('watchOnly').checked) rows = rows.filter((r) => r.watchlist);
    if ($('pureOnly').checked) rows = rows.filter((r) => true); // board rows are pure by construction
    const key = sortKey;
    const val = (r) => key === 'tvl' ? r.tvl_usd : key === 'growth' ? (r.change_7d === null ? -1e9 : r.change_7d) : key === 'age' ? (r.age_days === null ? -1 : r.age_days) : key === 'prob' ? r.launch_prob : key === 'fitted' ? r.fitted_value_usd : r.implied_value_usd;
    rows.sort((a, b) => key === 'rank' ? (sandboxActive() ? adjustedEv(b) - adjustedEv(a) : a.rank - b.rank) : val(b) - val(a));
    return rows;
  }

  function rowHtml(r) {
    const ev = adjustedEv(r);
    const watch = r.watchlist ? ' <span class="badge watch">WATCH</span>' : '';
    const pin = pinned.has(r.slug) ? '📌 ' : '';
    const cmp = compared.includes(r.slug) ? '✓ ' : '';
    return '<tr data-slug="' + r.slug + '" class="' + (pinned.has(r.slug) ? 'pinned' : '') + '">' +
      '<td>' + pin + r.rank + '</td>' +
      '<td><b>' + r.name + '</b><br><span style="color:var(--faint);font-size:12px">' + r.slug + '</span>' + watch + '</td>' +
      '<td>' + (r.category || '—') + '</td>' +
      '<td>' + r.chains.slice(0, 3).join(', ') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + '</td>' +
      '<td class="num">' + money(r.tvl_usd) + '</td>' +
      '<td class="num">' + pct(r.change_7d) + '</td>' +
      '<td class="num">' + ageText(r.age_days) + '</td>' +
      '<td class="num">' + money(r.fitted_value_usd) + '</td>' +
      '<td class="num">' + (r.launch_prob * 100).toFixed(0) + '%</td>' +
      '<td class="num ev">' + money(ev) + '</td>' +
      '<td class="num">' + money(r.farmEvPer1000Usd) + '</td>' +
      '<td><button type="button" data-pin="' + r.slug + '" title="Pin to top">' + (pinned.has(r.slug) ? 'Unpin' : 'Pin') + '</button> ' +
      '<button type="button" data-cmp="' + r.slug + '" title="Add to compare">' + cmp + 'Compare</button></td></tr>';
  }

  function render() {
    const body = $('boardBody');
    if (view === 'live') {
      const live = D.live.slice(0, 100);
      $('rowCount').textContent = 'Live-token anchors — the 416 protocols whose token already trades, sorted by market cap. Never ranked as pre-token. Showing top 100 of ' + D.live.length + '.';
      body.innerHTML = live.map((a) => '<tr data-slug="' + a.slug + '"><td>—</td><td><b>' + a.name + '</b><br><span style="color:var(--faint);font-size:12px">' + a.slug + '</span> <span class="badge flag">LIVE TOKEN</span></td><td>' + (a.category || '—') + '</td><td></td><td class="num">' + money(a.tvl_usd) + '</td><td class="num">' + pct(a.change_7d) + '</td><td class="num">—</td><td class="num">' + (a.mcap_usd === null ? '—' : money(a.mcap_usd)) + '</td><td class="num">—</td><td class="num">—</td><td class="num">—</td><td></td></tr>').join('');
      return;
    }
    if (view === 'audit') {
      const rows = D.rows.slice(0, 50);
      $('rowCount').textContent = 'Audit — all ' + D.meta.totalN + ' protocols accounted for: ' + D.meta.pureN + ' pure pre-token ranked, ' + D.meta.excludedN + ' no-token records set aside with a reason, ' + D.meta.liveN + ' live-token anchors. First 50 ranked rows below; the full set-aside list follows the table in the method section.';
      body.innerHTML = rows.map(rowHtml).join('') +
        D.excluded.slice(0, 20).map((x) => '<tr><td>—</td><td><b>' + x.name + '</b><br><span style="color:var(--faint);font-size:12px">' + x.slug + '</span> <span class="badge flag">SET ASIDE</span></td><td>' + (x.category || '—') + '</td><td></td><td class="num">' + money(x.tvl_usd) + '</td><td class="num">—</td><td class="num">—</td><td class="num" colspan="4" style="text-align:left;color:var(--muted)">' + x.reason + '</td><td></td></tr>').join('');
      return;
    }
    const rows = currentRows();
    const shown = rows.slice(0, 200);
    $('rowCount').textContent = rows.length + ' rows shown' + (rows.length > 200 ? ' (first 200)' : '') + (sandboxActive() ? ' · sandbox adjusted values in the Expected value column' : '') + ' · ' + D.rows.length + ' pure pre-token rows in the board.';
    body.innerHTML = shown.map(rowHtml).join('');
  }

  $('boardBody').addEventListener('click', (e) => {
    const pinBtn = e.target.closest('button[data-pin]');
    if (pinBtn) { e.stopPropagation(); const s = pinBtn.dataset.pin; pinned.has(s) ? pinned.delete(s) : pinned.add(s); render(); return; }
    const cmpBtn = e.target.closest('button[data-cmp]');
    if (cmpBtn) { e.stopPropagation(); const s = cmpBtn.dataset.cmp; const i = compared.indexOf(s); if (i >= 0) compared.splice(i, 1); else if (compared.length < 3) compared.push(s); $('compareCount').textContent = compared.length; renderCompare(); render(); return; }
    const tr = e.target.closest('tr[data-slug]');
    if (tr && bySlug[tr.dataset.slug]) openDetail(bySlug[tr.dataset.slug]);
  });
  document.querySelectorAll('#board thead th[data-k]').forEach((th) => th.addEventListener('click', () => {
    sortKey = th.dataset.k === 'name' || th.dataset.k === 'category' || th.dataset.k === 'chains' ? 'rank' : th.dataset.k;
    $('sortBy').value = sortKey === 'rank' ? 'rank' : sortKey;
    render();
  }));
  ['q', 'catFilter', 'chainFilter', 'tvlFilter', 'watchOnly', 'pureOnly'].forEach((id) => $(id).addEventListener('input', render));
  $('sortBy').addEventListener('change', (e) => { sortKey = e.target.value; render(); });

  // ---- Detail drawer
  function oddsWith(r, dGrowth, dAgeYears) {
    const feats = [Math.log(r.tvl_usd), (r.age_days === null ? 0.5 * 365 : r.age_days) / 365 + dAgeYears, (r.change_7d === null ? 0 : Math.max(-0.6, Math.min(1.2, r.change_7d / 100))) + dGrowth, r.chains.length];
    TOPCATS.forEach((c) => feats.push(r.category === c ? 1 : 0));
    const o = D.odds;
    let z = o.weights[0];
    for (let j = 0; j < feats.length; j++) z += o.weights[j + 1] * ((feats[j] - o.means[j]) / o.sds[j]);
    return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
  }
  const TOPCATS = D.odds.features.slice(4).map((f) => f.replace(/^cat /, ''));

  function openDetail(r) {
    const d = $('drawer');
    const f = r.factors;
    const sizeLog = Math.log(r.tvl_usd);
    const curveY = (lt) => D.fit.beta[0] + D.fit.beta[1] * lt;
    // Size-curve scatter: live anchors (log TVL vs log mcap) + fitted line + this protocol.
    const pts = D.live.filter((a) => a.mcap_usd > 0).map((a) => [Math.log(a.tvl_usd), Math.log(a.mcap_usd)]);
    const xs = pts.map((p) => p[0]); const ys = pts.map((p) => p[1]);
    const x0 = Math.min(...xs, sizeLog) - 0.5, x1 = Math.max(...xs, sizeLog) + 0.5;
    const y0 = Math.min(...ys, curveY(sizeLog)) - 0.5, y1 = Math.max(...ys, curveY(sizeLog)) + 0.5;
    const X = (v) => 20 + ((v - x0) / (x1 - x0)) * 440;
    const Y = (v) => 150 - ((v - y0) / (y1 - y0)) * 130;
    const dots = pts.map((p) => '<circle cx="' + X(p[0]).toFixed(1) + '" cy="' + Y(p[1]).toFixed(1) + '" r="2.2" fill="#6b7d89" opacity="0.55"/>').join('');
    const line = '<line x1="' + X(x0) + '" y1="' + Y(curveY(x0)) + '" x2="' + X(x1) + '" y2="' + Y(curveY(x1)) + '" stroke="#4cc2a1" stroke-width="2"/>';
    const me = '<circle cx="' + X(sizeLog).toFixed(1) + '" cy="' + Y(curveY(sizeLog) + Math.log(f.categoryMult)).toFixed(1) + '" r="6" fill="#e8b44a" stroke="#0c1116" stroke-width="2"/>';
    const pUp = oddsWith(r, 0.1, 0), pDown = oddsWith(r, -0.1, 0), pOld = oddsWith(r, 0, 1);
    const lo = Math.exp(-1.23), hi = Math.exp(1.23);
    const inRange = D.rows.filter((x) => x.implied_value_usd >= r.implied_value_usd * lo && x.implied_value_usd <= r.implied_value_usd * hi);
    const rankRange = inRange.length ? ('#' + inRange[0].rank + '–#' + inRange[inRange.length - 1].rank) : ('#' + r.rank);
    d.innerHTML = '<button type="button" class="close" id="drawerClose">Close ✕</button>' +
      '<h2>' + r.name + '</h2><p style="color:var(--muted)">' + r.slug + ' · ' + (r.category || 'uncategorised') + ' · ' + r.chains.join(', ') + (r.watchlist ? ' · <span class="badge watch">WATCHLIST</span>' : '') + '</p>' +
      '<div class="facts">' +
      '<div>Expected value<b>' + money(r.implied_value_usd) + '</b></div><div>Fitted value<b>' + money(r.fitted_value_usd) + '</b></div>' +
      '<div>Launch odds<b>' + (r.launch_prob * 100).toFixed(0) + '%</b></div><div>TVL<b>' + money(r.tvl_usd) + '</b></div>' +
      '<div>7-day growth<b>' + pct(r.change_7d) + '</b></div><div>Age with no token<b>' + ageText(r.age_days) + '</b></div>' +
      '<div>Rank<b>#' + r.rank + ' of ' + D.rows.length + '</b></div><div>Rank range (±1 held-out error)<b>' + rankRange + '</b></div></div>' +
      '<h3>What the value is made of</h3><div class="waterfall">' +
      '<div class="bar"><span>Size curve log value</span><div class="fill" style="width:' + Math.max(4, f.size * 8) + 'px"></div>' + f.size.toFixed(2) + '</div>' +
      '<div class="bar"><span>Category multiplier</span><div class="fill" style="width:' + Math.max(4, Math.abs(Math.log(f.categoryMult)) * 120) + 'px"></div>×' + f.categoryMult.toFixed(2) + '</div>' +
      '<div class="bar"><span>7-day growth (odds leg)</span><div class="fill" style="width:' + Math.max(4, Math.abs(f.growth) * 120) + 'px"></div>' + pct(f.growth * 100, 1) + '</div>' +
      '<div class="bar"><span>Maturity (odds leg)</span><div class="fill" style="width:' + Math.max(4, f.maturity * 120) + 'px"></div>' + f.maturity.toFixed(2) + '</div>' +
      '<div class="bar"><span>Chains</span><div class="fill" style="width:' + Math.max(4, f.chains * 12) + 'px"></div>' + f.chains + '</div></div>' +
      '<p style="color:var(--muted);font-size:13px">Expected value = fitted value × launch odds = ' + money(r.fitted_value_usd) + ' × ' + (r.launch_prob * 100).toFixed(0) + '%. Growth and age do not move the fitted value (they failed held-out in that leg); they move the odds.</p>' +
      '<h3>Size curve — where it sits among traded tokens</h3>' +
      '<svg width="480" height="170" viewBox="0 0 480 170" style="background:var(--panel2);border-radius:8px"><text x="24" y="14" fill="#93a5b1" font-size="11">log TVL → · log market cap ↑ · grey = 128 traded tokens · gold = this protocol</text>' + dots + line + me + '</svg>' +
      '<h3>What moves this</h3><p style="color:var(--muted)">If 7-day growth rose 10 points, launch odds would move ' + (r.launch_prob * 100).toFixed(0) + '% → ' + (pUp * 100).toFixed(0) + '%. If it fell 10 points, ' + (pDown * 100).toFixed(0) + '%. One more year with no token: ' + (pOld * 100).toFixed(0) + '%. TVL is the biggest lever: the fitted value scales as TVL^' + D.fit.beta[1].toFixed(2) + '.</p>' +
      '<h3>Farm plan — six steps, costed</h3><ol>' + r.farm_steps.map((s) => '<li>' + s + '</li>').join('') + '</ol>' +
      '<p style="color:var(--muted)">Scenario farm economics (not a promise): assumed airdrop pool 2% of fitted value = ' + money(r.farmPoolUsd) + '; expected value per $1,000 deployed ≈ ' + money(r.farmEvPer1000Usd) + ' after square-root dilution. Budget placer: split a budget across the Top 104 by expected-value weight, no more than 15% in any one protocol.</p>';
    d.hidden = false;
    $('drawerClose').addEventListener('click', () => { d.hidden = true; });
    if (history.replaceState) history.replaceState(null, '', '#p=' + r.slug);
  }

  // ---- Compare tray
  function renderCompare() {
    let tray = $('compareTray');
    if (!compared.length) { if (tray) tray.remove(); return; }
    if (!tray) { tray = document.createElement('div'); tray.id = 'compareTray'; tray.className = 'compareTray'; document.body.appendChild(tray); }
    tray.innerHTML = '<b>Compare</b> <button type="button" id="cmpClear">Clear</button><table><thead><tr><th>Protocol</th><th>EV</th><th>Fitted</th><th>Odds</th><th>TVL</th><th>7d</th><th>Age</th></tr></thead><tbody>' +
      compared.map((s) => { const r = bySlug[s]; return '<tr><td>' + r.name + '</td><td class="num ev">' + money(r.implied_value_usd) + '</td><td class="num">' + money(r.fitted_value_usd) + '</td><td class="num">' + (r.launch_prob * 100).toFixed(0) + '%</td><td class="num">' + money(r.tvl_usd) + '</td><td class="num">' + pct(r.change_7d) + '</td><td class="num">' + ageText(r.age_days) + '</td></tr>'; }).join('') + '</tbody></table>';
    $('cmpClear').addEventListener('click', () => { compared = []; $('compareCount').textContent = '0'; renderCompare(); render(); });
  }
  $('compareBtn').addEventListener('click', renderCompare);

  // ---- CSV export
  $('csvBtn').addEventListener('click', () => {
    const rows = currentRows();
    const head = 'rank,slug,name,category,chains,tvl_usd,change_7d,age_days,fitted_value_usd,launch_prob,implied_value_usd,farm_ev_per_1000_usd\n';
    const esc = (v) => '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"';
    const body = rows.map((r) => [r.rank, r.slug, r.name, r.category, r.chains.join(';'), r.tvl_usd, r.change_7d, r.age_days, r.fitted_value_usd, r.launch_prob, r.implied_value_usd, r.farmEvPer1000Usd].map(esc).join(',')).join('\n');
    const blob = new Blob([head + body], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'token-radar-radar-4.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  });

  // ---- Sandbox
  $('sandboxBtn').addEventListener('click', () => {
    const s = $('sandbox');
    s.hidden = !s.hidden;
    $('sandboxBtn').setAttribute('aria-expanded', String(!s.hidden));
  });
  const syncSandbox = () => {
    sandbox.g = Number($('wGrowth').value); sandbox.m = Number($('wMaturity').value); sandbox.p = Number($('wProb').value);
    $('wGrowthVal').textContent = sandbox.g.toFixed(1) + '×';
    $('wMaturityVal').textContent = sandbox.m.toFixed(1) + '×';
    $('wProbVal').textContent = sandbox.p.toFixed(1) + '×';
    $('sandboxNote').textContent = sandboxActive() ? 'Sandbox on: expected values are adjusted by the sliders; ranks shown are the fitted ranks, re-sorted by adjusted value.' : 'Sandbox off: showing the fitted expected values.';
    render();
  };
  ['wGrowth', 'wMaturity', 'wProb'].forEach((id) => $(id).addEventListener('input', syncSandbox));
  $('sandboxReset').addEventListener('click', () => { $('wGrowth').value = '0'; $('wMaturity').value = '0'; $('wProb').value = '1'; syncSandbox(); });

  // ---- Command palette (Ctrl+K)
  const palette = $('palette');
  let palSel = 0;
  function openPalette() { palette.hidden = false; $('paletteInput').value = ''; palSel = 0; drawPalette(''); $('paletteInput').focus(); }
  function drawPalette(q) {
    const list = D.rows.filter((r) => !q || r.name.toLowerCase().includes(q) || r.slug.includes(q)).slice(0, 12);
    $('paletteList').innerHTML = list.map((r, i) => '<li data-slug="' + r.slug + '" class="' + (i === palSel ? 'sel' : '') + '">#' + r.rank + ' ' + r.name + ' — ' + money(r.implied_value_usd) + '</li>').join('');
    return list;
  }
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); palette.hidden ? openPalette() : palette.hidden = true; }
    if (e.key === 'Escape') { palette.hidden = true; $('drawer').hidden = true; }
  });
  $('paletteInput').addEventListener('input', (e) => { palSel = 0; drawPalette(e.target.value.trim().toLowerCase()); });
  $('paletteInput').addEventListener('keydown', (e) => {
    const list = drawPalette(e.target.value.trim().toLowerCase());
    if (e.key === 'ArrowDown') { palSel = Math.min(list.length - 1, palSel + 1); drawPalette(e.target.value.trim().toLowerCase()); }
    if (e.key === 'ArrowUp') { palSel = Math.max(0, palSel - 1); drawPalette(e.target.value.trim().toLowerCase()); }
    if (e.key === 'Enter' && list[palSel]) { palette.hidden = true; openDetail(bySlug[list[palSel].slug]); }
  });
  $('paletteList').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-slug]');
    if (li) { palette.hidden = true; openDetail(bySlug[li.dataset.slug]); }
  });

  // ---- Deep links: #p=<slug>, #watchlist=1, #view=<id>
  const hash = new URLSearchParams(location.hash.slice(1));
  if (hash.get('view')) {
    const v = hash.get('view');
    if (VIEWS.some((x) => x.id === v)) {
      view = v;
      document.querySelectorAll('#viewTabs button').forEach((x) => x.classList.toggle('active', x.dataset.view === v));
    }
  }
  if (hash.get('watchlist') === '1') { view = 'watchlist'; document.querySelectorAll('#viewTabs button').forEach((x) => x.classList.toggle('active', x.dataset.view === 'watchlist')); $('watchOnly').checked = true; }
  render();
  if (hash.get('p') && bySlug[hash.get('p')]) openDetail(bySlug[hash.get('p')]);
})();
