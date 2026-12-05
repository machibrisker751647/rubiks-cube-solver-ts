// Rubik's Cube solver entry: for each /input/<id>/cube.txt, writes /output/<id>/solution.txt, a move string in the
// half-turn metric. Kociemba's two-phase method run as a complete search for each target length on six views of the
// cube (three axes, the cube and its inverse), pruned by a symmetry-reduced phase-1 table on all three axes and a
// symmetry-reduced corner table (solver.mjs). The search budget is counted in nodes, never by the clock, so two runs
// write the same bytes.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, moveName } from './cube.mjs';
import { initTables, solveCube } from './solver.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const NODES_PER_CUBE = 800_000;

const ids = readdirSync(I).sort();
const cubes = ids.map((id) => Cube.fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim()));
initTables();
let pool = NODES_PER_CUBE * ids.length;
for (let k = 0; k < ids.length; k++) {
  const cube = cubes[k];
  let moves = [];
  if (cube !== null) {
    const budget = Math.floor(pool / (ids.length - k));
    const res = solveCube(cube, budget, { startN: 20 });
    pool -= res.nodes;
    moves = res.moves;
    if (moves === null) moves = solveCube(cube, Infinity, { startN: 24, first: true }).moves;
    if (!cube.clone().apply(moves).isSolved()) throw new Error(`${ids[k]}: internal error, answer does not solve`);
  }
  mkdirSync(join(O, ids[k]), { recursive: true });
  writeFileSync(join(O, ids[k], 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
