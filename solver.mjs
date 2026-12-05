// Near-optimal Rubik's Cube solver: Kociemba's two-phase method run as a complete search for each target length
// (phase 1 to any depth, phase 2 bounded by what is left), with phase-1 bounds taken on all three axes at once, so
// it keeps shortening the solution until it proves one optimal or spends its node budget. Deterministic: it counts
// nodes, never the clock. Tables are built at start-up (no files).

import { Cube } from './cube.mjs';

const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_PERM8 = 40320, N_SP = 24;

// ---------------------------------------------------------------- move cubes
const MOVE = [];
for (let m = 0; m < 18; m++) MOVE.push(new Cube().turn(m));
const FACE = (m) => (m / 3) | 0;
const P2MOVES = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const NEXT = [];
for (let last = -1; last < 18; last++) {
  const l = [];
  for (let m = 0; m < 18; m++) {
    if (last >= 0) { const lf = (last / 3) | 0, f = (m / 3) | 0; if (f === lf || f === lf - 3) continue; }
    l.push(m);
  }
  NEXT.push(Uint8Array.from(l));
}
const IS_P2 = new Uint8Array(18);
for (const m of P2MOVES) IS_P2[m] = 1;
const NEXT_END = NEXT.map((l) => l.filter((m) => !IS_P2[m]));

// ---------------------------------------------------------------- coordinates
const C = [];
for (let n = 0; n <= 12; n++) {
  C.push([]);
  for (let k = 0; k <= 12; k++) C[n].push(k === 0 ? 1 : 0);
}
for (let n = 1; n <= 12; n++) for (let k = 1; k <= 12; k++) C[n][k] = C[n - 1][k - 1] + C[n - 1][k];
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

function getTwist(c) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + c.co[i]; return t; }
function setTwist(c, t) {
  let s = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = t % 3; s += c.co[i]; t = (t / 3) | 0; }
  c.co[7] = (3 - (s % 3)) % 3;
}
function getFlip(c) { let t = 0; for (let i = 0; i < 11; i++) t = t * 2 + c.eo[i]; return t; }
function setFlip(c, t) {
  let s = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = t & 1; s += c.eo[i]; t >>= 1; }
  c.eo[11] = s & 1;
}
// slice: which 4 of the 12 positions hold the FR, FL, BL, BR edges (8..11)
function getSlice(c) {
  let s = 0, x = 0;
  for (let j = 11; j >= 0; j--) if (c.ep[j] >= 8) { s += C[11 - j][x + 1]; x++; }
  return s;
}
function setSlice(c, s) {
  // invert getSlice greedily from j = 0 (the largest binomials first)
  const pos = new Array(12).fill(false);
  let rem = s, k = 4, other = 0, sl = 8;
  for (let j = 0; j < 12 && k > 0; j++) {
    const v = C[11 - j][k];
    if (rem >= v) { rem -= v; pos[j] = true; k--; }
  }
  for (let j = 0; j < 12; j++) c.ep[j] = pos[j] ? sl++ : other++;
}
function permRank(a, off, n) {
  let r = 0;
  for (let i = 0; i < n; i++) {
    let less = 0;
    for (let j = i + 1; j < n; j++) if (a[off + j] < a[off + i]) less++;
    r = r * (n - i) + less;
  }
  return r;
}
function permUnrank(r, n) {
  const digits = new Array(n);
  for (let i = n - 1; i >= 0; i--) { digits[i] = r % (n - i); r = (r / (n - i)) | 0; }
  const avail = []; for (let i = 0; i < n; i++) avail.push(i);
  const out = new Array(n);
  for (let i = 0; i < n; i++) { out[i] = avail[digits[i]]; avail.splice(digits[i], 1); }
  return out;
}
const getCP = (c) => permRank(c.cp, 0, 8);
const getEP = (c) => permRank(c.ep, 0, 8);
const getSP = (c) => { const t = [c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8]; return permRank(t, 0, 4); };

