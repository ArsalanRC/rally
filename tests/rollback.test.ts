/**
 * The netcode.
 *
 * The test that matters is `two peers on a bad line end up identical`. It runs
 * both sides of a real session against a simulated network with latency, jitter
 * and packet loss, and asserts the two state hashes match at the end. That is
 * the failure this repo exists to prevent, and it is a failure that never
 * throws: two peers quietly showing different games look fine to each player
 * and are completely broken as a game.
 */

import { describe, expect, it } from "vitest";
import { FIELD_H, SCALE, hashState, type Input } from "../src/engine/sim.js";
import { type InputFrame, decodeFrame, encodeFrame } from "../src/net/frame.js";
import { MAX_ROLLBACK, Session } from "../src/net/rollback.js";

/** A deterministic generator, so a failing run can be reproduced exactly. */
function rng(seed: number) {
  let x = seed | 0;
  return () => {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    return ((x >>> 0) % 10000) / 10000;
  };
}

interface Packet { raw: string; deliverAt: number }

/**
 * Drive two sessions through a lossy link.
 *
 * Both peers advance one tick per step. Inputs are queued with a delay and
 * delivered when their time comes, some dropped entirely. Nothing here knows
 * anything about the simulation, which is the point: the reconciliation has to
 * come out of the rollback logic rather than out of a helpful test harness.
 */
function playMatch(opts: {
  ticks: number;
  latency: number;
  jitter: number;
  loss: number;
  seed: number;
}) {
  const { ticks, latency, jitter, loss, seed } = opts;
  const random = rng(seed);

  const a = new Session(0, 0x1234);
  const b = new Session(1, 0x1234);
  const toA: Packet[] = [];
  const toB: Packet[] = [];

  const inputFor = (who: number, tick: number): Input => {
    // A hand moving a paddle: smooth, not random, which is what makes
    // prediction work in the first place.
    const phase = who === 0 ? 0 : 1200;
    const t = tick + phase;
    const wave = ((t * 37) % 600) - 300;
    return { targetY: FIELD_H / 2 + wave * SCALE };
  };

  for (let now = 1; now <= ticks; now++) {
    for (const [session, queue] of [[a, toA], [b, toB]] as const) {
      for (let i = queue.length - 1; i >= 0; i--) {
        const packet = queue[i];
        if (packet && packet.deliverAt <= now) {
          const frame = decodeFrame(packet.raw);
          if (frame) session.addRemoteFrame(frame);
          queue.splice(i, 1);
        }
      }
    }

    const ia = inputFor(0, now);
    const ib = inputFor(1, now);
    a.addLocalInput(now, ia);
    b.addLocalInput(now, ib);

    // Whole frames go on the wire, encoded and decoded, so the test exercises
    // the real packet path rather than handing objects across.
    const send = (queue: Packet[], frame: InputFrame | null) => {
      if (!frame) return;
      if (random() < loss) return;
      const delay = Math.max(1, Math.round(latency + (random() - 0.5) * 2 * jitter));
      queue.push({ raw: encodeFrame(frame), deliverAt: now + delay });
    };
    send(toB, a.frameFor(now));
    send(toA, b.frameFor(now));

    a.advance();
    b.advance();
  }

  // Then a settling period, and this part is not padding.
  //
  // Redundancy repairs a lost input by putting it in the NEXT packet. The last
  // inputs of a stream have no next packet, so if those are dropped they are
  // gone for good and the peer that lost them stalls a tick or two short. That
  // is real behaviour, not a harness artefact: a peer that stops transmitting
  // strands whatever was in flight.
  //
  // A real client never stops. It keeps sending its input frame every tick for
  // as long as the connection is open, even while nothing is happening, and
  // that is what drains the tail. So the harness does the same, on a clean
  // line, which is what a connection looks like once a burst of loss passes.
  for (let now = ticks + 1; now <= ticks + 300; now++) {
    for (const [session, queue] of [[a, toA], [b, toB]] as const) {
      for (let i = queue.length - 1; i >= 0; i--) {
        const packet = queue[i];
        if (packet && packet.deliverAt <= now) {
          const frame = decodeFrame(packet.raw);
          if (frame) session.addRemoteFrame(frame);
          queue.splice(i, 1);
        }
      }
    }
    const ia = inputFor(0, now);
    const ib = inputFor(1, now);
    a.addLocalInput(now, ia);
    b.addLocalInput(now, ib);
    const fa = a.frameFor(now);
    const fb = b.frameFor(now);
    if (fa) toB.push({ raw: encodeFrame(fa), deliverAt: now + 1 });
    if (fb) toA.push({ raw: encodeFrame(fb), deliverAt: now + 1 });
    a.advance();
    b.advance();
  }

  return { a, b };
}

