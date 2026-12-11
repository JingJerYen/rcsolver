import { test } from "node:test";
import assert from "node:assert/strict";
import { applyAlgorithm, fromNet, isSolved, parseAlgorithm, toNet } from "../web/src/cubeState.js";
import { PRESETS, drawFace, lockedCell, simplify } from "../web/src/solvers/drawFace.js";
import { DRAWING, describePattern, invertToken, reverseSegments, type PatternSegment } from "../web/src/patterns.js";
import type { Face } from "../web/src/api.js";

const COLORS: Record<Face, string> = { U: "W", R: "R", F: "G", D: "Y", L: "O", B: "B" };
const FACES = Object.keys(COLORS) as Face[];
const solved = (n: number) => fromNet(n, Object.fromEntries(FACES.map((f) => [f, Array.from({ length: n }, () => COLORS[f].repeat(n))])) as Record<Face, string[]>);

function rng(seed: number) {
  let s = seed;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}
function randomPicture(n: number, seed: number): string[] {
  const rand = rng(seed);
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => (lockedCell(n, r, c) ? "G" : "WYROBG"[Math.floor(rand() * 6)])).join(""));
}

/** Draws the picture, then checks the cube: the picture in front, nothing but centres moved, other faces only gained green. */
function check(n: number, picture: string[]) {
  const d = drawFace(n, picture);
  assert.ok(d, "drawable");
  const after = applyAlgorithm(solved(n), parseAlgorithm(d.tokens.join(" "), n));
  const net = toNet(n, after);
  assert.deepEqual(net.F, picture);
  for (const f of FACES) {
    net[f].forEach((row, r) =>
      [...row].forEach((ch, c) => {
        // corners and edges (each face's border) where they started
        if (lockedCell(n, r, c) && (r === 0 || c === 0 || r === n - 1 || c === n - 1)) assert.equal(ch, COLORS[f], `${f} ${r},${c}`);
        else if (f !== "F") assert.ok(ch === COLORS[f] || ch === "G", `${f} ${r},${c} is ${ch}`);
      }),
    );
  }
  // the parts tile the moves, a colour each
  assert.ok(d.parts.length > 0);
  assert.equal(d.parts[0]!.from, 0);
  assert.equal(d.parts[d.parts.length - 1]!.to, d.tokens.length);
  for (let i = 1; i < d.parts.length; i++) assert.equal(d.parts[i]!.from, d.parts[i - 1]!.to);
  // and the moves undone take it back to solved
  assert.ok(isSolved(applyAlgorithm(after, parseAlgorithm(d.tokens.map(invertToken).reverse().join(" "), n))));
  return d;
}

for (const p of PRESETS) {
  for (const [size, picture] of Object.entries(p.sizes)) {
    test(`${size}×${size} ${p.id}: drawn on the front, corners and edges untouched`, () => {
      check(Number(size), picture);
    });
  }
}

for (const n of [4, 5, 6, 7]) {
  test(`${n}×${n}: any picture can be drawn`, () => {
    for (const seed of [1, 2, 3]) check(n, randomPicture(n, seed * 31 + n));
  });
}

test("7×7 smile: the greens sent back sit where the picture has their colour", () => {
  const picture = PRESETS[0]!.sizes[7]!;
  const d = drawFace(7, picture)!;
  const net = toNet(7, applyAlgorithm(solved(7), parseAlgorithm(d.tokens.join(" "), 7)));
  // the red mouth's shadow on the right face
  for (let r = 1; r < 6; r++) for (let c = 1; c < 6; c++) assert.equal(net.R[r]![c] === "G", picture[r]![c] === "R", `R ${r},${c}`);
});

test("nothing to draw on a 2×2 or 3×3, nor a picture of the wrong size", () => {
  assert.equal(drawFace(3, ["GGG", "GRG", "GGG"]), null);
  assert.equal(drawFace(4, ["GGG", "GRG", "GGG"]), null);
});

test("an all-green picture needs no moves", () => {
  assert.deepEqual(drawFace(5, Array.from({ length: 5 }, () => "GGGGG")), { tokens: [], parts: [] });
});

test("simplify cancels and merges turns of one layer", () => {
  assert.deepEqual(simplify(["U", "U'", "R"]), ["R"]);
  assert.deepEqual(simplify(["2R", "2R", "F", "F2", "F"]), ["2R2"]);
  assert.deepEqual(simplify(["R", "2R"]), ["R", "2R"]);
});

test("a drawing's parts read as its colours, and turn back part by part", () => {
  const d = drawFace(7, PRESETS[0]!.sizes[7]!)!;
  const segs: PatternSegment[] = d.parts.map((p, i) => ({ kind: "pattern", from: p.from, to: p.to, id: DRAWING, part: i, parts: d.parts.length, back: false, colour: p.colour }));
  for (const s of segs) assert.ok(describePattern(s, 7).title && describePattern(s, 7).body);
  const back = reverseSegments(segs, d.tokens.length);
  assert.deepEqual(back.map((s) => s.colour), segs.map((s) => s.colour).reverse());
  assert.equal(back[0]!.from, 0);
  assert.equal(back[back.length - 1]!.to, d.tokens.length);
  assert.ok(back.every((s) => s.back));
});