// ---------------------------------------------------------------- tables
// T[i * 18 + m] for a permutation coordinate of n pieces at off..off+n-1; mp[to] = from (the move's permutation)
function permMoveTable(T, n, mp, off, m) {
  const total = FACT[n];
  const a = new Int8Array(n), b = new Int8Array(n), used = new Int8Array(n);
  for (let i = 0; i < total; i++) {
    // unrank i into a
    let r = i;
    used.fill(0);
    for (let k = 0; k < n; k++) {
      const base = FACT[n - 1 - k];
      let d = (r / base) | 0; r -= d * base;
      let j = 0;
      for (;;) { if (!used[j]) { if (d === 0) break; d--; } j++; }
      used[j] = 1; a[k] = j;
    }
    for (let k = 0; k < n; k++) b[k] = a[mp[off + k] - off];
    let rr = 0;
    for (let k = 0; k < n; k++) { let less = 0; for (let j = k + 1; j < n; j++) if (b[j] < b[k]) less++; rr = rr * (n - k) + less; }
    T[i * 18 + m] = rr;
  }
}
function moveTable(n, set, get) {
  const T = new Uint16Array(n * 18);
  for (let i = 0; i < n; i++) {
    for (let f = 0; f < 6; f++) {
      const c = new Cube(); set(c, i);
      for (let p = 0; p < 3; p++) {
        c.cornerMultiply(MOVE[f * 3]).edgeMultiply(MOVE[f * 3]);
        T[i * 18 + f * 3 + p] = get(c);
      }
    }
  }
  return T;
}
// BFS distance table over a product coordinate a * n2 + b (forward, then backward once 40% is filled)
function bfs(n1, n2, m1, m2, start, moves) {
  const N = n1 * n2;
  const P = new Int8Array(N).fill(-1);
  P[start] = 0;
  let filled = 1, d = 0;
  while (filled < N) {
    let changed = 0;
    const back = filled > N * 0.4;
    for (let i = 0; i < N; i++) {
      if (back) {
        if (P[i] !== -1) continue;
        const a = (i / n2) | 0, b = i - a * n2;
        for (let k = 0; k < moves.length; k++) {
          const m = moves[k];
          if (P[m1[a * 18 + m] * n2 + m2[b * 18 + m]] === d) { P[i] = d + 1; changed++; break; }
        }
      } else {
        if (P[i] !== d) continue;
        const a = (i / n2) | 0, b = i - a * n2;
        for (let k = 0; k < moves.length; k++) {
          const m = moves[k];
          const j = m1[a * 18 + m] * n2 + m2[b * 18 + m];
          if (P[j] === -1) { P[j] = d + 1; changed++; }
        }
      }
    }
    filled += changed; d++;
    if (changed === 0) break;
  }
  return P;
}

const ALL = [...Array(18).keys()];
let T = null;
export function initTables() {
  const twistMove = moveTable(N_TWIST, setTwist, getTwist);
  const flipMove = moveTable(N_FLIP, setFlip, getFlip);
  const sliceMove = moveTable(N_SLICE, setSlice, getSlice);
  const cpMove = new Uint16Array(N_PERM8 * 18);
  const epMove = new Uint16Array(N_PERM8 * 18);
  const spMove = new Uint16Array(N_SP * 18);
  for (let m = 0; m < 18; m++) {
    permMoveTable(cpMove, 8, MOVE[m].cp, 0, m);
    if (IS_P2[m]) { permMoveTable(epMove, 8, MOVE[m].ep, 0, m); permMoveTable(spMove, 4, MOVE[m].ep, 8, m); }
  }
  const id = new Cube();
  const tw0 = getTwist(id), fl0 = getFlip(id), sl0 = getSlice(id);
  const twistSlice = bfs(N_TWIST, N_SLICE, twistMove, sliceMove, tw0 * N_SLICE + sl0, ALL);
  const flipSlice = bfs(N_FLIP, N_SLICE, flipMove, sliceMove, fl0 * N_SLICE + sl0, ALL);
  const cpSP = bfs(N_PERM8, N_SP, cpMove, spMove, 0, P2MOVES);
  const epSP = bfs(N_PERM8, N_SP, epMove, spMove, 0, P2MOVES);
  const cpOnly = new Int8Array(N_PERM8).fill(127);
  for (let i = 0; i < N_PERM8; i++) for (let s = 0; s < N_SP; s++) if (cpSP[i * N_SP + s] < cpOnly[i]) cpOnly[i] = cpSP[i * N_SP + s];
  T = { twistMove, flipMove, sliceMove, cpMove, epMove, spMove, twistSlice, flipSlice, cpSP, epSP, cpOnly, sl0 };
  const B = buildP1();
  T.classIdx = B.classIdx; T.symInv = B.symInv; T.tc = B.tc; T.P1 = B.P;
  const BC = buildCorners(B.tc);
  T.CPX = BC.CPX; T.PC = BC.PC;
  T.FSX = new Uint32Array(N_FS);
  for (let i = 0; i < N_FS; i++) T.FSX[i] = ((B.classIdx[i] * N_TWIST) << 4 >>> 0) + B.symInv[i];
}

