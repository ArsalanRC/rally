/**
 * A second conversation on the same channel.
 *
 * A match needs to say a few things that are not input: mainly "play again, and
 * here is the seed". Opening a second data channel for that would mean a second
 * thing to negotiate and a second thing to fail, over a handshake two people did
 * by hand. So it shares the one channel and the two kinds of message are told
 * apart by a prefix.
 *
 * The prefix is chosen so that the separation cannot go wrong in the direction
 * that matters. An input frame is `<tick>|<inputs>`, and `decodeFrame` refuses
 * anything whose head is not an integer, so a control message reaching a session
 * that does not know about control messages is dropped rather than misread as a
 * paddle position. That is not a nicety: a mangled input becomes a paddle in the
 * wrong place, and from there every later tick differs from the other peer's.
 *
 * The seed is the reason any of this exists. Both peers have to start a rematch
 * from the same number, or they serve differently from the first point and the
 * two games are different games. Letting either side pick would race, so only
 * the host picks: a guest asks, the host answers, and both rebuild from the
 * host's message.
 */

import type { Transport } from "./transport.js";

export const CONTROL_PREFIX = "!";

/** Ask the host for a rematch. Only the host may choose the seed. */
export const REMATCH_REQUEST = "!r";

/** The host's answer, carrying the seed both sides will start from. */
export function rematchOffer(seed: number): string {
  return `!s${(seed >>> 0).toString(36)}`;
}

/**
 * Read a rematch offer, or null if that is not what this message is.
 *
 * The shape is checked before the number is parsed, because `parseInt` stops at
 * the first character it cannot use and hands back whatever it managed. So
 * `"!szz zz"` parses as 1295 and looks perfectly valid, and the peer that
 * received the damaged message rebuilds from a seed the sender never chose.
 * Both sides then serve differently and the games diverge from the first point.
 *
 * Seven characters is the ceiling: an unsigned 32-bit seed is at most `1z141z3`
 * in base 36, so anything longer did not come from `rematchOffer`.
 */
const OFFER = /^![s]([0-9a-z]{1,7})$/;

export function readRematchOffer(raw: string): number | null {
  const match = OFFER.exec(raw);
  if (!match) return null;
  return Number.parseInt(match[1] as string, 36) | 0;
}

/**
 * Split a transport in two: control messages to `onControl`, the rest onward.
 *
 * The returned transport is what a `Match` is given, so the session never sees
 * a control message at all.
 */
export function withControl(
  transport: Transport,
  onControl: (raw: string) => void,
): Transport {
  let inner: (raw: string) => void = () => {};
  transport.onMessage((raw) => {
    if (raw.startsWith(CONTROL_PREFIX)) onControl(raw);
    else inner(raw);
  });
  return {
    get open() {
      return transport.open;
    },
    send: (data) => transport.send(data),
    onMessage(handler) {
      inner = handler;
    },
    onStateChange: (handler) => transport.onStateChange(handler),
    close: () => transport.close(),
  };
}
