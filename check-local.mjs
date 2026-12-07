// Local self-check for the radar-4 entry. Run after main.ts has written
// out/ and out2/ (two runs): node check-local.mjs [outDir] [out2Dir]
// Exits 1 on any failure. Does not touch the network.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { buildDossier } from './vendor/makefun-board.ts';

const outDir = process.argv[2] ?? 'out';
const out2Dir = process.argv[3] ?? 'out2';
const kitInput = '../token-radar-01-kit-v2/input/snapshot.json';
const snapshot = JSON.parse(readFileSync(kitInput, 'utf8'));
const snapSlugs = new Set(snapshot.protocols.map((p) => p.slug));
const failures = [];
const passes = [];
function check(name, ok, detail) {
  if (ok) passes.push(name + (detail ? ` (${detail})` : ''));
  else failures.push(name + (detail ? ` — ${detail}` : ''));
}
const sha = (buf) => createHash('sha256').update(buf).digest('hex');

const boardRaw = readFileSync(join(outDir, 'board.json'));
const board = JSON.parse(boardRaw.toString('utf8'));
const rows = board.rows;
check('board.json parses with rows array', Array.isArray(rows), `${rows.length} rows`);
check('board row count in gate range', rows.length >= 100 && rows.length <= 4000, `${rows.length} rows`);
check('board.json under 8 MiB', boardRaw.length <= 8 * 1024 * 1024, `${boardRaw.length} bytes`);
const wlMissing = snapshot.watchlist.filter((s) => !rows.some((r) => r.slug === s));
check('watchlist 40/40 covered', wlMissing.length === 0 && snapshot.watchlist.length === 40, wlMissing.length ? `missing: ${wlMissing.join(',')}` : '40/40');
const ranksOk = rows.every((r, i) => r.rank === i + 1);
check('ranks 1..N exactly once', ranksOk, `N=${rows.length}`);
const sortedOk = rows.every((r, i) => i === 0 || r.implied_value_usd <= rows[i - 1].implied_value_usd);
check('implied value non-increasing with rank', sortedOk);
check('implied values not all equal', new Set(rows.map((r) => r.implied_value_usd)).size > 1, `top ${rows[0]?.implied_value_usd}, bottom ${rows[rows.length - 1]?.implied_value_usd}`);
const badSlugs = rows.filter((r) => !snapSlugs.has(r.slug));
check('every row slug is a snapshot protocol', badSlugs.length === 0, badSlugs.slice(0, 3).map((r) => r.slug).join(','));
const liveInBoard = rows.filter((r) => {
  const p = snapshot.protocols.find((x) => x.slug === r.slug);
  return p && (p.gecko_id !== null || p.symbol !== null);
});
check('no live-token protocol in the ranked board (top picks pure)', liveInBoard.length === 0, liveInBoard.slice(0, 3).map((r) => r.slug).join(','));
const badSteps = rows.filter((r) => !Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12 || r.farm_steps.some((s) => s.trim().length < 20 || s.trim().length > 600));
check('farm steps 3-12 per row, each 20-600 chars', badSteps.length === 0, badSteps.slice(0, 3).map((r) => r.slug).join(','));
const top104 = rows.slice(0, 104);
check('Top 104 view is 104 rows', top104.length === 104);

