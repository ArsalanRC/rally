/**
 * The short handshake code.
 *
 * The verbose code in `signal.ts` is the SDP with its line breaks escaped, about
 * 730 characters. It works, it is legible, and it is genuinely unpleasant to move
 * between two devices. Somebody testing this on a laptop and a phone has to get
 * 730 characters from one to the other twice, and every messenger and notes app
 * has its own way of mangling a blob that size.
 *
 * Almost none of those 730 characters carry information. A data-channel offer is
 * the same boilerplate every time; what actually differs between two sessions is
 * five things:
 *
 *   the ICE username fragment and password   about 28 characters
 *   the DTLS certificate fingerprint         32 bytes, and not compressible
 *   which way round the DTLS handshake goes  two bits
 *   the addresses this peer can be reached on
 *
 * So this extracts those, packs them into bytes, and rebuilds a canonical SDP on
 * the other side. Around 120 characters, six times smaller.
 *
 * **That is the floor, and it is worth saying why.** The fingerprint is a
 * SHA-256 of a certificate the browser generated; neither peer chooses it and it
 * does not compress. The ICE credentials are also the browser's. Add one address
 * and a port and the payload cannot go below about ninety bytes. A four-character
 * room code is only possible if something stores the blob and hands out the key,
 * and that something is a server. This repo does not have one, so the code stays
 * long enough that it should travel as a link rather than as text.
 *
 * **The rebuilt SDP is not byte-identical to the original, and does not need to
 * be.** It has to parse and carry the same credentials, fingerprint and
 * candidates. That is a weaker claim than the verbose codec makes and it is the
 * reason `transport.ts` checks its own output before showing it: it decodes the
 * code it just produced and hands the result to a throwaway `RTCPeerConnection`.
 * If that browser will not parse it, the verbose form goes out instead. The
 * browser whose SDP was rewritten is the one that gets to veto the rewrite.
 */

import type { SignalRole } from "./signal.js";

export interface CompactSignal {
  role: SignalRole;
  seed: number;
  sdp: string;
}

/** Candidate types, in the order their priorities are assigned below. */
const TYPES = ["host", "srflx", "relay"] as const;
/** Fixed per type. Priority only decides the order checks are tried. */
const PRIORITY = [2113937151, 1677729535, 41885439];

interface Candidate {
  type: number;
  /** 0 udp, 1 tcp. */
  proto: number;
  /** An IPv4 string, an IPv6 string, or a `<uuid>.local` mDNS name. */
  address: string;
  port: number;
}

interface Parts {
  ufrag: string;
  pwd: string;
  /** 32 raw bytes. */
  fingerprint: Uint8Array;
  setup: number;
  candidates: Candidate[];
}

const SETUPS = ["actpass", "active", "passive"] as const;

/** IPv4 dotted quad to four bytes, or null if it is not one. */
function ipv4(address: string): Uint8Array | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const bytes = new Uint8Array(4);
  for (let i = 0; i < 4; i++) {
    const n = Number(parts[i]);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    bytes[i] = n;
  }
  return bytes;
}

/**
 * Chrome hides the local address behind an mDNS name, so a host candidate is
 * usually `<uuid>.local`. That is 36 characters of hex and dashes and packs
 * into the 16 bytes it actually is.
 */
function mdns(address: string): Uint8Array | null {
  const match = /^([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})\.local$/.exec(
    address,
  );
  if (!match) return null;
  return hexToBytes(match.slice(1).join(""));
}

/**
 * An IPv6 literal to sixteen bytes, or null.
 *
 * Worth the twenty lines: a v6 candidate written out is thirty-seven characters
 * and it was the single largest thing in the code. Home connections in Germany
 * hand out v6 by default, so this is the common case rather than an edge one.
 */
function ipv6(address: string): Uint8Array | null {
  if (!address.includes(":")) return null;
  const halves = address.split("::");
  if (halves.length > 2) return null;
  const read = (part: string): number[] | null => {
    if (!part) return [];
    const groups: number[] = [];
    for (const g of part.split(":")) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
      groups.push(Number.parseInt(g, 16));
    }
    return groups;
  };
  const head = read(halves[0] ?? "");
  const tail = halves.length === 2 ? read(halves[1] ?? "") : [];
  if (!head || !tail) return null;
  const fill = 8 - head.length - tail.length;
  if (halves.length === 1 ? fill !== 0 : fill < 1) return null;
  const groups = [...head, ...new Array(halves.length === 2 ? fill : 0).fill(0), ...tail];
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    bytes[i * 2] = ((groups[i] as number) >> 8) & 0xff;
    bytes[i * 2 + 1] = (groups[i] as number) & 0xff;
  }
  return bytes;
}

