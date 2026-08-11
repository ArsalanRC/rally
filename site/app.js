/**
 * The page.
 *
 * It imports the engine and the netcode from `./lib`, which is `src` compiled
 * by `tsc` and nothing else. There is no second implementation of the rules for
 * the browser to drift from, which is the only reason a demo is worth anything
 * as evidence.
 *
 * Three modes, and they are the same code underneath:
 *
 * - **practice** runs two full sessions on this machine, wired through a link
 *   that drops and delays packets on purpose. Both sides predict, both roll
 *   back, and the readout is real. It exists because rollback netcode is
 *   invisible when it works, so a demo that needs a second person and a good
 *   connection shows a visitor nothing.
 * - **two players** runs one session with both inputs known immediately. The
 *   readout goes quiet, which is the honest answer: a local game has nothing to
 *   predict.
 * - **online** is the actual claim. One session, one data channel, no server.
 */

import {
  BALL_R,
  FIELD_H,
  FIELD_W,
  PADDLE_H,
  PADDLE_W,
  PADDLE_X,
  PADDLE_SPEED,
  hashState,
  isOver,
} from "./lib/engine/sim.js";
import { botInput } from "./lib/engine/bot.js";
import { LoopbackLink } from "./lib/net/loopback.js";
import { Match } from "./lib/net/match.js";
import { Session } from "./lib/net/rollback.js";
import { createHost, joinAsGuest } from "./lib/net/transport.js";
import {
  REMATCH_REQUEST,
  readRematchOffer,
  rematchOffer,
  withControl,
} from "./lib/net/control.js";
import { newSeed } from "./lib/net/signal.js";
import { applyLang, currentLang, t } from "./i18n.js";

const TICK_MS = 1000 / 60;
/** Ticks drawn on the ribbon. 150 at 60Hz is two and a half seconds of history. */
const RIBBON_TICKS = 150;
/** How long a rewritten tick stays lit, in milliseconds. */
const FLASH_MS = 420;

const $ = (id) => document.getElementById(id);

const board = $("board");
const ctx = board.getContext("2d");
const ribbon = $("ribbon");
const rctx = ribbon.getContext("2d");

/* ------------------------------------------------------------------ colours */

/**
 * Read from the stylesheet rather than repeated here.
 *
 * The board has to work in both themes, and a palette written twice is a
 * palette that drifts. Re-read on every theme change and on load.
 */
let palette = {};
function readPalette() {
  const s = getComputedStyle(document.documentElement);
  const pick = (name) => s.getPropertyValue(name).trim();
  palette = {
    violet: pick("--violet"),
    violetSoft: pick("--violet-soft"),
    teal: pick("--teal"),
    amber: pick("--amber"),
    ink: pick("--ink"),
    inkDim: pick("--ink-dim"),
    inkFaint: pick("--ink-faint"),
    court: pick("--court"),
    courtLine: pick("--court-line"),
    score: pick("--score"),
    paddle: pick("--paddle"),
    scrim: pick("--scrim"),
  };
}

/* -------------------------------------------------------------------- input */

/** Where each side wants its paddle centre, in scaled field units. */
const pads = [FIELD_H / 2, FIELD_H / 2];
const held = new Set();

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function pointerAt(event) {
  const rect = board.getBoundingClientRect();
  const y = clamp((event.clientY - rect.top) / rect.height, 0, 1);
  const x = clamp((event.clientX - rect.left) / rect.width, 0, 1);
  return { x, y: Math.round(y * FIELD_H) };
}

function onPointer(event) {
  const { x, y } = pointerAt(event);
  // In two-player mode a touch belongs to whichever half it landed on, so two
  // fingers on one phone drive two paddles. Everywhere else every pointer is
  // yours, because the other paddle is not on this device.
  const side = game.kind === "local" ? (x < 0.5 ? 0 : 1) : game.session.local;
  pads[side] = y;
}

board.addEventListener("pointerdown", onPointer);
board.addEventListener("pointermove", onPointer);

/** The handshake boxes are textareas, and a paddle must not eat someone's typing. */
const isTyping = (event) =>
  event.target instanceof Element && event.target.matches("input, textarea, select");

addEventListener("keydown", (e) => {
  if (isTyping(e)) return;
  const key = e.key.toLowerCase();
  if (["w", "s", "arrowup", "arrowdown"].includes(key)) {
    held.add(key);
    e.preventDefault();
  }
  if (key === " " && over) {
    restart();
    e.preventDefault();
  }
});
addEventListener("keyup", (e) => held.delete(e.key.toLowerCase()));
addEventListener("blur", () => held.clear());

