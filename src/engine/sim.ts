/**
 * The simulation. Integer arithmetic only, and that is the whole point.
 *
 * Two browsers run this same function over the same inputs and must land on
 * byte-identical state. If they ever disagree by one unit the ball is in a
 * different place on each screen and the game is over as a game, so
 * determinism here is not a nice property, it is the requirement everything
 * else is built on.
 *
 * Which rules out more than people expect:
 *
 * **No floating point.** IEEE 754 does guarantee `+ - * /` and `sqrt` are
 * correctly rounded, so doubles would in fact be reproducible. What is not
 * guaranteed is `Math.sin`, `Math.cos`, `Math.pow` or `Math.hypot`: the spec
 * explicitly allows implementation-defined precision, so two browsers can and
 * do differ in the last bit. Rather than keep a list of which functions are
 * safe, everything here is integers scaled by 1000. A fixed point cannot drift.
 *
 * **No `Math.random`.** The serve direction comes from a seeded generator that
 * is part of the state, so a replay of the same inputs produces the same game.
 *
 * **No `Date.now`.** Time is the tick number. Nothing here asks the clock.
 *
 * Units: the field is 1000 by 600 "units", and positions are those units times
 * `SCALE`. So one unit of visible movement is 1000 of these integers, which
 * leaves plenty of room for sub-pixel velocity without ever needing a decimal.
 */

export const SCALE = 1000;

export const FIELD_W = 1000 * SCALE;
export const FIELD_H = 600 * SCALE;

export const PADDLE_H = 110 * SCALE;
export const PADDLE_W = 14 * SCALE;
export const PADDLE_X = 40 * SCALE;
/** Units per tick. The paddle chases the input target rather than teleporting. */
export const PADDLE_SPEED = 11 * SCALE;

export const BALL_R = 9 * SCALE;
export const BALL_START_VX = 7 * SCALE;
export const BALL_MAX_VY = 13 * SCALE;

/** Ticks the ball waits at the centre after a point. */
export const SERVE_DELAY = 45;

export const WIN_SCORE = 7;

export interface GameState {
  tick: number;
  ballX: number;
  ballY: number;
  ballVX: number;
  ballVY: number;
  /** Paddle centres. Player 0 is on the left. */
  p0Y: number;
  p1Y: number;
  score0: number;
  score1: number;
  /** Counts down after a point. The ball is parked while this is above zero. */
  serve: number;
  /** Seeded generator state. Part of the state so replays reproduce exactly. */
  seed: number;
  /** Rallies since the last point, used to speed the ball up. */
  hits: number;
}

/** One player's intent for one tick: where they want their paddle centre. */
export interface Input {
  targetY: number;
}

export const NEUTRAL_INPUT: Input = { targetY: FIELD_H / 2 };

/**
 * xorshift32. Chosen because it is exactly reproducible in integer arithmetic
 * and small enough to read. It is not a good generator for anything that
 * matters cryptographically, which this does not.
 */
function nextRandom(seed: number): number {
  let x = seed | 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  return x | 0;
}

export function createState(seed = 0x2f6e2b1): GameState {
  return {
    tick: 0,
    ballX: FIELD_W / 2,
    ballY: FIELD_H / 2,
    ballVX: 0,
    ballVY: 0,
    p0Y: FIELD_H / 2,
    p1Y: FIELD_H / 2,
    score0: 0,
    score1: 0,
    serve: SERVE_DELAY,
    seed: seed | 0,
    hits: 0,
  };
}

/** A cheap structural copy. Every field is a number, so this is complete. */
export function cloneState(s: GameState): GameState {
  return { ...s };
}

/**
 * A hash of everything that matters, for comparing two peers.
 *
 * This exists to make divergence loud. Two simulations that disagree are the
 * failure this whole design is trying to prevent, and without a hash the
 * symptom is "the ball looked a bit different on their screen", which nobody
 * can debug. The page shows it live, next to the ball, the way the chess demo
 * shows its position hash.
 *
 * FNV-1a over the fields, kept in 32 bits with `Math.imul` so it behaves the
 * same everywhere.
 */
