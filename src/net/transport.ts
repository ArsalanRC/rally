/**
 * The data channel.
 *
 * Two decisions here matter more than the rest of the file.
 *
 * **The channel is unreliable and unordered.** `maxRetransmits: 0` and
 * `ordered: false`. That looks like giving up guarantees and it is the opposite:
 * a retransmitted input arriving 200ms late is worthless at 60Hz, because the
 * tick it belonged to is long gone and replaying that far back is exactly what
 * `MAX_ROLLBACK` refuses to do. Worse, an *ordered* channel makes a lost packet
 * hold up every packet behind it, so one drop delays inputs that arrived fine.
 * Loss is handled in `frame.ts` instead, by putting eight inputs in every packet.
 *
 * **There is no signalling server, and there is no relay.** The two peers swap
 * descriptions by copy and paste, which is `signal.ts`. A STUN server is still
 * in the picture and it would be dishonest to skip past that: STUN is how a
 * browser learns its own public address, so without one you get host candidates
 * only and the connection works on a LAN and nowhere else. It is a single
 * request that returns an address. No game data touches it, it holds no state,
 * and the whole list is replaceable through `iceServers`.
 *
 * What is genuinely absent is TURN, the relay. Roughly one pair in ten sits
 * behind a NAT that will not open without one, and for that pair this simply
 * fails. A relay would need to be hosted and paid for, and hosting it would end
 * the claim this repo makes. Same device is the honest fallback and the page
 * offers it.
 */

import { decodeCompact, encodeCompact } from "./compact.js";
import { type Signal, decodeSignal, encodeSignal } from "./signal.js";

/**
 * What the session needs from a link, and nothing more.
 *
 * Keeping this to four methods is what lets the same match loop run over a real
 * peer connection, over a simulated bad line on one machine, and over a test
 * harness, without any of them knowing about the others.
 */
export interface Transport {
  readonly open: boolean;
  send(data: string): void;
  onMessage(handler: (data: string) => void): void;
  onStateChange(handler: (open: boolean) => void): void;
  close(): void;
}

export interface PeerOptions {
  /**
   * Overridable, including with an empty list for a LAN game that talks to
   * nothing outside the room.
   */
  iceServers?: RTCIceServer[];
  /** How long to wait for candidates before shipping the code regardless. */
  gatherTimeoutMs?: number;
}

const DEFAULT_ICE: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:global.stun.twilio.com:3478" },
];

const DEFAULT_GATHER_TIMEOUT = 4000;

/** One end of a peer connection, presented as a `Transport`. */
export class PeerLink implements Transport {
  readonly pc: RTCPeerConnection;
  private channel: RTCDataChannel | null = null;
  private messageHandler: ((data: string) => void) | null = null;
  private stateHandler: ((open: boolean) => void) | null = null;

  constructor(options: PeerOptions = {}) {
    this.pc = new RTCPeerConnection({
      iceServers: options.iceServers ?? DEFAULT_ICE,
    });
    // A connection that drops mid-match should tell the page, not leave it
    // rendering a frozen opponent and a readout that still says connected.
    this.pc.addEventListener("connectionstatechange", () => {
      const state = this.pc.connectionState;
      if (state === "failed" || state === "disconnected" || state === "closed") {
        this.stateHandler?.(false);
      }
    });
  }

  get open(): boolean {
    return this.channel?.readyState === "open";
  }

  /** Called by the host, which creates the channel, and by the guest's `ondatachannel`. */
  attach(channel: RTCDataChannel): void {
    this.channel = channel;
    channel.addEventListener("open", () => this.stateHandler?.(true));
    channel.addEventListener("close", () => this.stateHandler?.(false));
    channel.addEventListener("message", (event) => {
      const data = (event as MessageEvent).data;
      if (typeof data === "string") this.messageHandler?.(data);
    });
  }

  /**
   * Fire and forget, deliberately.
   *
   * A send on a channel that closed a moment ago throws, and there is nothing
   * useful to do about it: the input it carried is already in the next seven
   * packets. Swallowing it here keeps a dying connection from taking the render
   * loop down with it.
   */
  send(data: string): void {
    if (this.channel?.readyState !== "open") return;
    try {
      this.channel.send(data);
    } catch {
      /* the connection is going away; the match loop will see `open` turn false */
    }
  }

  onMessage(handler: (data: string) => void): void {
    this.messageHandler = handler;
  }

  onStateChange(handler: (open: boolean) => void): void {
    this.stateHandler = handler;
  }

  close(): void {
    this.channel?.close();
    this.pc.close();
  }
}

/**
 * Wait for ICE to finish, then give up waiting.
 *
 * With no signalling server there is no trickle: every candidate has to be in
 * the code before the code is shown, because there is no second chance to send
 * one. So this blocks on `iceGatheringState`.
 *
 * The timeout is not a hedge, it is the common case on a bad network. If a STUN
 * server is unreachable the browser keeps waiting on it for a long time, and
 * the candidates already gathered are usually enough. A code with the host
 * candidates in it beats a spinner that never resolves.
 */