/**
 * Move the targets for one tick of held keys.
 *
 * Moving by `PADDLE_SPEED` keeps the target and the paddle in step. A faster
 * target would run away from a paddle that cannot follow it, and the key would
 * feel like it had stopped working.
 */
function applyKeys() {
  if (!held.size) return;
  const mine = game.kind === "local" ? 0 : game.session.local;
  const step = (side, delta) => {
    pads[side] = clamp(pads[side] + delta, PADDLE_H / 2, FIELD_H - PADDLE_H / 2);
  };
  if (held.has("w")) step(mine, -PADDLE_SPEED);
  if (held.has("s")) step(mine, PADDLE_SPEED);
  const arrowSide = game.kind === "local" ? 1 : mine;
  if (held.has("arrowup")) step(arrowSide, -PADDLE_SPEED);
  if (held.has("arrowdown")) step(arrowSide, PADDLE_SPEED);
}

/* --------------------------------------------------------------- the modes */

const skillSelect = $("skill");
const sliders = { latency: $("latency"), jitter: $("jitter"), loss: $("loss") };

function conditions() {
  return {
    latency: Number(sliders.latency.value),
    jitter: Number(sliders.jitter.value),
    loss: Number(sliders.loss.value) / 100,
  };
}

function startPractice(seed = newSeed()) {
  const link = new LoopbackLink(conditions());
  const mine = new Session(0, seed);
  const theirs = new Session(1, seed);
  const meMatch = new Match(mine, link.a);
  const botMatch = new Match(theirs, link.b);
  return {
    kind: "practice",
    session: mine,
    link,
    seed,
    tick() {
      link.pump();
      meMatch.step({ targetY: pads[0] });
      botMatch.step(botInput(theirs.state, 1, skillSelect.value));
    },
    stop() {
      link.close();
    },
  };
}

function startLocal(seed = newSeed()) {
  const session = new Session(0, seed);
  let wall = 0;
  return {
    kind: "local",
    session,
    seed,
    tick() {
      // Both inputs are known the instant they happen, so there is nothing to
      // predict and nothing to correct. The readout says so.
      wall += 1;
      session.addLocalInput(wall, { targetY: pads[0] });
      session.addRemoteInput(wall, { targetY: pads[1] });
      session.advance();
    },
    stop() {},
  };
}

function startOnline(transport, side, seed) {
  const session = new Session(side, seed);
  const match = new Match(session, transport);
  return {
    kind: "online",
    session,
    seed,
    transport,
    tick() {
      match.step({ targetY: pads[side] });
    },
    // The channel outlives the match on purpose: a rematch reuses it, and
    // closing it here would make "play again" mean "hand out a new code".
    stop() {},
  };
}

let game = startPractice();

function swapGame(next) {
  game.stop();
  game = next;
  flashes.length = 0;
  seenRollbacks = 0;
  over = false;
  pads[0] = pads[1] = FIELD_H / 2;
}

function restart() {
  if (game.kind === "practice") swapGame(startPractice());
  else if (game.kind === "local") swapGame(startLocal());
  else requestRematch();
}

/* ------------------------------------------------------------------- modes */

const panels = {
  practice: $("panel-practice"),
  local: $("panel-local"),
  online: $("panel-online"),
};

for (const tab of document.querySelectorAll(".tab")) {
  tab.addEventListener("click", () => {
    const mode = tab.dataset.mode;
    for (const other of document.querySelectorAll(".tab")) {
      other.classList.toggle("is-on", other === tab);
    }
    for (const [name, panel] of Object.entries(panels)) panel.hidden = name !== mode;
    if (mode === "online") {
      // Online needs a handshake before there is anything to play, so the
      // board keeps running practice until the channel opens.
      resetOnline();
    } else {
      swapGame(mode === "local" ? startLocal() : startPractice());
    }
  });
}

for (const input of Object.values(sliders)) {
  input.addEventListener("input", () => {
    if (game.kind === "practice") game.link.conditions = conditions();
    showConditions();
  });
}

function showConditions() {
  const ms = (ticks) => `${Math.round(ticks * TICK_MS)} ms`;
  $("out-latency").textContent = ms(Number(sliders.latency.value));
  $("out-jitter").textContent = `± ${ms(Number(sliders.jitter.value))}`;
  $("out-loss").textContent = `${sliders.loss.value}%`;
}

skillSelect.addEventListener("change", () => {
  if (game.kind === "practice") swapGame(startPractice());
});

/* ------------------------------------------------------------- the handshake */

const online = {
  role: null,
  handshake: null,
  transport: null,
};

