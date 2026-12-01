// Radar entrypoint: Node 22, standard library only.
//
// Takes the sealed DefiLlama snapshot — /input/snapshot.json in the grader, or
// --input <file|directory> anywhere else — ranks every rankable pre-token
// protocol with the radar-2 model from lib/model.ts, and drops the results in
// the output directory: board.json for the gate, data.js for the dashboard,
// a copy of dashboard/ and screenshots/, and dossier.json built with the
// vendored make.fun library, so the judge sees exactly what the page shows.
//
// The page itself is static: no framework, no network. dashboard/index.html,
// dashboard/app.css and dashboard/app.js read the data.js this file writes,
// generated from the same board the gate validates. Grading runs this file
// twice and the two runs must produce identical bytes, so nothing here may
// depend on the clock, on randomness, or on the environment beyond the input
// and output paths.
//
// Outside the grader, MAKEFUN_OUTPUT_DIR takes the place of /output:
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  boardIssue,
  buildRadar,
  dataScript,
  parseSnapshot,
} from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const base = fileURLToPath(new URL('.', import.meta.url));

/** The gate's own limits (reference/gate.json): the text cap shapes the dossier bytes, the rest reject. */
const DOSSIER_TEXT_CAP = 65_536;
const SHOT_LIMITS = { max: 4, max_bytes: 524_288 };
const SHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** Read `--name value` (or `--name=value`) from the command line, falling back when absent. */
function flag(name: string, fallback: string): string {
  const position = process.argv.indexOf(`--${name}`);
  if (position !== -1 && position + 1 < process.argv.length) return process.argv[position + 1]!;
  const joined = process.argv.find((entry) => entry.startsWith(`--${name}=`));
  return joined === undefined ? fallback : joined.slice(name.length + 3);
}

/** Copy a directory's regular files into `target`, skipping dotfiles, and report the names copied. */
function copyDirFiles(source: string, target: string): string[] {
  if (!existsSync(source)) return [];
  mkdirSync(target, { recursive: true });
  const names: string[] = [];
  for (const entry of readdirSync(source)) {
    if (entry.startsWith('.')) continue;
    const full = join(source, entry);
    if (!statSync(full).isFile()) continue;
    copyFileSync(full, join(target, entry));
    names.push(entry);
  }
  return names;
}

const inputGiven = flag('input', '/input');
const snapshotPath = inputGiven.endsWith('.json')
  ? inputGiven
  : join(inputGiven, 'snapshot.json');
if (!existsSync(snapshotPath)) {
  process.stderr.write(
    `token radar: no snapshot found at ${snapshotPath} — pass --input <snapshot.json|directory> or mount the sealed /input\n`,
  );
  process.exit(2);
}
const dest = flag('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snap = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
const { board, radar } = buildRadar(snap);
const problem = boardIssue(board, snap);
if (problem !== null) {
  process.stderr.write(`token radar: the model produced a board the gate rejects: ${problem}\n`);
  process.exit(1);
}

mkdirSync(dest, { recursive: true });
writeFileSync(join(dest, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(dest, 'data.js'), dataScript(radar));

copyDirFiles(join(base, 'dashboard'), join(dest, 'dashboard'));
const images = copyDirFiles(join(base, 'screenshots'), join(dest, 'screenshots'));
if (images.length < 3) {
  process.stderr.write(
    `token radar: screenshots/ holds ${images.length} image${images.length === 1 ? '' : 's'} — hand in 3: the board, a detail view and a filtered view\n`,
  );
  process.exit(1);
}
for (const image of images) {
  if (!SHOT_NAME.test(image)) {
    process.stderr.write(
      `token radar: screenshots/${image}: names use letters, digits and . _ -, 1 to 128 characters\n`,
    );
    process.exit(1);
  }
}

// The dossier goes last: the scorer rebuilds it from this output directory and compares bytes.
writeFileSync(
  join(dest, 'dossier.json'),
  buildDossier(dest, {
    text_max_bytes: DOSSIER_TEXT_CAP,
    screenshots: SHOT_LIMITS,
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

process.stdout.write(
  `token radar: ${snap.protocols.length} protocols, ${snap.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
    `token radar: wrote ${join(dest, 'board.json')}, ${join(dest, 'data.js')}, ${join(dest, 'dashboard')} (3 files), ${join(dest, 'screenshots')} (${images.length} images) and ${join(dest, 'dossier.json')}\n`,
);
