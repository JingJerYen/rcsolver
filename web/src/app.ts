import { ApiError, FACES, askMacro, getHealth, recognize, type Color, type Face, type FaceImage, type RecognizeResponse } from "./api.js";
import { STEPS, captureFromFile, captureFromVideo, closeCamera, openCamera, turnsBefore } from "./capture.js";
import { GuideCube } from "./guideCube.js";
import { drawPhotoTips, speakPhotoTip, stopPhotoTip } from "./photoTips.js";
import { COLOR_HEX, UNKNOWN, accuracy, blankRecognition, makeState, markBadCells, renderLegend, renderNet, unknownCount, type NetState } from "./net.js";
import { renderFaceZoom } from "./faceZoom.js";
import { localizePage, tr } from "./i18n.js";
import { deltaTurn, describeMark, keypadHtml, pushMove, readMoves, scrambleTokens, setPyraStudy, setWheelStudy, studyMove, tokenize, tokensThrough, twistToken, wheelScrambleTokens } from "./study.js";
import { solveAsync, warmAsync } from "./solveClient.js";
import type { Cell, Segment } from "./solveAny.js";
import { chipsFor, describe, focusKeys, segmentAt } from "./guide.js";
import { fromFacelets } from "./facelets.js";
import { decodeShare, encodeShare } from "./share.js";
import { applyAlgorithm, centreTurns, fromNet, isSolved, parseAlgorithm, parseMove, parseWheelMove, pointCentres, rotateAbout, rotateVec, toNet, wheelColours, wheelToken, withCentreTurns, withWheels, type Move, type Sticker, type Vec } from "./cubeState.js";
import { CubeView } from "./cubeView.js";
import { runTour } from "./tour.js";
import { axisLabels, initLearn, learnTest, renderLearnCard } from "./learnView.js";
import { solveArrows } from "./solvers/arrows.js";
import { solveWheel } from "./solvers/wheel.js";
import { BUILT_IN } from "./builtInMacros.js";
import { PYRA_HOLDS, parsePyraMove, pyraColours, pyraFromColours, pyraScrambleTokens, pyraSolved, solvePyra } from "./pyraminx.js";
import { initSpeed, renderSpeedCard, speedTest } from "./speedView.js";
import { initHoverTips } from "./hoverTips.js";
import { DRAWING, buildPattern, invertToken, patternName, patternsFor, reverseSegments, type PatternSegment } from "./patterns.js";
import { PRESETS, drawFace, lockedCell } from "./solvers/drawFace.js";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
localizePage(document);
initHoverTips(document);
$("sendErrorText").textContent = tr("格式不正確，請重新拍照。", "Invalid format. Please retake the photos.");
$("aiFailTitle").textContent = tr("AI 暫時無法辨識", "The AI can't read the photos right now");
$("aiFailText").textContent = tr("選方塊大小，接著照著照片自己填顏色。", "Pick the cube size, then fill in the colours from your photos.");
$("aiRetry").textContent = tr("再試一次 AI", "Try the AI again");
$("leaveTitle").textContent = tr("回到首頁？", "Back to the home page?");
$("leaveCancel").textContent = tr("取消", "Cancel");
$("leaveGo").textContent = tr("回首頁", "Go home");
$("manualNote").textContent = tr("AI 暫時無法辨識。點一面放大，照著照片填顏色。", "The AI couldn't read the photos. Tap a face and fill in the colours from its photo.");

const SCREENS = ["setup", "capture", "review", "result", "solveView", "learnMap", "learnView", "learnDone", "patterns", "draw"] as const;

/* ---------- saved solves (this browser only, the latest touched first) ---------- */

interface Save {
  ts: number;
  size: number;
  faces: Record<Face, string[]>;
  moves: string[];
  index: number;
  /** What each stretch of the moves does, when the moves came from our solver. */
  segments?: Segment[];
  /** Saved from the teaching mode that was removed: its stage notes are no longer shown. */
  teach?: boolean;
  /** Name the user gave it; without one the card shows when it was saved. */
  title?: string;
  /** A study of the 3×3 whose centres have arrows: where each centre's arrow pointed at the start (centreTurns). */
  centres?: number[];
  /** A study of the 2×2 Magic Wheel: wedges a wheel and their colours at the start (`faces` holds the corners). */
  wheels?: { wedges: number; colours: Record<Face, string> };
  /** A Pyraminx (study, or its solve): its stickers' colours at the start (`pyraColours`); `faces` means nothing then. */
  pyra?: string;
  /** A study: `faces` is where it started, `moves` everything typed (kept as typed), `index` the step shown. */
  study?: boolean;
}
const SAVES_KEY = "rcsolver.saves";

