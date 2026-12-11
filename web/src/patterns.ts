/**
 * Patterns: pretty states reached from a solved cube, each a fixed move sequence for a size.
 * Turning a pattern back into a solved cube is the same sequence inverted (reversed, each move the
 * other way), so one sequence serves both directions. Every sequence here is checked by the tests
 * on the sticker model: it ends on the pattern and its inverse solves.
 *
 * Most big-cube patterns are 3×3 sequences "magnified": every face turn takes the outer `w` layers
 * with it, so the cube moves as a 3×3 whose corners are w×w blocks and whose middle is a band of
 * the remaining layers. Odd sizes keep a one-layer middle (thin crosses, a one-sticker dot); the
 * even sizes keep a two-layer middle.
 */
import type { Segment } from "./solvers/segments.js";
import { tr } from "./i18n.js";

export type PatternId = "checker" | "halves" | "udchecker" | "dot" | "bigdot" | "rings" | "cross" | "cic" | "cicic";

interface Part {
  tokens: string[];
  title: string;
  body: string;
}

interface PatternDef {
  id: PatternId;
  name: () => string;
  sizes: number[];
  parts: (n: number) => Part[];
}

/** Dots on a 3×3: everything but the centres moves, so each face shows another colour around its centre. */
const DOTS = "U D' R L' F B' U D'";
/** Corners only, each to where a turn of the whole cube about a corner would put it: a plus on every face. */
const CROSS = "U' B2 F2 L2 R2 U L2 B2 D' U F2 R2 B L2 R2 D2 U2 F U2";
/** A 2×2×2 corner block standing out of the cube. */
const CUBE_IN_CUBE = "F L F U' R U F2 L2 U' L' B D' B' L2 U";
/** The same, with a smaller cube inside the small cube. */
const CUBE_IN_CUBE_IN_CUBE = "U' L' U' F' R2 B' R F U B2 U B' L U' F U R F'";
/** On every face, the six outer layers turned by half turns: a 3×3 checkerboard. */
const BIG_CHECKER = "R2 L2 U2 D2 F2 B2";
/** On a 2×2 (or an even cube moved in halves): every face in two colours, one on each side. */
const HALVES = "F R2 F2";
/** On a 2×2: checkerboards on the top and bottom, two colours side by side on the other four faces. */
const UD_CHECKER = "U R2 U2 F2 U";

