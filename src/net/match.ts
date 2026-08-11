/**
 * One tick of a live match: read the pad, send it, simulate.
 *
 * This is the whole client loop, and it is short on purpose. Everything hard
 * lives in `rollback.ts`, which is where it should be; the value of this file is
 * that it names the two hooks the transport plugs into and puts them in the
 * right order.
 *
 * The order is not arbitrary. The local input is recorded and *sent before the
 * tick is simulated*, not after. Sending after would put every packet one frame
 * later on the wire for no gain, and a frame at 60Hz is 17ms of latency handed
 * away for free at the one point in the loop where it is free not to.
 *
 * The wall counter is separate from `session.tick` and has to be. A session
 * that stalls stops advancing but the player's hand does not stop moving, so
 * their intent is recorded against the tick it was meant for and replayed when
 * the session catches up.
 */

import type { Input } from "../engine/sim.js";
import { decodeFrame, encodeFrame } from "./frame.js";
import type { Session } from "./rollback.js";
import type { Transport } from "./transport.js";

export class Match {
  readonly session: Session;
  private readonly transport: Transport;
  private wall = 0;

  constructor(session: Session, transport: Transport) {
    this.session = session;
    this.transport = transport;
    // A packet that does not decode is dropped without comment. On an
    // unreliable channel a truncated or reordered arrival is ordinary weather,
    // and the next packet carries the same eight inputs again.
    transport.onMessage((raw) => {
      const frame = decodeFrame(raw);
      if (frame) this.session.addRemoteFrame(frame);
    });
  }

  get tick(): number {
    return this.session.tick;
  }

  step(input: Input): void {
    this.wall += 1;
    this.session.addLocalInput(this.wall, input);
    const frame = this.session.frameFor(this.wall);
    if (frame) this.transport.send(encodeFrame(frame));
    this.session.advance();
  }
}