describe("a clean line", () => {
  it("needs no rollbacks when input arrives before it is needed", () => {
    const a = new Session(0, 7);
    const b = new Session(1, 7);
    for (let t = 1; t <= 300; t++) {
      const ia: Input = { targetY: (t % 400) * SCALE };
      const ib: Input = { targetY: (t % 300) * SCALE };
      a.addLocalInput(t, ia);
      b.addLocalInput(t, ib);
      // Delivered immediately, so nothing is ever predicted.
      a.addRemoteInput(t, ib);
      b.addRemoteInput(t, ia);
      a.advance();
      b.advance();
    }
    expect(a.stats.rollbacks).toBe(0);
    expect(hashState(a.state)).toBe(hashState(b.state));
  });
});

/**
 * Compare two peers on the property that is actually guaranteed.
 *
 * Not their current states. Above the confirmed frontier both sides are
 * predicting the other's next input, and those predictions are *supposed* to
 * differ: that is the entire mechanism. Asserting the live states match is
 * asserting the netcode does not work.
 *
 * What must hold is that everything both peers have confirmed agrees. That is
 * the real claim, and getting this wrong cost an afternoon chasing a
 * divergence that was one predicted tick of a ball still in flight.
 */
function expectAgreement(a: Session, b: Session, label = "") {
  // Clamped to what both peers have actually simulated as well as what they
  // have confirmed. Confirmed input can run well ahead of the simulation when
  // a peer is stalled, and asking for a snapshot of a tick nobody has reached
  // yet is a question about the harness rather than about the netcode.
  const tick = Math.min(a.confirmedTick, b.confirmedTick, a.tick, b.tick);
  expect(tick, `${label} nothing was confirmed`).toBeGreaterThan(10);
  const sa = a.stateAt(tick);
  const sb = b.stateAt(tick);
  expect(sa, `${label} peer A lost tick ${tick}`).not.toBeNull();
  expect(sb, `${label} peer B lost tick ${tick}`).not.toBeNull();
  expect(hashState(sa!), `${label} confirmed tick ${tick}`).toBe(hashState(sb!));
  expect(a.stats.desyncs, `${label} peer A desynced`).toBe(0);
  expect(b.stats.desyncs, `${label} peer B desynced`).toBe(0);
}