/** "10/23 18:30"; a save from another year shows just its date, "2025/5/2", to fit on the card. */
function savedAt(ts: number): string {
  const d = new Date(ts);
  const two = (n: number) => String(n).padStart(2, "0");
  if (d.getFullYear() !== new Date().getFullYear()) return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

function loadSaves(): Save[] {
  try {
    const list = JSON.parse(localStorage.getItem(SAVES_KEY) ?? "[]") as Save[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function storeSaves(list: Save[]) {
  try {
    localStorage.setItem(SAVES_KEY, JSON.stringify(list));
  } catch {
    /* storage unavailable */
  }
}

/**
 * A short link that opens this page on the same cube and step. The solvers are deterministic, so
 * the moves ride along only when they differ from what the solver gives for this cube.
 */
/** A link that opens a fresh study of this cube. */
function shareLink(size: number, faces: Record<Face, string[]>): string {
  const token = encodeShare({ size, faces, index: 0 });
  return `${location.origin}${location.pathname}?openExternalBrowser=1#z=${token}`;
}

async function copyText(text: string, btn: HTMLElement) {
  try {
    await navigator.clipboard.writeText(text);
    btn.classList.add("ok");
    setTimeout(() => btn.classList.remove("ok"), 1500);
  } catch {
    prompt("", text);
  }
}

/** null = let the model count. After recognition this holds the size the model saw. */
let size: number | null = null;
let stepIndex = 0;
let images: Partial<Record<Face, FaceImage>> = {};
/** Faces the model could not see a cube in; shown red on the review thumbnails. */
let badFaces: Face[] = [];
/** Re-shooting one face from the review screen instead of running the whole sequence. */
let singleShot = false;
let response: RecognizeResponse | null = null;
let net: NetState | null = null;

const video = $<HTMLVideoElement>("video");
/**
 * In-app browsers (LINE, Facebook, Instagram…) refuse the live camera. The shutter then opens the
 * phone's own camera app through a file input instead, so every face can still be taken in place.
 */
let nativeCamera = false;

async function startPreview() {
  $("camError").classList.add("hidden");
  nativeCamera = false;
  try {
    await openCamera(video);
  } catch (err) {
    console.warn("live camera unavailable, using the camera app", err);
    nativeCamera = true;
    $("camError").classList.remove("hidden");
  }
}
const guide = new GuideCube($<HTMLCanvasElement>("guide"));
const cubeView = new CubeView($<HTMLCanvasElement>("cube"));
const previewView = new CubeView($<HTMLCanvasElement>("preview"));
let miniViews: CubeView[] = [];

/* ---------- empty-state hero: a 4×4 that keeps turning while the camera drifts ---------- */
const heroView = new CubeView($<HTMLCanvasElement>("heroCube"));
heroView.showArrows = false;
let heroOn = false;
let heroTimer = 0;
const HERO_TOKENS = ["U", "U'", "R", "R'", "F", "F'", "D", "L'", "B", "2U", "2U'", "2R", "2R'", "2F", "Rw", "Rw'", "Uw", "Fw'"];

function heroLoop() {
  if (!heroOn) return;
  const tok = HERO_TOKENS[Math.floor(Math.random() * HERO_TOKENS.length)]!;
  void heroView.animate(parseMove(tok, 4), 1, 650).then(() => {
    heroTimer = window.setTimeout(heroLoop, 250);
  });
}

function setHero(on: boolean) {
  $("hero").classList.toggle("hidden", !on);
  if (on === heroOn) return;
  heroOn = on;
  clearTimeout(heroTimer);
  if (on) {
    const colors: Record<Face, string> = { U: "W", R: "R", F: "G", D: "Y", L: "O", B: "B" };
    const solved = Object.fromEntries(FACES.map((f) => [f, Array.from({ length: 4 }, () => colors[f].repeat(4))])) as Record<Face, string[]>;
    heroView.setState(4, applyAlgorithm(fromNet(4, solved), parseAlgorithm("R 2U F' Rw2 D 2L' B U2 2F R'", 4)));
    heroView.resetView();
    heroView.orbit(0.0045);
    heroLoop();
  } else {
    heroView.orbit(0);
  }
}

function renderSaves() {
  const list = loadSaves();
  const root = $("saves");
  for (const v of miniViews) v.destroy();
  miniViews = [];
  root.innerHTML = "";
  root.classList.toggle("hidden", list.length === 0);
  setHero(list.length === 0);
  list.forEach((sv, i) => {
    const el = document.createElement("div");
    el.className = "save";
    // a Magic Wheel's moves read as wheel turns (u d r l f b), only while reading its own
    setWheelStudy(!!sv.wheels, sv.wheels?.wedges);
    setPyraStudy(!!sv.pyra);
    const done = readMoves(sv.moves, sv.size).moves;
    setWheelStudy(studying && studyWheel > 0, studyWheel || 4);
    setPyraStudy(studying && studyPyra);
    // sharing happens inside a save, so the card only opens, renames and deletes
    el.innerHTML = `<canvas class="mini"></canvas><div class="save-text"><button type="button" class="save-title" aria-label="${tr("改標題", "Rename")}"><span></span></button><span class="badge">${sv.pyra ? tr("金字塔", "Pyraminx") : `${sv.size}×${sv.size}`} · ${sv.index}/${done.length}</span></div><button class="del" aria-label="${tr("刪除", "Delete")}">✕</button>${sv.study ? `<span class="save-kind"><svg viewBox="0 0 24 24" width="14" height="14"><path d="M12 6l7 3.8v7.6L12 21l-7-3.6V9.8z" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/><path d="M5 9.8l7 3.7 7-3.7M12 13.5V21" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/></svg></span>` : ""}`;
    el.querySelector(".save-title span")!.textContent = sv.title ?? savedAt(sv.ts);
    root.appendChild(el);
    const view = new CubeView(el.querySelector("canvas")!);
    miniViews.push(view);
    const plain = fromNet(sv.size, sv.faces);
    const start = sv.pyra ? pyraFromColours(sv.pyra) : sv.wheels ? withWheels(sv.size, plain, sv.wheels.wedges, sv.wheels.colours) : sv.centres ? withCentreTurns(sv.size, plain, sv.centres) : plain;
    view.setState(sv.size, applyAlgorithm(start, done.slice(0, sv.index)));
    view.resetView();
    el.onclick = (e) => {
      const t = e.target as HTMLElement;
      if (t.closest(".del")) {
        const cur = loadSaves();
        cur.splice(i, 1);
        storeSaves(cur);
        if (sv.ts === saveId) saveId = 0;
        renderSaves();
      } else if (t.closest(".save-title")) {
        renameSave(sv.ts);
      } else {
        openSave(i);
      }
    };
  });
}

/* Renaming a save: a dialog with a full-size input, since a 16px field does not fit on a card and a smaller one makes iOS zoom in. */
const titleDialog = $<HTMLDialogElement>("titleDialog");
const titleInput = $<HTMLInputElement>("titleInput");
let renaming = 0;

function renameSave(ts: number) {
  const sv = loadSaves().find((s) => s.ts === ts);
  if (!sv) return;
  renaming = ts;
  titleInput.value = sv.title ?? savedAt(sv.ts);
  titleInput.placeholder = savedAt(sv.ts);
  titleDialog.showModal();
  titleInput.select();
}

titleDialog.querySelector("form")!.onsubmit = () => {
  const list = loadSaves();
  const sv = list.find((s) => s.ts === renaming);
  if (!sv) return;
  const title = titleInput.value.trim();
  // cleared, or left at the time: go back to showing the time
  if (title && title !== savedAt(sv.ts)) sv.title = title;
  else delete sv.title;
  storeSaves(list);
  renderSaves();
};
$("titleCancel").onclick = () => titleDialog.close();

/**
 * The save button: a row on the home page for what the solve screen holds. Pressing it again, or
 * saving something opened from its row, brings that row up to date instead of adding another.
 */
let saveId = 0;
function saveCurrent() {
  if (!net) return;
  const list = loadSaves();
  const old = list.find((sv) => sv.ts === saveId);
  const kind = { ...(studyArrows ? { centres: centreTurns(net.size, startState) } : {}), ...(studyWheel ? { wheels: { wedges: studyWheel, colours: wheelColours(startState) } } : {}), ...(studyPyra ? { pyra: pyraColours(startState) } : {}) };
  const entry: Save = studying
    ? { ts: old?.ts ?? Date.now(), size: net.size, faces: toNet(net.size, startState), moves: studyTokens, index: moveIndex, study: true, ...kind }
    : { ts: old?.ts ?? Date.now(), size: net.size, faces: toNet(net.size, startState), moves: moves.map((m) => m.token), index: moveIndex, ...(segments ? { segments } : {}), ...kind };
  if (old?.title) entry.title = old.title;
  else if (!old && !studying && playingPattern()) entry.title = patternName(playingPattern()!.id) ?? undefined;
  if (entry.title === undefined) delete entry.title;
  saveId = entry.ts;
  storeSaves([entry, ...list.filter((sv) => sv.ts !== saveId)]);
  renderSaves();
  savedKey = progressKey();
  const btn = $("save");
  btn.classList.add("ok");
  setTimeout(() => btn.classList.remove("ok"), 1500);
}

function openSave(i: number) {
  const sv = loadSaves()[i];
  if (!sv) return;
  openSaved(sv);
  // saving again brings this row up to date
  saveId = sv.ts;
}

/** What a save would hold now; leaving needs no confirmation while it matches the last save. */
let savedKey = "";
function progressKey(): string {
  if (!net) return "";
  return JSON.stringify([studying, net.size, toNet(net.size, startState), studyArrows && centreTurns(net.size, startState), studyWheel && wheelColours(startState), studyPyra && pyraColours(startState), studying ? studyTokens : moves.map((m) => m.token), moveIndex]);
}
/** The same for the result screen: a saved cube opened before it was solved, as long as it is unchanged. */
function resultKey(): string {
  return net ? JSON.stringify(["result", net.current]) : "";
}

/** Show a saved or shared solve at its step (or just the cube when it has no solution yet). */
function openSaved(sv: Save) {
  if (sv.study) {
    openStudy(sv);
    return;
  }
  setStudying(false);
  setStudyKind(!!sv.centres, sv.wheels?.wedges ?? 0, !!sv.pyra);
  studyFrom = null;
  size = sv.size;
  images = {}; // photos from an earlier capture belong to another cube
  const confidence = Object.fromEntries(FACES.map((f) => [f, Array.from({ length: sv.size }, () => "9".repeat(sv.size))])) as Record<Face, string[]>;
  response = { ok: true, size: sv.size, sizeMismatch: null, recognition: { faces: sv.faces, confidence, notes: [] }, warnings: [], model: "saved", mock: false, ms: 0, usage: null };
  if (!sv.moves.length) {
    showResult();
    savedKey = resultKey();
    return;
  }
  net = makeState(sv.size, response.recognition);
  renderNet($("net"), net);
  // a Magic Wheel's solve has wheel turns: read them as such (setStudyKind turned that on)
  moves = sv.wheels || sv.pyra ? readMoves(sv.moves, sv.size).moves : parseAlgorithm(sv.moves.join(" "), sv.size);
  // an old teaching save keeps its moves; the stage notes went with the teaching mode
  segments = sv.teach ? null : (sv.segments ?? null);
  startState = sv.pyra ? pyraFromColours(sv.pyra) : sv.wheels ? withWheels(sv.size, fromNet(sv.size, sv.faces), sv.wheels.wedges, sv.wheels.colours) : sv.centres ? withCentreTurns(sv.size, fromNet(sv.size, sv.faces), sv.centres) : fromNet(sv.size, sv.faces);
  moveIndex = Math.min(sv.index, moves.length);
  shownIndex = Math.max(0, Math.min(moves.length - 1, moveIndex - 1));
  cubeView.setState(sv.size, applyAlgorithm(startState, moves.slice(0, moveIndex)));
  cubeView.resetView();
  showScreen("solveView");
  renderSolve();
  savedKey = progressKey();
}

function showScreen(id: (typeof SCREENS)[number]) {
  for (const s of SCREENS) $(s).classList.toggle("hidden", s !== id);
  // lowercase letters are wheel turns only on a Magic Wheel study's own screen
  setWheelStudy(id === "solveView" && studying && studyWheel > 0, studyWheel || 4);
  setPyraStudy(id === "solveView" && studying && studyPyra);
  // one home button in the header serves every screen but the home screen itself
  const home = $("home");
  home.classList.toggle("hidden", id === "setup");
  home.classList.remove("confirm");
  $("homeIcon").classList.remove("hidden");
  $("homeX").classList.add("hidden");
  setHero(id === "setup" && loadSaves().length === 0);
  if (id === "setup") {
    renderLearnCard();
    renderSpeedCard();
    renderPatternCard();
  }
  if (id !== "patterns") clearPatternViews();
}

/* ---------- capture flow ---------- */

function thumbsHtml(current: number | null): string {
  return STEPS.map((s, i) => {
    const img = images[s.face];
    const bad = badFaces.includes(s.face);
    const cls = `thumb${img && !bad ? " ok" : img ? "" : " empty"}${bad ? " bad" : ""}${i === current ? " current" : ""}`;
    return `<div class="${cls}">${img ? `<img src="${img.dataUrl}" alt="${s.face}">` : ""}<span>${i + 1}</span></div>`;
  }).join("");
}

function renderStep() {
  const step = STEPS[stepIndex]!;
  // re-shooting one face: the corner button is a plain cancel back to the photos, not "home"
  $("homeIcon").classList.toggle("hidden", singleShot);
  $("homeX").classList.toggle("hidden", !singleShot);
  $("stepCount").textContent = `${stepIndex + 1} / ${STEPS.length}`;
  guide.show(turnsBefore(stepIndex), { gestures: step.turns, target: step.face });
  $("thumbs").innerHTML = thumbsHtml(stepIndex);
  $<HTMLButtonElement>("redo").disabled = stepIndex === 0;
}

async function startCapture() {
  size = null; // the model counts the stickers itself
  images = {};
  badFaces = [];
  singleShot = false;
  for (const f of FACES) guide.setPhoto(f, null);
  stepIndex = 0;
  response = null;
  net = null;
  stopPlaying();
  showScreen("capture");
  renderStep();
  if (!tipsSeen()) showTips();
  await startPreview();
}

/* The wordless "how to shoot" card: once on the first capture, then behind the "?" button. */
const TIPS_KEY = "rcsolver.photoTips";
const tipsDialog = $<HTMLDialogElement>("tipsDialog");

function tipsSeen(): boolean {
  try {
    return localStorage.getItem(TIPS_KEY) === "1";
  } catch {
    return false;
  }
}

function showTips() {
  tipsDialog.showModal();
  drawPhotoTips(tipsDialog);
  speakPhotoTip();
}

tipsDialog.addEventListener("close", () => {
  stopPhotoTip();
  try {
    localStorage.setItem(TIPS_KEY, "1");
  } catch {
    /* private mode: the card just shows again next time */
  }
});

function acceptImage(img: FaceImage) {
  const face = STEPS[stepIndex]!.face;
  images[face] = img;
  guide.setPhoto(face, img.dataUrl);
  badFaces = badFaces.filter((f) => f !== face);
  if (singleShot) {
    finishCapture();
    return;
  }
  if (stepIndex < STEPS.length - 1) {
    stepIndex++;
    renderStep();
  } else {
    finishCapture();
  }
}

function finishCapture() {
  closeCamera(video);
  guide.stop();
  singleShot = false;
  showScreen("review");
  $("reviewThumbs").innerHTML = thumbsHtml(null);
  $("sendError").classList.toggle("hidden", !badFaces.length);
  $<HTMLButtonElement>("send").disabled = false;
}

/** Re-shoot just one face, then come back to the review screen. */
async function recapture(index: number) {
  singleShot = true;
  stepIndex = index;
  showScreen("capture");
  renderStep();
  $<HTMLButtonElement>("redo").disabled = true;
  await startPreview();
}

function cancelCapture() {
  closeCamera(video);
  guide.stop();
  if (singleShot) {
    finishCapture();
    return;
  }
  showScreen("setup");
}

/* ---------- recognition ---------- */

async function send() {
  const faces = images as Record<Face, FaceImage>;
  if (FACES.some((f) => !faces[f])) return;
  $<HTMLButtonElement>("send").disabled = true;
  $("sendError").classList.add("hidden");
  setBusy(true);
  try {
    response = await recognize(size, faces);
  } catch (err) {
    setBusy(false);
    $<HTMLButtonElement>("send").disabled = false;
    if (!(err instanceof ApiError && err.code === "NO_CUBE")) {
      // The photos are fine but the AI could not be used: pick the size and fill the colours in by hand.
      console.error("recognize failed", err);
      openSizePicker("manual");
      return;
    }
    // Photos without a cube are marked with the wordless warning and a shake; tapping one re-shoots that face.
    badFaces = err.faces.length ? err.faces : [...FACES];
    $("reviewThumbs").innerHTML = thumbsHtml(null);
    $("sendError").classList.remove("hidden");
    const card = $("review");
    card.classList.remove("shake");
    void card.offsetWidth;
    card.classList.add("shake");
    return;
  }
  setBusy(false);
  showResult();
}

function onNetEdited() {
  if (!net) return;
  markBadCells($("net"), []);
  $("invalidBadge").classList.add("hidden");
  previewView.setState(net.size, fromNet(net.size, net.current));
  renderLegend($("legend"), net);
  $<HTMLButtonElement>("resetNet").disabled = accuracy(net).corrected === 0 && unknownCount(net.current) === unknownCount(net.original);
  renderFill();
}

/** Colours filled in by hand: the count so far, and no solving or sharing until every sticker has one. */
let manualFill = false;
function renderFill() {
  if (!net) return;
  const total = 6 * net.size * net.size;
  const left = unknownCount(net.current);
  const count = $("fillCount");
  count.classList.toggle("hidden", !manualFill);
  count.classList.toggle("filled", left === 0);
  count.innerHTML = `${left === 0 ? '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>' : ""}${tr("已填", "Filled")} <b>${total - left} / ${total}</b>`;
  for (const id of ["solve", "shareResult"]) $<HTMLButtonElement>(id).disabled = left > 0;
}

/** The AI could not be used: an empty net of the picked size, filled in by hand from the photos. */
function startManual(n: number) {
  response = { ok: true, size: n, sizeMismatch: null, recognition: blankRecognition(n), warnings: [], model: "manual", mock: false, ms: 0, usage: null };
  showResult();
}

/** Put every sticker back to what the model read. */
function resetNet() {
  if (!net) return;
  for (const f of FACES) net.current[f] = [...net.original[f]];
  renderEditor();
  onNetEdited();
}

/** The face opened up for fixing, or null for the whole net. */
let zoomFace: Face | null = null;

function renderEditor() {
  if (!net) return;
  $("net").classList.toggle("hidden", zoomFace !== null);
  $("zoom").classList.toggle("hidden", zoomFace === null);
  const open = (f: Face | null) => {
    zoomFace = f;
    renderEditor();
  };
  if (zoomFace) {
    renderFaceZoom($("zoom"), net, { face: zoomFace, photo: images[zoomFace]?.dataUrl, onChange: onNetEdited, onFace: open, onBack: () => open(null) });
  } else {
    renderNet($("net"), net, open);
  }
}

function setEditor(open: boolean) {
  $("editor").classList.toggle("hidden", !open);
  $("fix").classList.toggle("on", open);
}

function showResult() {
  saveId = 0;
  if (!response) return;
  const n = response.size;
  size = n;
  net = makeState(n, response.recognition);
  manualFill = unknownCount(net.current) > 0;
  $("manualNote").classList.toggle("hidden", !manualFill);
  showScreen("result");
  $("sizeBadge").textContent = `${size}×${size}`;
  $("invalidBadge").classList.add("hidden");
  setEditor(false);
  previewView.setState(size, fromNet(size, net.current));
  previewView.resetView();
  zoomFace = null;
  renderEditor();
  renderLegend($("legend"), net);
  $<HTMLButtonElement>("resetNet").disabled = true;
  // a colour count that is off means at least one sticker is wrong: open the editor straight away
  if (response.warnings.length || manualFill) setEditor(true);
  renderFill();
  $("solve").classList.toggle("hidden", !SOLVABLE.includes(size));
  // The 4×4 centre tables take a few seconds to build and the bigger cubes fetch theirs: start now.
  idle(() => warmAsync(n));
  window.scrollTo({ top: 0, behavior: "smooth" });
}

/* ---------- solving ---------- */

let moves: Move[] = [];
let moveIndex = 0;
/** Cube as it was read, so any step can be reached by replaying the moves before it. */
let startState: Sticker[] = [];
let playing = false;
let playTimer = 0;
let turnMs = 1200;
/** Stages of the current solution (null when the moves did not come from our solver). */
let segments: Segment[] | null = null;
const GUIDE_KEY = "rcsolver.guide";
let guideOn = false;
try {
  guideOn = localStorage.getItem(GUIDE_KEY) === "1";
} catch {
  /* storage unavailable */
}
/** Move shown in the label, counter and sequence: the one being turned, which stays until the next turn starts. */
let shownIndex = 0;
/** Pause between moves during auto-play: a small button cycles through a few choices, remembered on this device. */
const GAP_KEY = "rcsolver.gap";
const GAP_CHOICES = [1000, 2000, 3000, 5000];
let playGapMs = 3000;
try {
  const saved = Number(localStorage.getItem(GAP_KEY));
  if (GAP_CHOICES.includes(saved)) playGapMs = saved;
} catch {
  /* storage unavailable */
}
function renderPace() {
  $("paceValue").textContent = `${playGapMs / 1000}s`;
}
const SOLVABLE = [2, 3, 4, 5, 6, 7];
const idle = window.requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 300));

function fail(badCells: { face: Face; row: number; col: number }[]) {
  // the impossible cells are marked on the whole net
  zoomFace = null;
  renderEditor();
  markBadCells($("net"), badCells);
  $("invalidBadge").classList.remove("hidden");
  setEditor(true);
  const card = $("result");
  card.classList.remove("shake");
  void card.offsetWidth;
  card.classList.add("shake");
  return null;
}

/* ---------- busy overlay: one large spinner for every wait (the AI reading the photos, a solve) ---------- */

function setBusy(on: boolean) {
  $("busy").classList.toggle("hidden", !on);
}

/** Validate the checked net and solve it; on failure mark what is wrong and shake. */
async function trySolve(): Promise<{ moves: string[]; segments: Segment[] } | null> {
  if (!net) return null;
  const blank = FACES.flatMap((face) => net!.current[face].flatMap((line, row) => [...line].flatMap((ch, col) => (ch === UNKNOWN ? [{ face, row, col }] : []))));
  if (blank.length) return fail(blank);
  const r = await solveAsync(net.size, net.current);
  return r.ok ? { moves: r.moves, segments: r.segments } : fail(r.badCells);
}

function startSolve() {
  if (!net) return;
  const btn = $<HTMLButtonElement>("solve");
  btn.disabled = true;
  setBusy(true);
  void (async () => {
    const solution = await trySolve();
    setBusy(false);
    btn.disabled = false;
    if (!solution || !net) return;
    moves = parseAlgorithm(solution.moves.join(" "), net.size);
    segments = solution.segments;
    moveIndex = 0;
    shownIndex = 0;
    startState = fromNet(net.size, net.current);
    setStudying(false);
    setStudyKind(false, 0);
    cubeView.setState(net.size, startState);
    cubeView.resetView();
    showScreen("solveView");
    renderSolve();
  })();
}

/** R → R, R' → R′, 2R → 2R (inner slice), Rw → Rw (two layers). */
function pretty(token: string) {
  return token.replace("'", "′");
}

function showMove(mv: Move | null) {
  $("move").textContent = mv ? pretty(mv.token) : "";
  // a Pyraminx turns a third of the way round
  $("angle").textContent = mv ? (mv.k ? "120°" : Math.abs(mv.q) === 2 ? "180°" : "90°") : "";
  // a half turn stands out: it is the one that is easy to stop short on
  $("angle").classList.toggle("half", !!mv && !mv.k && Math.abs(mv.q) === 2);
}

/** Jump straight to step `index` (0 = as read), without animation. */
function jumpTo(index: number, show = index) {
  if (!net || cubeView.animating) return;
  stopPlaying();
  moveIndex = Math.max(0, Math.min(moves.length, index));
  shownIndex = Math.max(0, Math.min(moves.length - 1, show));
  cubeView.setState(net.size, applyAlgorithm(startState, moves.slice(0, moveIndex)));
  renderSolve();
}

/** The whole solution as tokens: done ones green, the next one highlighted and scrolled into view. Tap one to jump there. */
function renderSequence() {
  const seq = $("sequence");
  seq.innerHTML = moves.map((m, i) => `<span class="token${i === shownIndex ? " next" : i < moveIndex ? " done" : ""}" data-i="${i}">${pretty(m.token)}</span>`).join("");
  const next = seq.querySelector<HTMLElement>(".token.next") ?? seq.lastElementChild;
  if (next instanceof HTMLElement) seq.scrollTo({ left: next.offsetLeft - seq.offsetLeft - seq.clientWidth / 2 + next.offsetWidth / 2, behavior: "smooth" });
}

function renderSolve() {
  const done = moveIndex >= moves.length;
  $("progress").textContent = $("stepNote").textContent = `${moves.length ? shownIndex + 1 : 0} / ${moves.length}`;
  const slider = $<HTMLInputElement>("slider");
  slider.max = String(moves.length);
  slider.value = String(moveIndex);
  slider.style.setProperty("--p", `${moves.length ? (moveIndex / moves.length) * 100 : 100}%`);
  showMove(moves[shownIndex] ?? null);
  renderSequence();
  renderGuide();
  $<HTMLButtonElement>("prev").disabled = moveIndex === 0 || cubeView.animating;
  $<HTMLButtonElement>("next").disabled = done || cubeView.animating;
  $<HTMLButtonElement>("play").disabled = done;
  $("playIcon").classList.toggle("hidden", playing);
  $("pauseIcon").classList.toggle("hidden", !playing);
  const pattern = studying ? null : playingPattern();
  $("patternBar").classList.toggle("hidden", !pattern);
  if (pattern) {
    $("patternTitle").textContent = patternName(pattern.id) ?? "";
    $("patternOut").setAttribute("aria-selected", String(!pattern.back));
    $("patternBack").setAttribute("aria-selected", String(pattern.back));
  }
  // a study sequence may end anywhere, and so may a pattern being made; only a solution that does not solve is a "?"
  if (done && !studying && !(pattern && !pattern.back) && !isSolved(cubeView.getState())) $("move").textContent = "?";
  renderDelTag();
}

const CHIP_ICONS: Record<Segment["kind"], string> = {
  centres: `<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><rect x="8.5" y="8.5" width="7" height="7" fill="currentColor"/></svg>`,
  edges: `<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><rect x="9" y="3" width="6" height="5" fill="currentColor"/><rect x="9" y="16" width="6" height="5" fill="currentColor"/><rect x="3" y="9" width="5" height="6" fill="currentColor"/><rect x="16" y="9" width="5" height="6" fill="currentColor"/></svg>`,
  parity: `<svg viewBox="0 0 24 24"><path d="M4 9h13l-3-3M20 15H7l3 3" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  cube3: `<span>3×3</span>`,
  optimal: `<svg viewBox="0 0 24 24"><path d="M13 2L4 14h7l-1 8 9-12h-7z" fill="currentColor"/></svg>`,
  pattern: `<span>★</span>`,
};

/**
 * Guide mode, behind the named switch at the head's left: stage chips, the cube with only this
 * stage's pieces in colour, and the explanation for the move being shown. Off by default.
 */
function renderGuide() {
  const row = $("stagesRow");
  const btn = $("guideBtn");
  btn.classList.toggle("hidden", !segments);
  btn.setAttribute("aria-pressed", String(guideOn));
  if (!segments || !net || !guideOn) {
    row.classList.add("hidden");
    $("guideText").classList.add("hidden");
    cubeView.setFocus(null);
    return;
  }
  row.classList.remove("hidden");
  const chips = chipsFor(segments);
  const at = Math.min(shownIndex, Math.max(0, moves.length - 1));
  $("stages").innerHTML = chips
    .map((c, i) => {
      const done = moveIndex >= c.to;
      const current = at >= c.from && at < c.to;
      const p = Math.max(0, Math.min(1, (moveIndex - c.from) / (c.to - c.from)));
      // a pattern's parts keep their numbers when it is turned back (the last made comes first)
      const part = c.kind === "pattern" ? segmentAt(segments!, c.from) : null;
      const icon =
        part?.kind !== "pattern" ? CHIP_ICONS[c.kind]
        : part.colour ? `<i class="chip-dot" style="background:${COLOR_HEX[part.colour as Color]}"></i>`
        : part.parts > 1 ? `<span>${part.part + 1}</span>`
        : CHIP_ICONS.pattern;
      return `<button class="chip${done ? " complete" : ""}${current ? " current" : ""}" data-i="${i}" style="--p:${Math.round(p * 100)}%">${icon}</button>`;
    })
    .join("");
  const seg = segmentAt(segments, at);
  // only the pieces this stage works on keep their colours; the rest go grey
  const keys = focusKeys(seg, net.size);
  cubeView.setFocus(keys ? { keys } : null);
  const text = $("guideText");
  text.classList.toggle("hidden", !seg);
  if (seg) {
    const d = describe(seg, net.size);
    $("guideTitle").textContent = d.title;
    $("guideBody").textContent = d.body;
  }
}

/** One move forward or back; `fast` turns at twice the speed (a whole sequence from a key). */
async function step(delta: 1 | -1, fast = false) {
  if (cubeView.animating) return;
  const target = moveIndex + delta;
  if (target < 0 || target > moves.length) return;
  shownIndex = delta === 1 ? moveIndex : moveIndex - 1;
  const mv = moves[shownIndex]!;
  renderSolve();
  const ms = (Math.abs(mv.q) === 2 ? turnMs * 1.4 : turnMs) * (fast ? 0.5 : 1);
  await cubeView.animate(mv, delta, ms);
  if (studyDirty) {
    // the moves were edited during this turn: land on the new end instead
    studyDirty = false;
    jumpTo(moves.length, Math.max(0, moves.length - 1));
    return;
  }
  moveIndex = target;
  renderSolve();
  if (playing) {
    if (moveIndex >= moves.length) stopPlaying();
    else playTimer = window.setTimeout(() => void step(1), playGapMs);
  }
}

function stopPlaying() {
  playing = false;
  clearTimeout(playTimer);
  if (!$("solveView").classList.contains("hidden")) renderSolve();
}

/* ---------- study mode: the solve screen driven by the user's own moves ---------- */

let studying = false;
/** Everything typed, including tokens that are not moves (those are skipped and the field turns red). */
let studyTokens: string[] = [];
let studyDepth = 1;
let studyWide = false;
/** An edit arrived while a turn was animating: jump to the new end once it finishes. */
let studyDirty = false;
/**
 * Custom sequences added at the end, newest last. One counts only while its tokens are still where
 * they were put; the one that ends the moves is what ⌫ deletes whole, and a key after it does not
 * merge into its last move.
 */
let macroRuns: { name: string; start: number; tokens: string[] }[] = [];

/** The custom sequence that ends the moves, if any (dropping any no longer intact). */
function lastRun() {
  macroRuns = macroRuns.filter((r) => r.tokens.every((t, i) => studyTokens[r.start + i] === t));
  const r = macroRuns[macroRuns.length - 1];
  return r && r.start + r.tokens.length === studyTokens.length ? r : null;
}

/** A key or hand turn added at the end: merged into the last move, unless that ends a custom sequence. */
function addToken(token: string): string[] {
  return lastRun() ? [...studyTokens, token] : pushMove(studyTokens, token);
}

/** ⌫'s tag: the custom sequence it would delete whole. */
function renderDelTag() {
  const run = studying ? lastRun() : null;
  $("studyDelTag").textContent = run?.name ?? "";
  $("studyDelTag").classList.toggle("hidden", !run);
}
/** Study mode's eye: only the pieces carrying a mark in colour. Separate from guide mode's switch. */
let markedOnly = false;
function setMarkedOnly(on: boolean) {
  markedOnly = on;
  const btn = $("studyFocusBtn");
  btn.classList.toggle("on", on);
  btn.setAttribute("aria-pressed", String(on));
  cubeView.setMarkedOnly(on);
}

/** The solve a study was opened from, to go back to exactly as it was (the study's own moves are dropped). */
let studyFrom: { net: NetState; start: Sticker[]; moves: Move[]; segments: Segment[] | null; index: number; saveId: number; savedKey: string } | null = null;
const STUDY_COLORS: Record<Face, string> = { U: "W", R: "R", F: "G", D: "Y", L: "O", B: "B" };

function solvedState(n: number): Sticker[] {
  return fromNet(n, Object.fromEntries(FACES.map((f) => [f, Array.from({ length: n }, () => STUDY_COLORS[f].repeat(n))])) as Record<Face, string[]>);
}

/** A net state for `stickers`, so saving, sharing and solving work on it like on a read cube. */
function netFor(n: number, stickers: Sticker[]): NetState {
  const faces = toNet(n, stickers);
  const confidence = Object.fromEntries(FACES.map((f) => [f, Array.from({ length: n }, () => "9".repeat(n))])) as Record<Face, string[]>;
  return makeState(n, { faces, confidence, notes: [] });
}

function setStudying(on: boolean) {
  studying = on;
  $("solveView").classList.toggle("study", on);
  // tapping a sticker marks it in study mode (not on a Pyraminx); every new study starts without marks
  cubeView.setMarking(on && !studyPyra);
  cubeView.clearMarks();
  setTwistOn(twistOn);
  $("viewHome").setAttribute("aria-label", on ? tr("轉回正面（長按打亂）", "Turn back to the front (hold to scramble)") : tr("轉回正面", "Turn back to the front"));
  // while solving the move, its angle and the step count are written large on the cube's panel;
  // a study keeps them in the row above the slider, between its two switches
  if (on) $("playbar").prepend($("moveRow"));
  else $("cube").parentElement!.append($("moveRow"));
  // the copy button sits after the move text in study mode, after the token strip otherwise
  (on ? $("studyTextRow") : $("sequence").parentElement!).append($("copySeq"));
}

function renderKeys() {
  if (net) $("studyKeys").innerHTML = keypadHtml(net.size, studyDepth, studyWide, studyWheel || studyPyra ? studyKeyset : undefined, studyPyra);
  renderMacros();
}

/** Open the solve screen in study mode on `start`: a solved cube from the home screen, or a solve's current step. */
/** The cube is the 3×3 whose centres have arrows: no hint or share, and solved (Go included) means the arrows too. */
let studyArrows = false;
/** The cube is the 2×2 Magic Wheel, with this many wedges a wheel (0: not one): wheel turns too, no share, a hint of one line. */
let studyWheel = 0;
/** The cube is a Pyraminx: its own keys (U L R B, tips u l r b), no hand turns, x y z or share. */
let studyPyra = false;
/** Its keypad shows the layer keys (U R F) or the wheel keys (u r f); on a Pyraminx the tips (u l r b). */
let studyKeyset: "layer" | "wheel" = "layer";
/** A solved cube for the study kind now open: arrows on its centres, or wheels, when the study has them. */
function studySolved(n: number): Sticker[] {
  return studyPyra ? pyraSolved() : studyWheel ? withWheels(n, solvedState(n), studyWheel) : studyArrows ? pointCentres(n, solvedState(n)) : solvedState(n);
}

/** Which cube the solve screen holds: a plain one, the 3×3 with arrows or a Magic Wheel. */
function setStudyKind(arrows: boolean, wheel: number, pyra = false) {
  studyArrows = arrows;
  studyWheel = wheel;
  studyPyra = pyra;
  setWheelStudy(wheel > 0, wheel || 4);
  setPyraStudy(pyra);
  $("solveView").classList.toggle("pyra", pyra);
  $("solveView").classList.toggle("arrows", arrows);
  $("solveView").classList.toggle("wheel", wheel > 0);
}

function startStudy(n: number, start: Sticker[], arrows = false, wheel = 0, pyra = false) {
  stopPlaying();
  // a new study is a new row when saved (one opened from its row is told so after)
  saveId = 0;
  setStudyKind(arrows, wheel, pyra);
  studyKeyset = "layer";
  net = netFor(n, start);
  startState = start;
  moves = [];
  moveIndex = 0;
  shownIndex = 0;
  segments = null;
  studyTokens = [];
  macroRuns = [];
  studyDepth = 1;
  studyWide = false;
  studyFrom = null;
  $("backToSolve").classList.add("hidden");
  $<HTMLInputElement>("studyText").value = "";
  $("studyText").classList.remove("bad");
  setStudying(true);
  renderKeys();
  setMarkedOnly(false);
  cubeView.setState(n, start);
  // every study, a save included, opens at the starting angle rather than wherever the view was left
  cubeView.resetView();
  // a dot on the front face's centre to start with, so it is easy to see where the front went;
  // an even cube has no single centre, so the top-left of the middle four
  // (the arrow on a 3×3 with arrows already shows it, and a dot would hide it)
  if (!arrows && !pyra) cubeView.mark(n % 2 ? `0,0,${n - 1}|0,0,1` : `-1,1,${n - 1}|0,0,1`);
  showScreen("solveView");
  renderSolve();
  firstStudyTour();
}

/**
 * New study moves; `pressed` is the keypad token that made them, turned on the cube as it is now.
 * `turned`: the cube already shows them (a hand turn), so only the step moves to the end.
 */
/**
 * With the slider partway, a new move starts from there: the moves after it are dropped first.
 * False while a turn is still animating, when the edit waits for the next tap.
 */
function cutAtCursor(): boolean {
  if (!net) return false;
  if (moveIndex >= moves.length) return true;
  stopPlaying();
  if (cubeView.animating) return false;
  studyTokens = tokensThrough(studyTokens, net.size, moveIndex);
  $<HTMLInputElement>("studyText").value = studyTokens.join(" ");
  const read = readMoves(studyTokens, net.size);
  $("studyText").classList.toggle("bad", read.bad);
  moves = read.moves;
  shownIndex = Math.max(0, moves.length - 1);
  renderSolve();
  return true;
}

function setStudyTokens(tokens: string[], pressed?: string, turned = false) {
  if (!net) return;
  stopPlaying();
  const before = moves.length;
  const prevTokens = moves.map((m) => m.token);
  const prevLast = prevTokens[before - 1];
  studyTokens = tokens;
  const read = readMoves(tokens, net.size);
  $("studyText").classList.toggle("bad", read.bad);
  moves = read.moves;
  if (turned) {
    studyDirty = false;
    jumpTo(moves.length, Math.max(0, moves.length - 1));
    return;
  }
  if (cubeView.animating) {
    studyDirty = true;
    return;
  }
  if (studyInstant) {
    jumpTo(moves.length, Math.max(0, moves.length - 1));
    return;
  }
  if (pressed && moves.length === before + 1) {
    jumpTo(before, before);
    void step(1);
    return;
  }
  const turn = pressed ? studyMove(pressed, net.size) : null;
  const kept = Math.min(moves.length, before - 1);
  if (turn && moveIndex === before && moves.length >= before - 1 && moves.length <= before && moves.slice(0, kept).every((m, i) => m.token === prevTokens[i])) {
    // the key merged into the last move (L L → L2) or cancelled it (L L′): turn by the key pressed
    shownIndex = Math.max(0, moves.length - 1);
    renderSolve();
    void cubeView.animate(turn, 1, turnMs).then(() => {
      studyDirty = false;
      jumpTo(moves.length, Math.max(0, moves.length - 1));
    });
    return;
  }
  const delta = moves.length === before && moveIndex === before && before > 0 ? deltaTurn(prevLast!, moves[before - 1]!.token, net.size) : null;
  if (delta && moves.slice(0, -1).every((m, i) => m.token === prevTokens[i])) {
    // R → R2 or R → R′: turn from the old move into the new one
    shownIndex = before - 1;
    renderSolve();
    void cubeView.animate(delta.move, delta.dir, Math.abs(delta.move.q) === 2 ? turnMs * 1.4 : turnMs).then(() => {
      studyDirty = false;
      jumpTo(moves.length, Math.max(0, moves.length - 1));
    });
    return;
  }
  jumpTo(moves.length, Math.max(0, moves.length - 1));
}

/** Open a saved study as it was left: same start, same text, same step. */
function openStudy(sv: Save) {
  const plain = fromNet(sv.size, sv.faces);
  if (sv.pyra) startStudy(sv.size, pyraFromColours(sv.pyra), false, 0, true);
  else if (sv.wheels) startStudy(sv.size, withWheels(sv.size, plain, sv.wheels.wedges, sv.wheels.colours), false, sv.wheels.wedges);
  else startStudy(sv.size, sv.centres ? withCentreTurns(sv.size, plain, sv.centres) : plain, !!sv.centres);
  studyTokens = sv.moves;
  macroRuns = [];
  $<HTMLInputElement>("studyText").value = sv.moves.join(" ");
  const read = readMoves(sv.moves, sv.size);
  $("studyText").classList.toggle("bad", read.bad);
  moves = read.moves;
  const at = Math.min(sv.index, moves.length);
  jumpTo(at, Math.max(0, at - 1));
  savedKey = progressKey();
}

/*
 * Holding a move key shows which layers it turns (outlined, with the arrow) without turning; letting
 * go after a hold does nothing. Only a tap turns.
 */
const HOLD_MS = 350;
let holdTimer = 0;
let held = false;
// the move keys and the x y z row above the yellow keys behave alike
const keyPads = [$("studyKeys"), $("studyTurns")];
function endHold() {
  clearTimeout(holdTimer);
  holdTimer = 0;
  if (held) cubeView.setPreview(null);
}
function keyDown(e: PointerEvent) {
  const k = (e.target as HTMLElement).closest<HTMLElement>("[data-tok]");
  endHold();
  held = false;
  if (!k || !net) return;
  const mv = studyMove(k.dataset.tok!, net.size);
  if (!mv) return;
  holdTimer = window.setTimeout(() => {
    held = true;
    cubeView.setPreview(mv);
  }, HOLD_MS);
}

function keyTap(e: MouseEvent) {
  const k = (e.target as HTMLElement).closest<HTMLElement>("button");
  if (!k || !net) return;
  if (held) {
    // the end of a hold, not a tap
    held = false;
    return;
  }
  if (k.dataset.depth) {
    studyDepth = Number(k.dataset.depth);
    if (studyDepth === 1) studyWide = false;
    renderKeys();
    return;
  }
  if (k.dataset.keyset) {
    studyKeyset = k.dataset.keyset as "layer" | "wheel";
    renderKeys();
    return;
  }
  if (k.dataset.wide !== undefined) {
    studyWide = !studyWide;
    if (studyWide && studyDepth === 1) studyDepth = 2;
    renderKeys();
    return;
  }
  if (!k.dataset.tok || !cutAtCursor()) return;
  const next = addToken(k.dataset.tok);
  $<HTMLInputElement>("studyText").value = next.join(" ");
  setStudyTokens(next, k.dataset.tok);
}
for (const pad of keyPads) {
  pad.addEventListener("pointerdown", keyDown);
  for (const type of ["pointerup", "pointercancel", "pointerleave"]) pad.addEventListener(type, endHold);
  // a long press would otherwise open the phone's menu or start selecting text
  pad.addEventListener("contextmenu", (e) => e.preventDefault());
  pad.addEventListener("click", keyTap);
}
// ⌫ beside the text drops the last move (with the slider partway: the moves after it, then that
// one); it stays while turning by hand, to take back a turn
$("studyDel").onclick = () => {
  // the click that ends a long press is not a tap
  if (delHeld) return void (delHeld = false);
  if (!net || !cutAtCursor() || !studyTokens.length) return;
  // a custom sequence at the end goes whole
  const run = lastRun();
  if (run) macroRuns.pop();
  const next = studyTokens.slice(0, run ? run.start : -1);
  $<HTMLInputElement>("studyText").value = next.join(" ");
  setStudyTokens(next);
};
// a long press on ⌫ deletes every move: the cube goes back to where the study started, at once
const DELETE_HOLD_MS = 600;
let delTimer = 0;
let delHeld = false;
function deleteAllMoves() {
  if (!net || !studying || cubeView.animating || !studyTokens.length) return;
  stopPlaying();
  studyTokens = [];
  macroRuns = [];
  $<HTMLInputElement>("studyText").value = "";
  $("studyText").classList.remove("bad");
  moves = [];
  jumpTo(0, 0);
  navigator.vibrate?.(30);
}
function endDeleteHold() {
  clearTimeout(delTimer);
  $("studyDel").classList.remove("holding");
}
$("studyDel").addEventListener("pointerdown", () => {
  delHeld = false;
  if (!studyTokens.length) return;
  $("studyDel").classList.add("holding");
  delTimer = window.setTimeout(() => {
    endDeleteHold();
    delHeld = true;
    deleteAllMoves();
  }, DELETE_HOLD_MS);
});
for (const type of ["pointerup", "pointercancel", "pointerleave"]) $("studyDel").addEventListener(type, endDeleteHold);
$("studyDel").addEventListener("contextmenu", (e) => e.preventDefault());
$("studyText").oninput = (e) => setStudyTokens(tokenize((e.target as HTMLInputElement).value));
$("studyText").onkeydown = (e) => {
  if (e.key === "Enter") (e.target as HTMLInputElement).blur();
};

/* The ⓘ in study mode: a step-by-step tour of the screen, one part lit at a time. */
const tourDialog = $<HTMLDialogElement>("tourDialog");
tourDialog.querySelector(".tour-skip")!.textContent = tr("略過", "Skip");
$("studyHelp").onclick = () => studyTour();

/* Study mode's fold: hide the slider and play buttons so the keys sit higher. Remembered per device. */
const PLAYBAR_KEY = "rcsolver.playbar";
function setCompact(on: boolean) {
  $("solveView").classList.toggle("compact", on);
  const btn = $("playToggle");
  btn.setAttribute("aria-expanded", String(!on));
  btn.setAttribute("aria-label", on ? tr("展開播放列", "Show the playback controls") : tr("收起播放列", "Hide the playback controls"));
}
try {
  setCompact(localStorage.getItem(PLAYBAR_KEY) === "0");
} catch {
  setCompact(false);
}
$("playToggle").onclick = () => {
  const on = !$("solveView").classList.contains("compact");
  setCompact(on);
  try {
    localStorage.setItem(PLAYBAR_KEY, on ? "0" : "1");
  } catch {
    /* storage unavailable */
  }
};

/*
 * Your own sequences: as many as wanted, in groups, kept on this device and shared by every
 * puzzle. Up to five are pinned to the row above Go (yellow keys, the first two characters of the
 * name); the pencil beside them opens the whole list. A key adds the whole sequence to the moves,
 * written out, so saves, copies and shared links read the same anywhere; it does not merge with
 * the move before it. One with moves the puzzle on screen does not have is greyed out.
 */
interface Macro {
  id: number;
  group: string;
  name: string;
  seq: string;
  /** Pinned to the row: when it was pinned (they line up oldest first); 0 if not. */
  pinned: number;
}
interface MacroBook {
  groups: string[];
  /** The group the list shows. */
  current: string;
  list: Macro[];
  /** The built-in groups were added (once; deleting them later keeps them gone); 2 once they carry their standard names. */
  builtIn?: boolean | 2;
}
/** Before groups: up to five { name, seq }, all of them on the row. */
const OLD_MACRO_KEY = "rcsolver.macros";
const MACRO_KEY = "rcsolver.macroBook";
const PIN_MAX = 5;
const FIRST_GROUP = tr("常用", "Mine");
/** The built-in groups added to a book (a group already there by that name is left as it is). */
function withBuiltIn(b: MacroBook): MacroBook {
  let id = Math.max(0, ...b.list.map((m) => m.id));
  for (const [group, seqs] of BUILT_IN) {
    if (b.groups.includes(group)) continue;
    b.groups.push(group);
    for (const [name, seq] of seqs) b.list.push({ id: ++id, group, name, seq, pinned: 0 });
  }
  b.builtIn = 2;
  return b;
}
/** Built-in sequences added before they had their standard names get them (matched by group and moves). */
function renameBuiltIn(b: MacroBook): MacroBook {
  for (const [group, seqs] of BUILT_IN)
    for (const m of b.list) {
      const named = m.group === group && seqs.find(([, seq]) => seq === m.seq);
      if (named) m.name = named[0];
    }
  b.builtIn = 2;
  return b;
}
function loadMacros(): MacroBook {
  try {
    const raw = localStorage.getItem(MACRO_KEY);
    if (raw) {
      const b = JSON.parse(raw) as MacroBook;
      if (Array.isArray(b.groups) && Array.isArray(b.list)) return b.builtIn === 2 ? b : b.builtIn ? renameBuiltIn(b) : withBuiltIn(b);
    }
    const old = localStorage.getItem(OLD_MACRO_KEY);
    const list = old === null ? null : (JSON.parse(old) as { name: string; seq: string }[]);
    if (Array.isArray(list)) return withBuiltIn({ groups: [FIRST_GROUP], current: FIRST_GROUP, list: list.filter((m) => m && typeof m.name === "string" && typeof m.seq === "string").map((m, i) => ({ id: i + 1, group: FIRST_GROUP, name: m.name, seq: m.seq, pinned: i + 1 })) });
  } catch {
    /* unreadable: the examples */
  }
  return withBuiltIn({
    groups: [FIRST_GROUP],
    current: FIRST_GROUP,
    list: [
      { id: 1, group: FIRST_GROUP, name: "Sx", seq: "R U R' U'", pinned: 1 },
      { id: 2, group: FIRST_GROUP, name: "Su", seq: "R U R' U R U2 R'", pinned: 2 },
    ],
  });
}
let book = loadMacros();
function storeMacros() {
  try {
    localStorage.setItem(MACRO_KEY, JSON.stringify(book));
  } catch {
    /* storage unavailable: kept for this visit */
  }
  renderMacros();
  if (macroSheet.open) renderMacroSheet();
}
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
/** What a key shows: the first two characters of the name's first word ("Sune (OLL 27)" → "Su", "H（OLL 21）" → "H"). */
const shortName = (name: string) => [...(name.trim().split(/[\s（(]/)[0] ?? "")].slice(0, 2).join("") || "?";
/** Whether the puzzle on screen has every move of a sequence. */
const macroFits = (m: Macro) => {
  const read = readMoves(tokenize(m.seq), net?.size ?? 3);
  return !read.bad && read.moves.length > 0;
};
const pinnedMacros = () => book.list.filter((m) => m.pinned).sort((a, b) => a.pinned - b.pinned);
const macroKey = (m: Macro, attr: string) => `<button type="button" class="k macro" ${attr}="${m.id}" aria-label="${esc(`${m.name}: ${m.seq}`)}"${macroFits(m) ? "" : " disabled"}>${esc(shortName(m.name))}</button>`;
const EDIT_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 20l4-1 11-11-3-3L5 16z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M14 7l3 3" stroke="currentColor" stroke-width="2"/></svg>';
const PIN_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M9 3h6l-1 6 4 4v2h-5v6l-1 1-1-1v-6H6v-2l4-4z" fill="var(--pin-fill, none)" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';
function renderMacros() {
  const row = $("studyMacros");
  const pinned = pinnedMacros();
  row.innerHTML = pinned.length
    ? pinned.map((m) => macroKey(m, "data-macro")).join("") + `<button type="button" class="k macro-edit" data-macro-edit aria-label="${tr("自訂公式", "Your own sequences")}">${EDIT_ICON}</button>`
    : `<button type="button" class="k macro-add" data-macro-edit>${tr("＋ 自訂公式", "+ Your own sequence")}</button>`;
}
/** Add a sequence at the end and turn through it quickly. */
async function runMacro(id: number) {
  const m = book.list.find((x) => x.id === id);
  if (!m || !net || !studying || cubeView.animating) return;
  const add = readMoves(tokenize(m.seq), net.size);
  if (add.bad || !add.moves.length) return;
  if (!cutAtCursor()) return;
  const tokens = add.moves.map((mv) => mv.token);
  macroRuns.push({ name: shortName(m.name), start: studyTokens.length, tokens });
  studyTokens = [...studyTokens, ...tokens];
  $<HTMLInputElement>("studyText").value = studyTokens.join(" ");
  const read = readMoves(studyTokens, net.size);
  $("studyText").classList.toggle("bad", read.bad);
  moves = read.moves;
  if (studyInstant) {
    jumpTo(moves.length, Math.max(0, moves.length - 1));
    return;
  }
  while (moveIndex < moves.length) {
    const at = moveIndex;
    await step(1, true);
    if (moveIndex === at) break; // interrupted (an edit jumped to the end)
  }
}
$("studyMacros").onclick = (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("button");
  if (!b) return;
  if (b.dataset.macroEdit !== undefined) openMacroSheet();
  else if (b.dataset.macro) void runMacro(Number(b.dataset.macro));
};

/*
 * The list, from the bottom: the groups as tabs (＋ starts a new one; tapping the group already
 * open renames it, with a bin beside it to delete it), then the current group's
 * sequences, each a key (tap: add it and close), its name and moves, a pin (onto the row; a sixth
 * lets go of the one pinned longest ago) and a pencil; ＋ at the end adds one to this group.
 */
const macroSheet = $<HTMLDialogElement>("macroSheet");
let addingGroup = false;
/** The group being renamed (the open one, tapped again). */
let editingGroup: string | null = null;
const BIN_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M5 7h14M10 11v6M14 11v6M7 7l1 13h8l1-13M9 7V4h6v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';
/** A name typed into a group tab: Enter or leaving it keeps it; empty or taken leaves things as they were. */
function groupInput(id: string, keep: (name: string) => void) {
  const input = $<HTMLInputElement>(id);
  input.focus();
  input.select();
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    keep(input.value.trim());
  };
  input.onblur = finish;
  input.onkeydown = (e) => {
    if (e.key === "Enter") finish();
  };
}
function renderMacroSheet() {
  if (!book.groups.includes(book.current)) book.current = book.groups[0] ?? FIRST_GROUP;
  $("macroGroups").innerHTML =
    book.groups
      .map((g) =>
        g === editingGroup
          ? `<input class="mg-new" id="macroGroupEdit" type="text" maxlength="12" value="${esc(g)}" aria-label="${tr("群組的名字", "Group's name")}" enterkeyhint="done" autocomplete="off"><button type="button" class="mg mg-del" data-group-del aria-label="${tr("刪除群組", "Delete group")}">${BIN_ICON}</button>`
          : `<button type="button" class="mg" data-group="${esc(g)}" aria-pressed="${g === book.current}">${esc(g)}</button>`,
      )
      .join("") +
    (addingGroup ? `<input class="mg-new" id="macroGroupNew" type="text" maxlength="12" aria-label="${tr("新群組的名字", "New group's name")}" enterkeyhint="done" autocomplete="off">` : "") +
    `<button type="button" class="mg mg-add" data-group-add aria-label="${tr("新群組", "New group")}">＋</button>`;
  $("macroList").innerHTML =
    book.list
      .filter((m) => m.group === book.current)
      .map(
        (m) =>
          `<div class="ml-row">${macroKey(m, "data-use")}<span class="ml-text"><b>${esc(m.name)}</b><span>${esc(m.seq.replace(/'/g, "′"))}</span></span>` +
          `<button type="button" class="ml-pin" data-pin="${m.id}" aria-pressed="${m.pinned > 0}" aria-label="${tr("放到外面", "Pin to the row")}">${PIN_ICON}</button>` +
          `<button type="button" class="ml-edit" data-edit="${m.id}" aria-label="${tr("編輯", "Edit")}">${EDIT_ICON}</button></div>`,
      )
      .join("") + `<button type="button" class="ml-add" data-new aria-label="${tr("新增公式", "New sequence")}">＋</button>`;
  if (addingGroup)
    groupInput("macroGroupNew", (name) => {
      addingGroup = false;
      if (name && !book.groups.includes(name)) {
        book.groups.push(name);
        book.current = name;
        storeMacros();
      } else renderMacroSheet();
    });
  if (editingGroup !== null) {
    const was = editingGroup;
    groupInput("macroGroupEdit", (name) => {
      if (editingGroup !== was) return;
      editingGroup = null;
      if (name && name !== was && !book.groups.includes(name)) {
        book.groups = book.groups.map((g) => (g === was ? name : g));
        for (const m of book.list) if (m.group === was) m.group = name;
        book.current = name;
        storeMacros();
      } else renderMacroSheet();
    });
  }
}
/** Delete the group being renamed, and its sequences (asking first when it has any). */
function deleteGroup() {
  const g = editingGroup;
  if (g === null) return;
  const count = book.list.filter((m) => m.group === g).length;
  if (count && !confirm(tr(`刪除「${g}」和裡面 ${count} 條公式？`, `Delete "${g}" and its ${count} sequences?`))) return;
  editingGroup = null;
  book.groups = book.groups.filter((x) => x !== g);
  book.list = book.list.filter((m) => m.group !== g);
  if (!book.groups.length) book.groups = [FIRST_GROUP];
  book.current = book.groups[0]!;
  storeMacros();
}
function openMacroSheet() {
  addingGroup = false;
  editingGroup = null;
  renderMacroSheet();
  macroSheet.showModal();
}
// the bin beside a group being renamed keeps the name box from losing focus first (which would end the rename)
macroSheet.addEventListener("pointerdown", (e) => {
  if ((e.target as HTMLElement).closest("[data-group-del]")) e.preventDefault();
});
macroSheet.addEventListener("click", (e) => {
  if (e.target === macroSheet) return macroSheet.close();
  const b = (e.target as HTMLElement).closest<HTMLElement>("button");
  if (!b) return;
  const id = Number(b.dataset.use ?? b.dataset.pin ?? b.dataset.edit);
  if (b.dataset.group !== undefined) {
    // the open group again: rename it (or delete it)
    if (b.dataset.group === book.current) {
      editingGroup = book.current;
      renderMacroSheet();
      return;
    }
    book.current = b.dataset.group;
    storeMacros();
  } else if (b.dataset.groupDel !== undefined) deleteGroup();
  else if (b.dataset.groupAdd !== undefined) {
    addingGroup = true;
    renderMacroSheet();
  } else if (b.dataset.use) {
    macroSheet.close();
    void runMacro(id);
  } else if (b.dataset.pin) {
    const m = book.list.find((x) => x.id === id)!;
    if (m.pinned) m.pinned = 0;
    else {
      const pinned = pinnedMacros();
      if (pinned.length >= PIN_MAX) pinned[0]!.pinned = 0;
      m.pinned = Math.max(0, ...book.list.map((x) => x.pinned)) + 1;
    }
    storeMacros();
  } else if (b.dataset.edit) openMacroEditor(id);
  else if (b.dataset.new !== undefined) openMacroEditor(null);
});

/*
 * One sequence: its name (any length; the key beside it shows what the row will), its moves, and
 * 問 AI under them. Delete, cancel and save are icons. A move no puzzle has turns the moves red and
 * keeps it from being saved.
 */
const macroDialog = $<HTMLDialogElement>("macroDialog");
let editingMacro: number | null = null;
function openMacroEditor(id: number | null) {
  editingMacro = id;
  const m = id === null ? null : book.list.find((x) => x.id === id);
  $<HTMLInputElement>("macroName").value = m?.name ?? "";
  $<HTMLTextAreaElement>("macroSeq").value = m?.seq ?? "";
  $("macroDelete").classList.toggle("hidden", !m);
  checkMacro();
  resetAi();
  macroDialog.showModal();
}
/** A move some puzzle has: any cube size, the Pyraminx, a Magic Wheel. */
function knownMove(t: string): boolean {
  if (parsePyraMove(t) || parseWheelMove(t, 2, 8)) return true;
  try {
    const mv = parseMove(t, 7);
    return mv.layers.length > 0 && mv.layers.every((v) => v !== undefined);
  } catch {
    return false;
  }
}
/** Mark what is wrong; the sequence to keep, or null while something is. */
function checkMacro(): { name: string; seq: string } | null {
  const name = $<HTMLInputElement>("macroName").value.trim();
  const tokens = tokenize($<HTMLTextAreaElement>("macroSeq").value);
  const bad = tokens.some((t) => !knownMove(t));
  $("macroPreview").textContent = name ? shortName(name) : "";
  $("macroSeq").classList.toggle("bad", bad);
  const ok = name !== "" && tokens.length > 0 && !bad;
  $<HTMLButtonElement>("macroSave").disabled = !ok;
  return ok ? { name, seq: tokens.join(" ") } : null;
}
$("macroName").oninput = () => void checkMacro();
$("macroSeq").oninput = () => void checkMacro();
$("macroSave").onclick = () => {
  const v = checkMacro();
  if (!v) return;
  const m = book.list.find((x) => x.id === editingMacro);
  if (m) Object.assign(m, v);
  else book.list.push({ id: Math.max(0, ...book.list.map((x) => x.id)) + 1, group: book.current, ...v, pinned: 0 });
  storeMacros();
  macroDialog.close();
};
$("macroDelete").onclick = () => {
  book.list = book.list.filter((x) => x.id !== editingMacro);
  storeMacros();
  macroDialog.close();
};
$("macroClose").onclick = () => macroDialog.close();
macroDialog.addEventListener("click", (e) => {
  if (e.target === macroDialog) macroDialog.close();
});
$<HTMLInputElement>("macroName").placeholder = tr("名字", "Name");
$("macroName").setAttribute("aria-label", tr("名字", "Name"));
$("macroSeq").setAttribute("aria-label", tr("轉法", "Moves"));
$("macroDelete").setAttribute("aria-label", tr("刪除", "Delete"));
$("macroClose").setAttribute("aria-label", tr("取消", "Cancel"));
$("macroSave").setAttribute("aria-label", tr("儲存", "Save"));

/*
 * 問 AI under the moves: one line of plain words goes to the model, with the marked pieces if
 * any (always: the model ignores them when the words do not mention them). Its answer fills the
 * moves (and the name, if there is none yet, with the words asked); Save keeps it. Nothing checks
 * what the moves do; unreadable ones turn red like typed ones.
 */
function setAiOpen(open: boolean) {
  $("macroAi").classList.toggle("open", open);
  $("macroAiToggle").setAttribute("aria-expanded", String(open));
  if (open) $("macroAiText").focus();
}
function aiError(text: string) {
  $("macroAiError").textContent = text;
  $("macroAiError").classList.toggle("hidden", !text);
}
function resetAi() {
  setAiOpen(false);
  aiError("");
  $<HTMLInputElement>("macroAiText").value = "";
}
$("macroAiLabel").textContent = tr("問 AI", "Ask AI");
$<HTMLInputElement>("macroAiText").placeholder = tr("例如：交換三個黑點的方塊", "e.g. swap the three marked pieces");
$("macroAiText").setAttribute("aria-label", tr("想要什麼公式", "What sequence do you want"));
$("macroAiSend").setAttribute("aria-label", tr("送出", "Send"));
$("macroAiToggle").onclick = () => setAiOpen(!$("macroAi").classList.contains("open"));
async function askAi() {
  const ask = $<HTMLInputElement>("macroAiText").value.trim();
  const send = $<HTMLButtonElement>("macroAiSend");
  if (!ask || !net || send.disabled) return;
  const marks = studying ? cubeView.markedKeys().map((k) => describeMark(k, net!.size)) : [];
  aiError("");
  send.disabled = true;
  send.classList.add("waiting");
  try {
    const a = await askMacro(net.size, ask, marks);
    if (!a.moves.trim()) return aiError(a.error || tr("AI 沒有給轉法，換個說法試試", "No sequence came back: try other words"));
    $<HTMLTextAreaElement>("macroSeq").value = tokenize(a.moves).join(" ");
    const name = $<HTMLInputElement>("macroName");
    if (!name.value.trim()) name.value = ask;
    setAiOpen(false);
    checkMacro();
  } catch (err) {
    const code = err instanceof ApiError ? err.code : "";
    aiError(
      code === "QUOTA_EXCEEDED"
        ? tr("今天的 AI 次數用完了，明天再試", "Today's AI requests are used up: try tomorrow")
        : code === "RATE_LIMITED"
          ? tr("問得太快了，等一下再試", "Too many requests: wait a moment")
          : code === "AI_TIMEOUT"
            ? tr("AI 想太久了，換個說法試試", "The AI took too long: try other words")
            : tr("AI 暫時無法使用，請稍後再試", "The AI is not available right now: try again later"),
    );
  } finally {
    send.disabled = false;
    send.classList.remove("waiting");
  }
}
$("macroAiSend").onclick = () => void askAi();
$("macroAiText").onkeydown = (e) => {
  if (e.key === "Enter") void askAi();
};

/*
 * Hand turns: with the switch on, a drag that starts on a sticker turns its layer (the layer
 * follows the finger and settles on a quarter turn); off, drags turn the view as before. A turn
 * is recorded like a key press, so it merges and shows in the move text. On until switched off;
 * remembered per device.
 */
const TWIST_KEY = "rcsolver.twist";
let twistOn = true;
try {
  twistOn = localStorage.getItem(TWIST_KEY) !== "0";
} catch {
  /* storage unavailable: on */
}
function setTwistOn(on: boolean) {
  twistOn = on;
  const btn = $("twistBtn");
  btn.classList.toggle("on", on);
  btn.setAttribute("aria-pressed", String(on));
  $("solveView").classList.toggle("twisting", on);
  cubeView.setTwisting(studying && on);
}
$("twistBtn").onclick = () => {
  setTwistOn(!twistOn);
  noteMove(twistOn ? tr("手轉", "By hand") : tr("鍵盤", "Keys"));
  try {
    localStorage.setItem(TWIST_KEY, twistOn ? "1" : "0");
  } catch {
    /* storage unavailable */
  }
};
// a hand turn adds a move where the slider is, dropping any after it
cubeView.canTwist = () => studying && cutAtCursor();
cubeView.onTwist = (axis, layer, quarters, wheel) => {
  if (!net) return;
  // a Magic Wheel's wheel spun round some wedges (by the right-hand rule): its face, clockwise as seen from it
  const face = ((layer > 0 ? ["R", "U", "F"] : ["L", "D", "B"]) as Face[])[axis]!;
  const token = wheel ? wheelToken(face, (layer > 0 ? -1 : 1) * quarters, studyWheel) : twistToken(net.size, axis, layer, quarters);
  if (!token) return;
  const next = addToken(token);
  $<HTMLInputElement>("studyText").value = next.join(" ");
  setStudyTokens(next, undefined, true);
};
// a Pyraminx turned by hand reports its token
cubeView.onTurnToken = (token) => {
  if (!net) return;
  const next = addToken(token);
  $<HTMLInputElement>("studyText").value = next.join(" ");
  setStudyTokens(next, undefined, true);
};
const TOUR_KEY = "rcsolver.studyTour";
/** The tour runs by itself the first time study mode opens on this device. */
function firstStudyTour() {
  try {
    if (localStorage.getItem(TOUR_KEY) === "1") return;
    localStorage.setItem(TOUR_KEY, "1");
  } catch {
    return; // storage unavailable: it would run every time, so leave it to the ⓘ
  }
  setTimeout(() => {
    if (studying && !$("solveView").classList.contains("hidden")) studyTour();
  }, 400);
}
function studyTour() {
  const big = (net?.size ?? 3) >= 4;
  runTour(tourDialog, [
    {
      targets: [$("cube")],
      title: tr("3D 方塊", "The cube"),
      body: tr("點一格加圓點，再點一次取消。", "Tap a sticker to dot it; tap again to clear it."),
    },
    {
      targets: [$("studyFocusBtn")],
      title: tr("只看圓點", "Dots only"),
      body: tr("點：只留有圓點的塊的顏色。長按：清掉所有圓點。", "Tap: only the dotted pieces keep their colours. Hold: clear every dot."),
    },
    {
      targets: [$("twistBtn")],
      title: tr("手轉", "Turn by hand"),
      body: tr("開：拖一層就轉那層，兩指拖轉視角。關：拖曳轉視角。", "On: drag a layer to turn it, two fingers turn the view. Off: drag to turn the view."),
    },
    {
      targets: [$("viewHome")],
      title: tr("轉回正面", "Front view"),
      body: tr("點：朝向你的面變正面。長按：打亂。", "Tap: the face towards you becomes the front. Hold: scramble."),
    },
    {
      targets: [$("instantBtn")],
      title: tr("無動畫", "No animation"),
      body: tr("開：按鍵立刻生效。", "On: keys take effect at once."),
    },
    {
      targets: [$("studyKeys")],
      title: tr("轉動鍵盤", "Move keys"),
      body: tr("深藍順時針，淺藍逆時針；按住先看會轉哪層。", "Dark blue clockwise, light blue anticlockwise; hold a key to see what it turns.") + (big ? tr("最上排選層。", " The top row picks the layer.") : ""),
    },
    {
      targets: [$("studyTurns")],
      title: tr("整顆翻轉", "Whole cube"),
      body: tr("x y z 翻轉整顆方塊。", "x y z turn the whole cube over."),
    },
    {
      targets: [$("studyMacros")],
      title: tr("自訂公式", "Your own sequences"),
      body: tr("按一下加入整串；✎ 新增或修改。", "Tap to add the whole sequence; the pencil adds or edits."),
    },
    {
      targets: [$("studyTextRow")],
      title: tr("轉法", "The moves"),
      body: tr("可以直接打字。⌫ 刪一步，長按全刪；右邊複製。", "Type here. ⌫ deletes a move, hold to delete all; copy on the right."),
    },
    {
      targets: [$("sliderRow"), $("prev").parentElement!],
      title: tr("播放", "Playback"),
      body: tr("一步一步看或自動播；拉桿跳到任一步。", "Step through or play; the slider jumps to any move."),
    },
    {
      targets: [$("studyGo")],
      title: tr("求解", "Solve"),
      body: tr("交給求解器，一步步教你解。", "Hands the cube to the solver, move by move."),
    },
    {
      targets: [$("save")],
      title: tr("存檔", "Save"),
      body: tr("存到首頁，之後接著玩。", "Keeps it on the home page for later."),
    },
  ]);
}

/** Go: solve the cube as it is on screen and continue on the ordinary solve screen. */
$("studyGo").onclick = () => {
  if (!net || cubeView.animating) return;
  stopPlaying();
  const n = net.size;
  const from = applyAlgorithm(startState, moves.slice(0, moveIndex));
  const btn = $<HTMLButtonElement>("studyGo");
  btn.disabled = true;
  setBusy(true);
  void (async () => {
    const studyNet = netFor(n, from);
    // the 3×3 with arrows and the Magic Wheel have their own solvers (no stages to show)
    const own = studyPyra ? solvePyra(from) : studyArrows ? solveArrows(from) : studyWheel ? solveWheel(from, studyWheel) : null;
    const r = studyArrows || studyWheel || studyPyra ? null : await solveAsync(n, studyNet.current);
    setBusy(false);
    btn.disabled = false;
    // every study state comes from turning a solved cube, so it always solves
    const solution = own ?? (r?.ok ? r.moves : null);
    if (!solution) return;
    net = studyNet;
    startState = from;
    // still in the study, so wheel turns (u r f) read as such
    moves = studyWheel || studyPyra ? readMoves(solution, n).moves : parseAlgorithm(solution.join(" "), n);
    segments = r?.ok ? r.segments : null;
    moveIndex = 0;
    shownIndex = 0;
    studyFrom = null;
    saveId = 0;
    setStudying(false);
    cubeView.setState(n, from);
    renderSolve();
  })();
};


/** From a solve: study the cube as it is at this step. */
$("toStudy").onclick = () => {
  if (!net || cubeView.animating) return;
  const from = { net, start: startState, moves, segments, index: moveIndex, saveId, savedKey };
  startStudy(net.size, applyAlgorithm(startState, moves.slice(0, moveIndex)), studyArrows, studyWheel, studyPyra);
  studyFrom = from;
  $("backToSolve").classList.remove("hidden");
};

/** The eye: only the marked pieces keep their colours, so it is easy to follow where they go. Held, it clears every mark. */
let marksTimer = 0;
let marksClearedByHold = false;
function endMarksHold() {
  clearTimeout(marksTimer);
  $("studyFocusBtn").classList.remove("holding");
}
$("studyFocusBtn").addEventListener("pointerdown", () => {
  marksClearedByHold = false;
  $("studyFocusBtn").classList.add("holding");
  marksTimer = window.setTimeout(() => {
    endMarksHold();
    marksClearedByHold = true;
    // no marks left: the eye switches itself off (onMarks below)
    cubeView.clearMarks();
    noteMove(tr("清除圓點", "Dots cleared"));
    navigator.vibrate?.(30);
  }, SCRAMBLE_HOLD_MS);
});
for (const type of ["pointerup", "pointercancel", "pointerleave"]) $("studyFocusBtn").addEventListener(type, endMarksHold);
$("studyFocusBtn").addEventListener("contextmenu", (e) => e.preventDefault());
$("studyFocusBtn").onclick = () => {
  // the click that ends a long press is not a tap
  if (marksClearedByHold) return void (marksClearedByHold = false);
  setMarkedOnly(!markedOnly);
  noteMove(markedOnly ? tr("只看圓點", "Dots only") : tr("全部顯示", "All colours"));
};
// the eye needs something to show: no marks, no eye (and the view goes back to full colour)
cubeView.onMarks = (count) => {
  $<HTMLButtonElement>("studyFocusBtn").disabled = count === 0;
  if (count === 0 && markedOnly) setMarkedOnly(false);
};

/** Back to the solve this study came from, at the step it was left on. Go, by contrast, solves afresh. */
$("backToSolve").onclick = () => {
  if (!studyFrom || cubeView.animating) return;
  stopPlaying();
  const f = studyFrom;
  studyFrom = null;
  // the solve's own row again, if it has one
  saveId = f.saveId;
  savedKey = f.savedKey;
  net = f.net;
  startState = f.start;
  moves = f.moves;
  segments = f.segments;
  setStudying(false);
  cubeView.setState(net.size, f.start);
  jumpTo(f.index, Math.max(0, f.index - 1));
};

/* Home: the study button opens a picker of cube sizes, each a small solved cube. */
const sizeDialog = $<HTMLDialogElement>("sizeDialog");
let sizeViews: CubeView[] = [];
/** What a picked size starts: study mode from the home page, or filling in colours after the AI failed. */
let sizePurpose: "study" | "manual" = "study";
function openSizePicker(purpose: "study" | "manual") {
  sizePurpose = purpose;
  $("aiFailHead").classList.toggle("hidden", purpose !== "manual");
  $("aiRetry").classList.toggle("hidden", purpose !== "manual");
  $("sizeGrid").classList.toggle("manual", purpose === "manual");
  sizeDialog.showModal();
  if (sizeViews.length) return;
  // the sizes, then the 3×3 whose centres have arrows (study only)
  $("sizeGrid").innerHTML =
    SOLVABLE.map((n) => `<button type="button" data-n="${n}"><canvas></canvas>${n}×${n}</button>`).join("") +
    `<button type="button" data-n="3" data-arrows class="size-arrows"><canvas></canvas>${tr("3×3 ▲ 中心", "3×3 ▲ centres")}</button>` +
    `<button type="button" data-n="2" data-wheel="4" class="size-arrows"><canvas></canvas>${tr("2×2 魔輪・四分", "2×2 Wheel 4")}</button>` +
    `<button type="button" data-n="2" data-wheel="8" class="size-arrows"><canvas></canvas>${tr("2×2 魔輪・八分", "2×2 Wheel 8")}</button>` +
    `<button type="button" data-n="3" data-pyra class="size-arrows"><canvas></canvas>${tr("金字塔", "Pyraminx")}</button>`;
  sizeViews = Array.from($("sizeGrid").querySelectorAll("canvas"), (c, i) => {
    const n = SOLVABLE[i] ?? 3;
    const v = new CubeView(c);
    const extra = [pointCentres(3, solvedState(3)), withWheels(2, solvedState(2), 4), withWheels(2, solvedState(2), 8), pyraSolved()][i - SOLVABLE.length];
    v.setState(i < SOLVABLE.length ? n : [3, 2, 2, 3][i - SOLVABLE.length]!, extra ?? solvedState(n));
    v.resetView();
    return v;
  });
}
$("study").onclick = () => openSizePicker("study");
// the turning cube on an empty home page opens the same picker
$("hero").onclick = () => openSizePicker("study");
$("importLabel").textContent = tr("貼上", "Paste");
$("startLabel").textContent = tr("拍照解", "Photo solve");
$("studyLabel").textContent = tr("自己轉", "Free turn");
$("heroPlayText").textContent = tr("點方塊，自己轉轉看", "Tap the cube to turn it yourself");
$("sizeGrid").onclick = (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-n]");
  if (!b) return;
  sizeDialog.close();
  const n = Number(b.dataset.n);
  if (sizePurpose === "manual") startManual(n);
  else if (b.dataset.arrows !== undefined) startStudy(3, pointCentres(3, solvedState(3)), true);
  else if (b.dataset.pyra !== undefined) startStudy(3, pyraSolved(), false, 0, true);
  else if (b.dataset.wheel) startStudy(2, withWheels(2, solvedState(2), Number(b.dataset.wheel)), false, Number(b.dataset.wheel));
  else startStudy(n, solvedState(n));
};
$("aiRetry").onclick = () => {
  sizeDialog.close();
  void send();
};
// a tap outside the grid closes the picker
sizeDialog.addEventListener("click", (e) => {
  if (e.target === sizeDialog) sizeDialog.close();
});

