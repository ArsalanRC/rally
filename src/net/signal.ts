/**
 * The handshake, done by copy and paste.
 *
 * WebRTC needs the two peers to swap one description each before a data channel
 * can open. Every tutorial does that swap over a WebSocket server, and that
 * server is then the thing you have to host, pay for and keep alive. This repo
 * does not have one, so the two descriptions are swapped by the players
 * themselves: the host copies a code into a chat window, the guest pastes it
 * back, and the connection comes up with nothing in the middle.
 *
 * A description is an SDP blob, which is a page or so of plain text. That is a
 * lot to paste but it is a paste, not a retype, so the length costs nothing.
 * What does cost something is *shape*, and this format is chosen around three
 * failure modes seen in real use.
 *
 * **It is one line.** An SDP is many lines, and a mail client or a chat window
 * will happily re-wrap them, insert a quote marker, or eat a blank one. So the
 * newlines are escaped out and the code travels as a single unbroken line.
 * Anything that arrives looking like a line break is therefore damage from the
 * transport, never content, and the decoder simply removes it.
 *
 * **It is escaped, not compressed and not base64.** Base64 would grow the code
 * by a third for no benefit, and a compressor is one more thing that can be
 * subtly wrong on one browser's SDP. Two escape rules cover it: a literal tilde
 * doubles, a line break becomes `~n`. Both directions are exact.
 *
 * **It is legible.** You can read a rally code and see it is an SDP. That is
 * deliberate. People are being asked to paste a wall of text into a chat with a
 * friend, and an opaque blob invites the reasonable question of what is in it.
 *
 * The seed rides along in the header. Both peers must start their simulation
 * from the same number or nothing else in this repo works, and the host is the
 * one who picks it.
 */

import { decodeCompact } from "./compact.js";

/** Which half of the swap a code carries. */
export type SignalRole = "offer" | "answer";

export interface Signal {
  role: SignalRole;
  /** The simulation seed. Chosen by the host, echoed back by the guest. */
  seed: number;
  sdp: string;
}

const MAGIC = "rally1";
const ROLE_CODE: Record<SignalRole, string> = { offer: "o", answer: "a" };

/**
 * Escape the SDP onto one line.
 *
 * Carriage returns are dropped and reinstated on the way out. SDP is specified
 * as CRLF-terminated, every browser emits it that way, and rebuilding it that
 * way means the decoded text is byte-identical to what was encoded.
 */
function pack(sdp: string): string {
  let out = "";
  for (const ch of sdp) {
    if (ch === "~") out += "~~";
    else if (ch === "\n") out += "~n";
    else if (ch === "\r") continue;
    else out += ch;
  }
  return out;
}

/** The exact inverse. An unknown escape is damage, so the whole code is refused. */
function unpack(body: string): string | null {
  let out = "";
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch !== "~") {
      out += ch;
      continue;
    }
    const next = body[i + 1];
    if (next === "~") out += "~";
    else if (next === "n") out += "\r\n";
    else return null;
    i += 1;
  }
  return out;
}

export function encodeSignal(signal: Signal): string {
  const seed = (signal.seed >>> 0).toString(36);
  return `${MAGIC}.${ROLE_CODE[signal.role]}.${seed}.${pack(signal.sdp)}`;
}

/**
 * Read a pasted code, or return null.
 *
 * Null covers every way this goes wrong in practice: the wrong text entirely,
 * half a code because the selection missed the end, an answer pasted where an
 * offer was expected. The caller shows a message rather than throwing, because
 * a mis-paste is a normal thing for a person to do and not an exception.
 */
/**
 * Pull the code out of whatever was pasted.
 *
 * A code travels as a link, and a link arrives inside a chat message with words
 * either side of it, or quoted, or with a full stop stuck to the end. Being
 * strict here means telling somebody their code is invalid when it is plainly
 * sitting there in the box, so the fragment is fished out when one is present
 * and the text is used as-is when it is not.
 */
export function readCode(raw: string): string {
  const link = /[#&][ja]=([A-Za-z0-9._~+/=-]+)/.exec(raw);
  return (link?.[1] ?? raw).trim();
}

export function decodeSignal(raw: string): Signal | null {
  raw = readCode(raw);
  // The short codec came later and most codes are short now, so it is tried
  // first. Both formats stay readable forever: a code someone saved yesterday
  // should not stop working because the encoder improved.
  const compact = decodeCompact(raw);
  if (compact) return compact;

  // Every line break in a received code is damage. The encoder never emits one,
  // so anything here came from something in between re-wrapping the text.
  const text = raw.replace(/[\r\n]/g, "").trim();

  const parts: string[] = [];
  let rest = text;
  for (let i = 0; i < 3; i++) {
    const at = rest.indexOf(".");
    if (at < 0) return null;
    parts.push(rest.slice(0, at));
    rest = rest.slice(at + 1);
  }
  const [magic, roleCode, seedCode] = parts;
  if (magic !== MAGIC) return null;

  const role: SignalRole | null =
    roleCode === "o" ? "offer" : roleCode === "a" ? "answer" : null;
  if (!role) return null;

  const seed = Number.parseInt(seedCode ?? "", 36);
  if (!Number.isInteger(seed)) return null;

  const sdp = unpack(rest);
  // An SDP always starts with the version line. Checking it here turns "the
  // paste was truncated" into a clear refusal instead of a connection that
  // fails a second later for no visible reason.
  if (!sdp || !sdp.startsWith("v=0")) return null;

  return { role, seed: seed | 0, sdp };
}

/**
 * A seed for a new session.
 *
 * `crypto` where it exists, which is everywhere this runs. The value only needs
 * to differ between sessions so two people do not replay the same serve order;
 * nothing here is a security boundary.
 */
let fallbackCounter = 0;

export function newSeed(): number {
  const c = globalThis.crypto;
  if (c && typeof c.getRandomValues === "function") {
    const buf = new Uint32Array(1);
    c.getRandomValues(buf);
    return (buf[0] ?? 1) | 0;
  }
  // The counter matters: two sessions opened in the same millisecond would
  // otherwise get the same seed, and the clock is the only other thing here.
  fallbackCounter += 1;
  return Math.imul(Date.now() ^ fallbackCounter, 2654435761) | 0;
}
