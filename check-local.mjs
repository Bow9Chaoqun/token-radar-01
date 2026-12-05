// Local self-check for Launch Radar v3: runs main.ts twice into two output dirs and verifies
// determinism plus the gate's board rules, the fit report's honesty bars and dossier integrity.
// Usage: node check-local.mjs --input <snapshot.json>
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

const root = fileURLToPath(new URL('.', import.meta.url));
const input = process.argv[process.argv.indexOf('--input') + 1] ?? '../token-radar-01-kit-v2/input/snapshot.json';
const snapshot = JSON.parse(readFileSync(join(root, input), 'utf8'));

function run(out) {
  rmSync(join(root, out), { recursive: true, force: true });
  execFileSync('node', ['main.ts', '--input', input], {
    cwd: root,
    env: { ...process.env, MAKEFUN_OUTPUT_DIR: out },
    stdio: 'pipe',
  });
  const read = (f) => readFileSync(join(root, out, f));
  return {
    board: read('board.json'),
    data: read('data.js'),
    dossier: read('dossier.json'),
  };
}

const a = run('out-a');
const b = run('out-b');
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
let fails = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) fails++;
};

check('double-run board byte-identical', sha(a.board) === sha(b.board), sha(a.board).slice(0, 12));
check('double-run data byte-identical', sha(a.data) === sha(b.data));
check('double-run dossier byte-identical', sha(a.dossier) === sha(b.dossier));

const board = JSON.parse(a.board.toString('utf8')).rows;
const radar = JSON.parse(a.data.toString('utf8').replace(/^window\.RADAR=/, '').replace(/;\n$/, ''));

check('board rows in 100..4000', board.length >= 100 && board.length <= 4000, `${board.length} rows`);
check('watchlist fully covered', snapshot.watchlist.every((s) => board.some((r) => r.slug === s)), `${snapshot.watchlist.length} slugs`);
check('ranks are 1..n', board.every((r, i) => r.rank === i + 1));
check('implied non-increasing', board.every((r, i) => i === 0 || board[i - 1].implied_value_usd >= r.implied_value_usd));
check('implied positive safe integers', board.every((r) => Number.isSafeInteger(r.implied_value_usd) && r.implied_value_usd > 0));
check('farm steps 3..12 of 20..600 chars', board.every((r) => r.farm_steps.length >= 3 && r.farm_steps.length <= 12 && r.farm_steps.every((s) => s.length >= 20 && s.length <= 600)));
check('lanes reconcile to 758', radar.lanes.ranked + radar.lanes.anchors + radar.lanes.set_aside === snapshot.protocols.length, JSON.stringify(radar.lanes));
check('placebo term rejected', radar.value_fit.placebo.kept === false);
check('kept terms beat baseline both folds', radar.value_fit.verdicts.every((v) => !v.kept || (v.fold_mape[0] < v.baseline_fold_mape[0] && v.fold_mape[1] < v.baseline_fold_mape[1])));
check('final holdout beats TVL-only', radar.value_fit.holdout_mape_final < radar.value_fit.holdout_mape_baseline, `${radar.value_fit.holdout_mape_final} < ${radar.value_fit.holdout_mape_baseline}`);
check('odds AUC above 0.7', radar.odds_fit.holdout_auc > 0.7, String(radar.odds_fit.holdout_auc));
check('rank ranges bracket ranks', board.every((r) => r.model.rank_range[0] <= r.rank && r.rank <= r.model.rank_range[1]));
check('bands bracket fitted', board.every((r) => r.model.band_lo_usd <= r.model.fitted_value_usd && r.model.fitted_value_usd <= r.model.band_hi_usd));
check('self-checks all ok', radar.self_checks.every((c) => c.ok));

const rebuilt = buildDossier(join(root, 'out-a'), { text_max_bytes: 65_536, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } });
check('dossier matches rebuild', sha(Buffer.from(rebuilt)) === sha(a.dossier));
const dossierText = JSON.parse(a.dossier.toString('utf8')).text ?? '';
check('dossier text within cap', Buffer.byteLength(dossierText, 'utf8') <= 65_536, `${Buffer.byteLength(dossierText, 'utf8')} bytes`);
check('no network refs in dashboard', !/https?:\/\//.test(['index.html', 'app.css', 'app.js'].map((f) => readFileSync(join(root, 'dashboard', f), 'utf8')).join('')));

console.log(fails === 0 ? '\nALL CHECKS PASSED' : `\n${fails} CHECK(S) FAILED`);
process.exit(fails === 0 ? 0 : 1);
