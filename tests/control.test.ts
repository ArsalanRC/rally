/**
 * The control channel.
 *
 * Small surface, and the test that earns its place is the last one: a control
 * message must never reach the simulation. Both kinds of message travel the same
 * data channel, so the day the prefixes overlap is the day "play again" becomes
 * a paddle position, and from that tick on the two peers are playing different
 * games with nothing reporting it.
 */

import { describe, expect, it } from "vitest";
import { SCALE } from "../src/engine/sim.js";
import {
  REMATCH_REQUEST,
  readRematchOffer,
  rematchOffer,
  withControl,
} from "../src/net/control.js";
import { LoopbackLink } from "../src/net/loopback.js";
import { Match } from "../src/net/match.js";
import { Session } from "../src/net/rollback.js";
import { decodeFrame } from "../src/net/frame.js";

describe("the rematch handshake", () => {
  it("carries a seed there and back, in both signs", () => {
    // Seeds are int32 and half of them are negative. A rematch that lost the
    // sign would start the two peers on different serves, which is the exact
    // failure the seed exchange exists to prevent.
    for (const seed of [0, 1, -1, 0x7fffffff, -0x80000000, 918273645]) {
      expect(readRematchOffer(rematchOffer(seed)), `seed ${seed}`).toBe(seed | 0);
    }
  });

  it("does not read a request as an offer", () => {
    expect(readRematchOffer(REMATCH_REQUEST)).toBeNull();
  });

  it("refuses an offer with nothing usable in it", () => {
    expect(readRematchOffer("!s")).toBeNull();
    expect(readRematchOffer("!szz zz")).toBeNull();
  });
});

describe("sharing one channel", () => {
  it("sends control messages one way and everything else the other", () => {
    const link = new LoopbackLink({ latency: 1, jitter: 0, loss: 0 });
    const control: string[] = [];
    const wrapped = withControl(link.a, (raw) => void control.push(raw));
    const frames: string[] = [];
    wrapped.onMessage((raw) => void frames.push(raw));

    link.b.send(rematchOffer(77));
    link.b.send("12|300000");
    link.pump();

    expect(control).toEqual([rematchOffer(77)]);
    expect(frames).toEqual(["12|300000"]);
  });

  it("keeps control messages out of the simulation entirely", () => {
    const link = new LoopbackLink({ latency: 1, jitter: 0, loss: 0 });
    const session = new Session(0, 5);
    const seen: string[] = [];
    const match = new Match(session, withControl(link.a, (raw) => void seen.push(raw)));

    match.step({ targetY: 200 * SCALE });
    link.b.send(REMATCH_REQUEST);
    link.b.send(rematchOffer(1234));
    link.pump();

    expect(seen).toHaveLength(2);
    // Nothing was confirmed, so nothing was mistaken for an input.
    expect(session.confirmedTick).toBe(0);
    expect(session.stats.rollbacks).toBe(0);
  });

  it("is refused by the frame decoder as well, belt and braces", () => {
    // The wrapper is the first line of defence. This is the second: an older
    // build with no control channel at all drops these rather than reading
    // "!s3f" as a tick number.
    expect(decodeFrame(REMATCH_REQUEST)).toBeNull();
    expect(decodeFrame(rematchOffer(99))).toBeNull();
  });
});
