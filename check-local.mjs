// check-local.mjs — the v5 entry's own gate, run against out/ and out2/.
// Usage: node check-local.mjs [outDir] [outDir2]
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';

const out = process.argv[2] ?? 'out';
const out2 = process.argv[3] ?? 'out2';
let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  if (ok) { pass++; console.log(`  PASS ${name}${extra ? ` — ${extra}` : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

const snap = JSON.parse(readFileSync('/home/hatch/workspace/makefun/token-radar-01-kit-v2/input/snapshot.json', 'utf8'));
const board = JSON.parse(readFileSync(`${out}/board.json`, 'utf8'));
const dataJs = readFileSync(`${out}/data.js`, 'utf8');
const data = JSON.parse(dataJs.replace(/^window\.TOKEN_RADAR_V5 = /, '').trim().replace(/;\s*$/, ''));
const rows = board.rows;

console.log(`check-local: ${out} vs ${out2}`);
check('board rows 100..4000', rows.length >= 100 && rows.length <= 4000, `${rows.length} rows`);
check('watchlist 40/40', snap.watchlist.every((w) => rows.some((r) => r.slug === w)), `${rows.filter((r) => r.watchlist).length} flagged`);
const ranks = [...rows.map((r) => r.rank)].sort((a, b) => a - b);
check('ranks 1..N continuous', ranks.every((v, i) => v === i + 1));
const byRank = [...rows].sort((a, b) => a.rank - b.rank);
check('implied values non-increasing', byRank.every((r, i) => i === 0 || r.implied_value_usd <= byRank[i - 1].implied_value_usd));
check('implied values not all equal', new Set(rows.map((r) => r.implied_value_usd)).size > 1, `top ${fmt(rows[0].implied_value_usd)}`);
check('slugs unique + in snapshot', new Set(rows.map((r) => r.slug)).size === rows.length && rows.every((r) => snap.protocols.some((p) => p.slug === r.slug)));
check('farm steps 3..12, 20..600 chars', rows.every((r) => r.farm_steps.length >= 3 && r.farm_steps.length <= 12 && r.farm_steps.every((s) => s.trim().length >= 20 && s.trim().length <= 600)));
check('data.js rows match board.json', data.rows.length === rows.length && data.rows.every((r, i) => r.slug === rows[i].slug && r.ev_usd === rows[i].implied_value_usd));
check('audit lanes sum to 758', data.audit.lanes.reduce((a, l) => a + l.count, 0) === 758, data.audit.lanes.map((l) => `${l.name}:${l.count}`).join(' '));
check('top EV matches meta', data.meta.topSlug === rows[0].slug && data.meta.topEvUsd === rows[0].ev_usd, `${rows[0].slug} ${fmt(rows[0].ev_usd)}`);
check('odds AUC mean >= 0.78', (data.meta.oddsHeldOutAucA + data.meta.oddsHeldOutAucB) / 2 >= 0.78, `${data.meta.oddsHeldOutAucA}/${data.meta.oddsHeldOutAucB}`);
check('value placebo beaten', data.meta.valuePlaceboMae > (data.meta.valueHeldOutMaeA + data.meta.valueHeldOutMaeB) / 2, `placebo ${data.meta.valuePlaceboMae} vs held-out ${((data.meta.valueHeldOutMaeA + data.meta.valueHeldOutMaeB) / 2).toFixed(3)}`);
check('rank ranges sane', rows.every((r) => r.rank_lo <= r.rank && r.rank <= r.rank_hi && r.rank_lo >= 1 && r.rank_hi <= rows.length));

// dashboard files: no http(s) anywhere, size < 55KB
let dashBytes = 0;
let httpFound = null;
for (const f of readdirSync(`${out}/dashboard`)) {
  const b = readFileSync(`${out}/dashboard/${f}`, 'utf8');
  dashBytes += Buffer.byteLength(b);
  if (/https?:\/\//.test(b)) httpFound = f;
}
check('dashboard < 55KB', dashBytes < 55 * 1024, `${dashBytes} bytes`);
check('no http(s) in dashboard files', httpFound === null, httpFound ?? '');

// screenshots: 3 PNGs, each <= 512KiB, 1440x900
const shots = readdirSync(`${out}/screenshots`).filter((f) => !f.startsWith('.')).sort();
check('3 screenshots', shots.length === 3, shots.join(', '));
for (const f of shots) {
  const buf = readFileSync(`${out}/screenshots/${f}`);
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  check(`screenshot ${f} <= 512KiB, 1440x900`, buf.length <= 524288 && w === 1440 && h === 900, `${buf.length} bytes ${w}x${h}`);
}

// dossier byte-matches a fresh buildDossier call
const { buildDossier } = await import('./vendor/makefun-board.ts');
const fresh = buildDossier(out, { text_max_bytes: 65536 });
check('dossier byte-matches buildDossier', Buffer.from(fresh).equals(readFileSync(`${out}/dossier.json`)), `${readFileSync(`${out}/dossier.json`).length} bytes`);

// determinism: out vs out2 byte-identical
let identical = true;
for (const f of ['board.json', 'data.js', 'dossier.json']) {
  const a = readFileSync(`${out}/${f}`);
  const b = existsSync(`${out2}/${f}`) ? readFileSync(`${out2}/${f}`) : null;
  if (!b || !a.equals(b)) { identical = false; console.log(`  DIFF ${f}`); }
}
check('two runs byte-identical (board/data/dossier)', identical);

function fmt(n) { return '$' + n.toLocaleString('en-US'); }
console.log(`\ncheck-local: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
