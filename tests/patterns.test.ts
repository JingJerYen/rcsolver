import { test } from "node:test";
import assert from "node:assert/strict";
import { applyAlgorithm, fromNet, isSolved, parseAlgorithm, toNet } from "../web/src/cubeState.js";
import { buildPattern, invertToken, magnify, patternsFor } from "../web/src/patterns.js";
import { chipsFor, describe } from "../web/src/guide.js";
import type { Face } from "../web/src/api.js";

const COLORS: Record<Face, string> = { U: "W", R: "R", F: "G", D: "Y", L: "O", B: "B" };
const FACES = Object.keys(COLORS) as Face[];
const solvedNet = (n: number) => Object.fromEntries(FACES.map((f) => [f, Array.from({ length: n }, () => COLORS[f].repeat(n))])) as Record<Face, string[]>;
const solved = (n: number) => fromNet(n, solvedNet(n));
const after = (n: number, tokens: string[]) => applyAlgorithm(solved(n), parseAlgorithm(tokens.join(" "), n));
const netAfter = (n: number, tokens: string[]) => toNet(n, after(n, tokens));

test("every size has patterns, 2×2 included", () => {
  for (const n of [2, 3, 4, 5, 6, 7]) assert.ok(patternsFor(n).length >= 2, `${n}×${n}`);
});

for (const n of [2, 3, 4, 5, 6, 7]) {
  for (const p of patternsFor(n)) {
    test(`${n}×${n} ${p.id}: makes a pattern, and its way back solves it`, () => {
      const out = buildPattern(p.id, n)!;
      const back = buildPattern(p.id, n, true)!;
      assert.equal(out.tokens.length, p.moves);
      const pattern = after(n, out.tokens);
      assert.ok(!isSolved(pattern), "the pattern is not just a solved cube");
      // every face of a pattern shows at least two colours
      for (const rows of Object.values(toNet(n, pattern))) assert.ok(new Set(rows.join("")).size >= 2);
      assert.deepEqual(back.tokens, [...out.tokens].reverse().map(invertToken));
      assert.ok(isSolved(applyAlgorithm(pattern, parseAlgorithm(back.tokens.join(" "), n))), "back to solved");

      for (const { tokens, segments } of [out, back]) {
        // the parts tile the moves in order, and each one has words for the guide
        assert.equal(segments[0]!.from, 0);
        assert.equal(segments[segments.length - 1]!.to, tokens.length);
        for (let i = 1; i < segments.length; i++) assert.equal(segments[i]!.from, segments[i - 1]!.to);
        assert.equal(chipsFor(segments).length, segments.length, "a chip per part");
        for (const s of segments) assert.ok(describe(s, n).title && describe(s, n).body);
      }
    });
  }
}

test("a size a pattern does not come in gives nothing", () => {
  assert.equal(buildPattern("rings", 3), null);
  assert.equal(buildPattern("checker", 2), null);
  assert.equal(buildPattern("nope", 3), null);
});

test("magnify takes the outer layers along", () => {
  assert.deepEqual(magnify("R U' F2", 1), ["R", "U'", "F2"]);
  assert.deepEqual(magnify("R U' F2", 3), ["3Rw", "3Uw'", "3Fw2"]);
});

const opposite: Record<string, string> = { W: "Y", Y: "W", R: "O", O: "R", G: "B", B: "G" };

for (const n of [3, 5, 7]) {
  test(`${n}×${n} checkerboard: every face alternates its colour and the opposite one`, () => {
    const net = netAfter(n, buildPattern("checker", n)!.tokens);
    for (const f of FACES) {
      const own = COLORS[f];
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) assert.equal(net[f][r]![c], (r + c) % 2 ? opposite[own] : own, `${f} ${r},${c}`);
    }
  });

  test(`${n}×${n} centre dot: only the middle sticker keeps the face's colour`, () => {
    const net = netAfter(n, buildPattern("dot", n)!.tokens);
    const m = (n - 1) / 2;
    for (const f of FACES) {
      const centre = net[f][m]![m]!;
      const rest = new Set(net[f].flatMap((row, r) => [...row].filter((_, c) => r !== m || c !== m)));
      assert.equal(rest.size, 1, f);
      assert.notEqual([...rest][0], centre, f);
    }
  });

  test(`${n}×${n} plus: the middle row and column in one colour, every other sticker in another`, () => {
    const net = netAfter(n, buildPattern("cross", n)!.tokens);
    const m = (n - 1) / 2;
    for (const f of FACES) {
      const arm = net[f][m]![0]!;
      const corner = net[f][0]![0]!;
      assert.notEqual(arm, corner);
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) assert.equal(net[f][r]![c], r === m || c === m ? arm : corner, `${f} ${r},${c}`);
    }
  });
}

for (const n of [5, 6, 7]) {
  test(`${n}×${n} rings: each ring one colour, each next to a ring of another`, () => {
    const net = netAfter(n, buildPattern("rings", n)!.tokens);
    for (const f of FACES) {
      const ring = (r: number, c: number) => Math.min(r, c, n - 1 - r, n - 1 - c);
      const colours = new Map<number, string>();
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
        const k = ring(r, c);
        const ch = net[f][r]![c]!;
        if (!colours.has(k)) colours.set(k, ch);
        // an even cube's middle two rings come out as one square
        else assert.equal(colours.get(k), ch, `${f} ring ${k}`);
      }
      const rings = [...colours.keys()].sort();
      for (let k = 1; k < rings.length; k++) {
        if (n % 2 === 0 && k === rings.length - 1) continue;
        assert.notEqual(colours.get(rings[k]!), colours.get(rings[k - 1]!), `${f} rings ${k - 1}/${k}`);
      }
    }
  });
}

test("the way back reads as undoing, part by part", () => {
  const out = buildPattern("rings", 7)!;
  const back = buildPattern("rings", 7, true)!;
  assert.deepEqual(back.segments.map((s) => s.part), [...out.segments.map((s) => s.part)].reverse());
  assert.ok(back.segments.every((s) => s.back));
});