const els = {
  start: $("online-start"),
  steps: $("online-steps"),
  stepOut: $("step-out"),
  stepIn: $("step-in"),
  labelOut: $("label-out"),
  labelIn: $("label-in"),
  codeOut: $("code-out"),
  codeIn: $("code-in"),
  copy: $("btn-copy"),
  connect: $("btn-connect"),
  reset: $("btn-reset"),
  status: $("online-status"),
};

function say(message, tone = "") {
  els.status.textContent = message;
  els.status.className = `status ${tone}`;
}

function resetOnline() {
  if (online.transport) online.transport.close();
  online.role = null;
  online.handshake = null;
  online.transport = null;
  els.start.hidden = false;
  els.steps.hidden = true;
  els.stepOut.hidden = true;
  els.stepIn.hidden = true;
  els.reset.hidden = true;
  els.codeIn.value = "";
  say("");
  if (game.kind === "online") swapGame(startPractice());
}

$("btn-host").addEventListener("click", async () => {
  online.role = "host";
  els.start.hidden = true;
  els.steps.hidden = false;
  els.reset.hidden = false;
  say(t("online.gathering"));
  try {
    const handshake = await createHost(newSeed());
    online.handshake = handshake;
    els.labelOut.textContent = t("online.yourCode");
    els.codeOut.value = handshake.code;
    els.stepOut.hidden = false;
    els.labelIn.textContent = t("online.theirReply");
    els.stepIn.hidden = false;
    say(t("online.waiting"));
    watch(handshake.link, 0, handshake.seed);
  } catch (error) {
    say(String(error.message ?? error), "is-bad");
  }
});

$("btn-join").addEventListener("click", () => {
  online.role = "guest";
  els.start.hidden = true;
  els.steps.hidden = false;
  els.reset.hidden = false;
  els.labelIn.textContent = t("online.theirCode");
  els.stepIn.hidden = false;
  say("");
});

els.connect.addEventListener("click", async () => {
  const pasted = els.codeIn.value.trim();
  if (!pasted) return;
  try {
    if (online.role === "host") {
      say(t("online.connecting"));
      await online.handshake.accept(pasted);
    } else {
      say(t("online.gathering"));
      const handshake = await joinAsGuest(pasted);
      online.handshake = handshake;
      els.labelOut.textContent = t("online.yourReply");
      els.codeOut.value = handshake.code;
      els.stepOut.hidden = false;
      els.stepIn.hidden = true;
      say(t("online.sendReply"));
      watch(handshake.link, 1, handshake.seed);
    }
  } catch (error) {
    say(String(error.message ?? error), "is-bad");
  }
});

els.copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(els.codeOut.value);
    els.copy.textContent = t("online.copied");
    setTimeout(() => {
      els.copy.textContent = t("online.copy");
    }, 1400);
  } catch {
    // Clipboard access is refused often enough on mobile browsers that the
    // fallback has to be a real one, not an apology.
    els.codeOut.select();
  }
});

els.reset.addEventListener("click", resetOnline);

/**
 * Start the match the moment the channel opens.
 *
 * Both peers reach this point at slightly different times, which is fine: the
 * one that starts first predicts the other's input until it arrives, which is
 * the mechanism working rather than a race to paper over.
 */
function watch(link, side, seed) {
  const wrapped = withControl(link, onControl);
  online.transport = link;
  link.onStateChange((isOpen) => {
    if (isOpen) {
      say(t("online.connected"), "is-good");
      swapGame(startOnline(wrapped, side, seed));
    } else if (game.kind === "online") {
      say(t("online.lost"), "is-bad");
      swapGame(startPractice());
    }
  });
}

/**
 * A rematch, over the same channel.
 *
 * Only the host picks the seed. A guest asks, the host answers, and both sides
 * rebuild from the host's message; letting either side pick would race and the
 * two peers would quietly play different games. The message format and the
 * routing live in `control.js` so they are covered by the tests rather than by
 * this file.
 */
function onControl(raw) {
  if (raw === REMATCH_REQUEST && online.role === "host") {
    beginRematch(newSeed(), true);
    return;
  }
  const seed = readRematchOffer(raw);
  if (seed !== null) beginRematch(seed, false);
}

function beginRematch(seed, announce) {
  if (game.kind !== "online") return;
  const transport = game.transport;
  const side = game.session.local;
  if (announce) transport.send(rematchOffer(seed));
  swapGame(startOnline(transport, side, seed));
}

function requestRematch() {
  if (game.kind !== "online") return;
  if (online.role === "host") beginRematch(newSeed(), true);
  else game.transport.send(REMATCH_REQUEST);
}

board.addEventListener("click", () => {
  if (over) restart();
});