/* ---------- wiring ---------- */

$("start").onclick = () => void startCapture();
/**
 * The header's home button. Leaving would lose photos, a reading or an unsaved solve, so it asks
 * first; with nothing to lose (the home page, re-shooting one face, a solve just saved or opened
 * and not moved since, a study with no moves yet) it goes straight away.
 */
const leaveDialog = $<HTMLDialogElement>("leaveDialog");
function goHome(current: (typeof SCREENS)[number] | undefined) {
  if (current === "capture") cancelCapture();
  else {
    stopPlaying();
    showScreen("setup");
  }
}
$("home").onclick = () => {
  const current = SCREENS.find((s) => !$(s).classList.contains("hidden"));
  const keep =
    current === "capture" ? (singleShot || Object.keys(images).length === 0 ? null : tr("已經拍的照片會不見。", "The photos taken so far will be lost."))
    : current === "review" ? tr("已經拍的照片會不見。", "The photos taken so far will be lost.")
    : current === "result" && resultKey() !== savedKey ? tr("辨識的結果會不見。", "The colours that were read will be lost.")
    : current === "solveView" && !(studying && studyTokens.length === 0) && progressKey() !== savedKey ? tr("沒存檔的進度會不見。", "Anything not saved will be lost.")
    : null;
  if (!keep) {
    goHome(current);
    return;
  }
  $("leaveText").textContent = keep;
  leaveDialog.showModal();
  $("leaveGo").onclick = () => {
    leaveDialog.close();
    goHome(current);
  };
};
$("leaveCancel").onclick = () => leaveDialog.close();
leaveDialog.addEventListener("click", (e) => {
  if (e.target === leaveDialog) leaveDialog.close();
});