function waitForIce(pc: RTCPeerConnection, timeoutMs: number): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      pc.removeEventListener("icegatheringstatechange", check);
      resolve();
    };
    const check = () => {
      if (pc.iceGatheringState === "complete") finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    pc.addEventListener("icegatheringstatechange", check);
  });
}

function localSdp(pc: RTCPeerConnection): string {
  const sdp = pc.localDescription?.sdp;
  if (!sdp) throw new Error("The browser produced no description to send.");
  return sdp;
}

/**
 * The code to hand to a person: short if that is safe, long if it is not.
 *
 * The short codec rebuilds the SDP from its five variable parts rather than
 * carrying it whole, which is a real rewrite of something this code did not
 * write. So the rewrite is checked before anybody is asked to send it: decode
 * the code, hand the result to a throwaway peer connection, and see whether
 * this browser will parse it. The browser whose SDP was rewritten is the one
 * that gets to veto the rewrite, which is the only opinion that counts.
 *
 * Falling back costs a longer code and nothing else.
 */
async function shortestCode(signal: Signal): Promise<string> {
  const verbose = encodeSignal(signal);
  const compact = encodeCompact(signal);
  if (!compact) return verbose;

  const rebuilt = decodeCompact(compact);
  if (!rebuilt) return verbose;

  const probe = new RTCPeerConnection();
  try {
    // Always as an offer. This is a parse check, not a negotiation, and
    // setRemoteDescription refuses an answer with no offer outstanding.
    await probe.setRemoteDescription({ type: "offer", sdp: rebuilt.sdp });
    return compact;
  } catch {
    return verbose;
  } finally {
    probe.close();
  }
}

export interface HostHandshake {
  link: PeerLink;
  seed: number;
  /** The code the host sends to the other player. */
  code: string;
  /** Feed back the code that comes in reply. */
  accept(answerCode: string): Promise<void>;
}

export interface GuestHandshake {
  link: PeerLink;
  seed: number;
  /** The code the guest sends back to the host. */
  code: string;
}

/**
 * Open a session as player 0.
 *
 * The host creates the channel, so it is the host who decides it is unreliable
 * and unordered. The guest just receives whatever channel arrives.
 */
export async function createHost(
  seed: number,
  options: PeerOptions = {},
): Promise<HostHandshake> {
  const link = new PeerLink(options);
  const channel = link.pc.createDataChannel("rally", {
    ordered: false,
    maxRetransmits: 0,
  });
  link.attach(channel);

  const offer = await link.pc.createOffer();
  await link.pc.setLocalDescription(offer);
  await waitForIce(link.pc, options.gatherTimeoutMs ?? DEFAULT_GATHER_TIMEOUT);

  const code = await shortestCode({ role: "offer", seed, sdp: localSdp(link.pc) });

  return {
    link,
    seed,
    code,
    async accept(answerCode: string): Promise<void> {
      const signal = expect(answerCode, "answer");
      if (signal.seed !== seed) {
        // Two codes from two different sessions would start the two peers on
        // different serves, and the games would differ from the first point
        // with nothing reporting it. Better to refuse the paste.
        throw new Error("That code belongs to a different game. Ask for a fresh one.");
      }
      await link.pc.setRemoteDescription({ type: "answer", sdp: signal.sdp });
    },
  };
}

/** Open a session as player 1, from the host's code. */
export async function joinAsGuest(
  offerCode: string,
  options: PeerOptions = {},
): Promise<GuestHandshake> {
  const signal = expect(offerCode, "offer");
  const link = new PeerLink(options);

  // The guest never calls `createDataChannel`. The channel is the host's, and
  // it turns up here once the connection is up.
  link.pc.addEventListener("datachannel", (event) => {
    link.attach((event as RTCDataChannelEvent).channel);
  });

  await link.pc.setRemoteDescription({ type: "offer", sdp: signal.sdp });
  const answer = await link.pc.createAnswer();
  await link.pc.setLocalDescription(answer);
  await waitForIce(link.pc, options.gatherTimeoutMs ?? DEFAULT_GATHER_TIMEOUT);

  return {
    link,
    seed: signal.seed,
    code: await shortestCode({ role: "answer", seed: signal.seed, sdp: localSdp(link.pc) }),
  };
}

/**
 * Decode a pasted code and say plainly what is wrong with it.
 *
 * The role check is worth its own message. Pasting your own code back into
 * your own box is the single most common way this handshake goes wrong, and
 * "invalid code" sends people hunting for a typo that is not there.
 */
function expect(raw: string, role: Signal["role"]): Signal {
  const signal = decodeSignal(raw);
  if (!signal) throw new Error("That does not look like a rally code.");
  if (signal.role !== role) {
    throw new Error(
      role === "answer"
        ? "That is a starting code, not a reply. Paste the code your opponent sent back."
        : "That is a reply code, not a starting code.",
    );
  }
  return signal;
}