/* ---------------------------------------------------------------- the loop */

const flashes = [];
let seenRollbacks = 0;
let over = false;
let accumulator = 0;
let previous = 0;

function tickOnce() {
  applyKeys();
  game.tick();

  const stats = game.session.stats;
  if (stats.rollbacks !== seenRollbacks) {
    seenRollbacks = stats.rollbacks;
    flashes.push({
      from: stats.lastRollbackFrom,
      to: game.session.state.tick,
      born: performance.now(),
    });
  }
}

function frame(now) {
  requestAnimationFrame(frame);
  if (!previous) {
    previous = now;
    return;
  }
  let elapsed = now - previous;
  previous = now;
  // A backgrounded tab hands back one enormous delta. Catching up on two
  // seconds of missed ticks in one frame would freeze the page and, in an
  // online game, sprint past the other peer for no gain.
  if (elapsed > 200) elapsed = 200;
  accumulator += elapsed;

  // A finished game stops simulating. The engine would happily serve an eighth
  // point, and in an online match both peers would keep playing past the score
  // that ended it.
  if (over) {
    accumulator = 0;
  } else {
    let steps = 0;
    while (accumulator >= TICK_MS && steps < 6) {
      accumulator -= TICK_MS;
      tickOnce();
      steps += 1;
    }
    if (accumulator > TICK_MS * 6) accumulator = 0;
    over = isOver(game.session.state);
  }
  render();
}

/* -------------------------------------------------------------- the canvas */

function fit(canvas, context, cssHeight) {
  const ratio = Math.min(devicePixelRatio || 1, 2.5);
  const width = canvas.clientWidth;
  const height = cssHeight ?? canvas.clientHeight;
  if (!width) return false;
  const w = Math.round(width * ratio);
  const h = Math.round(height * ratio);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  return true;
}

const toX = (units, width) => (units / FIELD_W) * width;
const toY = (units, height) => (units / FIELD_H) * height;

