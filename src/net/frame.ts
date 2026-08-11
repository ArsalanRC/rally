/**
 * What actually goes on the wire.
 *
 * The mistake worth documenting, because the tests caught it and it is not
 * obvious: **prediction handles latency, and it does nothing at all about
 * loss.** Those are two different problems.
 *
 * Prediction covers the gap while an input is in flight. When it lands, the
 * simulation corrects. But if the packet never lands, there is nothing to
 * correct to. The local peer keeps its guess forever while the remote peer has
 * the truth, and the two games silently drift apart. No error, no throw, both
 * screens look fine. That is the worst failure this design has.
 *
 * The fix is redundancy, not retransmission. The data channel runs unreliable
 * and unordered on purpose, because a retransmitted input arriving 200ms late
 * is worthless in a game running at 60Hz: the moment has passed. Instead every
 * packet carries the last `REDUNDANCY` inputs as well as the current one, so a
 * dropped packet is repaired by the next one that gets through. Inputs are a
 * handful of bytes, so sending eight of them costs nothing next to the header.
 *
 * With eight, surviving a burst needs eight consecutive drops, which on a data
 * channel is a connection that has already failed for other reasons.
 */

import type { Input } from "../engine/sim.js";

/** How many past inputs ride along with each packet. */
export const REDUNDANCY = 8;

export interface InputFrame {
  /** The tick of the first input in the array. */
  from: number;
  inputs: Input[];
}

/**
 * Build the packet for `tick`, carrying the recent history alongside it.
 *
 * Gaps in the local history are impossible in practice, because a peer always
 * knows its own input, but the loop stops at the first missing tick rather
 * than assuming that. A frame with a hole in it would be applied as if the
 * ticks were contiguous, which would put inputs on the wrong ticks and corrupt
 * the remote simulation in a way that looks exactly like a physics bug.
 */
export function buildFrame(
  history: Map<number, Input>,
  tick: number,
  window: number = REDUNDANCY,
): InputFrame | null {
  const inputs: Input[] = [];
  let from = tick;
  for (let t = tick; t > tick - window && t >= 1; t--) {
    const input = history.get(t);
    if (!input) break;
    inputs.unshift(input);
    from = t;
  }
  return inputs.length ? { from, inputs } : null;
}

/** The wire format. Deliberately small and positional rather than named. */
export function encodeFrame(frame: InputFrame): string {
  return `${frame.from}|${frame.inputs.map((i) => i.targetY).join(",")}`;
}

export function decodeFrame(raw: string): InputFrame | null {
  const [head, tail] = raw.split("|");
  const from = Number(head);
  if (!Number.isInteger(from) || !tail) return null;
  const inputs: Input[] = [];
  for (const part of tail.split(",")) {
    const targetY = Number(part);
    // A malformed packet is dropped rather than trusted. A NaN would propagate
    // straight into the paddle position and from there into every later tick.
    if (!Number.isInteger(targetY)) return null;
    inputs.push({ targetY });
  }
  return { from, inputs };
}
