/**
 * An opponent for practice mode.
 *
 * This is not part of the netcode and it does not need to be. The bot produces
 * an `Input` like a hand does, and everything downstream treats it exactly the
 * same: it is recorded against a tick, it goes on the wire, it gets predicted
 * when it is late. Practice mode runs a real second session driven by this, so
 * a visitor with nobody to play against still sees the real thing rather than a
 * mock of it.
 *
 * It is written pure anyway, for the same reason the simulation is. A stateless
 * opponent can be replayed, and being able to replay a rally you lost is worth
 * more than the two lines of state it would save.
 *
 * Where the difficulty actually comes from: a strong player reads where the
 * ball will end up, a weak one follows where it is now. So `sharp` solves the
 * intercept including wall bounces, and `easy` just chases. The error term on
 * top is what stops any of them being a wall.
 */

import {
  BALL_R,
  FIELD_H,
  FIELD_W,
  type GameState,
  type Input,
  PADDLE_W,
  PADDLE_X,
  SCALE,
} from "./sim.js";

export type Skill = "easy" | "steady" | "sharp";

/** How far off the bot aims, in field units, and whether it reads the bounce. */
const SKILLS: Record<Skill, { error: number; reads: boolean }> = {
  easy: { error: 78, reads: false },
  steady: { error: 40, reads: true },
  sharp: { error: 11, reads: true },
};

/**
 * A wobble that is stable for a stretch of ticks rather than fresh every one.
 *
 * Re-rolling the error each tick averages out to dead centre and reads as a
 * faint jitter on an otherwise perfect paddle. Holding it for sixteen ticks
 * makes the bot commit to being slightly wrong, which is what a person does and
 * what gives a rally somewhere to go.
 */
function wobble(tick: number, seed: number): number {
  let x = ((tick >> 4) ^ seed) | 0;
  x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d);
  x = Math.imul(x ^ (x >>> 12), 0x297a2d39);
  x ^= x >>> 15;
  // Back to a signed fraction of the error budget, in thousandths.
  return ((x >>> 0) % 2001) - 1000;
}

/**
 * Where a ball at `y` travelling at `vy` ends up after `ticks`, walls included.
 *
 * Unfolding rather than stepping: reflecting off two walls is the same as
 * travelling in a straight line through a mirrored world and folding the answer
 * back at the end. One modulo instead of a loop, and it cannot disagree with
 * the simulation by drifting a unit per bounce, because it never bounces.
 *
 * Exported so a test can hold it against the simulation itself. A prediction
 * that quietly disagrees with the thing it is predicting is worse than no
 * prediction, and the only way to know is to run both.
 */
export function projectY(y: number, vy: number, ticks: number): number {
  const lo = BALL_R;
  const hi = FIELD_H - BALL_R;
  const span = hi - lo;
  if (span <= 0) return FIELD_H / 2;
  const raw = y + vy * ticks;
  const period = 2 * span;
  let m = (raw - lo) % period;
  if (m < 0) m += period;
  if (m > span) m = period - m;
  return lo + m;
}

/**
 * Where the ball will cross this side's paddle line.
 *
 * Returns the current ball height when the ball is going the other way, since
 * there is no interception to compute and the caller only wants somewhere
 * sensible to stand.
 */
export function interceptY(state: GameState, side: 0 | 1): number {
  if (state.ballVX === 0) return state.ballY;
  const face =
    side === 0 ? PADDLE_X + PADDLE_W + BALL_R : FIELD_W - PADDLE_X - PADDLE_W - BALL_R;
  const distance = Math.abs(face - state.ballX);
  const ticks = Math.trunc(distance / Math.abs(state.ballVX));
  return projectY(state.ballY, state.ballVY, ticks);
}

export function botInput(state: GameState, side: 0 | 1, skill: Skill): Input {
  const { error, reads } = SKILLS[skill];
  const centre = FIELD_H / 2;
  const drift = wobble(state.tick, state.seed ^ (side + 1));

  // Between points the ball is parked at the centre and there is nothing to
  // read, so the bot recentres. Sitting still would be better play and worse
  // to watch.
  if (state.serve > 0 || state.ballVX === 0) {
    return { targetY: centre + Math.trunc((drift * 60 * SCALE) / 1000) };
  }

  const incoming = side === 0 ? state.ballVX < 0 : state.ballVX > 0;
  if (!incoming) {
    // Drifting back towards the middle while the ball is away is the single
    // biggest thing that separates a bot that looks like it is playing from
    // one that looks like it is following a dot.
    const rest = centre + Math.trunc((drift * 90 * SCALE) / 1000);
    return { targetY: Math.trunc((state.ballY + rest * 3) / 4) };
  }

  const aim = reads ? interceptY(state, side) : state.ballY;
  return { targetY: aim + Math.trunc((drift * error * SCALE) / 1000) };
}
