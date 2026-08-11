/**
 * The client loop, over a link that misbehaves.
 *
 * `rollback.test.ts` proves the reconciliation with a harness of its own. This
 * file proves the layer above it: a `Match` wired to a `Transport`, sending and
 * receiving real encoded packets, holds the same property. That distinction is
 * worth the second harness, because the way this breaks in production is never
 * the algorithm. It is a packet built for the wrong tick, or a decode failure
 * swallowed in the wrong place.
 */

import { describe, expect, it } from "vitest";
import { FIELD_H, SCALE, hashState, type Input } from "../src/engine/sim.js";
import { LoopbackLink } from "../src/net/loopback.js";
import { Match } from "../src/net/match.js";
import { MAX_ROLLBACK, Session } from "../src/net/rollback.js";
import type { Transport } from "../src/net/transport.js";

function rng(seed: number) {
  let x = seed | 0;
  return () => {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    return ((x >>> 0) % 10000) / 10000;
  };
}

/** A hand on a paddle: smooth, which is why predicting it works at all. */
function inputFor(who: number, tick: number): Input {
  const t = tick + (who === 0 ? 0 : 1200);
  return { targetY: FIELD_H / 2 + (((t * 37) % 600) - 300) * SCALE };
}

/** A link that goes nowhere, for testing one side on its own. */
const silent: Transport = {
  open: true,
  send() {},
  onMessage() {},
  onStateChange() {},
  close() {},
};

/**
 * Compare the two peers on the only property that is actually promised.
 *
 * Not their live states. Above the confirmed frontier both sides are guessing
 * the other's next input and those guesses are meant to differ, so asserting
 * the live states match would be asserting the netcode is switched off.
 */
function expectAgreement(a: Session, b: Session, label = "") {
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

function playOver(conditions: { latency: number; jitter: number; loss: number }, ticks: number, seed: number) {
  const link = new LoopbackLink(conditions, rng(seed));
  const sessionA = new Session(0, 0x51ee7);
  const sessionB = new Session(1, 0x51ee7);
  const a = new Match(sessionA, link.a);
  const b = new Match(sessionB, link.b);

  for (let t = 1; t <= ticks; t++) {
    link.pump();
    a.step(inputFor(0, t));
    b.step(inputFor(1, t));
  }
  // A real client never stops transmitting, so the tail of the stream drains
  // on a clean line rather than being stranded in flight. Without this the
  // last few inputs are lost with nothing behind them to repair the gap.
  link.conditions = { latency: 1, jitter: 0, loss: 0 };
  for (let t = ticks + 1; t <= ticks + 200; t++) {
    link.pump();
    a.step(inputFor(0, t));
    b.step(inputFor(1, t));
  }
  return { a: sessionA, b: sessionB };
}

describe("two peers over a simulated link", () => {
  it("agree on every tick they have both confirmed", () => {
    const { a, b } = playOver({ latency: 5, jitter: 3, loss: 0.12 }, 900, 22);
    expect(a.stats.rollbacks).toBeGreaterThan(0);
    expectAgreement(a, b);
  });

  it("agree across a spread of seeds, not just a lucky one", () => {
    for (const seed of [3, 17, 128, 9001]) {
      const { a, b } = playOver({ latency: 4, jitter: 3, loss: 0.15 }, 700, seed);
      expectAgreement(a, b, `seed ${seed}:`);
    }
  });

  it("agree on a link bad enough that a third of the packets never arrive", () => {
    const { a, b } = playOver({ latency: 8, jitter: 4, loss: 0.33 }, 900, 77);
    expectAgreement(a, b, "33% loss:");
  });

  it("are genuinely predicting, not quietly running in lockstep", () => {
    // Without this the tests above would still pass on a harness that
    // delivered everything instantly, and would be testing nothing.
    const { a } = playOver({ latency: 6, jitter: 2, loss: 0.05 }, 600, 5);
    expect(a.stats.rollbacks).toBeGreaterThan(20);
    expect(a.stats.predictedTicks).toBeGreaterThan(0);
  });
});

describe("a match on the wire", () => {
  it("puts a tick's own input in the packet it sends for that tick", () => {
    const sent: string[] = [];
    const recorder: Transport = { ...silent, send: (d) => void sent.push(d) };
    const match = new Match(new Session(0, 1), recorder);
    match.step({ targetY: 271 * SCALE });
    expect(sent).toHaveLength(1);
    // Positional wire format: the tick the packet starts at, then the inputs.
    expect(sent[0]).toBe(`1|${271 * SCALE}`);
  });

  it("ignores a packet it cannot decode instead of trusting it", () => {
    // On an unreliable channel a mangled arrival is ordinary weather. A NaN
    // let through here would land in a paddle position and then in every tick
    // after it, and the two peers would drift apart with nothing reporting it.
    const link = new LoopbackLink({ latency: 1, jitter: 0, loss: 0 });
    const session = new Session(0, 1);
    const match = new Match(session, link.a);
    match.step(inputFor(0, 1));
    link.b.send("this is not a frame");
    link.b.send("7|not-a-number");
    expect(() => link.pump()).not.toThrow();
    expect(session.confirmedTick).toBe(0);
  });

  it("stops delivering once an end is closed", () => {
    const link = new LoopbackLink({ latency: 1, jitter: 0, loss: 0 });
    const session = new Session(0, 1);
    new Match(session, link.a);
    link.a.close();
    link.b.send("1|300000");
    link.pump();
    expect(session.confirmedTick).toBe(0);
  });
});

describe("the wall clock", () => {
  it("keeps recording input for the right tick while the session is stalled", () => {
    // The bug this catches is keying local input off `session.tick` instead of
    // a counter of its own. A stalled session stops advancing, so every input
    // recorded during the stall would land on the same tick, and the moment it
    // caught up it would replay the player's last twitch over thirty frames.
    const stalled = new Session(0, 42);
    const match = new Match(stalled, silent);
    for (let t = 1; t <= 40; t++) match.step(inputFor(0, t));
    expect(stalled.tick).toBe(MAX_ROLLBACK);

    for (let t = 1; t <= 40; t++) stalled.addRemoteInput(t, inputFor(1, t));
    for (let t = 41; t <= 90; t++) match.step(inputFor(0, t));

    const reference = new Session(0, 42);
    for (let t = 1; t <= 40; t++) {
      reference.addLocalInput(t, inputFor(0, t));
      reference.addRemoteInput(t, inputFor(1, t));
      reference.advance();
    }

    expect(stalled.tick).toBeGreaterThan(40);
    expect(hashState(stalled.stateAt(40)!)).toBe(hashState(reference.stateAt(40)!));
  });
});
