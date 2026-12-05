import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { Cube, moveName, parseMoves } from './cube.mjs';
import { initTables, solveCube } from './solver.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const SOLVED = 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';
const BUDGET = 800_000;
let failed = 0;

function assert(cond, msg) {
  if (!cond) {
    failed++;
    console.error('FAIL', msg);
  }
}

function scramble(n, seed) {
  let s = seed >>> 0;
  const rand = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const cube = new Cube();
  const moves = [];
  let lastFace = -1;
  for (let i = 0; i < n; i++) {
    let face;
    do face = Math.floor(rand() * 6);
    while (face === lastFace);
    lastFace = face;
    const move = face * 3 + Math.floor(rand() * 3);
    cube.turn(move);
    moves.push(move);
  }
  return { cube, moves };
}

console.log('== table init ==');
const t0 = Date.now();
initTables();
const initMs = Date.now() - t0;
console.log(`initTables: ${initMs} ms`);

console.log('\n== solved cube ==');
{
  const cube = Cube.fromFacelets(SOLVED);
  const res = solveCube(cube, BUDGET, { startN: 20 });
  assert(res.moves && res.moves.length === 0, 'solved cube should have a 0-move solution');
  assert(cube.clone().apply(res.moves).isSolved(), 'solved cube still solved');
  console.log('solved cube: 0 moves, ok');
}

console.log('\n== random 25-move scrambles ==');
const scrambleRows = [];
let scrambleMs = 0;
for (let i = 0; i < 8; i++) {
  const { cube, moves } = scramble(25, 2026 + i * 97);
  const t = Date.now();
  let res = solveCube(cube, BUDGET, { startN: 20 });
  if (res.moves === null) res = solveCube(cube, Infinity, { startN: 24, first: true });
  const ms = Date.now() - t;
  scrambleMs += ms;
  const ok = res.moves && cube.clone().apply(res.moves).isSolved();
  assert(ok, `scramble ${i} did not solve`);
  const len = res.moves.length;
  assert(len <= 25, `scramble ${i} longer than scramble (${len} > 25)`);
  const row = { i, scramble: 25, length: len, nodes: res.nodes, ms, optimal: !!res.optimal };
  scrambleRows.push(row);
  console.log(`  #${i} length ${len}${res.optimal ? ' (optimal)' : ''}  nodes ${res.nodes}  ${ms} ms`);
}
console.log(`random average length ${(scrambleRows.reduce((a, r) => a + r.length, 0) / scrambleRows.length).toFixed(2)}  total ${scrambleMs} ms`);

console.log('\n== fixture cubes (via main.ts) ==');
const inputDir = join(root, 'fixtures');
const ids = readdirSync(inputDir).sort();
assert(ids.length === 10, `expected 10 fixtures, got ${ids.length}`);
const outDir = mkdtempSync(join(tmpdir(), 'rubiks-out-'));
const tMain = Date.now();
const run = spawnSync(process.execPath, [join(root, 'main.ts')], {
  env: { ...process.env, MAKEFUN_INPUT_DIR: inputDir, MAKEFUN_OUTPUT_DIR: outDir },
  encoding: 'utf8',
});
const mainMs = Date.now() - tMain;
if (run.status !== 0) {
  failed++;
  console.error('main.ts failed', run.status, run.stderr || run.stdout);
} else {
  console.log(`main.ts finished in ${mainMs} ms`);
  let totalLen = 0;
  for (const id of ids) {
    const facelets = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim();
    const cube = Cube.fromFacelets(facelets);
    const text = readFileSync(join(outDir, id, 'solution.txt'), 'utf8').trim();
    const moves = text ? parseMoves(text) : [];
    const ok = cube.clone().apply(moves).isSolved();
    assert(ok, `${id} solution does not solve the cube`);
    totalLen += moves.length;
    console.log(`  ${id}  ${moves.length} moves  ${text || '(empty)'}`);
  }
  console.log(`fixture average length ${(totalLen / ids.length).toFixed(2)}`);
}
rmSync(outDir, { recursive: true, force: true });

if (failed) {
  console.error(`\n${failed} assertion(s) failed`);
  process.exit(1);
}
console.log('\nAll tests passed.');
console.log(JSON.stringify({ initMs, scrambleRows, scrambleMs, mainMs, node: process.version }, null, 2));
