# rubiks-cube-solver-ts

A 3×3 Rubik's Cube solver for Node.js. It implements Kociemba's two-phase
search over six views of the cube (the three axis orientations, each cube and
its inverse), with symmetry-reduced pruning tables for phase 1 (on all three
axes) and for the corners. The search budget is counted in nodes, not wall
time, so two runs of the same input write the same solution bytes.

简要说明：这是一个用 Node.js 实现的三阶魔方求解器（Kociemba 两阶段算法，带对称剪枝表）。给定 54 个面块颜色字符串，输出半圈计量（half-turn metric）下的复原公式，并校验公式确实能把魔方复原。

## Problem

Input is a Kociemba facelet string: 54 letters, faces in order U, R, F, D, L,
B, nine facelets each. The solved cube is:

```
UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB
```

Output is a move string in the half-turn metric (`U`, `U2`, `U'`, and the same
for R, F, D, L, B). Each token counts as one move.

`cube.mjs` is a cubie-model port of cubejs 1.3.2 (MIT); see NOTICE. The search
in `solver.mjs` is original to this project.

## How to run

Node.js 22 or later (`node --version` on this machine: v24.22.1). Nothing to
install.

```sh
# fixtures/<id>/cube.txt  ->  output/<id>/solution.txt
MAKEFUN_INPUT_DIR=./fixtures MAKEFUN_OUTPUT_DIR=./output node main.ts
```

Or run the checks and the measurements:

```sh
npm test
# equivalent: node test.mjs
```

`main.ts` gives each cube a share of an 800,000-node budget (with a
deterministic fallback if that budget finds no solution).

## Results

Measured on 5 December 2026 with Node v24.22.1. Every solution was applied
back to the cube and checked with `isSolved()`.

**Eight random 25-move scrambles** (fixed seeds, 800,000-node budget each):

| scramble | length | time |
| --- | ---: | ---: |
| 0 | 19 | 1.53 s |
| 1 | 18 | 1.54 s |
| 2 | 19 | 1.12 s |
| 3 | 16 | 0.87 s |
| 4 | 18 | 1.18 s |
| 5 | 15 | 1.52 s |
| 6 | 18 | 1.00 s |
| 7 | 18 | 1.45 s |

Average length **17.63** moves. Table initialisation took **4.11 s** once
(shared by all later solves).

**Ten bundled fixture cubes** through `main.ts` (includes table init): finished
in **17.43 s**, all solved, average length **17.50** moves (range 16–19).

These lengths are short, verified solutions under a fixed node budget; they
are not claimed to be God's-number optimal.

## License

MIT. Third-party attribution for `cube.mjs` is in [NOTICE](NOTICE).