// ---------------------------------------------------------------- views: whole-cube rotation about URF-DBL
// facelet geometry: x right (R), y up (U), z front (F)
const FACES = 'URFDLB';
const NORMAL = { U: [0, 1, 0], R: [1, 0, 0], F: [0, 0, 1], D: [0, -1, 0], L: [-1, 0, 0], B: [0, 0, -1] };
function faceletPos(f, r, c) {
  switch (f) {
    case 'U': return [c - 1, 1, r - 1];
    case 'R': return [1, 1 - r, 1 - c];
    case 'F': return [c - 1, 1 - r, 1];
    case 'D': return [c - 1, -1, 1 - r];
    case 'L': return [-1, 1 - r, c - 1];
    case 'B': return [1 - c, 1 - r, -1];
  }
}
const KEY = new Map();
const PT = [];
for (let fi = 0; fi < 6; fi++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
  const f = FACES[fi]; const p = faceletPos(f, r, c); const n = NORMAL[f];
  const q = [2 * p[0] + n[0], 2 * p[1] + n[1], 2 * p[2] + n[2]];
  KEY.set(q.join(','), fi * 9 + r * 3 + c); PT.push(q);
}
const rot = (v) => [v[2], v[0], v[1]]; // R->U, U->F, F->R
const ROT_FACELET = PT.map((q) => KEY.get(rot(q).join(','))); // facelet i goes to ROT_FACELET[i]
const faceOfNormal = (n) => FACES[[...FACES].findIndex((f) => NORMAL[f].join(',') === n.join(','))];
const ROT_FACE = {}; for (const f of FACES) ROT_FACE[f] = faceOfNormal(rot(NORMAL[f]));
function rotateFacelets(s) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[ROT_FACELET[i]] = ROT_FACE[s[i]];
  return out.join('');
}
// move m on the cube = move ROTM[m] on its rotated view
const ROTM = new Uint8Array(18);
for (let m = 0; m < 18; m++) ROTM[m] = FACES.indexOf(ROT_FACE[FACES[FACE(m)]]) * 3 + (m % 3);

