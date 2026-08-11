/**
 * A bad line, on purpose, on one machine.
 *
 * This exists for two reasons and both are about being able to see the netcode
 * work.
 *
 * The first is tests. Driving two sessions through a `Transport` that drops and
 * delays packets is the only way to assert the thing this repo claims, which is
 * that two peers on a poor connection still agree on every tick they have both
 * confirmed.
 *
 * The second is the page. Rollback netcode is invisible when it is working, so
 * a demo that needs a second person and a good connection shows a visitor
 * nothing at all. Practice mode runs both sides locally with this link in the
 * middle, and the readout fills up: rollbacks climb, predicted ticks sit at
 * whatever the latency is, and the deepest rollback tracks the jitter. Drag the
 * loss slider up and it keeps agreeing, which is the argument the repo makes.
 *
 * Delays are counted in ticks rather than milliseconds because the simulation
 * is a fixed timestep and ticks are what it can actually act on. At 60Hz one
 * tick is about 17ms, so a latency of 6 is a fairly ordinary 100ms link.
 */

import type { Transport } from "./transport.js";

export interface LinkConditions {
  /** One-way delay, in ticks. */
  latency: number;
  /** Random spread either side of the latency, in ticks. */
  jitter: number;
  /** Share of packets thrown away, 0 to 1. */
  loss: number;
}

export const CLEAN_LINE: LinkConditions = { latency: 0, jitter: 0, loss: 0 };

interface Packet {
  raw: string;
  deliverAt: number;
}

class LoopbackEnd implements Transport {
  open = true;
  private handler: ((data: string) => void) | null = null;
  private stateHandler: ((open: boolean) => void) | null = null;
  /** Packets in flight towards this end. */
  readonly inbox: Packet[] = [];
  /** Set once both ends exist, which is why it is not a constructor argument. */
  peer: LoopbackEnd | null = null;

  constructor(private readonly link: LoopbackLink) {}

  send(data: string): void {
    const peer = this.peer;
    if (!peer || !this.open || !peer.open) return;
    this.link.dispatch(peer, data);
  }

  onMessage(handler: (data: string) => void): void {
    this.handler = handler;
  }

  onStateChange(handler: (open: boolean) => void): void {
    this.stateHandler = handler;
  }

  deliver(raw: string): void {
    this.handler?.(raw);
  }

  close(): void {
    this.open = false;
    this.stateHandler?.(false);
  }
}

export class LoopbackLink {
  readonly a: Transport;
  readonly b: Transport;
  conditions: LinkConditions;

  private readonly endA: LoopbackEnd;
  private readonly endB: LoopbackEnd;
  private now = 0;

  /**
   * `random` is injectable so a failing test run can be replayed exactly. The
   * page passes `Math.random`, which is right there: the link is not part of
   * the simulation and nothing about it needs to be reproducible in a game.
   */
  constructor(
    conditions: LinkConditions = CLEAN_LINE,
    private readonly random: () => number = Math.random,
  ) {
    this.conditions = { ...conditions };
    this.endA = new LoopbackEnd(this);
    this.endB = new LoopbackEnd(this);
    this.endA.peer = this.endB;
    this.endB.peer = this.endA;
    this.a = this.endA;
    this.b = this.endB;
  }

  /** Queue a packet, or drop it. Called by an end's `send`. */
  dispatch(target: LoopbackEnd, raw: string): void {
    const { latency, jitter, loss } = this.conditions;
    if (loss > 0 && this.random() < loss) return;
    const spread = jitter > 0 ? (this.random() - 0.5) * 2 * jitter : 0;
    // Never below one. Jitter around a low latency rounds negative often
    // enough, and a packet handed over before it was sent is not a network
    // condition, it is a broken harness telling the netcode good news.
    const delay = Math.max(1, Math.round(latency + spread));
    target.inbox.push({ raw, deliverAt: this.now + delay });
  }

  /**
   * Advance the link by one tick and hand over everything now due.
   *
   * Call this exactly once per simulated tick, before stepping either side.
   * The link keeps its own clock so nothing outside has to hold a counter that
   * must agree with it.
   */
  pump(): void {
    this.now += 1;
    for (const end of [this.endA, this.endB]) {
      // Reverse, because delivery removes from the array as it goes. An
      // unordered link means arrival order is not send order anyway, which is
      // the whole reason the receiving side is written to accept any tick.
      for (let i = end.inbox.length - 1; i >= 0; i--) {
        const packet = end.inbox[i];
        if (packet && packet.deliverAt <= this.now) {
          end.inbox.splice(i, 1);
          end.deliver(packet.raw);
        }
      }
    }
  }

  close(): void {
    this.endA.close();
    this.endB.close();
  }
}
