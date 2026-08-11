/**
 * The short handshake code.
 *
 * This codec rewrites something it did not write. The verbose codec carries the
 * SDP whole and its correctness claim is one line; this one takes five fields
 * out and builds a new SDP around them, so the claim is that the rebuilt one
 * carries the same credentials, the same fingerprint and the same addresses.
 * That is what these tests check, field by field, rather than checking the text.
 *
 * The other half of the safety net is not here and cannot be: `transport.ts`
 * hands its own rebuilt SDP to a throwaway `RTCPeerConnection` before showing
 * the code, so a browser that will not parse it sends the long form instead.
 * That check needs a browser. This file checks the part that does not.
 */

import { describe, expect, it } from "vitest";
import { buildSdp, decodeCompact, encodeCompact, readParts } from "../src/net/compact.js";
import { decodeSignal, encodeSignal, readCode } from "../src/net/signal.js";

/** A Chrome data-channel offer, with the mDNS host candidate Chrome really emits. */
const CHROME = [
  "v=0",
  "o=- 4611731400430051336 2 IN IP4 127.0.0.1",
  "s=-",
  "t=0 0",
  "a=group:BUNDLE 0",
  "a=extmap-allow-mixed",
  "a=msid-semantic: WMS",
  "m=application 65508 UDP/DTLS/SCTP webrtc-datachannel",
  "c=IN IP4 203.0.113.7",
  "a=candidate:479013205 1 udp 2113937151 ce675b4c-24a4-41db-bf07-f9885674266a.local 65508 typ host generation 0 network-cost 999",
  "a=candidate:408775595 1 udp 1677729535 203.0.113.7 65508 typ srflx raddr 0.0.0.0 rport 0 generation 0 network-cost 999",
  "a=ice-ufrag:35UV",
  "a=ice-pwd:gKK8I67KO6BO8sfpV1XA6tGS",
  "a=ice-options:trickle",
  "a=fingerprint:sha-256 A6:48:83:42:09:3C:A5:48:B9:BC:69:D5:B4:03:76:49:0A:70:02:F8:56:2F:73:3C:7F:41:AF:8A:DC:82:0C:10",
  "a=setup:actpass",
  "a=mid:0",
  "a=sctp-port:5000",
  "a=max-message-size:262144",
  "",
].join("\r\n");

describe("what survives the shortening", () => {
  it("keeps the credentials, the fingerprint and every candidate", () => {
    const code = encodeCompact({ role: "offer", seed: 1, sdp: CHROME });
    expect(code).not.toBeNull();
    const back = decodeCompact(code!);
    expect(back).not.toBeNull();

    const before = readParts(CHROME)!;
    const after = readParts(back!.sdp)!;
    expect(after.ufrag).toBe(before.ufrag);
    expect(after.pwd).toBe(before.pwd);
    expect(after.fingerprint).toEqual(before.fingerprint);
    expect(after.setup).toBe(before.setup);
    expect(after.candidates).toEqual(before.candidates);
  });

  it("is about six times shorter than carrying the whole thing", () => {
    // The number that made this worth building. If a change ever pushes it back
    // up, that is worth knowing at the moment it happens.
    const short = encodeCompact({ role: "offer", seed: 1, sdp: CHROME })!;
    const long = encodeSignal({ role: "offer", seed: 1, sdp: CHROME });
    expect(short.length).toBeLessThan(160);
    expect(long.length / short.length).toBeGreaterThan(5);
  });

  it("packs an mDNS host candidate as the sixteen bytes it is", () => {
    // 36 characters of hex and dashes, plus ".local". Storing it as text would
    // cost more than the fingerprint does.
    const one = CHROME.replace(/^a=candidate:408775595.*$/m, "");
    const short = encodeCompact({ role: "offer", seed: 1, sdp: one })!;
    const back = decodeCompact(short)!;
    expect(back.sdp).toContain("ce675b4c-24a4-41db-bf07-f9885674266a.local");
  });

  it("packs an IPv6 candidate as sixteen bytes, not thirty-seven characters", () => {
    // This was the largest single thing in a real code before it was packed:
    // a German home connection hands out v6 by default, so it is the common
    // case rather than an edge one.
    const withV6 = CHROME.replace(
      "a=ice-ufrag:35UV",
      "a=candidate:9 1 udp 2122197247 2a02:908:898:bac0:c4ac:2604:79a0:655c 51234 typ host generation 0\r\na=ice-ufrag:35UV",
    );
    const short = encodeCompact({ role: "offer", seed: 1, sdp: withV6 })!;
    const plain = encodeCompact({ role: "offer", seed: 1, sdp: CHROME })!;
    expect(decodeCompact(short)!.sdp).toContain("2a02:908:898:bac0:c4ac:2604:79a0:655c");
    // Nineteen bytes of payload is about twenty-six characters of code. Stored
    // as text it was more than fifty.
    expect(short.length - plain.length).toBeLessThan(30);
  });

  it("round-trips the awkward IPv6 forms as well", () => {
    for (const address of ["::1", "fe80::1", "2001:db8::", "::", "2001:db8:0:1:1:1:1:1"]) {
      const sdp = CHROME.replace(
        "a=ice-ufrag:35UV",
        `a=candidate:9 1 udp 2122197247 ${address} 51234 typ host generation 0\r\na=ice-ufrag:35UV`,
      );
      const back = decodeCompact(encodeCompact({ role: "offer", seed: 1, sdp })!)!;
      expect(back.sdp, address).toContain(` ${address} 51234 typ host`);
    }
  });

  it("carries the seed and role, in both signs", () => {
    for (const seed of [0, 1, -1, 0x7fffffff, -0x80000000]) {
      for (const role of ["offer", "answer"] as const) {
        const back = decodeCompact(encodeCompact({ role, seed, sdp: CHROME })!);
        expect(back?.seed, `${role} ${seed}`).toBe(seed | 0);
        expect(back?.role).toBe(role);
      }
    }
  });

  it("rebuilds an SDP that still looks like one", () => {
    const back = decodeCompact(encodeCompact({ role: "offer", seed: 1, sdp: CHROME })!)!;
    expect(back.sdp.startsWith("v=0\r\n")).toBe(true);
    expect(back.sdp).toContain("m=application 9 UDP/DTLS/SCTP webrtc-datachannel");
    expect(back.sdp).toContain("a=sctp-port:5000");
    expect(back.sdp.endsWith("\r\n")).toBe(true);
  });
});