export function hashState(s: GameState): number {
  let h = 0x811c9dc5;
  const fields = [
    s.tick, s.ballX, s.ballY, s.ballVX, s.ballVY,
    s.p0Y, s.p1Y, s.score0, s.score1, s.serve, s.seed, s.hits,
  ];
  for (const f of fields) {
    h ^= f | 0;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function movePaddle(current: number, targetY: number): number {
  const half = PADDLE_H / 2;
  const target = clamp(targetY, half, FIELD_H - half);
  const delta = target - current;
  if (delta > PADDLE_SPEED) return current + PADDLE_SPEED;
  if (delta < -PADDLE_SPEED) return current - PADDLE_SPEED;
  return target;
}

/**
 * Advance one tick. Pure: same state and inputs in, same state out, always.
 *
 * Nothing in here reads the clock, the network, or a random source that is not
 * part of `state`. That is what makes rollback possible at all: to correct a
 * mispredicted input the caller rewinds to an old state and replays, and replay
 * only works if this function has no memory of its own.
 */
export function step(state: GameState, in0: Input, in1: Input): GameState {
  const s = cloneState(state);
  s.tick += 1;

  s.p0Y = movePaddle(s.p0Y, in0.targetY);
  s.p1Y = movePaddle(s.p1Y, in1.targetY);

  if (s.serve > 0) {
    s.serve -= 1;
    if (s.serve === 0) {
      s.seed = nextRandom(s.seed);
      // Two bits of the seed choose the direction, so a serve is reproducible
      // from the state alone rather than from whoever happened to be serving.
      const towardsP1 = (s.seed & 1) === 0;
      const downwards = (s.seed & 2) === 0;
      s.ballVX = towardsP1 ? BALL_START_VX : -BALL_START_VX;
      s.ballVY = downwards ? 3 * SCALE : -3 * SCALE;
      s.hits = 0;
    }
    return s;
  }

  s.ballX += s.ballVX;
  s.ballY += s.ballVY;

  // Walls. Reflect and clamp in the same step, so a ball that overshoots at
  // high speed cannot end up outside the field and stick there.
  if (s.ballY - BALL_R < 0) {
    s.ballY = BALL_R + (BALL_R - s.ballY);
    s.ballVY = -s.ballVY;
  } else if (s.ballY + BALL_R > FIELD_H) {
    const over = s.ballY + BALL_R - FIELD_H;
    s.ballY = FIELD_H - BALL_R - over;
    s.ballVY = -s.ballVY;
  }

  const hitFace = (paddleY: number): boolean =>
    s.ballY >= paddleY - PADDLE_H / 2 - BALL_R &&
    s.ballY <= paddleY + PADDLE_H / 2 + BALL_R;

  // Left paddle.
  const leftFace = PADDLE_X + PADDLE_W;
  if (s.ballVX < 0 && s.ballX - BALL_R <= leftFace && s.ballX - BALL_R > leftFace - Math.abs(s.ballVX) - BALL_R) {
    if (hitFace(s.p0Y)) {
      s.ballX = leftFace + BALL_R;
      s.ballVX = -s.ballVX;
      s.ballVY = spin(s.ballY, s.p0Y, s.ballVY);
      s.hits += 1;
      s.ballVX = speedUp(s.ballVX, s.hits);
    }
  }

  // Right paddle.
  const rightFace = FIELD_W - PADDLE_X - PADDLE_W;
  if (s.ballVX > 0 && s.ballX + BALL_R >= rightFace && s.ballX + BALL_R < rightFace + Math.abs(s.ballVX) + BALL_R) {
    if (hitFace(s.p1Y)) {
      s.ballX = rightFace - BALL_R;
      s.ballVX = -s.ballVX;
      s.ballVY = spin(s.ballY, s.p1Y, s.ballVY);
      s.hits += 1;
      s.ballVX = speedUp(s.ballVX, s.hits);
    }
  }

  if (s.ballX + BALL_R < 0) {
    s.score1 += 1;
    resetBall(s);
  } else if (s.ballX - BALL_R > FIELD_W) {
    s.score0 += 1;
    resetBall(s);
  }

  return s;
}

/**
 * Where on the paddle it hit decides the angle, which is what makes the game
 * a game rather than a physics demo. Integer division throughout: the offset
 * is scaled to a fraction of `BALL_MAX_VY` using multiply-then-divide, never
 * divide-then-multiply, so nothing is lost to truncation before it is used.
 */
function spin(ballY: number, paddleY: number, currentVY: number): number {
  const offset = ballY - paddleY;
  const vy = Math.trunc((offset * BALL_MAX_VY) / (PADDLE_H / 2));
  const clamped = clamp(vy, -BALL_MAX_VY, BALL_MAX_VY);
  // A dead-centre hit would otherwise send the ball perfectly flat forever,
  // which is a stalemate rather than a rally.
  if (clamped === 0) return currentVY === 0 ? SCALE : currentVY;
  return clamped;
}

function speedUp(vx: number, hits: number): number {
  const boost = Math.trunc((BALL_START_VX * Math.min(hits, 10)) / 14);
  const sign = vx < 0 ? -1 : 1;
  return sign * (Math.abs(BALL_START_VX) + boost);
}

function resetBall(s: GameState): void {
  s.ballX = FIELD_W / 2;
  s.ballY = FIELD_H / 2;
  s.ballVX = 0;
  s.ballVY = 0;
  s.serve = SERVE_DELAY;
}

export function isOver(s: GameState): boolean {
  return s.score0 >= WIN_SCORE || s.score1 >= WIN_SCORE;
}