function inverseCube(c) {
  const r = new Cube();
  for (let i = 0; i < 8; i++) { r.cp[c.cp[i]] = i; r.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { r.ep[c.ep[i]] = i; r.eo[c.ep[i]] = c.eo[i]; }
  return r;
}
const invMove = (m) => FACE(m) * 3 + (2 - (m % 3));


// ---------------------------------------------------------------- the 16 symmetries that keep the U-D axis
const f9 = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CF = [
  [f9('U', 9), f9('R', 1), f9('F', 3)], [f9('U', 7), f9('F', 1), f9('L', 3)],
  [f9('U', 1), f9('L', 1), f9('B', 3)], [f9('U', 3), f9('B', 1), f9('R', 3)],
  [f9('D', 3), f9('F', 9), f9('R', 7)], [f9('D', 1), f9('L', 9), f9('F', 7)],
  [f9('D', 7), f9('B', 9), f9('L', 7)], [f9('D', 9), f9('R', 9), f9('B', 7)],
];
const EF = [
  [f9('U', 6), f9('R', 2)], [f9('U', 8), f9('F', 2)], [f9('U', 4), f9('L', 2)], [f9('U', 2), f9('B', 2)],
  [f9('D', 6), f9('R', 8)], [f9('D', 2), f9('F', 8)], [f9('D', 4), f9('L', 8)], [f9('D', 8), f9('B', 8)],
  [f9('F', 6), f9('R', 4)], [f9('F', 4), f9('L', 6)], [f9('B', 6), f9('L', 4)], [f9('B', 4), f9('R', 6)],
];
const CC = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EC = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
const matMul = (A, B) => A.map((row) => [0, 1, 2].map((j) => row[0] * B[0][j] + row[1] * B[1][j] + row[2] * B[2][j]));
const matApply = (A, v) => A.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);
const SYM_MAT = (() => {
  const gens = [[[0, 0, 1], [0, 1, 0], [-1, 0, 0]], [[-1, 0, 0], [0, -1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, 1]]];
  const out = [[[1, 0, 0], [0, 1, 0], [0, 0, 1]]];
  const key = (M) => M.flat().join(',');
  const seen = new Set([key(out[0])]);
  for (let i = 0; i < out.length; i++) for (const g of gens) {
    const M = matMul(g, out[i]);
    if (!seen.has(key(M))) { seen.add(key(M)); out.push(M); }
  }
  return out;
})();
const det3 = (M) => M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
const NSYM = SYM_MAT.length; // 16
const SYMS = SYM_MAT.map((M) => {
  const phi = PT.map((q) => KEY.get(matApply(M, q).join(',')));
  const psi = {}; for (const fc of FACES) psi[fc] = faceOfNormal(matApply(M, NORMAL[fc]));
  const mirror = det3(M) < 0;
  const moveMap = new Uint8Array(18);
  for (let m = 0; m < 18; m++) moveMap[m] = FACES.indexOf(psi[FACES[FACE(m)]]) * 3 + (mirror ? 2 - (m % 3) : m % 3);
  // corner and edge actions
  const pc = [], ca = [], cb = [], pe = [], ea = [], eb = [];
  for (let i = 0; i < 8; i++) {
    const img = CF[i].map((x) => phi[x]);
    const j = CF.findIndex((cf) => cf.includes(img[0]) && cf.includes(img[1]) && cf.includes(img[2]));
    pc.push(j); ca.push(CF[j].indexOf(img[0])); // sigma(0)
    const col = [...CC[i]].map((x) => psi[x]);
    const k = CC.findIndex((cc) => cc.includes(col[0]) && cc.includes(col[1]) && cc.includes(col[2]));
    if (k !== j) throw new Error('sym corner map');
    cb.push(CC[k].indexOf(col[0]));
  }
  for (let i = 0; i < 12; i++) {
    const img = EF[i].map((x) => phi[x]);
    const j = EF.findIndex((ef) => ef.includes(img[0]) && ef.includes(img[1]));
    pe.push(j); ea.push(EF[j].indexOf(img[0]));
    const col = [...EC[i]].map((x) => psi[x]);
    const k = EC.findIndex((ec) => ec.includes(col[0]) && ec.includes(col[1]));
    if (k !== j) throw new Error('sym edge map');
    eb.push(EC[k].indexOf(col[0]));
  }
  return { M, phi, psi, mirror, moveMap, pc, ca, cb, pe, ea, eb };
});
const SYM_INV = SYM_MAT.map((M) => SYM_MAT.findIndex((N) => matMul(M, N).flat().join(',') === '1,0,0,0,1,0,0,0,1'));
// T_s(c): the cube seen through symmetry s (facelets moved by phi, recoloured by psi), on cubies
function symCube(s, c) {
  const S = SYMS[s]; const r = new Cube();
  for (let i = 0; i < 8; i++) {
    const j = S.pc[i], k = c.cp[i];
    r.cp[j] = S.pc[k];
    r.co[j] = S.mirror ? (((S.ca[i] - S.cb[k] - c.co[i]) % 3) + 6) % 3 : (((c.co[i] + S.ca[i] - S.cb[k]) % 3) + 3) % 3;
  }
  for (let i = 0; i < 12; i++) {
    const j = S.pe[i], k = c.ep[i];
    r.ep[j] = S.pe[k];
    r.eo[j] = c.eo[i] ^ S.ea[i] ^ S.eb[k];
  }
  return r;
}