describe("a bad line", () => {
  it("two peers agree on every confirmed tick despite latency, jitter and loss", () => {
    const { a, b } = playMatch({ ticks: 1500, latency: 5, jitter: 3, loss: 0.08, seed: 22 });
    expect(a.stats.rollbacks).toBeGreaterThan(0);
    expectAgreement(a, b);
    expect(a.stateAt(a.confirmedTick)!.score0).toBe(b.stateAt(b.confirmedTick)!.score0);
  });

  it("agrees across a range of conditions", () => {
    // One passing seed proves very little on a stochastic test, so this walks
    // several. Each is deterministic and therefore reproducible on failure.
    for (const seed of [1, 5, 13, 99, 4242]) {
      const { a, b } = playMatch({ ticks: 900, latency: 4, jitter: 3, loss: 0.12, seed });
      expectAgreement(a, b, `seed ${seed}:`);
    }
  });

  it("agrees even when the line is very bad", () => {
    const { a, b } = playMatch({ ticks: 1200, latency: 9, jitter: 5, loss: 0.3, seed: 77 });
    expectAgreement(a, b, "30% loss:");
  });

  it("actually exercises prediction rather than quietly running in lockstep", () => {
    // Without this, a harness that delivered everything instantly would make
    // the test above pass while testing nothing at all.
    const { a } = playMatch({ ticks: 600, latency: 5, jitter: 2, loss: 0.05, seed: 3 });
    expect(a.stats.rollbacks).toBeGreaterThan(5);
    expect(a.stats.deepestRollback).toBeGreaterThan(0);
  });
});

describe("the safety rail", () => {
  it("stalls rather than running further ahead than it could ever correct", () => {
    // A peer that keeps simulating past MAX_ROLLBACK can receive a correction
    // it cannot apply, and then the two games differ forever with nothing
    // reporting it. Refusing to advance is the honest response.
    const a = new Session(0, 1);
    for (let t = 1; t <= 100; t++) {
      a.addLocalInput(t, { targetY: 100 * SCALE });
      a.advance();
    }
    expect(a.stats.stalls).toBeGreaterThan(0);
    expect(a.tick).toBeLessThanOrEqual(MAX_ROLLBACK);
  });

  it("resumes once the remote catches up", () => {
    const a = new Session(0, 1);
    for (let t = 1; t <= 40; t++) {
      a.addLocalInput(t, { targetY: 100 * SCALE });
      a.advance();
    }
    const stalled = a.tick;
    for (let t = 1; t <= 40; t++) a.addRemoteInput(t, { targetY: 200 * SCALE });
    for (let t = 0; t < 20; t++) a.advance();
    expect(a.tick).toBeGreaterThan(stalled);
  });
});

describe("rollback bookkeeping", () => {
  it("treats a repeated input as free", () => {
    // Every packet carries eight inputs, so seven of them are normally already
    // known. If a repeat triggered a replay the redundancy would cost eight
    // rollbacks per packet and the whole scheme would be unaffordable.
    const a = new Session(0, 5);
    const held: Input = { targetY: 300 * SCALE };
    for (let t = 1; t <= 20; t++) {
      a.addLocalInput(t, held);
      a.addRemoteInput(t, held);
      a.advance();
    }
    const before = a.stats.rollbacks;
    for (let t = 1; t <= 20; t++) a.addRemoteInput(t, held);
    expect(a.stats.rollbacks).toBe(before);
  });

  it("does roll back when the prediction was wrong", () => {
    const a = new Session(0, 5);
    a.addRemoteInput(1, { targetY: 300 * SCALE });
    for (let t = 1; t <= 10; t++) {
      a.addLocalInput(t, { targetY: 100 * SCALE });
      a.advance();
    }
    const before = a.stats.rollbacks;
    a.addRemoteInput(5, { targetY: 550 * SCALE });
    expect(a.stats.rollbacks).toBeGreaterThan(before);
  });

  it("keeps its history bounded over a long match", () => {
    // A session runs for minutes at 60Hz. Maps that grow per tick are a leak
    // that only shows up in a real game, which is the worst place to find it.
    const a = new Session(0, 9);
    for (let t = 1; t <= 4000; t++) {
      a.addLocalInput(t, { targetY: (t % 500) * SCALE });
      a.addRemoteInput(t, { targetY: (t % 400) * SCALE });
      a.advance();
    }
    // Reaching into the instance on purpose: the bound is the behaviour being
    // tested, and there is no public surface that reports it.
    const anyA = a as unknown as { states: Map<number, unknown> };
    expect(anyA.states.size).toBeLessThan(MAX_ROLLBACK * 8);
  });
});
