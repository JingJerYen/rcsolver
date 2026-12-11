/**
 * Drawing on the front face of a 4×4 to 7×7: the inside of the face (its centre pieces) takes any
 * picture, and the moves that draw it are built here from a solved cube. Corners and edges never
 * end up moved: every step is a commutator A B A′ B′ (B = f s f′, A and s inner slices on one axis,
 * f a face turn) whose two halves only share one centre piece, so it swaps three centres and puts
 * everything else back. Each step brings one sticker of the picture from its colour's own face
 * into the front, and the front's green goes back in its place, at the same spot as in the picture
 * when it can: the other faces keep their colour but for a green "shadow" of what was taken.
 *
 * The odd cubes' middle centre stays: it is the face's colour, so it is part of no picture.
 */
import type { Color, Face } from "../api.js";
import { FACE_AXES, FACE_ORDER, applyMove, fromNet, parseMove, type Sticker } from "../cubeState.js";

const HOME: Record<Face, Color> = { U: "W", R: "R", F: "G", D: "Y", L: "O", B: "B" };
const FACE_OF_COLOUR = Object.fromEntries(FACE_ORDER.map((f) => [HOME[f], f])) as Record<Color, Face>;
/** The order the colours are brought in, one part of the drawing each. */
const COLOUR_ORDER: Color[] = ["W", "Y", "R", "O", "B"];

const inv = (t: string) => (t.endsWith("2") ? t : t.endsWith("'") ? t.slice(0, -1) : `${t}'`);
const key = (s: Sticker) => `${s.p.join(",")}|${s.n.join(",")}`;

interface Cycle {
  tokens: string[];
  /** [destination, source] position pairs: the three centres it swaps. */
  moves: [number, number][];
}

interface Model {
  n: number;
  count: number;
  face: Face[];
  row: number[];
  col: number[];
  /** Position of (face, row, col), for the picture and the shadows. */
  at: (f: Face, r: number, c: number) => number;
  perm: (tokens: string[]) => Int32Array;
  /** Swaps of k front centres with 2k centres of the face named (k 3-cycles side by side). */
  cycles: Map<Face, Cycle[]>;
}

const models = new Map<number, Model>();