// ---------------------------------------------------------------- full phase-1 table, symmetry-reduced, depth-capped
// P1[class * 2187 + twist']: phase-1 distance of (flip, slice, twist) up to CAP-1; CAP means "CAP or more".
const N_FS = N_SLICE * N_FLIP;
let FS = null;
function conjFSBuild() {
  const ep = new Int8Array(12), eo = new Int8Array(12), ep2 = new Int8Array(12), eo2 = new Int8Array(12);
  const c = new Cube();
  const conj = (fs, s) => {
    const sl = (fs / N_FLIP) | 0, fl = fs - sl * N_FLIP;
    setSlice(c, sl); setFlip(c, fl);
    const S = SYMS[s];
    for (let i = 0; i < 12; i++) { const j = S.pe[i], k = c.ep[i]; ep2[j] = S.pe[k]; eo2[j] = c.eo[i] ^ S.ea[i] ^ S.eb[k]; }
    let fl2 = 0; for (let i = 0; i < 11; i++) fl2 = fl2 * 2 + eo2[i];
    let s2 = 0, x = 0; for (let j = 11; j >= 0; j--) if (ep2[j] >= 8) { s2 += C[11 - j][x + 1]; x++; }
    return s2 * N_FLIP + fl2;
  };
  void ep; void eo;
  const classIdx = new Uint16Array(N_FS).fill(0xffff);
  const symInv = new Uint8Array(N_FS);
  const reps = [];
  const selfSym = [];
  for (let fs = 0; fs < N_FS; fs++) {
    if (classIdx[fs] !== 0xffff) continue;
    const cl = reps.length; reps.push(fs);
    let mask = 0;
    for (let s = 0; s < NSYM; s++) {
      const f2 = conj(fs, s);
      if (f2 === fs) mask |= 1 << s;
      if (classIdx[f2] === 0xffff) { classIdx[f2] = cl; symInv[f2] = SYM_INV[s]; }
    }
    selfSym.push(mask);
  }
  return { classIdx, symInv, reps: Int32Array.from(reps), selfSym: Uint16Array.from(selfSym) };
}
const CAP = 9;
function buildP1() {
  const { classIdx, symInv, reps, selfSym } = conjFSBuild();
  const NC = reps.length;
  const tc = new Uint16Array(N_TWIST * NSYM);
  for (let t = 0; t < N_TWIST; t++) {
    const c = new Cube(); setTwist(c, t);
    for (let s = 0; s < NSYM; s++) tc[t * NSYM + s] = getTwist(symCube(s, c));
  }
  const cm = new Uint32Array(NC * 18); // class << 4 | symInv
  for (let c = 0; c < NC; c++) {
    const fs = reps[c], sl = (fs / N_FLIP) | 0, fl = fs - sl * N_FLIP;
    for (let m = 0; m < 18; m++) {
      const f2 = T.sliceMove[sl * 18 + m] * N_FLIP + T.flipMove[fl * 18 + m];
      cm[c * 18 + m] = (classIdx[f2] << 4) | symInv[f2];
    }
  }
  const P = new Uint8Array(NC * N_TWIST).fill(CAP);
  const tw0 = 0; // solved twist
  const fs0 = T.sl0 * N_FLIP; // solved flip 0
  let frontier = new Uint32Array(1);
  const start = classIdx[fs0] * N_TWIST + tc[tw0 * NSYM + symInv[fs0]];
  P[start] = 0; frontier[0] = start;
  let fn = 1;
  const tm = T.twistMove;
  for (let d = 0; d < CAP - 2; d++) {
    let next = new Uint32Array(Math.max(1024, fn * 16));
    let nn = 0;
    for (let k = 0; k < fn; k++) {
      const idx = frontier[k];
      const c = (idx / N_TWIST) | 0, t = idx - c * N_TWIST;
      for (let m = 0; m < 18; m++) {
        const v = cm[c * 18 + m], c1 = v >>> 4, s1 = v & 15;
        const t1 = tc[tm[t * 18 + m] * NSYM + s1];
        const j = c1 * N_TWIST + t1;
        if (P[j] !== CAP) continue;
        P[j] = d + 1;
        if (nn >= next.length) { const g = new Uint32Array(next.length * 2); g.set(next); next = g; }
        next[nn++] = j;
        const mask = selfSym[c1];
        if (mask !== 1) {
          for (let s = 1; s < NSYM; s++) if (mask & (1 << s)) {
            const j2 = c1 * N_TWIST + tc[t1 * NSYM + s];
            if (P[j2] === CAP) {
              P[j2] = d + 1;
              if (nn >= next.length) { const g = new Uint32Array(next.length * 2); g.set(next); next = g; }
              next[nn++] = j2;
            }
          }
        }
      }
    }
    frontier = next; fn = nn;
  }
  // last layer: class by class, so each (class, move) writes into one 2187-byte block
  const d = CAP - 2;
  const list = new Uint16Array(N_TWIST);
  const tcm = new Uint16Array(NSYM * 18 * N_TWIST);
  for (let s1 = 0; s1 < NSYM; s1++) for (let m = 0; m < 18; m++) for (let t = 0; t < N_TWIST; t++) tcm[(s1 * 18 + m) * N_TWIST + t] = tc[tm[t * 18 + m] * NSYM + s1];
  for (let c = 0; c < NC; c++) {
    let n = 0;
    const base = c * N_TWIST;
    for (let t = 0; t < N_TWIST; t++) if (P[base + t] === d) list[n++] = t;
    if (n === 0) continue;
    for (let m = 0; m < 18; m++) {
      const v = cm[c * 18 + m], c1 = v >>> 4, s1 = v & 15, b1 = c1 * N_TWIST;
      const mask = selfSym[c1];
      const off = (s1 * 18 + m) * N_TWIST;
      for (let k = 0; k < n; k++) {
        const t1 = tcm[off + list[k]];
        if (P[b1 + t1] === CAP) {
          P[b1 + t1] = d + 1;
          if (mask !== 1) for (let s = 1; s < NSYM; s++) if (mask & (1 << s)) { const j2 = b1 + tc[t1 * NSYM + s]; if (P[j2] === CAP) P[j2] = d + 1; }
        }
      }
    }
  }
  return { classIdx, symInv, tc, P, NC };
}