/*
 * The phone's back button (and the browser's): anything open over the home page (a screen, a
 * dialog, speed mode) holds one step in the browser's history, so back closes it as its own close
 * button would, instead of leaving the site. Back again from the home page leaves as usual.
 */
const away = () => !!document.querySelector("dialog[open]") || document.documentElement.classList.contains("speed-open") || $("setup").classList.contains("hidden");
let backing = false;
function syncBack() {
  if (backing) return;
  const ours = (history.state as { rcsolver?: boolean } | null)?.rcsolver === true;
  if (away() && !ours) history.pushState({ rcsolver: true }, "");
  else if (!away() && ours) {
    // closed by its own button: take the step back out, so the next back leaves
    backing = true;
    history.back();
  }
}
window.addEventListener("popstate", () => {
  if (backing) {
    backing = false;
    syncBack();
    return;
  }
  const dialogs = [...document.querySelectorAll<HTMLDialogElement>("dialog[open]")];
  const current = SCREENS.find((s) => !$(s).classList.contains("hidden"));
  if (dialogs.length) dialogs[dialogs.length - 1]!.close();
  else if (document.documentElement.classList.contains("speed-open")) $("speedClose").click();
  else if (current === "learnView") $("learnBack").click();
  // a study opened from a solve goes back to that solve, as its own back button does
  else if (current === "solveView" && studying && studyFrom) $("backToSolve").click();
  // a pattern goes back to the menu it was picked from
  else if (current === "solveView" && !studying && playingPattern()) {
    if (playingPattern()!.id === DRAWING) openDraw();
    else openPatterns();
  } else if (current === "draw") openPatterns();
  // (asks first, as the home button does, when something unsaved would be lost)
  else if (current !== "setup") $("home").click();
  syncBack();
});
new MutationObserver(syncBack).observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ["open", "class"] });
$("tips").onclick = showTips;
$("shoot").onclick = () => {
  if (nativeCamera) {
    $<HTMLInputElement>("fileCapture").click();
    return;
  }
  try {
    acceptImage(captureFromVideo(video, STEPS[stepIndex]!.quarter));
  } catch (err) {
    alert(err instanceof Error ? err.message : String(err));
  }
};
$("redo").onclick = () => {
  if (stepIndex > 0) {
    stepIndex--;
    delete images[STEPS[stepIndex]!.face];
    guide.setPhoto(STEPS[stepIndex]!.face, null);
    renderStep();
  }
};
const onFilePicked = async (e: Event) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  try {
    acceptImage(await captureFromFile(file, STEPS[stepIndex]!.quarter));
  } catch (err) {
    alert(err instanceof Error ? err.message : String(err));
  }
};
$<HTMLInputElement>("file").onchange = onFilePicked;
$<HTMLInputElement>("fileCapture").onchange = onFilePicked;
$("send").onclick = () => void send();
$("reviewThumbs").onclick = (e) => {
  const el = (e.target as HTMLElement).closest(".thumb");
  if (!el) return;
  const i = Array.from($("reviewThumbs").children).indexOf(el);
  if (i >= 0) void recapture(i);
};
$("retake").onclick = () => void startCapture();
$("again").onclick = () => void startCapture();
$("solve").onclick = () => startSolve();
$("fix").onclick = () => setEditor($("editor").classList.contains("hidden"));
$("shareResult").onclick = () => {
  if (net) void copyText(shareLink(net.size, net.current), $("shareResult"));
};
$("resetNet").onclick = resetNet;
// the cube button jumps back to the starting angle after any amount of dragging
/*
 * The view button turns the cube back to the front; in study mode a long press scrambles it
 * instead: random moves for this size go on the end of the moves, shown at once, not played.
 */
