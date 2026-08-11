/**
 * The practice opponent.
 *
 * The test worth having here is not "does it hit the ball". It is that the
 * bot's idea of where the ball will be agrees with where the simulation
 * actually puts it. A prediction that disagrees with the thing it predicts is
 * the same class of defect as a peer that disagrees with its opponent, and it
 * hides just as well: the bot simply plays a bit badly and nobody can say why.
 */

import { describe, expect, it } from "vitest";
import { botInput, interceptY, projectY } from "../src/engine/bot.js";
import {
  BALL_R,
  FIELD_H,
  FIELD_W,
  PADDLE_W,
  PADDLE_X,
  SCALE,
  type GameState,
  createState,
  isOver,
  step,
} from "../src/engine/sim.js";

/** A ball in flight, with the serve countdown already spent. */
function inFlight(over: Partial<GameState> = {}): GameState {
  return {
    ...createState(0x2f6e2b1),
    serve: 0,
    ballX: 100 * SCALE,
    ballY: 120 * SCALE,
    ballVX: 7 * SCALE,
    ballVY: 5 * SCALE,
    ...over,
  };
}

describe("reading the bounce", () => {
  it("lands where the simulation lands, wall included", () => {
    const start = inFlight();
    const face = FIELD_W - PADDLE_X - PADDLE_W - BALL_R;
    const ticks = Math.trunc((face - start.ballX) / start.ballVX) - 1;

    let s = start;
    for (let i = 0; i < ticks; i++) s = step(s, { targetY: 0 }, { targetY: 0 });

    // Stopping a tick short of the paddle line, so nothing here is a
    // collision. The claim under test is only about the walls.
    expect(s.ballX).toBeLessThan(face);
    expect(projectY(start.ballY, start.ballVY, ticks)).toBe(s.ballY);
  });

  it("bounces more than once over a long crossing", () => {
    // Otherwise the test above could pass on a ball that never met a wall,
    // which is the case the unfolding is there for.
    const start = inFlight({ ballY: 300 * SCALE, ballVY: 13 * SCALE, ballVX: 2 * SCALE });
    const face = FIELD_W - PADDLE_X - PADDLE_W - BALL_R;
    const ticks = Math.trunc((face - start.ballX) / start.ballVX) - 1;

    let s = start;
    let bounces = 0;
    for (let i = 0; i < ticks; i++) {
      const before = s.ballVY;
      s = step(s, { targetY: 0 }, { targetY: 0 });
      if (s.ballVY !== before) bounces += 1;
    }
    expect(bounces).toBeGreaterThan(1);
    expect(projectY(start.ballY, start.ballVY, ticks)).toBe(s.ballY);
  });

  it("keeps the answer inside the field however hard the ball is hit", () => {
    for (const vy of [-13 * SCALE, -1, 0, 1, 13 * SCALE]) {
      for (const ticks of [0, 1, 37, 400, 5000]) {
        const y = projectY(250 * SCALE, vy, ticks);
        expect(y, `vy ${vy} over ${ticks}`).toBeGreaterThanOrEqual(BALL_R);
        expect(y, `vy ${vy} over ${ticks}`).toBeLessThanOrEqual(FIELD_H - BALL_R);
      }
    }
  });

  it("gives back the current height when the ball is not moving", () => {
    const parked = inFlight({ ballVX: 0, ballY: 404 * SCALE });
    expect(interceptY(parked, 1)).toBe(404 * SCALE);
  });
});

describe("the bot as an input source", () => {
  it("is pure, which is what lets a lost rally be replayed", () => {
    const s = inFlight();
    expect(botInput(s, 1, "sharp")).toEqual(botInput(s, 1, "sharp"));
    expect(botInput(s, 0, "easy")).toEqual(botInput(s, 0, "easy"));
  });

  it("plays the intercept when the ball is coming at it", () => {
    const s = inFlight();
    const aim = botInput(s, 1, "sharp").targetY;
    expect(Math.abs(aim - interceptY(s, 1))).toBeLessThan(12 * SCALE);
  });

  it("comes back towards the middle when the ball is going away", () => {
    // A bot that mirrors the ball for the whole rally reads as a machine. This
    // is the single behaviour that makes it look like it is playing.
    const away = inFlight({ ballVX: -7 * SCALE, ballY: 30 * SCALE });
    const aim = botInput(away, 1, "sharp").targetY;
    expect(aim).toBeGreaterThan(away.ballY);
    expect(aim).toBeLessThan(FIELD_H / 2);
  });

  it("holds an error for a stretch rather than jittering every tick", () => {
    // Re-rolling the error each tick averages out to dead centre, so the bot
    // ends up perfect with a faint shimmer. Committing to being slightly wrong
    // is what gives a rally somewhere to go.
    const base = inFlight();
    const a = botInput({ ...base, tick: 100 }, 1, "steady").targetY;
    const b = botInput({ ...base, tick: 101 }, 1, "steady").targetY;
    const c = botInput({ ...base, tick: 130 }, 1, "steady").targetY;
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});

describe("the difficulty ladder", () => {
  it("means something: sharp beats easy over a full game", () => {
    // Deterministic from end to end, so this either passes or it is a real
    // regression. There is no seed to reroll.
    let s = createState(0x33);
    let guard = 0;
    while (!isOver(s) && guard++ < 100_000) {
      s = step(s, botInput(s, 0, "sharp"), botInput(s, 1, "easy"));
    }
    expect(isOver(s), "the game never ended").toBe(true);
    expect(s.score0).toBeGreaterThan(s.score1);
  });

  it("is a ladder, not two rungs: steady beats easy too", () => {
    let s = createState(0x91);
    let guard = 0;
    while (!isOver(s) && guard++ < 100_000) {
      s = step(s, botInput(s, 0, "steady"), botInput(s, 1, "easy"));
    }
    expect(isOver(s), "the game never ended").toBe(true);
    expect(s.score0).toBeGreaterThan(s.score1);
  });
});
