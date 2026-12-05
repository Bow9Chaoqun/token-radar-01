// Token Launch Radar v3 entrypoint (Node 22+, standard library only).
//
// Reads the sealed snapshot (/input/snapshot.json, or --input <file|dir>), fits the value and
// launch-odds models in lib/model.ts, writes the ranked board to /output/board.json and the
// dashboard dataset to /output/data.js, copies dashboard/ and screenshots/ across, and writes
// /output/dossier.json with the vendored make.fun library. The program refuses its own board
// when the gate's rules fail, so a bad run stops here instead of at the scorer.
//
// Local run:  mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const repoRoot = fileURLToPath(new URL('.', import.meta.url));

function flag(name: string, fallback: string): string {
  const argv = process.argv;
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const at = argv.indexOf(`--${name}`);
  return at >= 0 && at + 1 < argv.length ? argv[at + 1]! : fallback;
}

function copyPlainFiles(fromDir: string, toDir: string): string[] {
  if (!existsSync(fromDir)) return [];
  mkdirSync(toDir, { recursive: true });
  const names: string[] = [];
  for (const name of readdirSync(fromDir).sort()) {
    if (name.startsWith('.')) continue;
    const src = join(fromDir, name);
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(toDir, name));
    names.push(name);
  }
  return names;
}

function main(): void {
  const inputArg = flag('input', '/input');
  const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
  if (!existsSync(inputFile)) {
    process.stderr.write(`radar-3: snapshot not found at ${inputFile} (pass --input <snapshot.json|dir>)\n`);
    process.exit(2);
  }
  const outDir = flag('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
  const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
  const { board, radar } = buildRadar(snapshot);

  const issue = boardIssue(board, snapshot);
  if (issue !== null) {
    process.stderr.write(`radar-3: board refused by the gate rules: ${issue}\n`);
    process.exit(1);
  }
  const failedChecks = radar.self_checks.filter((c) => !c.ok);
  if (failedChecks.length > 0) {
    process.stderr.write(`radar-3: self-checks failed: ${failedChecks.map((c) => c.label).join(', ')}\n`);
    process.exit(1);
  }

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
  writeFileSync(join(outDir, 'data.js'), dataScript(radar));
  copyPlainFiles(join(repoRoot, 'dashboard'), join(outDir, 'dashboard'));
  const shots = copyPlainFiles(join(repoRoot, 'screenshots'), join(outDir, 'screenshots'));
  if (shots.length < 3) {
    process.stderr.write(`radar-3: screenshots/ holds ${shots.length} images; the gate wants 3 or 4 (cover, board, detail)\n`);
    process.exit(1);
  }

  writeFileSync(
    join(outDir, 'dossier.json'),
    buildDossier(outDir, {
      text_max_bytes: 65_536,
      screenshots: { max: 4, max_bytes: 524_288 },
      dashboard: { max_files: 400, max_bytes: 4_194_304 },
    }),
  );

  const top = board[0]!;
  process.stdout.write(
    `radar-3: ${snapshot.protocols.length} protocols -> ${board.length} ranked, ${radar.lanes.anchors} anchors, ${radar.lanes.set_aside} set aside\n` +
      `radar-3: value fit on ${radar.value_fit.anchors} anchors, holdout MAPE ${radar.value_fit.holdout_mape_final} vs ${radar.value_fit.holdout_mape_baseline} TVL-only; odds AUC ${radar.odds_fit.holdout_auc}\n` +
      `radar-3: top pick ${top.slug} implied $${top.implied_value_usd.toLocaleString('en-US')} (fitted $${top.model.fitted_value_usd.toLocaleString('en-US')} x ${(top.model.odds_12m * 100).toFixed(1)}% odds)\n`,
  );
}

main();