// ---------------------------------------------------------------- corner table: (corner permutation, twist), symmetry-reduced
function buildCorners(tc) {
  const classIdx = new Uint16Array(N_PERM8).fill(0xffff), symInv = new Uint8Array(N_PERM8);
  const reps = [], selfSym = [];
  const c = new Cube();
  for (let cp = 0; cp < N_PERM8; cp++) {
    if (classIdx[cp] !== 0xffff) continue;
    const cl = reps.length; reps.push(cp);
    c.cp = permUnrank(cp, 8);
    let mask = 0;
    for (let s = 0; s < NSYM; s++) {
      const p2 = getCP(symCube(s, c));
      if (p2 === cp) mask |= 1 << s;
      if (classIdx[p2] === 0xffff) { classIdx[p2] = cl; symInv[p2] = SYM_INV[s]; }
    }
    selfSym.push(mask);
  }
  const NC = reps.length;
  const cm = new Uint32Array(NC * 18);
  for (let k = 0; k < NC; k++) for (let m = 0; m < 18; m++) { const p2 = T.cpMove[reps[k] * 18 + m]; cm[k * 18 + m] = (classIdx[p2] << 4) | symInv[p2]; }
  const N = NC * N_TWIST;
  const P = new Int8Array(N).fill(-1);
  const tm = T.twistMove;
  const start = classIdx[0] * N_TWIST + 0;
  P[start] = 0;
  const tcm = new Uint16Array(NSYM * 18 * N_TWIST);
  for (let s1 = 0; s1 < NSYM; s1++) for (let m = 0; m < 18; m++) for (let t = 0; t < N_TWIST; t++) tcm[(s1 * 18 + m) * N_TWIST + t] = tc[tm[t * 18 + m] * NSYM + s1];
  const list = new Uint16Array(N_TWIST);
  for (let d = 0, changed = 1; changed; d++) {
    changed = 0;
    for (let cc = 0; cc < NC; cc++) {
      let n = 0; const base = cc * N_TWIST;
      for (let t = 0; t < N_TWIST; t++) if (P[base + t] === d) list[n++] = t;
      if (n === 0) continue;
      for (let m = 0; m < 18; m++) {
        const v = cm[cc * 18 + m], c1 = v >>> 4, s1 = v & 15, b1 = c1 * N_TWIST, off = (s1 * 18 + m) * N_TWIST;
        const mask = selfSym[c1];
        for (let k = 0; k < n; k++) {
          const t1 = tcm[off + list[k]];
          if (P[b1 + t1] === -1) {
            P[b1 + t1] = d + 1; changed++;
            if (mask !== 1) for (let s = 1; s < NSYM; s++) if (mask & (1 << s)) { const j2 = b1 + tc[t1 * NSYM + s]; if (P[j2] === -1) { P[j2] = d + 1; changed++; } }
          }
        }
      }
    }
  }
  const CPX = new Uint32Array(N_PERM8);
  for (let i = 0; i < N_PERM8; i++) CPX[i] = ((classIdx[i] * N_TWIST) << 4 >>> 0) + symInv[i];
  return { CPX, PC: P, NC };
}