/** Back to the shortest legal form, since that is what a browser writes. */
function ipv6From(bytes: Uint8Array): string {
  const groups: string[] = [];
  for (let i = 0; i < 8; i++) {
    groups.push((((bytes[i * 2] as number) << 8) | (bytes[i * 2 + 1] as number)).toString(16));
  }
  // Collapse the longest run of zero groups, which is what `::` means.
  let bestAt = -1;
  let bestLen = 0;
  for (let i = 0; i < 8; i++) {
    if (groups[i] !== "0") continue;
    let j = i;
    while (j < 8 && groups[j] === "0") j++;
    if (j - i > bestLen) {
      bestLen = j - i;
      bestAt = i;
    }
    i = j;
  }
  if (bestLen < 2) return groups.join(":");
  return `${groups.slice(0, bestAt).join(":")}::${groups.slice(bestAt + bestLen).join(":")}`;
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

function uuidFromBytes(bytes: Uint8Array): string {
  const hex = bytesToHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}.local`;
}

/**
 * Pull the five things that vary out of an SDP.
 *
 * Returns null the moment anything expected is missing, which sends the caller
 * back to the verbose codec. Guessing at a half-read SDP would produce a code
 * that looks fine and fails at connect time on somebody else's machine.
 */
export function readParts(sdp: string): Parts | null {
  const line = (re: RegExp) => re.exec(sdp)?.[1] ?? null;

  const ufrag = line(/^a=ice-ufrag:(\S+)/m);
  const pwd = line(/^a=ice-pwd:(\S+)/m);
  const fingerprintHex = line(/^a=fingerprint:sha-256 ([0-9A-Fa-f:]+)/m);
  const setupName = line(/^a=setup:(\S+)/m);
  if (!ufrag || !pwd || !fingerprintHex || !setupName) return null;
  // Only SHA-256 is packed. Every current browser uses it, and a different hash
  // would be a different length, so it goes down the verbose path instead.
  const fingerprint = hexToBytes(fingerprintHex.replace(/:/g, "").toLowerCase());
  if (fingerprint.length !== 32) return null;
  const setup = SETUPS.indexOf(setupName as (typeof SETUPS)[number]);
  if (setup < 0) return null;
  if (ufrag.length > 255 || pwd.length > 255) return null;

  const candidates: Candidate[] = [];
  const re = /^a=candidate:\S+ \d+ (udp|tcp|UDP|TCP) \d+ (\S+) (\d+) typ (host|srflx|relay|prflx)/gm;
  for (let m = re.exec(sdp); m; m = re.exec(sdp)) {
    // prflx is never in an SDP that was worth sending, and relay needs a TURN
    // server this repo does not have. Both are dropped rather than encoded.
    const type = TYPES.indexOf(m[4] as (typeof TYPES)[number]);
    if (type < 0) continue;
    const port = Number(m[3]);
    if (!Number.isInteger(port) || port < 0 || port > 65535) continue;
    candidates.push({
      type,
      proto: (m[1] ?? "udp").toLowerCase() === "tcp" ? 1 : 0,
      address: m[2] ?? "",
      port,
    });
    if (candidates.length >= 8) break;
  }
  if (!candidates.length) return null;

  return { ufrag, pwd, fingerprint, setup, candidates };
}

/** Rebuild an SDP a browser will accept from the parts. */
export function buildSdp(parts: Parts): string {
  const lines = [
    "v=0",
    "o=- 1 2 IN IP4 127.0.0.1",
    "s=-",
    "t=0 0",
    "a=group:BUNDLE 0",
    "a=extmap-allow-mixed",
    "a=msid-semantic: WMS",
    "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
    "c=IN IP4 0.0.0.0",
  ];
  for (const [i, c] of parts.candidates.entries()) {
    const proto = c.proto === 1 ? "tcp" : "udp";
    const type = TYPES[c.type] ?? "host";
    const extra = type === "host" ? "" : " raddr 0.0.0.0 rport 0";
    lines.push(
      `a=candidate:${i + 1} 1 ${proto} ${PRIORITY[c.type] ?? 1} ${c.address} ${c.port} typ ${type}${extra} generation 0`,
    );
  }
  lines.push(
    `a=ice-ufrag:${parts.ufrag}`,
    `a=ice-pwd:${parts.pwd}`,
    "a=ice-options:trickle",
    `a=fingerprint:sha-256 ${bytesToHex(parts.fingerprint).toUpperCase().replace(/(..)(?=.)/g, "$1:")}`,
    `a=setup:${SETUPS[parts.setup] ?? "actpass"}`,
    "a=mid:0",
    "a=sctp-port:5000",
    "a=max-message-size:262144",
    "",
  );
  return lines.join("\r\n");
}

/* ------------------------------------------------------------------- bytes */

const ADDR_IPV4 = 0;
const ADDR_MDNS = 1;
const ADDR_TEXT = 2;
const ADDR_IPV6 = 3;

function packParts(parts: Parts): Uint8Array | null {
  const out: number[] = [];
  const ascii = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      const code = s.charCodeAt(i);
      if (code > 127) return false;
      out.push(code);
    }
    return true;
  };

  out.push(parts.setup);
  out.push(parts.ufrag.length);
  if (!ascii(parts.ufrag)) return null;
  out.push(parts.pwd.length);
  if (!ascii(parts.pwd)) return null;
  for (const b of parts.fingerprint) out.push(b);

  out.push(parts.candidates.length);
  for (const c of parts.candidates) {
    const four = ipv4(c.address);
    const uuid = four ? null : mdns(c.address);
    const six = four || uuid ? null : ipv6(c.address);
    // Anything left is stored as text. Longer, and correct, which is the right
    // way round for an address nobody anticipated.
    const kind = four ? ADDR_IPV4 : uuid ? ADDR_MDNS : six ? ADDR_IPV6 : ADDR_TEXT;
    out.push((c.type << 4) | (c.proto << 2) | kind);
    if (four) for (const b of four) out.push(b);
    else if (uuid) for (const b of uuid) out.push(b);
    else if (six) for (const b of six) out.push(b);
    else {
      if (c.address.length > 255) return null;
      out.push(c.address.length);
      if (!ascii(c.address)) return null;
    }
    out.push((c.port >> 8) & 0xff, c.port & 0xff);
  }
  return new Uint8Array(out);
}

function unpackParts(bytes: Uint8Array): Parts | null {
  let i = 0;
  const need = (n: number) => {
    if (i + n > bytes.length) throw new RangeError("short");
    const slice = bytes.subarray(i, i + n);
    i += n;
    return slice;
  };
  const byte = () => (need(1)[0] as number);
  const text = (n: number) => String.fromCharCode(...need(n));

  try {
    const setup = byte();
    if (setup > 2) return null;
    const ufrag = text(byte());
    const pwd = text(byte());
    const fingerprint = new Uint8Array(need(32));

    const count = byte();
    if (count < 1 || count > 8) return null;
    const candidates: Candidate[] = [];
    for (let n = 0; n < count; n++) {
      const flags = byte();
      const type = flags >> 4;
      const proto = (flags >> 2) & 3;
      const kind = flags & 3;
      if (type > 2 || proto > 1) return null;
      let address: string;
      if (kind === ADDR_IPV4) address = Array.from(need(4)).join(".");
      else if (kind === ADDR_MDNS) address = uuidFromBytes(new Uint8Array(need(16)));
      else if (kind === ADDR_IPV6) address = ipv6From(new Uint8Array(need(16)));
      else address = text(byte());
      const port = (byte() << 8) | byte();
      candidates.push({ type, proto, address, port });
    }
    // Trailing bytes mean the code was concatenated with something, which is
    // damage rather than a longer message.
    if (i !== bytes.length) return null;
    return { ufrag, pwd, fingerprint, setup, candidates };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ base64 */

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/**
 * base64url, written out rather than taken from `btoa`.
 *
 * `btoa` does not exist in Node, the engine the tests run in, and the
 * alternatives differ between the two. Twelve lines that behave identically
 * everywhere are worth more than a branch on which runtime this is.
 */
function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] as number;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += B64[a >> 2];
    out += B64[((a & 3) << 4) | ((b ?? 0) >> 4)];
    if (b === undefined) break;
    out += B64[((b & 15) << 2) | ((c ?? 0) >> 6)];
    if (c === undefined) break;
    out += B64[c & 63];
  }
  return out;
}

function fromBase64(text: string): Uint8Array | null {
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const ch of text) {
    const v = B64.indexOf(ch);
    if (v < 0) return null;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
    }
  }
  return new Uint8Array(out);
}

/* ------------------------------------------------------------------- codec */

const MAGIC = "r2";
const ROLE_CODE: Record<SignalRole, string> = { offer: "o", answer: "a" };

/**
 * The short code, or null if this SDP cannot be reduced.
 *
 * Null is not a failure, it is the signal to fall back to the verbose codec.
 * A browser whose SDP does not look the way this expects still connects; the
 * code it sends is just long.
 */
export function encodeCompact(signal: CompactSignal): string | null {
  const parts = readParts(signal.sdp);
  if (!parts) return null;
  const bytes = packParts(parts);
  if (!bytes) return null;
  return `${MAGIC}${ROLE_CODE[signal.role]}${(signal.seed >>> 0).toString(36)}.${toBase64(bytes)}`;
}

export function decodeCompact(raw: string): CompactSignal | null {
  const text = raw.replace(/[\r\n\s]/g, "");
  if (!text.startsWith(MAGIC)) return null;
  const dot = text.indexOf(".");
  if (dot < 0) return null;

  const roleCode = text[MAGIC.length];
  const role: SignalRole | null =
    roleCode === "o" ? "offer" : roleCode === "a" ? "answer" : null;
  if (!role) return null;

  const seed = Number.parseInt(text.slice(MAGIC.length + 1, dot), 36);
  if (!Number.isInteger(seed)) return null;

  const bytes = fromBase64(text.slice(dot + 1));
  if (!bytes) return null;
  const parts = unpackParts(bytes);
  if (!parts) return null;

  return { role, seed: seed | 0, sdp: buildSdp(parts) };
}
