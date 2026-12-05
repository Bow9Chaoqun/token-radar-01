/* Launch Radar v3 dashboard logic. Reads window.RADAR (written by main.ts); no network. */
(function () {
  var R = window.RADAR;
  var rows = R.rows;
  var bySlug = {};
  rows.forEach(function (r) { bySlug[r.slug] = r; });
  var pinned = new Set();
  var compare = [];
  var state = { q: '', category: '', chain: '', minOdds: 0, sort: 'implied', watch: false, pinnedOnly: false };

  function $(id) { return document.getElementById(id); }
  function money(v) {
    if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (v >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
    if (v >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'k';
    return '$' + Math.round(v);
  }
  function pct(v, d) { return (v * 100).toFixed(d === undefined ? 0 : d) + '%'; }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function changeCell(c) {
    if (c === null || c === undefined) return '<span class="proto-sub">—</span>';
    var cls = c >= 0 ? 'up' : 'down';
    return '<span class="' + cls + '">' + (c >= 0 ? '+' : '') + c.toFixed(1) + '%</span>';
  }
  var pinSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 21s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10z"/><circle cx="12" cy="11" r="2.2"/></svg>';
  var cmpSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 3v18M16 3v18M3 8h5M16 8h5M3 16h5M16 16h5"/></svg>';

  /* KPIs + integrity */
  var vf = R.value_fit, of = R.odds_fit;
  var kpis = [
    { v: R.lanes.total, l: 'protocols accounted for', d: R.lanes.ranked + ' ranked · ' + R.lanes.anchors + ' anchors · ' + R.lanes.set_aside + ' set aside' },
    { v: vf.anchors, l: 'fitting anchors (trading tokens)', d: 'log-log size curve + category offsets' },
    { v: vf.holdout_mape_final.toFixed(2), l: 'held-out median error (final)', d: 'vs ' + vf.holdout_mape_baseline.toFixed(2) + ' TVL-only' },
    { v: of.holdout_auc.toFixed(2), l: 'launch-odds AUC (held out)', d: 'Brier ' + of.holdout_brier.toFixed(3) },
    { v: rows[0].name, l: 'top pick by expected value', d: money(rows[0].implied_value_usd) + ' EV · ' + pct(rows[0].model.odds_12m) + ' odds' }
  ];
  $('kpis').innerHTML = kpis.map(function (k) {
    return '<div class="kpi"><div class="v">' + esc(k.v) + '</div><div class="l">' + esc(k.l) + '</div><div class="d">' + esc(k.d) + '</div></div>';
  }).join('');
  $('integrity').innerHTML = R.self_checks.map(function (c) {
    return '<span class="check-chip' + (c.ok ? '' : ' fail') + '"><span class="tick">' + (c.ok ? '✓' : '✗') + '</span>' + esc(c.label) + ' <span class="detail">' + esc(c.detail) + '</span></span>';
  }).join('');

  /* Top picks */
  var maxImplied = rows[0].implied_value_usd;
  $('picks').innerHTML = rows.slice(0, 5).map(function (r) {
    return '<button class="pick" type="button" data-open="' + esc(r.slug) + '">' +
      '<div class="rank-badge">#' + r.rank + ' · range ' + r.model.rank_range[0] + '–' + r.model.rank_range[1] + '</div>' +
      '<div class="name">' + esc(r.name) + '</div><div class="cat">' + esc(r.category || '—') + ' · TVL ' + money(r.tvl_usd) + '</div>' +
      '<div class="ev">' + money(r.implied_value_usd) + ' <small>expected value</small></div>' +
      '<div class="bar"><i style="width:' + Math.max(3, (r.implied_value_usd / maxImplied) * 100) + '%"></i></div>' +
      '<div class="meta"><span>odds ' + pct(r.model.odds_12m) + '</span><span>net ' + money(r.farm.net_per_hour) + '/h</span></div></button>';
  }).join('');

  /* Board */
  var cats = Array.from(new Set(rows.map(function (r) { return r.category; }).filter(Boolean))).sort();
  var chains = Array.from(new Set(rows.flatMap(function (r) { return r.chains; }))).sort();
  $('f-category').innerHTML += cats.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
  $('f-chain').innerHTML += chains.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
  var watchSet = new Set(rows.filter(function (r) { return r.watchlist; }).map(function (r) { return r.slug; }));

  function visibleRows() {
    var out = rows.filter(function (r) {
      if (state.q && (r.name + ' ' + r.slug).toLowerCase().indexOf(state.q) < 0) return false;
      if (state.category && r.category !== state.category) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (r.model.odds_12m * 100 < state.minOdds) return false;
      if (state.watch && !r.watchlist) return false;
      if (state.pinnedOnly && !pinned.has(r.slug)) return false;
      return true;
    });
    var key = { implied: function (r) { return -r.implied_value_usd; }, net: function (r) { return -r.farm.net_per_hour; }, odds: function (r) { return -r.model.odds_12m; }, tvl: function (r) { return -r.tvl_usd; } }[state.sort];
    return out.sort(function (a, b) { return key(a) - key(b) || a.rank - b.rank; });
  }

  function renderBoard() {
    var list = visibleRows();
    $('board-body').innerHTML = list.map(function (r) {
      return '<tr data-open="' + esc(r.slug) + '"' + (pinned.has(r.slug) ? ' class="pinned"' : '') + '>' +
        '<td class="num">' + r.rank + '</td>' +
        '<td><span class="proto-name">' + esc(r.name) + '</span>' + (r.watchlist ? ' <span class="proto-sub">watchlist</span>' : '') + '<br><span class="proto-sub">' + esc(r.category || '—') + ' · ' + esc(r.chains.slice(0, 2).join(', ')) + '</span></td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td><td class="num">' + changeCell(r.change_7d) + '</td>' +
        '<td class="num">' + money(r.model.fitted_value_usd) + '<br><span class="proto-sub">' + money(r.model.band_lo_usd) + '–' + money(r.model.band_hi_usd) + '</span></td>' +
        '<td class="num">' + pct(r.model.odds_12m) + '</td>' +
        '<td class="num ev-cell">' + money(r.implied_value_usd) + '</td>' +
        '<td class="num">' + r.model.rank_range[0] + '–' + r.model.rank_range[1] + '</td>' +
        '<td class="num">' + money(r.farm.net_per_hour) + '</td>' +
        '<td><button class="icon-btn' + (pinned.has(r.slug) ? ' on' : '') + '" data-pin="' + esc(r.slug) + '" title="Pin" type="button">' + pinSvg + '</button>' +
        '<button class="icon-btn' + (compare.indexOf(r.slug) >= 0 ? ' on' : '') + '" data-cmp="' + esc(r.slug) + '" title="Compare" type="button">' + cmpSvg + '</button></td></tr>';
    }).join('');
    $('board-sub').textContent = list.length + ' of ' + rows.length + ' ranked protocols · snapshot ' + R.as_of + ' · fitted value band is ±1 residual SD';
    $('board-foot').textContent = 'Expected value = fitted launch value × 12-month launch odds. Rank range: ranks under slope ±0.12, category ×0/×2 and odds ±30% perturbations.';
  }

  /* Detail drawer */
  function drawSizeCurve(canvas, row) {
    var dpr = window.devicePixelRatio || 1;
    var W = canvas.clientWidth, H = canvas.clientHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    var ctx = canvas.getContext('2d'); ctx.scale(dpr, dpr);
    var anchors = R.anchors;
    var xs = anchors.map(function (a) { return Math.log10(a.tvl_usd); });
    var ys = anchors.map(function (a) { return Math.log10(a.mcap_usd); });
    var x0 = Math.min.apply(null, xs) - 0.2, x1 = Math.max.apply(null, xs) + 0.2;
    var y0 = Math.min.apply(null, ys) - 0.2, y1 = Math.max.apply(null, ys) + 0.2;
    var px = function (x) { return 34 + ((x - x0) / (x1 - x0)) * (W - 46); };
    var py = function (y) { return H - 26 - ((y - y0) / (y1 - y0)) * (H - 40); };
    ctx.strokeStyle = '#26334a'; ctx.fillStyle = '#93a4bc'; ctx.font = '10px sans-serif';
    for (var gx = Math.ceil(x0); gx <= x1; gx++) { ctx.beginPath(); ctx.moveTo(px(gx), 8); ctx.lineTo(px(gx), H - 26); ctx.stroke(); ctx.fillText('1e' + gx, px(gx) - 8, H - 12); }
    for (var gy = Math.ceil(y0); gy <= y1; gy++) { ctx.beginPath(); ctx.moveTo(34, py(gy)); ctx.lineTo(W - 10, py(gy)); ctx.stroke(); ctx.fillText('1e' + gy, 4, py(gy) + 3); }
    /* fitted size curve: log mcap = intercept + slope * log tvl (category offset applied for this row) */
    var catOff = 0;
    row.model.breakdown.forEach(function (b) { if (b.label.indexOf('Category') === 0) catOff = b.log_points; });
    ctx.strokeStyle = '#6cb8ff'; ctx.lineWidth = 1.6; ctx.beginPath();
    [x0, x1].forEach(function (lx, i) {
      var ly = (vf.intercept + vf.slope_log_tvl * lx * Math.LN10 + catOff) / Math.LN10;
      if (i === 0) ctx.moveTo(px(lx), py(ly)); else ctx.lineTo(px(lx), py(ly));
    });
    ctx.stroke(); ctx.lineWidth = 1;
    anchors.forEach(function (a) {
      var same = a.category === row.category;
      ctx.fillStyle = same ? '#e8b34b' : 'rgba(147,164,188,.55)';
      ctx.beginPath(); ctx.arc(px(Math.log10(a.tvl_usd)), py(Math.log10(a.mcap_usd)), same ? 3 : 2, 0, 7); ctx.fill();
    });
    var rx = px(Math.log10(row.tvl_usd)), ry = py(Math.log10(row.model.fitted_value_usd));
    ctx.fillStyle = '#4cc38a'; ctx.beginPath(); ctx.arc(rx, ry, 5, 0, 7); ctx.fill();
    ctx.strokeStyle = '#4cc38a'; ctx.beginPath(); ctx.moveTo(rx, py(Math.log10(row.model.band_lo_usd))); ctx.lineTo(rx, py(Math.log10(row.model.band_hi_usd))); ctx.stroke();
    ctx.fillStyle = '#e8eef7'; ctx.fillText(row.name, Math.min(rx + 8, W - 110), ry - 6);
    ctx.fillStyle = '#93a4bc'; ctx.fillText('TVL →', W - 44, H - 12); ctx.fillText('market cap', 36, 14);
  }

  function waterfall(row) {
    var parts = row.model.breakdown;
    var max = Math.max.apply(null, parts.map(function (p) { return Math.abs(p.log_points); }).concat([0.1]));
    return parts.map(function (p) {
      var w = Math.abs(p.log_points) / max * 48;
      var left = p.log_points >= 0 ? 50 : 50 - w;
      return '<div class="waterfall-row"><span>' + esc(p.label) + '</span><span class="wf-track"><span class="wf-fill ' + (p.log_points >= 0 ? 'wf-pos' : 'wf-neg') + '" style="left:' + left + '%;width:' + w + '%"></span></span><span>' + (p.log_points >= 0 ? '+' : '') + p.log_points.toFixed(2) + '</span></div>';
    }).join('') + '<p class="foot-note">Log points sum to log(fitted value). Category offset is shrunk by n/(n+8) over ' + vf.anchors + ' anchors.</p>';
  }

  function openDetail(slug) {
    var r = bySlug[slug]; if (!r) return;
    var m = r.model, f = r.farm;
    $('drawer-body').innerHTML =
      '<h2>' + esc(r.name) + '</h2><p class="sub">#' + r.rank + ' of ' + rows.length + ' · ' + esc(r.category || '—') + ' · ' + esc(r.chains.join(', ')) + (r.watchlist ? ' · watchlist' : '') + '</p>' +
      '<div class="big-ev">' + money(r.implied_value_usd) + ' <small>expected value = fitted ' + money(m.fitted_value_usd) + ' × ' + pct(m.odds_12m, 1) + ' launch odds (12m)</small></div>' +
      '<div class="stat-grid">' +
      '<div class="stat"><div class="v">' + money(r.tvl_usd) + '</div><div class="l">TVL · 7d ' + (r.change_7d === null ? '—' : (r.change_7d >= 0 ? '+' : '') + r.change_7d.toFixed(1) + '%') + '</div></div>' +
      '<div class="stat"><div class="v">' + money(m.band_lo_usd) + ' – ' + money(m.band_hi_usd) + '</div><div class="l">fitted value band (±1 SD)</div></div>' +
      '<div class="stat"><div class="v">' + pct(m.odds_12m, 1) + '</div><div class="l">launch odds, next 12 months</div></div>' +
      '<div class="stat"><div class="v">' + m.rank_range[0] + ' – ' + m.rank_range[1] + '</div><div class="l">rank range under perturbation</div></div></div>' +
      '<h3>Size curve — this protocol vs trading peers</h3><canvas class="chart" id="curve"></canvas>' +
      '<p class="foot-note">Gray: ' + vf.anchors + ' fitting anchors · amber: same category · green: ' + esc(r.name) + ' at its fitted value with band. Blue line: fitted size curve with this category\'s offset.</p>' +
      '<h3>What moves the number</h3>' + waterfall(r) +
      '<h3>Sandbox — stress the model</h3><div class="sandbox">' +
      '<label>Slope shift <input id="sb-slope" type="range" min="-20" max="20" value="0"><span id="sb-slope-v">0.00</span></label>' +
      '<label>Category × <input id="sb-cat" type="range" min="0" max="200" value="100"><span id="sb-cat-v">1.0×</span></label>' +
      '<label>Odds × <input id="sb-odds" type="range" min="50" max="150" value="100"><span id="sb-odds-v">1.0×</span></label>' +
      '<div class="out" id="sb-out"></div></div>' +
      '<h3>Farm plan — EV ' + money(f.ev_usd) + ' · net ' + money(f.net_per_hour) + '/h</h3>' +
      '<p class="foot-note">Capital ' + money(f.capital_usd) + ' · gas ≈ $' + f.cost_usd + ' · ' + f.hours + 'h active. EV assumes a 2%-of-FDV airdrop pool, 3% of TVL farming, square-root dilution.</p>' +
      '<ol class="farm-steps">' + r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>';
    $('drawer').hidden = false; $('drawer-backdrop').hidden = false;
    drawSizeCurve($('curve'), r);
    var catPart = 0;
    m.breakdown.forEach(function (b) { if (b.label.indexOf('Category') === 0) catPart = b.log_points; });
    function sandbox() {
      var ds = Number($('sb-slope').value) / 100, dc = Number($('sb-cat').value) / 100, do_ = Number($('sb-odds').value) / 100;
      $('sb-slope-v').textContent = (ds >= 0 ? '+' : '') + ds.toFixed(2);
      $('sb-cat-v').textContent = dc.toFixed(1) + '×';
      $('sb-odds-v').textContent = do_.toFixed(1) + '×';
      var logV = Math.log(m.fitted_value_usd) + ds * Math.log(Math.max(1, r.tvl_usd)) + catPart * (dc - 1);
      var ev = Math.exp(logV) * Math.min(0.95, m.odds_12m * do_);
      var newRank = 1 + rows.filter(function (x) { return x.slug !== r.slug && x.implied_value_usd > ev; }).length;
      $('sb-out').textContent = 'Stressed EV ' + money(ev) + ' → would rank #' + newRank;
    }
    ['sb-slope', 'sb-cat', 'sb-odds'].forEach(function (id) { $(id).addEventListener('input', sandbox); });
    sandbox();
  }
  function closeDetail() { $('drawer').hidden = true; $('drawer-backdrop').hidden = true; }

  /* Budget placer */
  function runBudget() {
    var cap = Number($('budget-capital').value) || 0, hrs = Number($('budget-hours').value) || 0;
    var pool = rows.filter(function (r) { return r.farm.net_per_hour > 0; }).sort(function (a, b) { return b.farm.net_per_hour - a.farm.net_per_hour; });
    var usedCap = 0, usedHrs = 0, totalEv = 0, picks = [];
    pool.forEach(function (r) {
      if (usedCap + r.farm.capital_usd <= cap && usedHrs + r.farm.hours <= hrs) {
        picks.push(r); usedCap += r.farm.capital_usd; usedHrs += r.farm.hours; totalEv += r.farm.ev_usd;
      }
    });
    $('budget-body').innerHTML = picks.map(function (r, i) {
      return '<tr data-open="' + esc(r.slug) + '"><td class="num">' + (i + 1) + '</td><td><span class="proto-name">' + esc(r.name) + '</span> <span class="proto-sub">#' + r.rank + '</span></td><td class="num">' + money(r.farm.capital_usd) + '</td><td class="num">$' + r.farm.cost_usd + '</td><td class="num">' + r.farm.hours + 'h</td><td class="num">' + money(r.farm.ev_usd) + '</td><td class="num">' + money(r.farm.net_per_hour) + '</td></tr>';
    }).join('') || '<tr><td colspan="7">No positive-EV plan fits those caps.</td></tr>';
    $('budget-summary').textContent = picks.length + ' plans · ' + money(usedCap) + ' capital · ' + usedHrs + 'h · total EV ' + money(totalEv);
  }

  /* Methodology + audit */
  function verdictRow(v) {
    return '<tr><td>' + esc(v.term) + '</td><td class="num">' + v.fold_mape[0].toFixed(3) + ' / ' + v.fold_mape[1].toFixed(3) + '</td><td class="num">' + v.baseline_fold_mape[0].toFixed(3) + ' / ' + v.baseline_fold_mape[1].toFixed(3) + '</td><td class="' + (v.kept ? 'verdict-kept' : 'verdict-dropped') + '">' + (v.kept ? 'KEPT' : 'dropped') + '</td></tr>';
  }
  var catRows = Object.keys(vf.category_effect).sort(function (a, b) { return vf.category_effect[b] - vf.category_effect[a]; }).map(function (c) {
    return '<tr><td>' + esc(c) + '</td><td class="num">' + (vf.category_effect[c] >= 0 ? '+' : '') + vf.category_effect[c].toFixed(2) + '</td><td class="num">×' + Math.exp(vf.category_effect[c]).toFixed(2) + '</td></tr>';
  }).join('');
  $('method-body').innerHTML =
    '<div class="method-grid"><div>' +
    '<h3>Value model — term retention (held-out median APE, two folds)</h3>' +
    '<p class="foot-note">A term is kept only if it beats the TVL-only baseline by ≥2% in <b>both</b> folds. The shuffled-growth placebo is held to the same bar and fails it.</p>' +
    '<table><thead><tr><th>Term</th><th class="num">Fold 0 / 1</th><th class="num">Baseline</th><th>Verdict</th></tr></thead><tbody>' +
    vf.verdicts.map(verdictRow).join('') + verdictRow(vf.placebo) + '</tbody></table>' +
    '<div class="formula">log(value) = ' + vf.intercept.toFixed(2) + ' + ' + vf.slope_log_tvl.toFixed(3) + '·log(TVL)' + (vf.kept_terms.indexOf('category') >= 0 ? ' + category offset' : '') + '<br>held-out median APE ' + vf.holdout_mape_final.toFixed(3) + ' vs ' + vf.holdout_mape_baseline.toFixed(3) + ' TVL-only · R² ' + vf.holdout_r2_final.toFixed(2) + ' · residual SD ' + vf.resid_sd.toFixed(2) + ' log points</div>' +
    '<h3>Launch-odds model</h3>' +
    '<div class="formula">logit P(token) = ' + of.coef.intercept.toFixed(2) + ' + ' + of.coef.age_years.toFixed(2) + '·age + ' + of.coef.log_tvl.toFixed(2) + '·log(TVL) + ' + of.coef.category_rate.toFixed(2) + '·category rate + ' + of.coef.growth.toFixed(2) + '·growth<br>held-out AUC ' + of.holdout_auc.toFixed(3) + ' · Brier ' + of.holdout_brier.toFixed(3) + ' · base rate ' + pct(of.base_rate) + '<br>odds12 = (p(age+1) − p(age)) / (1 − p(age)), clipped to [0.5%, 85%]</div>' +
    '</div><div>' +
    '<h3>Category offsets (shrunk, log points)</h3><table><thead><tr><th>Category</th><th class="num">Offset</th><th class="num">Multiplier</th></tr></thead><tbody>' + catRows + '</tbody></table>' +
    '<h3>Assumptions &amp; limits</h3><ul class="assumptions">' +
    '<li><b>Anchors are survivors.</b> The value fit learns from 128 protocols whose token trades with a market cap; failed launches leave no mcap, so fitted values lean optimistic. The band (±1 SD ≈ ×' + Math.exp(vf.resid_sd).toFixed(1) + ') is shown everywhere a value appears.</li>' +
    '<li><b>Odds are cross-sectional.</b> Launch odds come from age/size/category patterns in one snapshot, read as a hazard; they are not a promise about any single team.</li>' +
    '<li><b>Farm EV is a scenario, not a quote.</b> Pool 2% of fitted FDV, active farming capital 3% of TVL, square-root dilution, gas at snapshot-era chain medians.</li>' +
    '<li><b>Snapshot truth.</b> "Pre-token" means the sealed DefiLlama snapshot records no token; a protocol may have launched since. Data as of ' + esc(R.as_of) + '.</li></ul>' +
    '</div></div>';

  $('audit-body').innerHTML =
    '<div class="lane-counts">' +
    '<div class="lane-count"><div class="v">' + R.lanes.ranked + '</div><div class="l">ranked pre-token</div></div>' +
    '<div class="lane-count"><div class="v">' + R.lanes.anchors + '</div><div class="l">token anchors (' + vf.anchors + ' fitted)</div></div>' +
    '<div class="lane-count"><div class="v">' + R.lanes.set_aside + '</div><div class="l">set aside, reason named</div></div>' +
    '<div class="lane-count"><div class="v">' + R.lanes.total + '</div><div class="l">total = snapshot</div></div></div>' +
    '<div class="audit-list"><table><thead><tr><th>Set aside</th><th>Category</th><th class="num">TVL</th><th>Reason</th></tr></thead><tbody>' +
    R.set_aside.map(function (s) { return '<tr><td>' + esc(s.name) + ' <span class="proto-sub">' + esc(s.slug) + '</span></td><td>' + esc(s.category || '—') + '</td><td class="num">' + money(s.tvl_usd) + '</td><td>' + esc(s.reason) + '</td></tr>'; }).join('') +
    '</tbody></table></div>';

  $('page-foot').textContent = 'Launch Radar v3 · snapshot ' + R.as_of + ' (' + R.source + ') · implied values are this entry\'s own model claim, never make.fun\'s · "pre-token" means the snapshot records no token.';

  /* Compare */
  function renderCompareTray() {
    $('compare-tray').hidden = compare.length === 0;
    $('compare-label').textContent = compare.length + ' selected (max 3)';
  }
  function openCompare() {
    var cols = compare.map(function (s) { return bySlug[s]; });
    var lines = [
      ['Rank', function (r) { return '#' + r.rank + ' (' + r.model.rank_range[0] + '–' + r.model.rank_range[1] + ')'; }],
      ['Category', function (r) { return r.category || '—'; }],
      ['TVL', function (r) { return money(r.tvl_usd); }],
      ['Fitted value', function (r) { return money(r.model.fitted_value_usd); }],
      ['Band', function (r) { return money(r.model.band_lo_usd) + ' – ' + money(r.model.band_hi_usd); }],
      ['Odds 12m', function (r) { return pct(r.model.odds_12m, 1); }],
      ['Expected value', function (r) { return money(r.implied_value_usd); }],
      ['Farm EV', function (r) { return money(r.farm.ev_usd); }],
      ['Net $/h', function (r) { return money(r.farm.net_per_hour); }],
      ['Capital / hours', function (r) { return money(r.farm.capital_usd) + ' / ' + r.farm.hours + 'h'; }]
    ];
    $('compare-body').innerHTML = '<h2>Side by side</h2><table><thead><tr><th></th>' + cols.map(function (r) { return '<th>' + esc(r.name) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      lines.map(function (l) { return '<tr><td class="proto-sub">' + l[0] + '</td>' + cols.map(function (r) { return '<td>' + esc(l[1](r)) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table>';
    $('compare-backdrop').hidden = false;
  }

  /* Palette */
  var paletteSel = 0, paletteHits = [];
  function renderPalette() {
    var q = $('palette-q').value.toLowerCase();
    paletteHits = rows.filter(function (r) { return (r.name + ' ' + r.slug).toLowerCase().indexOf(q) >= 0; }).slice(0, 9);
    paletteSel = Math.min(paletteSel, Math.max(0, paletteHits.length - 1));
    $('palette-list').innerHTML = paletteHits.map(function (r, i) {
      return '<li data-open="' + esc(r.slug) + '"' + (i === paletteSel ? ' class="sel"' : '') + '><span>' + esc(r.name) + '</span><span class="p-rank">#' + r.rank + ' · ' + money(r.implied_value_usd) + '</span></li>';
    }).join('');
  }
  function openPalette() { $('palette-backdrop').hidden = false; $('palette-q').value = ''; paletteSel = 0; renderPalette(); $('palette-q').focus(); }
  function closePalette() { $('palette-backdrop').hidden = true; }

  /* Events */
  document.addEventListener('click', function (e) {
    var pin = e.target.closest('[data-pin]');
    if (pin) { e.stopPropagation(); var s = pin.getAttribute('data-pin'); pinned.has(s) ? pinned.delete(s) : pinned.add(s); renderBoard(); return; }
    var cmp = e.target.closest('[data-cmp]');
    if (cmp) {
      e.stopPropagation(); var c = cmp.getAttribute('data-cmp');
      var at = compare.indexOf(c);
      if (at >= 0) compare.splice(at, 1); else if (compare.length < 3) compare.push(c);
      renderCompareTray(); renderBoard(); return;
    }
    var open = e.target.closest('[data-open]');
    if (open) { closePalette(); openDetail(open.getAttribute('data-open')); }
  });
  $('drawer-close').addEventListener('click', closeDetail);
  $('drawer-backdrop').addEventListener('click', closeDetail);
  $('compare-open').addEventListener('click', openCompare);
  $('compare-clear').addEventListener('click', function () { compare = []; renderCompareTray(); renderBoard(); });
  $('compare-close').addEventListener('click', function () { $('compare-backdrop').hidden = true; });
  $('open-palette').addEventListener('click', openPalette);
  $('palette-backdrop').addEventListener('click', function (e) { if (e.target === $('palette-backdrop')) closePalette(); });
  $('palette-q').addEventListener('input', renderPalette);
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
    if (e.key === 'Escape') { closePalette(); closeDetail(); $('compare-backdrop').hidden = true; }
    if (!$('palette-backdrop').hidden) {
      if (e.key === 'ArrowDown') { paletteSel = Math.min(paletteSel + 1, paletteHits.length - 1); renderPalette(); }
      if (e.key === 'ArrowUp') { paletteSel = Math.max(paletteSel - 1, 0); renderPalette(); }
      if (e.key === 'Enter' && paletteHits[paletteSel]) { closePalette(); openDetail(paletteHits[paletteSel].slug); }
    }
  });
  $('q').addEventListener('input', function () { state.q = $('q').value.toLowerCase(); renderBoard(); });
  $('f-category').addEventListener('change', function () { state.category = $('f-category').value; renderBoard(); });
  $('f-chain').addEventListener('change', function () { state.chain = $('f-chain').value; renderBoard(); });
  $('f-odds').addEventListener('input', function () { state.minOdds = Number($('f-odds').value); $('f-odds-v').textContent = state.minOdds + '%'; renderBoard(); });
  $('f-sort').addEventListener('change', function () { state.sort = $('f-sort').value; renderBoard(); });
  $('f-watch').addEventListener('change', function () { state.watch = $('f-watch').checked; renderBoard(); });
  $('f-pinned').addEventListener('change', function () { state.pinnedOnly = $('f-pinned').checked; renderBoard(); });
  $('run-budget').addEventListener('click', runBudget);
  $('export-csv').addEventListener('click', function () {
    var head = 'rank,slug,name,category,tvl_usd,fitted_value_usd,odds_12m,implied_value_usd,rank_lo,rank_hi,farm_ev_usd,net_per_hour\n';
    var body = visibleRows().map(function (r) {
      return [r.rank, r.slug, '"' + r.name.replace(/"/g, '""') + '"', '"' + (r.category || '') + '"', r.tvl_usd, r.model.fitted_value_usd, r.model.odds_12m, r.implied_value_usd, r.model.rank_range[0], r.model.rank_range[1], r.farm.ev_usd, r.farm.net_per_hour].join(',');
    }).join('\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([head + body], { type: 'text/csv' }));
    a.download = 'launch-radar-board.csv'; a.click(); URL.revokeObjectURL(a.href);
  });

  renderBoard();
  runBudget();
})();