describe("when it cannot shorten", () => {
  const unshortenable = [
    ["no fingerprint", CHROME.replace(/^a=fingerprint:.*$/m, "")],
    ["no ice-pwd", CHROME.replace(/^a=ice-pwd:.*$/m, "")],
    ["no candidates at all", CHROME.replace(/^a=candidate:.*$/gm, "")],
    ["a hash it does not pack", CHROME.replace("sha-256 A6:48", "sha-1 A6:48")],
  ] as const;

  for (const [what, sdp] of unshortenable) {
    it(`returns null for ${what}, rather than guessing`, () => {
      expect(encodeCompact({ role: "offer", seed: 1, sdp })).toBeNull();
    });
  }

  it("still connects, because the caller falls back to the long code", () => {
    // Null is not a failure. It routes the caller to the verbose codec, and the
    // whole point is that an unfamiliar browser still works.
    const odd = CHROME.replace(/^a=fingerprint:.*$/m, "");
    expect(encodeCompact({ role: "offer", seed: 5, sdp: odd })).toBeNull();
    expect(decodeSignal(encodeSignal({ role: "offer", seed: 5, sdp: odd }))?.sdp).toBe(odd);
  });
});

describe("reading a code back", () => {
  it("is what decodeSignal reaches for first", () => {
    const short = encodeCompact({ role: "offer", seed: 42, sdp: CHROME })!;
    const back = decodeSignal(short);
    expect(back?.role).toBe("offer");
    expect(back?.seed).toBe(42);
    expect(back?.sdp).toContain("a=ice-ufrag:35UV");
  });

  it("still reads the long format, so an old code does not stop working", () => {
    const long = encodeSignal({ role: "answer", seed: 7, sdp: CHROME });
    expect(decodeSignal(long)?.sdp).toBe(CHROME);
  });

  it("finds the code inside a link somebody sent in a chat message", () => {
    // What actually arrives: a sentence with the link in the middle of it, and
    // often a full stop welded to the end. Refusing that is refusing a code
    // that is plainly sitting there.
    const short = encodeCompact({ role: "offer", seed: 11, sdp: CHROME })!;
    const url = `https://arsalanrc.github.io/rally/#j=${short}`;
    for (const pasted of [url, `here you go ${url} good luck`, `${url}\n`, `  ${url}  `]) {
      expect(readCode(pasted), pasted.slice(0, 24)).toBe(short);
      expect(decodeSignal(pasted)?.seed).toBe(11);
    }
  });

  it("leaves a bare code alone", () => {
    const short = encodeCompact({ role: "offer", seed: 12, sdp: CHROME })!;
    expect(readCode(short)).toBe(short);
    expect(readCode(`  ${short}  `)).toBe(short);
  });

  it("survives a messenger inserting line breaks and spaces", () => {
    const short = encodeCompact({ role: "offer", seed: 3, sdp: CHROME })!;
    const mangled = (short.match(/.{1,40}/g) ?? []).join("\r\n  ");
    expect(decodeSignal(mangled)?.seed).toBe(3);
  });

  const bad = [
    ["empty", ""],
    ["prose", "hey are you there"],
    ["header only", "r2o1."],
    ["an unknown role", "r2x1.AAAA"],
    ["a character outside the alphabet", "r2o1.!!!!"],
    ["truncated payload", "r2o1.AQQ"],
  ] as const;

  for (const [what, raw] of bad) {
    it(`refuses ${what}`, () => {
      expect(decodeCompact(raw)).toBeNull();
    });
  }

  it("refuses a code with something appended to it", () => {
    // Trailing bytes mean two things got pasted together, which is damage. A
    // decoder that read the prefix and ignored the rest would hand back a
    // half-truth that connects to nothing.
    const short = encodeCompact({ role: "offer", seed: 1, sdp: CHROME })!;
    expect(decodeCompact(`${short}AAAA`)).toBeNull();
  });
});

describe("the rebuilt SDP", () => {
  it("puts the fingerprint back in the form a browser wrote it", () => {
    const parts = readParts(CHROME)!;
    expect(buildSdp(parts)).toContain(
      "a=fingerprint:sha-256 A6:48:83:42:09:3C:A5:48:B9:BC:69:D5:B4:03:76:49:0A:70:02:F8:56:2F:73:3C:7F:41:AF:8A:DC:82:0C:10",
    );
  });

  it("survives a second trip, so the codec is stable under its own output", () => {
    const once = decodeCompact(encodeCompact({ role: "offer", seed: 9, sdp: CHROME })!)!;
    const twice = decodeCompact(encodeCompact({ role: "offer", seed: 9, sdp: once.sdp })!)!;
    expect(twice.sdp).toBe(once.sdp);
  });
});