function model(n: number): Model {
  const cached = models.get(n);
  if (cached) return cached;
  const solved = fromNet(n, Object.fromEntries(FACE_ORDER.map((f) => [f, Array.from({ length: n }, () => HOME[f].repeat(n))])) as Record<Face, string[]>);
  const index = new Map(solved.map((s, i) => [key(s), i]));
  const m = n - 1;
  const face: Face[] = [];
  const row: number[] = [];
  const col: number[] = [];
  for (const s of solved) {
    const f = FACE_ORDER.find((g) => FACE_AXES[g].n.every((v, i) => v === s.n[i]))!;
    const ax = FACE_AXES[f];
    const dot = (a: readonly number[]) => a.reduce((sum, v, i) => sum + v * s.p[i]!, 0);
    face.push(f);
    col.push((dot(ax.right) + m) / 2);
    row.push((dot(ax.down) + m) / 2);
  }
  const lookup = new Map(solved.map((_, i) => [`${face[i]}${row[i]},${col[i]}`, i]));
  const tokenPerms = new Map<string, Int32Array>();
  // src[d] = the position whose piece ends at d
  const tokenPerm = (t: string) => {
    let p = tokenPerms.get(t);
    if (p) return p;
    const after = applyMove(
      solved.map((s, i) => ({ ...s, c: i as unknown as Color })),
      parseMove(t, n),
    );
    p = new Int32Array(solved.length);
    for (const s of after) p[index.get(key(s))!] = s.c as unknown as number;
    tokenPerms.set(t, p);
    return p;
  };
  const perm = (tokens: string[]) => {
    let cur = Int32Array.from(solved.keys());
    for (const t of tokens) {
      const b = tokenPerm(t);
      const next = new Int32Array(cur.length);
      for (let d = 0; d < cur.length; d++) next[d] = cur[b[d]!]!;
      cur = next;
    }
    return cur;
  };
  const centre = solved.map((s) => s.p.filter((v) => Math.abs(v) === m).length === 1);
  const core = solved.map((s) => n % 2 === 1 && s.p.filter((v) => v === 0).length === 2);

  const cycles = new Map<Face, Cycle[]>(FACE_ORDER.filter((f) => f !== "F").map((f) => [f, []]));
  const amounts = ["", "'", "2"];
  const across: Record<string, Face[]> = { R: ["U", "D", "F", "B"], U: ["F", "B", "R", "L"], F: ["U", "D", "R", "L"] };
  for (const axis of ["R", "U", "F"]) {
    // A turns one inner layer or a block of two or three side by side (a strip of pieces at once)
    for (let a = 2; a <= m; a++) for (let w = 1; w <= 3 && a + w - 1 <= m; w++) for (const aq of amounts) for (const f of across[axis]!) for (const fq of amounts) for (let s = 2; s <= m; s++) for (const sq of amounts) {
      const A = Array.from({ length: w }, (_, i) => `${a + i}${axis}${aq}`);
      const B = [`${f}${fq}`, `${s}${axis}${sq}`, inv(`${f}${fq}`)];
      const tokens = [...A, ...B, ...A.map(inv).reverse(), ...B.map(inv).reverse()];
      const p = perm(tokens);
      const changed: [number, number][] = [];
      let pure = true;
      for (let d = 0; d < p.length && pure; d++) {
        if (p[d] === d) continue;
        if (!centre[d] || core[d]) pure = false;
        else changed.push([d, p[d]!]);
      }
      if (!pure || !changed.length) continue;
      const front = changed.filter(([d]) => face[d] === "F");
      const others = new Set(changed.filter(([d]) => face[d] !== "F").map(([d]) => face[d]!));
      if (front.length * 3 !== changed.length || others.size !== 1) continue;
      cycles.get([...others][0]!)!.push({ tokens, moves: changed });
    }
  }
  const out: Model = { n, count: solved.length, face, row, col, at: (f, r, c) => lookup.get(`${f}${r},${c}`)!, perm, cycles };
  models.set(n, out);
  return out;
}