function render() {
  if (!fit(board, ctx)) return;
  const w = board.clientWidth;
  const h = board.clientHeight;
  const state = game.session.state;

  ctx.clearRect(0, 0, w, h);

  // Centre line, drawn as a dashed rule rather than a solid one so the eye
  // reads it as a divider and not as a wall the ball should bounce off.
  ctx.strokeStyle = palette.courtLine;
  ctx.globalAlpha = 0.5;
  ctx.lineWidth = 2;
  ctx.setLineDash([7, 11]);
  ctx.beginPath();
  ctx.moveTo(w / 2, 8);
  ctx.lineTo(w / 2, h - 8);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;

  ctx.font = `600 ${Math.round(h * 0.13)}px "JetBrains Mono", monospace`;
  ctx.textBaseline = "top";
  ctx.fillStyle = palette.score;
  ctx.textAlign = "right";
  ctx.fillText(String(state.score0), w / 2 - h * 0.05, h * 0.05);
  ctx.textAlign = "left";
  ctx.fillText(String(state.score1), w / 2 + h * 0.05, h * 0.05);

  const paddleW = Math.max(3, toX(PADDLE_W, w));
  const paddleH = toY(PADDLE_H, h);
  const mine = game.session.local;

  const drawPaddle = (side, centreUnits) => {
    const x = side === 0 ? toX(PADDLE_X, w) : w - toX(PADDLE_X + PADDLE_W, w);
    const y = toY(centreUnits, h) - paddleH / 2;
    ctx.fillStyle = side === mine ? palette.violet : palette.paddle;
    if (side === mine) {
      ctx.shadowColor = palette.violet;
      ctx.shadowBlur = 18;
    }
    roundRect(ctx, x, y, paddleW, paddleH, paddleW / 2);
    ctx.fill();
    ctx.shadowBlur = 0;
  };

  drawPaddle(0, state.p0Y);
  drawPaddle(1, state.p1Y);

  if (state.serve === 0) {
    const r = Math.max(3, toX(BALL_R, w));
    ctx.fillStyle = palette.teal;
    ctx.shadowColor = palette.teal;
    ctx.shadowBlur = 22;
    ctx.beginPath();
    ctx.arc(toX(state.ballX, w), toY(state.ballY, h), r, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  if (over) {
    ctx.fillStyle = palette.scrim;
    ctx.fillRect(0, 0, w, h);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = palette.ink;
    ctx.font = `600 ${Math.round(h * 0.09)}px Inter, sans-serif`;
    const won = (state.score0 > state.score1 ? 0 : 1) === mine;
    ctx.fillText(t(won ? "board.won" : "board.lost"), w / 2, h / 2 - h * 0.05);
    ctx.fillStyle = palette.inkDim;
    ctx.font = `500 ${Math.round(h * 0.045)}px Inter, sans-serif`;
    ctx.fillText(t("board.again"), w / 2, h / 2 + h * 0.06);
  }

  drawRibbon();
  drawReadout();
}

function roundRect(context, x, y, w, h, r) {
  context.beginPath();
  context.moveTo(x + r, y);
  context.arcTo(x + w, y, x + w, y + h, r);
  context.arcTo(x + w, y + h, x, y + h, r);
  context.arcTo(x, y + h, x, y, r);
  context.arcTo(x, y, x + w, y, r);
  context.closePath();
}

/**
 * The tick ribbon.
 *
 * One bar per tick for the last two and a half seconds. Teal and short means
 * both players' real inputs are known for that tick and it will never change
 * again. Violet and tall means it was simulated on a guess. Amber means a
 * correction arrived and those ticks were just replayed with the truth.
 *
 * This is the netcode, drawn. The numbers next to it say the same thing, but a
 * counter going up does not show you the violet crest shrinking every time a
 * packet lands.
 */
function drawRibbon() {
  if (!fit(ribbon, rctx, 26)) return;
  const w = ribbon.clientWidth;
  const h = 26;
  const now = performance.now();
  while (flashes.length && now - flashes[0].born > FLASH_MS) flashes.shift();

  rctx.clearRect(0, 0, w, h);
  rctx.fillStyle = palette.court;
  roundRect(rctx, 0, 0, w, h, 5);
  rctx.fill();

  const tick = game.session.state.tick;
  const confirmed = game.session.stats.confirmedTick;
  const first = Math.max(0, tick - RIBBON_TICKS);
  const barW = w / RIBBON_TICKS;

  for (let t = first; t <= tick; t++) {
    const x = (t - first) * barW;
    let colour = t <= confirmed ? palette.teal : palette.violet;
    let height = t <= confirmed ? 9 : 19;
    let alpha = t <= confirmed ? 0.7 : 1;

    for (const flash of flashes) {
      if (t > flash.from && t <= flash.to) {
        colour = palette.amber;
        height = 23;
        alpha = 1 - (now - flash.born) / FLASH_MS;
        break;
      }
    }

    rctx.globalAlpha = Math.max(0.12, alpha);
    rctx.fillStyle = colour;
    rctx.fillRect(x, h - height - 2, Math.max(1, barW - 0.8), height);
  }
  rctx.globalAlpha = 1;
}

const out = {
  tick: $("v-tick"),
  confirmed: $("v-confirmed"),
  predicted: $("v-predicted"),
  rollbacks: $("v-rollbacks"),
  deepest: $("v-deepest"),
  desyncs: $("v-desyncs"),
  hash: $("v-hash"),
};

function drawReadout() {
  const state = game.session.state;
  const stats = game.session.stats;
  out.tick.textContent = state.tick;
  /* Clamped to the tick reached, and it has to be.
   *
   * A backgrounded tab stops getting animation frames, so the simulation
   * pauses while the opponent keeps sending. Confirmed input then runs ahead
   * of anything this peer has actually played, and the panel reads "confirmed
   * 136, tick 49", which is nonsense as a sentence. You cannot have confirmed
   * a tick you have not reached. The tests clamp the same way, for the same
   * reason. */
  out.confirmed.textContent = Math.min(stats.confirmedTick, state.tick);
  out.predicted.textContent = stats.predictedTicks;
  out.rollbacks.textContent = stats.rollbacks;
  out.deepest.textContent = stats.deepestRollback;
  out.desyncs.textContent = stats.desyncs;
  // A desync is not cosmetic and it is not recoverable, so it changes colour
  // the moment it is anything but zero.
  out.desyncs.classList.toggle("is-bad", stats.desyncs > 0);
  out.hash.textContent = hashState(state).toString(16).padStart(8, "0");
}

/* ------------------------------------------------------- language and theme */

function paintLanguage() {
  applyLang();
  $("lang-btn").textContent = currentLang() === "de" ? "English" : "Deutsch";
  showConditions();
  els.copy.textContent = t("online.copy");
}

$("lang-btn").addEventListener("click", () => {
  const next = currentLang() === "de" ? "en" : "de";
  document.documentElement.lang = next;
  try {
    localStorage.setItem("rally-lang", next);
  } catch {
    /* private browsing; the choice just does not persist */
  }
  paintLanguage();
});

$("theme-btn").addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem("rally-theme", next);
  } catch {
    /* as above */
  }
  readPalette();
});

readPalette();
paintLanguage();
requestAnimationFrame(frame);