const SCRAMBLE_HOLD_MS = 600;
let scrambleTimer = 0;
let scrambledByHold = false;
/**
 * A long press scrambles: a fresh study of a solved cube turned at random, with no moves written
 * down, so the scramble is a puzzle to solve rather than a sequence to read back.
 */
function scrambleStudy() {
  if (!net || !studying || cubeView.animating) return;
  const n = net.size;
  // the Magic Wheel mixes layer and wheel turns
  const scramble = studyPyra ? pyraScrambleTokens().map((t) => studyMove(t, n)!) : studyWheel ? wheelScrambleTokens(Math.random, 25, studyWheel).map((t) => studyMove(t, n)!) : parseAlgorithm(scrambleTokens(n).join(" "), n);
  startStudy(n, applyAlgorithm(studySolved(n), scramble), studyArrows, studyWheel, studyPyra);
  noteMove(tr("打亂", "Scrambled"));
  navigator.vibrate?.(30);
}
function endScrambleHold() {
  clearTimeout(scrambleTimer);
  $("viewHome").classList.remove("holding");
}
$("viewHome").addEventListener("pointerdown", () => {
  scrambledByHold = false;
  if (!studying) return;
  $("viewHome").classList.add("holding");
  scrambleTimer = window.setTimeout(() => {
    endScrambleHold();
    scrambledByHold = true;
    scrambleStudy();
  }, SCRAMBLE_HOLD_MS);
});
for (const type of ["pointerup", "pointercancel", "pointerleave"]) $("viewHome").addEventListener(type, endScrambleHold);
$("viewHome").addEventListener("contextmenu", (e) => e.preventDefault());
$("viewHome").onclick = () => {
  // the click that ends a long press is not a tap
  if (scrambledByHold) scrambledByHold = false;
  else {
    if (studying) {
      smartHome();
      noteMove(tr("回正", "Front view"));
    } else cubeView.resetView();
    // the arrows say which way is up, front and right now, then fade (a cube's faces only)
    if (!studyPyra) cubeView.flashAxes(axisLabels(), 1800);
  }
};