// ---------------------------------------------------------------- search
export class Search {
  constructor(cube) {
    this.cube = cube;
    const v1 = Cube.fromFacelets(rotateFacelets(cube.toFacelets()));
    const v2 = Cube.fromFacelets(rotateFacelets(v1.toFacelets()));
    this.views = [cube, v1, v2];
    this.path = new Uint8Array(40);
    this.nodes = 0;
    this.limit = 0;
    this.found = null;
  }
  runP1() {
    const v = this.views;
    return this.phase1(getTwist(v[0]), getFlip(v[0]), getSlice(v[0]), getTwist(v[1]), getFlip(v[1]), getSlice(v[1]), getTwist(v[2]), getFlip(v[2]), getSlice(v[2]), getCP(this.cube), 0, -1);
  }
  // returns 0 not found, 1 found, 2 budget
  phase1(t0, f0, s0, t1, f1, s1, t2, f2, s2, cp, depth, last) {
    const p1rem = this.p1 - depth;
    if (p1rem === 0) {
      // in H on axis 0 and last move not a phase-2 move (or no move)
      if (last >= 0 && IS_P2[last]) return 0;
      if (depth === 0 && (t0 !== 0 || f0 !== 0 || s0 !== T.sl0)) return 0;
      const rem = this.N - depth;
      if (T.cpOnly[cp] > rem) return 0;
      return this.startPhase2(cp, depth, last);
    }
    if (++this.nodes > this.limit) return 2;
    const tm = T.twistMove, fm = T.flipMove, sm = T.sliceMove, P1 = T.P1, fsx = T.FSX, tc = T.tc, ts = T.twistSlice, fsl = T.flipSlice, cpm = T.cpMove, cpx = T.CPX, PC = T.PC;
    const nrem = this.N - depth - 1, lim0 = p1rem - 1;
    if (lim0 === 0) {
      // the last phase-1 move: a quarter turn of R, L, F or B that lands in H
      const list = NEXT_END[last + 1], sl0 = T.sl0;
      for (let k = 0; k < list.length; k++) {
        const m = list[k];
        if (tm[t0 * 18 + m] !== 0 || fm[f0 * 18 + m] !== 0 || sm[s0 * 18 + m] !== sl0) continue;
        this.path[depth] = m;
        const cp1 = cpm[cp * 18 + m];
        if (T.cpOnly[cp1] > nrem) continue;
        const r = this.startPhase2(cp1, depth + 1, m);
        if (r) return r;
      }
      return 0;
    }
    const list = NEXT[last + 1];
    for (let k = 0; k < list.length; k++) {
      const m = list[k];
      const a0 = tm[t0 * 18 + m], b0 = fm[f0 * 18 + m], c0 = sm[s0 * 18 + m];
      if (ts[a0 * 495 + c0] > lim0 || fsl[b0 * 495 + c0] > lim0) continue;
      let x = fsx[c0 * 2048 + b0];
      if (P1[(x >>> 4) + tc[a0 * 16 + (x & 15)]] > lim0) continue;
      const cp1 = cpm[cp * 18 + m];
      { const y = cpx[cp1]; if (PC[(y >>> 4) + tc[a0 * 16 + (y & 15)]] > nrem) continue; }
      const m1 = ROTM[m];
      const a1 = tm[t1 * 18 + m1], b1 = fm[f1 * 18 + m1], c1 = sm[s1 * 18 + m1];
      x = fsx[c1 * 2048 + b1];
      if (P1[(x >>> 4) + tc[a1 * 16 + (x & 15)]] > nrem) continue;
      const m2 = ROTM[m1];
      const a2 = tm[t2 * 18 + m2], b2 = fm[f2 * 18 + m2], c2 = sm[s2 * 18 + m2];
      x = fsx[c2 * 2048 + b2];
      if (P1[(x >>> 4) + tc[a2 * 16 + (x & 15)]] > nrem) continue;
      this.path[depth] = m;
      const r = this.phase1(a0, b0, c0, a1, b1, c1, a2, b2, c2, cp1, depth + 1, m);
      if (r) return r;
    }
    return 0;
  }
  startPhase2(cp, depth, last) {
    const c = this.cube.clone();
    for (let i = 0; i < depth; i++) c.turn(this.path[i]);
    const ep = getEP(c), sp = getSP(c);
    const rem = this.N - depth;
    let h = T.cpSP[cp * N_SP + sp]; const h2 = T.epSP[ep * N_SP + sp]; if (h2 > h) h = h2;
    if (h > rem) return 0;
    for (let d = h; d <= rem; d++) {
      const r = this.phase2(cp, ep, sp, depth, d, last);
      if (r) return r;
    }
    return 0;
  }
  phase2(cp, ep, sp, depth, rem, last) {
    if (rem === 0) {
      if (cp === 0 && ep === 0 && sp === 0) { this.found = Array.from(this.path.subarray(0, depth)); return 1; }
      return 0;
    }
    if (++this.nodes > this.limit) return 2;
    for (let k = 0; k < 10; k++) {
      const m = P2MOVES[k];
      if (last >= 0) {
        const lf = FACE(last), f = FACE(m);
        if (f === lf || f === lf - 3) continue;
      }
      const c2 = T.cpMove[cp * 18 + m], s2 = T.spMove[sp * 18 + m];
      if (T.cpSP[c2 * N_SP + s2] >= rem) continue;
      const e2 = T.epMove[ep * 18 + m];
      if (T.epSP[e2 * N_SP + s2] >= rem) continue;
      this.path[depth] = m;
      const r = this.phase2(c2, e2, s2, depth + 1, rem - 1, m);
      if (r) return r;
    }
    return 0;
  }
}


