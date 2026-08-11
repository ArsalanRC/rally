/**
 * The simulation, and the property everything else depends on.
 *
 * Every expected value here is worked out by hand in the test rather than
 * recorded from a run. A test that captures whatever the code produced only
 * proves the code is deterministic, which is true of any bug.
 */

import { describe, expect, it } from "vitest";
import {
  BALL_R,
  FIELD_H,
  FIELD_W,
  PADDLE_H,
  PADDLE_SPEED,
  SCALE,
  SERVE_DELAY,
  cloneState,
  createState,
  hashState,
  step,
  type Input,
} from "../src/engine/sim.js";

const neutral: Input = { targetY: FIELD_H / 2 };

function run(ticks: number, in0: Input = neutral, in1: Input = neutral, seed?: number) {
  let s = createState(seed);
  for (let i = 0; i < ticks; i++) s = step(s, in0, in1);
  return s;
}

describe("determinism", () => {
  it("produces the identical state from the identical inputs", () => {
    const a = run(600);
    const b = run(600);
    expect(hashState(a)).toBe(hashState(b));
    expect(a).toEqual(b);
  });

  it("uses no floating point anywhere in the state", () => {
    // The guard against somebody introducing a Math.sin or a /2 that does not
    // divide evenly. A single non-integer here is a peer that will drift.
    const s = run(900, { targetY: 120 * SCALE }, { targetY: 480 * SCALE });
    for (const [key, value] of Object.entries(s)) {
      expect(Number.isInteger(value), `${key} is ${value}`).toBe(true);
    }
  });

  it("gives different games for different seeds", () => {
    // Otherwise the seed is decoration and every match is the same match.
    const a = run(300, neutral, neutral, 1);
    const b = run(300, neutral, neutral, 999);
    expect(hashState(a)).not.toBe(hashState(b));
  });

  it("is pure: stepping does not mutate the state it was given", () => {
    const before = createState();
    const copy = cloneState(before);
    step(before, neutral, neutral);
    expect(before).toEqual(copy);
  });
});

describe("the serve", () => {
  it("parks the ball in the centre until the delay expires", () => {
    let s = createState();
    for (let i = 0; i < SERVE_DELAY - 1; i++) s = step(s, neutral, neutral);
    expect(s.ballVX).toBe(0);
    expect(s.ballX).toBe(FIELD_W / 2);

    s = step(s, neutral, neutral);
    expect(s.ballVX).not.toBe(0);
  });
});

describe("the ball", () => {
  it("bounces off the top and bottom rather than leaving the field", () => {
    let s = createState();
    for (let i = 0; i < 1200; i++) {
      s = step(s, neutral, neutral);
      expect(s.ballY).toBeGreaterThanOrEqual(0);
      expect(s.ballY).toBeLessThanOrEqual(FIELD_H);
    }
  });

  it("is returned by a paddle that is in the way", () => {
    // Both paddles track the ball perfectly, so nobody can ever score. If the
    // collision test is wrong in either direction this fails: too generous and
    // the ball never gets past, too strict and the score climbs.
    let s = createState();
    for (let i = 0; i < 2000; i++) {
      s = step(s, { targetY: s.ballY }, { targetY: s.ballY });
    }
    expect(s.score0).toBe(0);
    expect(s.score1).toBe(0);
    expect(s.hits).toBeGreaterThan(3);
  });

  it("gets past a paddle that is not", () => {
    // The mirror of the test above. Without it, a collision routine that
    // always returns the ball would pass the previous test perfectly.
    let s = createState();
    for (let i = 0; i < 2000; i++) {
      s = step(s, { targetY: 0 }, { targetY: 0 });
    }
    expect(s.score0 + s.score1).toBeGreaterThan(0);
  });

  it("never tunnels through a paddle at speed", () => {
    // A ball moving further than its own radius in one tick is the classic way
    // a collision check silently stops working, and it only shows up late in a
    // rally when the ball is fastest.
    let s = createState();
    let conceded = 0;
    for (let i = 0; i < 6000; i++) {
      const before = s.score0 + s.score1;
      s = step(s, { targetY: s.ballY }, { targetY: s.ballY });
      if (s.score0 + s.score1 > before) conceded += 1;
    }
    expect(conceded).toBe(0);
  });
});

describe("the paddle", () => {
  it("moves towards the target at a fixed speed, never teleports", () => {
    const s0 = createState();
    const s1 = step(s0, { targetY: FIELD_H }, neutral);
    expect(s1.p0Y - s0.p0Y).toBe(PADDLE_SPEED);
  });

  it("stays inside the field however far the input asks it to go", () => {
    let s = createState();
    for (let i = 0; i < 200; i++) s = step(s, { targetY: -99999 * SCALE }, { targetY: 99999 * SCALE });
    expect(s.p0Y).toBe(PADDLE_H / 2);
    expect(s.p1Y).toBe(FIELD_H - PADDLE_H / 2);
  });
});

describe("the hash", () => {
  it("changes when any field changes", () => {
    const s = run(200);
    const base = hashState(s);
    for (const key of Object.keys(s) as (keyof typeof s)[]) {
      const altered = { ...s, [key]: s[key] + 1 };
      expect(hashState(altered), `${key} did not affect the hash`).not.toBe(base);
    }
  });

  it("stays within 32 bits", () => {
    const h = hashState(run(500));
    expect(Number.isInteger(h)).toBe(true);
    expect(h).toBeGreaterThanOrEqual(0);
    expect(h).toBeLessThanOrEqual(0xffffffff);
  });
});

describe("geometry sanity", () => {
  it("has a ball smaller than the paddle it must be caught by", () => {
    expect(BALL_R * 2).toBeLessThan(PADDLE_H);
  });
});