const WHOLE_TURNS = ["x", "x'", "x2", "y", "y'", "y2", "z", "z'", "z2"];
/**
 * Study mode's front view: the corner nearest you goes to the front top right, so the three faces in
 * sight stay in sight; of the three ways to hold it so, the one nearest the view now, so they are only
 * squared up. The whole-cube turns that make it so (none,
 * or one or two of x y z) go on the end of the moves, and the view glides back to the usual angle
 * with the picture never jumping.
 */
function smartHome() {
  if (!net || cubeView.animating) return;
  const n = net.size;
  // a Pyraminx: of its twelve holds ([U] and the like), simply the one nearest the view now
  const turnBy = (v: Vec, toks: string[]) =>
    toks.reduce((p, t) => {
      if (studyPyra) {
        const m = parsePyraMove(t)!;
        return rotateAbout(p, m.k!, m.angle);
      }
      const m = parseMove(t, n);
      return rotateVec(p, m.axis, m.angle);
    }, v);
  const options = studyPyra ? PYRA_HOLDS : [[], ...WHOLE_TURNS.map((t) => [t]), ...WHOLE_TURNS.flatMap((a) => WHOLE_TURNS.map((b) => [a, b]))];
  const corner = cubeView.nearestCorner();
  const near = (v: Vec, w: Vec) => v.every((c, i) => Math.abs(c - w[i]!) < 1e-6);
  // the nearest; among ways to the same hold, the fewest turns (listed first)
  let turns: string[] = [];
  let best = -Infinity;
  for (const toks of options) {
    if (!studyPyra && !near(turnBy(corner, toks), [1, 1, 1])) continue;
    const c = cubeView.homeCloseness((v) => turnBy(v, toks));
    if (c > best + 1e-9) [best, turns] = [c, toks];
  }
  const ms = studyInstant ? 0 : 450;
  if (turns.length) {
    if (!cutAtCursor()) return;
    let next = studyTokens;
    for (const t of turns) {
      studyTokens = next;
      next = addToken(t);
    }
    $<HTMLInputElement>("studyText").value = next.join(" ");
    setStudyTokens(next, undefined, true);
  }
  cubeView.homeFrom((v) => turnBy(v, turns), ms);
}