// ---------------------------------------------------------------- driver: six views (three axes, cube and inverse)
const ROTM_INV = new Uint8Array(18);
for (let m = 0; m < 18; m++) ROTM_INV[ROTM[m]] = m;
function mapBack(moves, k, inv) {
  let s = moves.slice();
  if (inv) s = s.reverse().map(invMove);
  for (let i = 0; i < k; i++) s = s.map((m) => ROTM_INV[m]);
  return s;
}
/**
 * solveCube(cube, budget, {startN, views}): the shortest solution found within `budget` nodes.
 * Searches target lengths downward; for each target, phase-1 depth levels go up, each level on every view in turn.
 * A level that finds nothing shorter than N stays searched when N drops, so the walk never restarts.
 */
export function solveCube(cube, budget, opts = {}) {
  const startN = opts.startN ?? 20;
  const nviews = opts.views ?? 6;
  const cubes = [];
  let c = cube;
  for (let k = 0; k < 3; k++) { cubes.push({ cube: c, k, inv: false }); c = Cube.fromFacelets(rotateFacelets(c.toFacelets())); }
  for (let k = 0; k < 3; k++) cubes.push({ cube: inverseCube(cubes[k].cube), k, inv: true });
  const order = [0, 3, 1, 4, 2, 5].slice(0, nviews);
  const searches = order.map((i) => ({ ...cubes[i], s: new Search(cubes[i].cube) }));
  let best = null, N = startN, nodes = 0, optimal = false;
  let p1 = 0, vi = 0;
  outer: for (;;) {
    while (p1 <= N) {
      while (vi < searches.length) {
        const v = searches[vi];
        if (p1 >= N - (opts.tail ?? 1) && vi > 0) { vi++; continue; } // the deepest levels: view 0 alone (complete)
        const s = v.s;
        s.N = N; s.p1 = p1; s.nodes = 0; s.limit = budget - nodes;
        const r = s.runP1();
        nodes += s.nodes;
        if (r === 2) break outer;
        if (r === 1) {
          best = mapBack(s.found, v.k, v.inv);
          N = best.length - 1;
          if (opts.first) break outer;
          if (p1 > N) break;
          continue; // same level again with the lower target
        }
        vi++;
      }
      vi = 0; p1++;
    }
    if (p1 > N) { optimal = best !== null; break; }
  }
  return { moves: best, nodes, optimal, exhausted: p1 > N };
}