/** Cancel and merge neighbouring turns of the same layer (U U′ → nothing, U U → U2). */
export function simplify(tokens: string[]): string[] {
  const out: string[] = [];
  const q = (t: string) => (t.endsWith("2") ? 2 : t.endsWith("'") ? 3 : 1);
  const base = (t: string) => t.replace(/['2]$/, "");
  for (const t of tokens) {
    const last = out[out.length - 1];
    if (last !== undefined && base(last) === base(t)) {
      out.pop();
      const sum = (q(last) + q(t)) % 4;
      if (sum) out.push(base(t) + (sum === 1 ? "" : sum === 2 ? "2" : "'"));
    } else out.push(t);
  }
  return out;
}

export interface Drawing {
  /** From a solved cube to the picture on the front. */
  tokens: string[];
  /** One part per colour brought in, in order. */
  parts: { colour: Color; from: number; to: number }[];
}

/** Cells of a drawing that cannot change: the face's border (edges and corners) and an odd cube's middle. */
export function lockedCell(n: number, r: number, c: number): boolean {
  return r === 0 || c === 0 || r === n - 1 || c === n - 1 || (n % 2 === 1 && r === (n - 1) / 2 && c === (n - 1) / 2);
}

/**
 * The moves that draw `picture` (n rows of n colour letters for the front face, its locked cells
 * green) on a solved cube, or null for a size that has no centres to draw on or a cell it cannot
 * reach.
 */
export function drawFace(n: number, picture: string[]): Drawing | null {
  if (n < 4 || n > 7 || picture.length !== n || picture.some((r) => r.length !== n)) return null;
  const md = model(n);
  const colour: Color[] = md.face.map((f) => HOME[f]);
  const raw: string[] = [];
  const parts: Drawing["parts"] = [];
  for (const want of COLOUR_ORDER) {
    const home = FACE_OF_COLOUR[want];
    const from = raw.length;
    const wanted = new Set<number>();
    for (let r = 1; r < n - 1; r++) for (let c = 1; c < n - 1; c++) if (picture[r]![c] === want && !lockedCell(n, r, c)) wanted.add(md.at("F", r, c));
    while (wanted.size) {
      const step = bestStep(md, colour, home, wanted, want);
      if (!step) return null;
      raw.push(...step.tokens);
      for (const [d, s] of step.moves.map(([d, s]) => [d, colour[s]!] as const)) colour[d] = s;
      for (const [d] of step.moves) wanted.delete(d);
    }
    if (raw.length > from) parts.push({ colour: want, from, to: raw.length });
  }
  // turns that cancel at the joins between steps go; each part keeps its own moves
  const tokens: string[] = [];
  const done: Drawing["parts"] = [];
  for (const p of parts) {
    const from = tokens.length;
    tokens.push(...simplify(raw.slice(p.from, p.to)));
    if (tokens.length > from) done.push({ colour: p.colour, from, to: tokens.length });
  }
  return { tokens, parts: done };
}

const SETUP_TURNS = ["", "", "2", "'"];

/**
 * The step that brings the most of `want` into the picture per move: a cycle from the library,
 * turned by a front turn and a turn of `home` (the colour's face) first and back after. Every front
 * centre it moves must land on a cell of the picture that wants `want` and does not have it yet;
 * the face it takes the colour from may only gain green. Ties go to the step that leaves greens
 * where the picture has those cells.
 */
function bestStep(md: Model, colour: Color[], home: Face, wanted: Set<number>, want: Color): { tokens: string[]; moves: [number, number][] } | null {
  let best: { tokens: string[]; moves: [number, number][]; score: number; shadows: number } | null = null;
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    const setup = [i ? `F${SETUP_TURNS[i]}` : "", j ? `${home}${SETUP_TURNS[j]}` : ""].filter(Boolean);
    const p = md.perm(setup);
    for (const cy of md.cycles.get(home)!) {
      // the cycle as the setup moved it: what ends where
      const moves = cy.moves.map(([d, s]) => [p[d]!, p[s]!] as [number, number]);
      let ok = true;
      let hits = 0;
      let shadows = 0;
      for (const [d, s] of moves) {
        const c = colour[s]!;
        if (md.face[d] === "F") {
          if (!wanted.has(d) || c !== want) ok = false;
          else hits++;
        } else if (c !== HOME[md.face[d]!] && c !== "G") ok = false;
        else if (c === "G" && wanted.has(md.at("F", md.row[d]!, md.col[d]!))) shadows++;
        if (!ok) break;
      }
      if (!ok || !hits) continue;
      const score = hits / (cy.tokens.length + 2 * setup.length);
      if (!best || score > best.score + 1e-9 || (Math.abs(score - best.score) < 1e-9 && shadows > best.shadows)) {
        best = { tokens: [...setup, ...cy.tokens, ...setup.map(inv).reverse()], moves, score, shadows };
      }
    }
  }
  return best;
}

/** Pictures to start from, by size (front face rows; the locked cells green). */
export const PRESETS: { id: "smile" | "heart"; sizes: Record<number, string[]> }[] = [
  {
    id: "smile",
    sizes: {
      4: ["GGGG", "GBBG", "GRRG", "GGGG"],
      5: ["GGGGG", "GBYBG", "GYGYG", "GRRRG", "GGGGG"],
      6: ["GGGGGG", "GBYYBG", "GYYYYG", "GRYYRG", "GYRRYG", "GGGGGG"],
      7: ["GGGGGGG", "GYYYYYG", "GYBYBYG", "GYYGYYG", "GRYYYRG", "GYRRRYG", "GGGGGGG"],
    },
  },
  {
    id: "heart",
    sizes: {
      5: ["GGGGG", "GRWRG", "GRGRG", "GWRWG", "GGGGG"],
      7: ["GGGGGGG", "GWRWRWG", "GRRRRRG", "GRRGRRG", "GWRRRWG", "GWWRWWG", "GGGGGGG"],
    },
  },
];