/* Study mode's ⚡: keys, x y z and custom sequences take effect at once, without turning on screen. */
const INSTANT_KEY = "rcsolver.instant";
let studyInstant = false;
try {
  studyInstant = localStorage.getItem(INSTANT_KEY) === "1";
} catch {
  /* storage unavailable: animated */
}
let noteTimer = 0;
/** A word over the move for a second: a study's icon buttons saying what they just did. */
function noteMove(text: string) {
  $("moveNote").textContent = text;
  $("moveNote").parentElement!.classList.add("noting");
  clearTimeout(noteTimer);
  noteTimer = window.setTimeout(() => $("moveNote").parentElement!.classList.remove("noting"), 1000);
}
function setInstant(on: boolean) {
  studyInstant = on;
  const btn = $("instantBtn");
  btn.classList.toggle("on", on);
  btn.setAttribute("aria-pressed", String(on));
}
setInstant(studyInstant);
$("instantBtn").onclick = () => {
  setInstant(!studyInstant);
  noteMove(studyInstant ? tr("無動畫", "No animation") : tr("有動畫", "Animated"));
  try {
    localStorage.setItem(INSTANT_KEY, studyInstant ? "1" : "0");
  } catch {
    /* storage unavailable */
  }
};
$("previewHome").onclick = () => previewView.resetView();
/** The import dialog takes a facelet string or a shared link; the clipboard is offered as a starting point. */
const importDialog = $<HTMLDialogElement>("importDialog");
const importText = $<HTMLTextAreaElement>("importText");
// an example of what to paste: a link to this site, as the share button makes them
importText.placeholder = `${location.origin}${location.pathname}#z=…`;
$("import").onclick = async () => {
  $("importError").classList.add("hidden");
  importText.value = "";
  try {
    const clip = (await navigator.clipboard.readText()).trim();
    if (clip && (clip.includes("#s=") || clip.includes("#z=") || fromFacelets(clip))) importText.value = clip;
  } catch {
    /* no clipboard access: the user pastes by hand */
  }
  importDialog.showModal();
  importText.focus();
};
$("importCancel").onclick = () => importDialog.close();
$("importDialog").querySelector("form")!.onsubmit = (e) => {
  e.preventDefault();
  const text = importText.value.trim();
  // a shared link: take the state (and solution) out of its hash
  const hash = text.includes("#") ? text.slice(text.indexOf("#") + 1) : "";
  const q = new URLSearchParams(hash);
  // a shared link (compact z token or the older s/m/i form) goes through the link opener
  const isLink = q.get("z") ? decodeShare(q.get("z")!) !== null : q.get("s") ? fromFacelets(q.get("s")!) !== null : false;
  if (isLink) {
    importDialog.close();
    location.hash = hash;
    void openSharedLink();
    return;
  }
  const parsed = fromFacelets(text);
  if (!parsed) {
    $("importError").classList.remove("hidden");
    return;
  }
  importDialog.close();
  const confidence = Object.fromEntries(FACES.map((f) => [f, Array.from({ length: parsed.size }, () => "9".repeat(parsed.size))])) as Record<Face, string[]>;
  response = { ok: true, size: parsed.size, sizeMismatch: null, recognition: { faces: parsed.net, confidence, notes: [] }, warnings: [], model: "import", mock: false, ms: 0, usage: null };
  showResult();
};
$("next").onclick = () => {
  stopPlaying();
  void step(1);
};
$<HTMLInputElement>("slider").oninput = (e) => {
  const v = Number((e.target as HTMLInputElement).value);
  if (cubeView.animating) {
    (e.target as HTMLInputElement).value = String(moveIndex);
    return;
  }
  jumpTo(v, Math.max(0, v - 1));
};
$("stages").onclick = (e) => {
  const chip = (e.target as HTMLElement).closest<HTMLElement>(".chip");
  if (!chip || !segments) return;
  const c = chipsFor(segments)[Number(chip.dataset.i)];
  if (c) jumpTo(c.from, c.from);
};
$("guideBtn").onclick = () => {
  guideOn = !guideOn;
  try {
    localStorage.setItem(GUIDE_KEY, guideOn ? "1" : "0");
  } catch {
    /* storage unavailable */
  }
  renderGuide();
};
$("pace").onclick = () => {
  playGapMs = GAP_CHOICES[(GAP_CHOICES.indexOf(playGapMs) + 1) % GAP_CHOICES.length]!;
  renderPace();
  try {
    localStorage.setItem(GAP_KEY, String(playGapMs));
  } catch {
    /* storage unavailable */
  }
};
renderPace();
$("save").onclick = saveCurrent;
/* The whole sequence folds away behind the list button at the slider's end; remembered per device. */
const SEQ_KEY = "rcsolver.sequence";
function setSequenceOpen(on: boolean) {
  $("solveView").classList.toggle("seq-open", on);
  $("seqToggle").setAttribute("aria-expanded", String(on));
  if (on) renderSequence();
}
try {
  setSequenceOpen(localStorage.getItem(SEQ_KEY) === "1");
} catch {
  setSequenceOpen(false);
}
$("seqToggle").onclick = () => {
  const on = !$("solveView").classList.contains("seq-open");
  setSequenceOpen(on);
  try {
    localStorage.setItem(SEQ_KEY, on ? "1" : "0");
  } catch {
    /* storage unavailable */
  }
};
$("guideLabel").textContent = tr("導覽", "Guide");
/* Sharing sends the cube as it is at this step, solving or studying; whoever opens the link starts
   a fresh study of it and presses Go to solve. */
$("shareSolve").onclick = () => {
  if (!net) return;
  void copyText(shareLink(net.size, toNet(net.size, applyAlgorithm(startState, moves.slice(0, moveIndex)))), $("shareSolve"));
};
renderSaves();
$("sequence").onclick = (e) => {
  const t = (e.target as HTMLElement).closest(".token") as HTMLElement | null;
  if (t?.dataset.i) jumpTo(Number(t.dataset.i));
};
$("prev").onclick = () => {
  stopPlaying();
  void step(-1);
};
$("play").onclick = () => {
  if (playing) {
    stopPlaying();
    return;
  }
  playing = true;
  renderSolve();
  void step(1);
};
$("copySeq").onclick = () => copyText(moves.map((m) => m.token).join(" "), $("copySeq"));
/* ---------- patterns: pick one, then make it from solved or turn it back ---------- */

const PATTERN_SIZE_KEY = "rcsolver.patternSize";
let patternSize = 3;
try {
  const saved = Number(localStorage.getItem(PATTERN_SIZE_KEY));
  if (SOLVABLE.includes(saved)) patternSize = saved;
} catch {
  /* storage unavailable */
}
let patternViews: CubeView[] = [];

/** The pattern on the solve screen, read off its segments, so saves and trips to a study keep it. */
function playingPattern(): { id: string; back: boolean } | null {
  const s = segments?.[0];
  return s?.kind === "pattern" ? { id: s.id, back: s.back } : null;
}

function renderPatternCard() {
  $("patternCardTitle").textContent = tr("轉出花樣", "Patterns");
  $("patternCardSub").textContent = tr("棋盤格、十字、同心方框⋯", "Checkerboard, plus, rings…");
}

function clearPatternViews() {
  for (const v of patternViews) v.destroy();
  patternViews = [];
}

/** The menu: sizes across the top, a card for each pattern of that size with the pattern drawn on it. */
function renderPatterns() {
  $("patternsTitle").textContent = tr("花樣", "Patterns");
  $("patternSizes").innerHTML = SOLVABLE.map((n) => `<button type="button" role="tab" data-size="${n}" aria-selected="${n === patternSize}">${n}×${n}</button>`).join("");
  clearPatternViews();
  const list = patternsFor(patternSize);
  const grid = $("patternGrid");
  const drawCard =
    patternSize >= 4
      ? `<button type="button" class="pattern-item draw-item" data-draw="1"><span class="learn-card-icon"><svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path d="M4 20l4-1 11-11-3-3L5 16z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M14 7l3 3" stroke="currentColor" stroke-width="2"/></svg></span><span class="draw-item-text"><b>${tr("畫一面", "Draw on a face")}</b><small>${tr(`在 ${patternSize}×${patternSize} 的正面畫你的圖案`, `Your own picture on the front of the ${patternSize}×${patternSize}`)}</small></span></button>`
      : "";
  grid.innerHTML = drawCard + list.map((p) => `<button type="button" class="pattern-item" data-id="${p.id}"><canvas class="mini" aria-hidden="true"></canvas><b>${esc(p.name)}</b><span class="badge">${tr(`${p.moves} 步`, `${p.moves} moves`)}</span></button>`).join("");
  const solved = solvedState(patternSize);
  grid.querySelectorAll("canvas").forEach((canvas, i) => {
    const view = new CubeView(canvas);
    view.setState(patternSize, applyAlgorithm(solved, parseAlgorithm(buildPattern(list[i]!.id, patternSize)!.tokens.join(" "), patternSize)));
    view.resetView();
    patternViews.push(view);
  });
  const note = $("patternNote");
  note.textContent = tr("2×2 沒有中心塊和邊塊，能轉出的花樣比較少。", "A 2×2 has no centres or edges, so it has fewer patterns.");
  note.classList.toggle("hidden", patternSize !== 2);
}