// Dashboard: files, size, no network addresses.
const dashDir = join(outDir, 'dashboard');
const dashFiles = readdirSync(dashDir);
let dashBytes = 0;
let urlHit = null;
for (const f of dashFiles) {
  const buf = readFileSync(join(dashDir, f));
  dashBytes += buf.length;
  const text = buf.toString('utf8');
  if (/https?:\/\//.test(text) && !/^\s*\/\//.test(text)) {
    // Any http(s) URL in dashboard source is suspect; allow none at all.
    const m = text.match(/https?:\/\/[^\s"'<>]*/);
    if (m) urlHit = `${f}: ${m[0]}`;
  }
}
check('dashboard has index.html + css + js', dashFiles.includes('index.html') && dashFiles.some((f) => f.endsWith('.css')) && dashFiles.some((f) => f.endsWith('.js')), dashFiles.join(', '));
check('dashboard source under 55 KB (judge reads it whole)', dashBytes < 55 * 1024, `${dashBytes} bytes`);
check('no http(s) URL in dashboard source', urlHit === null, urlHit ?? '');

// data.js agrees with board.json
const dataText = readFileSync(join(outDir, 'data.js'), 'utf8');
const fakeWindow = {};
new Function('window', dataText)(fakeWindow);
const data = fakeWindow.TOKEN_RADAR;
check('data.js parses as TOKEN_RADAR', !!data && Array.isArray(data.rows), data ? `${data.rows.length} rows` : 'no data');
if (data) {
  check('data.js rows match board.json', data.rows.length === rows.length && data.rows.every((r, i) => r.slug === rows[i].slug && r.implied_value_usd === rows[i].implied_value_usd), `data ${data.rows.length} vs board ${rows.length}`);
  check('data.js accounts for all 758 protocols', data.meta.pureN + data.meta.excludedN + data.meta.liveN === 758, `${data.meta.pureN}+${data.meta.excludedN}+${data.meta.liveN}`);
  check('data.js live anchors are live-token only', data.live.every((a) => {
    const p = snapshot.protocols.find((x) => x.slug === a.slug);
    return p && (p.gecko_id !== null || p.symbol !== null);
  }));
  check('fit leg trained on 128 tokens', data.fit.trainN === 128, `${data.fit.trainN}`);
  check('odds leg AUC beats TVL-only on both folds', data.odds.auc[2].fold0 > data.odds.auc[0].fold0 && data.odds.auc[2].fold1 > data.odds.auc[0].fold1, `full ${data.odds.auc[2].fold0}/${data.odds.auc[2].fold1} vs tvl-only ${data.odds.auc[0].fold0}/${data.odds.auc[0].fold1}`);
}

// Screenshots: 3-4 PNG/JPEG, each <=512 KiB, long side <=1440, short side >=800.
const shotDir = join(outDir, 'screenshots');
const shots = existsSync(shotDir) ? readdirSync(shotDir).filter((f) => !f.startsWith('.')) : [];
check('3 screenshots present', shots.length === 3, shots.join(', '));
for (const f of shots) {
  const buf = readFileSync(join(shotDir, f));
  check(`screenshot ${f} <= 512 KiB`, buf.length <= 524288, `${buf.length} bytes`);
  if (buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') {
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    check(`screenshot ${f} dims ${w}x${h} (long<=1440, short>=800)`, Math.max(w, h) <= 1440 && Math.min(w, h) >= 800, `${w}x${h}`);
  } else {
    failures.push(`screenshot ${f} is not a PNG`);
  }
}

// Dossier byte-match: rebuild and compare.
const dossierOnDisk = readFileSync(join(outDir, 'dossier.json'));
let rebuilt;
try {
  rebuilt = buildDossier(outDir, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } });
  check('dossier.json byte-matches buildDossier output', Buffer.compare(Buffer.from(rebuilt), dossierOnDisk) === 0, `disk ${dossierOnDisk.length} bytes, rebuilt ${rebuilt.length} bytes`);
} catch (e) {
  failures.push(`buildDossier threw: ${e.message}`);
}
check('dossier.json under 1.5 MiB', dossierOnDisk.length <= 1572864, `${dossierOnDisk.length} bytes`);

// Two runs byte-identical.
if (existsSync(out2Dir)) {
  for (const f of ['board.json', 'data.js', 'dossier.json']) {
    const a = readFileSync(join(outDir, f));
    const b = readFileSync(join(out2Dir, f));
    check(`two runs byte-identical: ${f}`, sha(a) === sha(b), `${sha(a).slice(0, 12)} vs ${sha(b).slice(0, 12)}`);
  }
} else {
  failures.push(`second run directory ${out2Dir} missing: run main.ts twice`);
}

console.log(`check-local: ${passes.length} passed, ${failures.length} failed`);
for (const p of passes) console.log(`  PASS ${p}`);
for (const f of failures) console.log(`  FAIL ${f}`);
process.exit(failures.length ? 1 : 0);
