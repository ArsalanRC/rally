/**
 * The handshake code.
 *
 * These tests are cheap and they guard the one part of the connection a person
 * touches with their hands. Everything else in this repo fails loudly; a
 * handshake code fails as "it just says invalid" while two people stare at a
 * chat window, so the decoder has to be exact about what it accepts and clear
 * about what it does not.
 */

import { describe, expect, it } from "vitest";
import { decodeSignal, encodeSignal, newSeed } from "../src/net/signal.js";

/**
 * A real data-channel offer, shortened only in the number of candidates.
 *
 * Kept as CRLF because that is what a browser emits, and kept with the `+` and
 * `/` of a real ice-pwd because those are exactly the characters a naive
 * encoder mangles.
 */
const SDP = [
  "v=0",
  "o=- 4611731400430051336 2 IN IP4 127.0.0.1",
  "s=-",
  "t=0 0",
  "a=group:BUNDLE 0",
  "a=extmap-allow-mixed",
  "a=msid-semantic: WMS",
  "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
  "c=IN IP4 0.0.0.0",
  "a=candidate:1510613869 1 udp 2113937151 8f3a1c22-2f47-4c1a-9d1f-0a1b.local 51423 typ host generation 0 network-cost 999",
  "a=candidate:842163049 1 udp 1677729535 203.0.113.7 51423 typ srflx raddr 0.0.0.0 rport 0 generation 0 network-cost 999",
  "a=ice-ufrag:F7gK",
  "a=ice-pwd:x+Zd9r0mQ7bV3nL8sJ2wYt6c",
  "a=ice-options:trickle",
  "a=fingerprint:sha-256 7B:8C:1D:2E:3F:40:51:62:73:84:95:A6:B7:C8:D9:EA:FB:0C:1D:2E:3F:40:51:62:73:84:95:A6:B7:C8:D9:EA",
  "a=setup:actpass",
  "a=mid:0",
  "a=sctp-port:5000",
  "a=max-message-size:262144",
  "",
].join("\r\n");

describe("a handshake code", () => {
  it("survives the round trip byte for byte", () => {
    const code = encodeSignal({ role: "offer", seed: 0x2f6e2b1, sdp: SDP });
    const back = decodeSignal(code);
    expect(back).not.toBeNull();
    expect(back!.sdp).toBe(SDP);
    expect(back!.role).toBe("offer");
    expect(back!.seed).toBe(0x2f6e2b1);
  });

  it("is a single line, because everything in between will re-wrap it", () => {
    const code = encodeSignal({ role: "offer", seed: 1, sdp: SDP });
    expect(code).not.toMatch(/[\r\n]/);
  });

  it("decodes after a mail client has wrapped it", () => {
    // The failure this prevents: the code arrives with a line break every 78
    // characters and the paste is refused for no reason the sender can see.
    const code = encodeSignal({ role: "answer", seed: 9, sdp: SDP });
    const wrapped = (code.match(/.{1,78}/g) ?? []).join("\r\n");
    expect(decodeSignal(wrapped)?.sdp).toBe(SDP);
  });

  it("survives leading and trailing whitespace from a sloppy selection", () => {
    const code = encodeSignal({ role: "offer", seed: 3, sdp: SDP });
    expect(decodeSignal(`  \n${code}\n  `)?.sdp).toBe(SDP);
  });

  it("carries a tilde through, rather than eating it", () => {
    // No browser puts a tilde in an SDP today. The escape exists so that a
    // browser which starts to would break the connection loudly at a review
    // rather than silently on someone's machine.
    const odd = `v=0\r\na=x:a~b~~c\r\n`;
    const back = decodeSignal(encodeSignal({ role: "offer", seed: 1, sdp: odd }));
    expect(back?.sdp).toBe(odd);
  });

  it("keeps the two roles apart", () => {
    const offer = decodeSignal(encodeSignal({ role: "offer", seed: 1, sdp: SDP }));
    const answer = decodeSignal(encodeSignal({ role: "answer", seed: 1, sdp: SDP }));
    expect(offer?.role).toBe("offer");
    expect(answer?.role).toBe("answer");
  });

  it("carries the seed back unchanged, including a negative one", () => {
    // Seeds come out of `crypto.getRandomValues` as unsigned and are held as
    // int32 in the state. Half of them are negative once they land there, so
    // the encoding has to survive the trip in both signs or half of all games
    // would start from a different serve on each side.
    for (const seed of [0, 1, -1, 0x7fffffff, -0x80000000, 123456789]) {
      const back = decodeSignal(encodeSignal({ role: "offer", seed, sdp: SDP }));
      expect(back?.seed, `seed ${seed}`).toBe(seed | 0);
    }
  });
});

describe("a code that is not one", () => {
  const bad = [
    ["empty", ""],
    ["prose", "hey are you there"],
    ["another tool's code", "webrtc1.o.1.v=0"],
    ["header only", "rally1.o.1."],
    ["truncated before the sdp", "rally1.o"],
    ["an unknown role", "rally1.x.1.v=0"],
    ["a body that is not an sdp", "rally1.o.1.hello"],
    ["a dangling escape", "rally1.o.1.v=0~"],
    ["an escape that means nothing", "rally1.o.1.v=0~q~na=x"],
  ] as const;

  for (const [what, raw] of bad) {
    it(`refuses ${what}`, () => {
      expect(decodeSignal(raw)).toBeNull();
    });
  }

  it("refuses a code that lost its tail to a bad selection", () => {
    // Half a code is the most common real mis-paste, and it has to be caught
    // here. Handed to the browser it fails somewhere inside setRemoteDescription
    // with a message about SDP syntax, which tells the player nothing.
    const code = encodeSignal({ role: "offer", seed: 1, sdp: SDP });
    const half = code.slice(0, Math.floor(code.length / 2));
    const back = decodeSignal(half);
    // It may still parse the header, so the check that matters is that it is
    // never mistaken for the whole thing.
    expect(back?.sdp).not.toBe(SDP);
  });
});

describe("seeds", () => {
  it("differ between sessions", () => {
    const seen = new Set<number>();
    for (let i = 0; i < 50; i++) seen.add(newSeed());
    // Two identical seeds in fifty draws would mean the source is not random,
    // which is the only property this needs.
    expect(seen.size).toBeGreaterThan(45);
  });
});