function openPatterns() {
  stopPlaying();
  showScreen("patterns");
  renderPatterns();
  window.scrollTo(0, 0);
}

/** Play a pattern on the solve screen: from solved to the pattern, or (`back`) from the pattern to solved. */
function startPattern(id: string, n: number, back: boolean) {
  const built = buildPattern(id, n, back);
  const made = buildPattern(id, n);
  if (!built || !made) return;
  const solved = solvedState(n);
  playPattern(n, back ? applyAlgorithm(solved, parseAlgorithm(made.tokens.join(" "), n)) : solved, built.tokens, built.segments);
}

function playPattern(n: number, start: Sticker[], tokens: string[], parts: PatternSegment[]) {
  stopPlaying();
  saveId = 0;
  setStudying(false);
  setStudyKind(false, 0);
  studyFrom = null;
  size = n;
  images = {};
  startState = start;
  net = netFor(n, startState);
  moves = parseAlgorithm(tokens.join(" "), n);
  segments = parts;
  moveIndex = 0;
  shownIndex = 0;
  cubeView.setState(n, startState);
  cubeView.resetView();
  showScreen("solveView");
  renderSolve();
  savedKey = progressKey();
}

$("patternCard").onclick = openPatterns;
$("patternSizes").onclick = (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("button[data-size]");
  if (!b) return;
  patternSize = Number(b.dataset.size);
  try {
    localStorage.setItem(PATTERN_SIZE_KEY, String(patternSize));
  } catch {
    /* storage unavailable */
  }
  renderPatterns();
};
$("patternGrid").onclick = (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>(".pattern-item");
  if (b?.dataset.draw) openDraw(patternSize);
  else if (b?.dataset.id) startPattern(b.dataset.id, patternSize, false);
};
$("patternOut").textContent = tr("轉出花樣", "Make it");
$("patternBack").textContent = tr("轉回還原", "Undo it");
/* The other way is the same moves undone: reversed, each one turned back. Partway, the switch
   keeps the cube as it is (k moves into making a pattern is all − k moves into turning it back);
   before the first move it starts the other way from its own beginning. */
$("patternDir").onclick = (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("button[data-back]");
  const p = playingPattern();
  if (!b || !p || !net || !segments || cubeView.animating) return;
  if ((b.dataset.back === "1") === p.back) return;
  stopPlaying();
  const total = moves.length;
  const at = moveIndex === 0 ? 0 : total - moveIndex;
  startState = applyAlgorithm(startState, moves);
  moves = parseAlgorithm(moves.map((m) => invertToken(m.token)).reverse().join(" "), net.size);
  segments = reverseSegments(segments as PatternSegment[], total);
  jumpTo(at, Math.max(0, at - 1));
};

/* ---------- drawing on the front face: paint its centres, then Go plays the moves that draw it ---------- */

const DRAWINGS_KEY = "rcsolver.drawings";
const DRAW_SIZES = [4, 5, 6, 7];
let drawSize = 7;
let drawBrush: Color = "R";
let drawings: Record<number, string[]> = {};
try {
  const saved = JSON.parse(localStorage.getItem(DRAWINGS_KEY) ?? "{}") as Record<number, string[]>;
  if (saved && typeof saved === "object") drawings = saved;
} catch {
  /* storage unavailable */
}
const blankPicture = (n: number) => Array.from({ length: n }, () => "G".repeat(n));
function picture(n: number): string[] {
  const p = drawings[n];
  if (Array.isArray(p) && p.length === n && p.every((r) => typeof r === "string" && r.length === n)) return p;
  return PRESETS[0]!.sizes[n] ?? blankPicture(n);
}
function storeDrawings() {
  try {
    localStorage.setItem(DRAWINGS_KEY, JSON.stringify(drawings));
  } catch {
    /* storage unavailable */
  }
}
const COLOUR_NAMES: Record<Color, string> = { W: tr("白", "White"), Y: tr("黃", "Yellow"), R: tr("紅", "Red"), O: tr("橘", "Orange"), G: tr("綠", "Green"), B: tr("藍", "Blue") };
const LOCK_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" fill="currentColor"/><path d="M8 11V8a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="2.2"/></svg>';

function renderDraw() {
  const n = drawSize;
  const pic = picture(n);
  $("drawTitle").textContent = tr("畫一面", "Draw on a face");
  $("drawSizes").innerHTML = DRAW_SIZES.map((k) => `<button type="button" role="tab" data-size="${k}" aria-selected="${k === n}">${k}×${k}</button>`).join("");
  const grid = $("drawGrid");
  grid.style.gridTemplateColumns = grid.style.gridTemplateRows = `repeat(${n},minmax(0,1fr))`;
  let cells = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    const ch = pic[r]![c] as Color;
    const locked = lockedCell(n, r, c);
    const centre = locked && r > 0 && c > 0 && r < n - 1 && c < n - 1;
    cells += `<button type="button" data-r="${r}" data-c="${c}" style="background-color:${COLOR_HEX[ch]}"${locked ? " disabled" : ""} aria-label="${locked ? tr("鎖住", "Locked") : `${r + 1}-${c + 1} ${COLOUR_NAMES[ch]}`}">${centre ? LOCK_ICON : ""}</button>`;
  }
  grid.innerHTML = cells;
  $("drawNote").textContent =
    n % 2
      ? tr("斜線的外圈（邊塊、角塊）和正中心鎖住，其他格子隨便塗", "The striped border (edges, corners) and the middle are locked; paint the rest any way")
      : tr("斜線的外圈（邊塊、角塊）鎖住，其他格子隨便塗", "The striped border (edges and corners) is locked; paint the rest any way");
  $("drawPalette").innerHTML = (["W", "Y", "R", "O", "B", "G"] as Color[])
    .map((k) => `<button type="button" data-brush="${k}" class="${k === drawBrush ? "on" : ""}" aria-pressed="${k === drawBrush}" style="background:${COLOR_HEX[k]}" aria-label="${COLOUR_NAMES[k]}"></button>`)
    .join("");
  const names: Record<string, string> = { smile: tr("笑臉", "Smile"), heart: tr("愛心", "Heart") };
  $("drawPresets").innerHTML =
    PRESETS.filter((p) => p.sizes[n])
      .map((p) => `<button type="button" data-preset="${p.id}">${names[p.id]}</button>`)
      .join("") + `<button type="button" data-preset="clear">${tr("清空", "Clear")}</button>`;
  $<HTMLButtonElement>("drawGo").disabled = pic.every((row) => /^G*$/.test(row));
}

function openDraw(n = drawSize) {
  stopPlaying();
  drawSize = DRAW_SIZES.includes(n) ? n : 7;
  showScreen("draw");
  renderDraw();
  window.scrollTo(0, 0);
}

function paintCell(el: Element | null) {
  const b = el instanceof HTMLElement ? el.closest<HTMLButtonElement>("#drawGrid button") : null;
  if (!b || b.disabled) return;
  const r = Number(b.dataset.r);
  const c = Number(b.dataset.c);
  const pic = [...picture(drawSize)];
  if (pic[r]![c] === drawBrush) return;
  pic[r] = pic[r]!.slice(0, c) + drawBrush + pic[r]!.slice(c + 1);
  drawings[drawSize] = pic;
  storeDrawings();
  b.style.backgroundColor = COLOR_HEX[drawBrush];
  b.setAttribute("aria-label", `${r + 1}-${c + 1} ${COLOUR_NAMES[drawBrush]}`);
  $<HTMLButtonElement>("drawGo").disabled = pic.every((row) => /^G*$/.test(row));
}

// a finger drawn across the grid paints every cell it passes
let drawPainting = false;
$("drawGrid").addEventListener("pointerdown", (e) => {
  drawPainting = true;
  (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
  paintCell(e.target as Element);
});
$("drawGrid").addEventListener("pointermove", (e) => {
  if (drawPainting) paintCell(document.elementFromPoint(e.clientX, e.clientY));
});
for (const type of ["pointerup", "pointercancel"]) window.addEventListener(type, () => (drawPainting = false));
$("drawSizes").onclick = (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("button[data-size]");
  if (b) {
    drawSize = Number(b.dataset.size);
    renderDraw();
  }
};
$("drawPalette").onclick = (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("button[data-brush]");
  if (b) {
    drawBrush = b.dataset.brush as Color;
    renderDraw();
  }
};
$("drawPresets").onclick = (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("button[data-preset]");
  if (!b) return;
  const preset = PRESETS.find((p) => p.id === b.dataset.preset)?.sizes[drawSize];
  drawings[drawSize] = preset ?? blankPicture(drawSize);
  storeDrawings();
  renderDraw();
};
$("drawGo").onclick = () => {
  const n = drawSize;
  const pic = picture(n);
  setBusy(true);
  // a frame for the spinner first: the first drawing on a size builds its table of moves
  setTimeout(() => {
    const d = drawFace(n, pic);
    setBusy(false);
    if (!d) return;
    const parts: PatternSegment[] = d.parts.map((p, i) => ({ kind: "pattern", from: p.from, to: p.to, id: DRAWING, part: i, parts: d.parts.length, back: false, colour: p.colour }));
    playPattern(n, solvedState(n), d.tokens, parts);
  }, 30);
};

// A shared link carries the cube (s), its solution (m) and the step reached (i) in the hash.
/** The cube after the first `index` of `moves`. */
function cubeAtStep(size: number, faces: Record<Face, string[]>, moves: string[], index: number): Record<Face, string[]> {
  if (!moves.length || index <= 0) return faces;
  return toNet(size, applyAlgorithm(fromNet(size, faces), parseAlgorithm(moves.slice(0, index).join(" "), size)));
}

/** A shared link always opens a fresh study of the cube it carries. */
async function openSharedLink() {
  const q = new URLSearchParams(location.hash.slice(1));
  const z = q.get("z") ? decodeShare(q.get("z")!) : null;
  if (z) {
    stopPlaying();
    // an older link may carry a step: open the cube as it was there, its moves or the solver's
    // (deterministic, so the same as the sender's) replayed up to it
    let moves = z.moves ?? [];
    if (!z.moves && z.index > 0) {
      setBusy(true);
      const r = await solveAsync(z.size, z.faces);
      setBusy(false);
      moves = r.ok ? r.moves : [];
    }
    // an old teaching link counted steps of a solve that is gone: it opens at the scramble
    openStudy({ ts: Date.now(), size: z.size, faces: cubeAtStep(z.size, z.faces, moves, z.teach ? 0 : z.index), moves: [], index: 0, study: true });
    history.replaceState(history.state, "", location.pathname);
    return;
  }
  const parsed = q.get("s") ? fromFacelets(q.get("s")!) : null;
  if (!parsed) return;
  const tokens = (q.get("m") ?? "").split(/\s+/).filter(Boolean);
  let ok = true;
  try {
    parseAlgorithm(tokens.join(" "), parsed.size);
  } catch {
    ok = false;
  }
  stopPlaying();
  openStudy({ ts: Date.now(), size: parsed.size, faces: cubeAtStep(parsed.size, parsed.net, ok ? tokens : [], Number(q.get("i") ?? 0) || 0), moves: [], index: 0, study: true });
  history.replaceState(history.state, "", location.pathname);
}
// LINE's in-app browser has no live camera, but it opens any link carrying this flag in the
// phone's real browser: send ourselves there once, keeping the shared cube in the hash.
if (/\bLine\//i.test(navigator.userAgent) && !location.search.includes("openExternalBrowser")) {
  location.replace(`${location.pathname}?openExternalBrowser=1${location.hash}`);
}
showScreen("setup");
void openSharedLink();
window.addEventListener("hashchange", () => void openSharedLink());
getHealth()
  .then((h) => $("mock").classList.toggle("hidden", !h.mock))
  .catch(() => undefined);
// Start the solver worker and its 3×3 tables while the user is busy taking photos.
idle(() => warmAsync(3));
// The offline copy (sw.js): registered once the page has loaded, so its downloads never slow the page down.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => void navigator.serviceWorker.register("./sw.js").catch(() => undefined));
}

/** Hooks for the end-to-end test: feed a recognised net without the camera. */
initLearn(showScreen);
initSpeed();

(window as unknown as { rcsolverTest: unknown }).rcsolverTest = {
  learn: learnTest,
  speed: speedTest,
  showNet(s: number, r: RecognizeResponse["recognition"]) {
    response = { ok: true, size: s, sizeMismatch: null, recognition: r, warnings: [], model: "test", mock: true, ms: 0, usage: null };
    showResult();
  },
  get moves() {
    return moves.map((m) => m.token);
  },
  get moveIndex() {
    return moveIndex;
  },
  get marks() {
    return cubeView.markedKeys();
  },
  /** Where a sticker ("x,y,z|nx,ny,nz") is drawn on the cube canvas. */
  stickerPoint(key: string) {
    return cubeView.pointOf(key);
  },
  /** The cube on screen as a net, to compare states across pages. */
  get cubeNet() {
    return net ? toNet(net.size, cubeView.getState()) : null;
  },
  /** The 3×3 with arrows: each centre's arrow in quarter turns from up its face. */
  get centres() {
    return net ? centreTurns(net.size, cubeView.getState()) : null;
  },
  get solved() {
    return isSolved(cubeView.getState());
  },
  setSpeed(turn: number, gap: number) {
    turnMs = turn;
    playGapMs = gap;
  },
  /** A random scramble of the given size as a fake recognition result. */
  scramble(s: number, seed: number) {
    const colors: Record<Face, string> = { U: "W", R: "R", F: "G", D: "Y", L: "O", B: "B" };
    const solved = Object.fromEntries(FACES.map((f) => [f, Array.from({ length: s }, () => colors[f].repeat(s))])) as Record<Face, string[]>;
    let x = seed >>> 0 || 1;
    const rand = () => (x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    const faces = ["U", "R", "F", "D", "L", "B"];
    const tokens: string[] = [];
    for (let i = 0; i < 40; i++) {
      const f = faces[Math.floor(rand() * 6)]!;
      const layer = s >= 4 && rand() < 0.4 ? "2" : "";
      tokens.push(`${layer}${f}${["", "'", "2"][Math.floor(rand() * 3)]}`);
    }
    const cube = applyAlgorithm(fromNet(s, solved), parseAlgorithm(tokens.join(" "), s));
    const net = toNet(s, cube);
    const confidence = Object.fromEntries(FACES.map((f) => [f, Array.from({ length: s }, () => "9".repeat(s))])) as Record<Face, string[]>;
    return { size: s, recognition: { faces: net, confidence, notes: [] } };
  },
};