/** A 3×3 sequence of face turns with every turn taking the outer `w` layers. */
export function magnify(alg: string, w: number): string[] {
  return alg.split(" ").map((t) => {
    const m = /^([URFDLB])(['2]?)$/.exec(t);
    if (!m) throw new Error(`not a face turn: ${t}`);
    return w === 1 ? t : `${w}${m[1]}w${m[2]}`;
  });
}

/** Outer width that leaves a one-layer middle on odd cubes and a two-layer one on even cubes. */
const fatOuter = (n: number) => (n % 2 ? (n - 1) / 2 : Math.max(1, (n - 2) / 2));

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const listOf = (ks: number[]) => ks.join(tr("、", ", "));

const PATTERNS: PatternDef[] = [
  {
    id: "checker",
    name: () => tr("棋盤格", "Checkerboard"),
    sizes: [3, 4, 5, 6, 7],
    parts: (n) => {
      if (n % 2 === 0) {
        return [
          {
            tokens: magnify(BIG_CHECKER, fatOuter(n)),
            title: tr("六個面各轉半圈", "A half turn on every side"),
            body: tr(
              `每次轉外面 ${fatOuter(n)} 層，六個面都轉 180°。對面的顏色換進來，每一面就變成 3×3 的大棋盤。`,
              `Each turn takes the outer ${fatOuter(n)} layer${fatOuter(n) > 1 ? "s" : ""}; every side turns 180°. The opposite colour comes in and each face becomes a big 3×3 checkerboard.`,
            ),
          },
        ];
      }
      // every other layer, half a turn, on each of the three axes
      const layers = range(1, (n - 1) / 2).map((k) => 2 * k);
      const axes: [string, string, string][] = [
        ["R", tr("左右方向", "Left–right"), tr("從右邊數", "counting from the right")],
        ["U", tr("上下方向", "Up–down"), tr("從上面數", "counting from the top")],
        ["F", tr("前後方向", "Front–back"), tr("從前面數", "counting from the front")],
      ];
      return axes.map(([face, title, from]) => ({
        tokens: layers.map((k) => `${k}${face}2`),
        title: tr(`${title}：每隔一層轉半圈`, `${title}: every other layer, half a turn`),
        body: tr(
          `${from}第 ${listOf(layers)} 層各轉 180°（數字開頭的轉法只轉那一層）。三個方向都做完，每一面就變成棋盤。`,
          `Layers ${listOf(layers)}, ${from}, each turn 180° (a number in front turns just that layer). Once all three directions are done, every face is a checkerboard.`,
        ),
      }));
    },
  },
  {
    id: "halves",
    name: () => tr("一半一半", "Half and half"),
    sizes: [2, 4, 6],
    parts: (n) => [
      {
        tokens: magnify(HALVES, n / 2),
        title: tr("每一面兩種顏色", "Two colours on every face"),
        body: tr(
          `${n > 2 ? `每次轉一半（${n / 2} 層），整顆就像一顆 2×2。` : ""}只要三步：每一面都變成左右兩半、兩種顏色。`,
          `${n > 2 ? `Each turn takes half the cube (${n / 2} layers), so it moves like a 2×2. ` : ""}Just three turns: every face ends up in two halves of two colours.`,
        ),
      },
    ],
  },
  {
    id: "udchecker",
    name: () => tr("上下棋盤", "Top and bottom checkers"),
    sizes: [2, 4, 6],
    parts: (n) => [
      {
        tokens: magnify(UD_CHECKER, n / 2),
        title: tr("上下兩面變棋盤", "Checkerboards on top and bottom"),
        body: tr(
          `${n > 2 ? `每次轉一半（${n / 2} 層）。` : ""}上下兩面變成白黃相間的棋盤，四個側面各是兩種顏色。`,
          `${n > 2 ? `Each turn takes half the cube (${n / 2} layers). ` : ""}Top and bottom become white-and-yellow checkerboards; the four sides each show two colours.`,
        ),
      },
    ],
  },
  {
    id: "dot",
    name: () => tr("中心一點", "Centre dot"),
    sizes: [3, 4, 5, 6, 7],
    parts: (n) => [
      {
        tokens: magnify(DOTS, fatOuter(n)),
        title: tr("每一面中間留一點", "A dot in the middle of every face"),
        body: tr(
          `上下、左右、前後三對面，每對都往相反方向轉${n > 3 ? `（每次轉外面 ${fatOuter(n)} 層，只留下中間 ${n % 2 ? "一層" : "兩層"}不動）` : ""}。中心以外全部換成鄰面的顏色，中間就剩一個${n % 2 ? "點" : "小方塊"}。`,
          `Each pair of opposite sides turns in opposite directions${n > 3 ? ` (each turn takes the outer ${fatOuter(n)} layer${fatOuter(n) > 1 ? "s" : ""}, leaving only the middle ${n % 2 ? "layer" : "two layers"} still)` : ""}. Everything but the centre takes a neighbour's colour, leaving a ${n % 2 ? "dot" : "small square"} in the middle.`,
        ),
      },
    ],
  },
  {
    id: "bigdot",
    name: () => tr("中心方塊", "Centre square"),
    sizes: [4, 5, 6, 7],
    parts: (n) => [
      {
        tokens: magnify(DOTS, 1),
        title: tr("只轉最外層", "Only the outer layers"),
        body: tr(
          `和「中心一點」同一串轉法，但每次只轉最外面一層。裡面 ${n - 2}×${n - 2} 的中心都不動，外框換成鄰面的顏色。`,
          `The same turns as the centre dot, but each takes only the outer layer. The inner ${n - 2}×${n - 2} centres stay put and the frame takes a neighbour's colour.`,
        ),
      },
    ],
  },
  {
    id: "rings",
    name: () => tr("同心方框", "Rings"),
    sizes: [5, 6, 7],
    parts: (n) =>
      range(1, fatOuter(n)).map((w) => ({
        tokens: magnify(DOTS, w),
        title: tr(`第 ${w} 圈`, `Ring ${w}`),
        body: tr(
          `同一串「中心一點」的轉法，這次每次轉外面 ${w} 層。每多做一次、多轉一層，就多一圈顏色，像俄羅斯娃娃一樣一層包一層。`,
          `The centre-dot turns again, this time taking the outer ${w} layer${w > 1 ? "s" : ""}. Each round, one layer deeper, adds a ring of colour, nested like Russian dolls.`,
        ),
      })),
  },
  {
    id: "cross",
    name: () => tr("十字", "Plus"),
    sizes: [3, 4, 5, 6, 7],
    parts: (n) => [
      {
        tokens: magnify(CROSS, fatOuter(n)),
        title: tr("只搬角", "Only the corners move"),
        body: tr(
          `這串是電腦算出來的：它只把角${n > 3 ? "落那一整塊" : "塊"}換成別面的顏色，邊和中心都回到原位，所以每一面留下一個十字。`,
          `A computer found this one: it recolours only the corner${n > 3 ? " blocks" : "s"}; edges and centres end where they started, so every face is left with a plus.`,
        ),
      },
    ],
  },
  {
    id: "cic",
    name: () => tr("方塊中的方塊", "Cube in a cube"),
    sizes: [3, 4, 5, 6, 7],
    parts: (n) => [
      {
        tokens: magnify(CUBE_IN_CUBE, fatOuter(n)),
        title: tr("角落凸出一顆小方塊", "A small cube in one corner"),
        body: tr(
          `做完以後，看上、前、右三面相交的角：那裡像是嵌了一顆比較小的方塊。${n > 3 ? `每次轉外面 ${fatOuter(n)} 層，小方塊就跟著變大。` : ""}`,
          `When it is done, look at the corner where the top, front and right meet: a smaller cube seems to sit in it. ${n > 3 ? `Each turn takes the outer ${fatOuter(n)} layer${fatOuter(n) > 1 ? "s" : ""}, so the small cube grows with it.` : ""}`,
        ),
      },
    ],
  },
  {
    id: "cicic",
    name: () => tr("方塊中的方塊中的方塊", "Cube in a cube in a cube"),
    sizes: [3, 4, 5, 6, 7],
    parts: (n) => [
      {
        tokens: magnify(CUBE_IN_CUBE_IN_CUBE, fatOuter(n)),
        title: tr("小方塊裡還有一顆", "A cube inside the small cube"),
        body: tr(
          "和「方塊中的方塊」一樣在上、前、右的角，只是小方塊裡面又多了一顆更小的。",
          "Like the cube in a cube, in the top-front-right corner, with an even smaller cube inside the small one.",
        ),
      },
    ],
  },
];

export interface PatternInfo {
  id: PatternId;
  name: string;
  moves: number;
}

/** Patterns for this size, in the order the menu lists them. */
export function patternsFor(n: number): PatternInfo[] {
  return PATTERNS.filter((p) => p.sizes.includes(n)).map((p) => ({ id: p.id, name: p.name(), moves: p.parts(n).reduce((a, part) => a + part.tokens.length, 0) }));
}

/** The id of a picture drawn on the front face (solvers/drawFace.ts): its moves come with it, not from here. */
export const DRAWING = "draw";

export function patternName(id: string): string | null {
  if (id === DRAWING) return tr("我的圖案", "My drawing");
  return PATTERNS.find((p) => p.id === id)?.name() ?? null;
}

/** Segments for the same moves turned the other way round: undone, the last part first. */
export function reverseSegments(segments: PatternSegment[], total: number): PatternSegment[] {
  return segments.map((s) => ({ ...s, from: total - s.to, to: total - s.from, back: !s.back })).reverse();
}

const COLOUR_WORDS: Record<string, [string, string, string, string]> = {
  W: ["白", "上面", "white", "the top"],
  Y: ["黃", "下面", "yellow", "the bottom"],
  R: ["紅", "右面", "red", "the right"],
  O: ["橘", "左面", "orange", "the left"],
  B: ["藍", "後面", "blue", "the back"],
};

/** A part of a drawing: one colour brought to the front from its own face. */
function drawingPart(seg: PatternSegment): { title: string; body: string } {
  const [zh, zhFace, en, enFace] = COLOUR_WORDS[seg.colour ?? ""] ?? ["", "", "", ""];
  return {
    title: tr(`${zh}色`, `${en[0]?.toUpperCase() ?? ""}${en.slice(1)}`),
    body: tr(
      `用 A B A′ B′ 這種公式：每次只換三格中心，角塊和邊塊都會回到原位。把${zh}色從${zhFace}搬到正面（同一排的可以一次一整條），換出去的綠色留在${zhFace}。`,
      `Formulas of the form A B A′ B′ swap just three centres; every corner and edge returns. The ${en} comes from ${enFace} to the front (a whole row at once where it can); the greens it swaps out stay there.`,
    ),
  };
}

/** One move undone: R ↔ R′, half turns stay. */
export function invertToken(t: string): string {
  return t.endsWith("2") ? t : t.endsWith("'") ? t.slice(0, -1) : `${t}'`;
}

export type PatternSegment = Extract<Segment, { kind: "pattern" }>;

/**
 * The moves from solved to the pattern (`back` false), or from the pattern back to solved, with a
 * segment for each part. Null for a pattern this size does not have.
 */
export function buildPattern(id: string, n: number, back = false): { tokens: string[]; segments: PatternSegment[] } | null {
  const def = PATTERNS.find((p) => p.id === id);
  if (!def || !def.sizes.includes(n)) return null;
  const parts = def.parts(n);
  const order = back ? [...parts.keys()].reverse() : [...parts.keys()];
  const tokens: string[] = [];
  const segments: PatternSegment[] = [];
  for (const i of order) {
    const part = parts[i]!.tokens;
    const from = tokens.length;
    tokens.push(...(back ? [...part].reverse().map(invertToken) : part));
    segments.push({ kind: "pattern", from, to: tokens.length, id: def.id, part: i, parts: parts.length, back });
  }
  return { tokens, segments };
}

/** Title and explanation for one part of a pattern, either way round. */
export function describePattern(seg: PatternSegment, n: number): { title: string; body: string } {
  const def = PATTERNS.find((p) => p.id === seg.id);
  const part = seg.id === DRAWING ? drawingPart(seg) : def?.parts(n)[seg.part];
  const name = patternName(seg.id);
  if (!name || !part) return { title: "", body: "" };
  const count = seg.parts > 1 ? ` ${seg.part + 1}/${seg.parts}` : "";
  if (!seg.back) return { title: `${name}${count}・${part.title}`, body: part.body };
  return {
    title: tr(`轉回還原${count}・${part.title}`, `Back to solved${count} · ${part.title}`),
    body: tr(
      `把轉出花樣的那幾步倒過來做：順序相反，每一步也反方向（R 變 R′，轉半圈的不變）。${seg.parts > 1 ? "最後做的那段最先拆。" : ""}`,
      `The turns that made the pattern, undone: in reverse order, each one the other way (R becomes R′; half turns stay). ${seg.parts > 1 ? "The last part made is the first undone." : ""}`,
    ),
  };
}
