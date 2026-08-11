/**
 * Rollback netcode.
 *
 * The problem, stated plainly. Two browsers are maybe 40ms apart. If each waits
 * for the other's input before drawing a frame, every player feels 40ms of lag
 * on their own paddle, which is the one thing a player notices immediately.
 * That approach is lockstep, it is simpler than this, and it feels bad.
 *
 * So instead: **never wait.** Simulate the local input the instant it happens
 * and *guess* the remote one. The guess is almost always right, because a hand
 * moving a paddle does not change direction in 40ms. When the real input turns
 * up and disagrees, rewind to that tick and replay the ticks since with the
 * truth. The correction lands within a couple of frames and the player never
 * feels their own input being delayed.
 *
 * This is the same idea as GGPO, and it only works because `step` is pure.
 * Replaying the past is meaningless if the simulation kept state of its own,
 * which is why `sim.ts` is so strict about clocks, randomness and floats.
 *
 * What it costs, said out loud: the *remote* paddle can visibly snap when a
 * prediction was wrong. That is a real artefact, not a bug, and it is the trade
 * every fighting game makes. It is preferable to your own paddle lagging,
 * because you are watching your own paddle.
 */

import {
  type GameState,
  type Input,
  NEUTRAL_INPUT,
  cloneState,
  createState,
  step,
} from "../engine/sim.js";
import { type InputFrame, buildFrame } from "./frame.js";

/** How far back a rollback can reach. Beyond this the peers are too far apart
 *  to reconcile and the session stalls instead of silently diverging. */
export const MAX_ROLLBACK = 12;

export interface SessionStats {
  /** How many times a wrong prediction forced a replay. */
  rollbacks: number;
  /** The deepest replay so far, in ticks. Useful as a health signal. */
  deepestRollback: number;
  /** Ticks simulated on a prediction that has not been confirmed yet. */
  predictedTicks: number;
  /** Ticks where the remote input arrived before it was needed. */
  confirmedTick: number;
  /** Times the session refused to advance because it was too far ahead. */
  stalls: number;
  /**
   * The tick the most recent replay restarted from.
   *
   * Nothing in the netcode reads this. It is here because the page draws the
   * rewritten ticks, and a rollback you can see is worth more than a counter
   * that goes up.
   */
  lastRollbackFrom: number;
  /**
   * Corrections that arrived too late to apply. Must stay at zero.
   *
   * Anything above zero means this peer is knowingly showing a different game
   * from the other one. It is not recoverable and it is not cosmetic, so it is
   * counted and surfaced rather than swallowed.
   */
  desyncs: number;
}

/**
 * One side of a two-player session.
 *
 * `local` is 0 or 1 and decides which slot the local input fills. Everything
 * else is symmetric: both peers run identical code and neither is authoritative,
 * because with a deterministic simulation and the same inputs there is nothing
 * to be authoritative about.
 */
export class Session {
  readonly local: 0 | 1;
  private readonly inputs: [Map<number, Input>, Map<number, Input>];
  private readonly states: Map<number, GameState>;
  private current: GameState;
  private confirmed: number;
  readonly stats: SessionStats;

  constructor(local: 0 | 1, seed?: number) {
    this.local = local;
    this.inputs = [new Map(), new Map()];
    this.states = new Map();
    this.current = createState(seed);
    this.confirmed = 0;
    this.states.set(0, cloneState(this.current));
    this.stats = {
      rollbacks: 0,
      deepestRollback: 0,
      predictedTicks: 0,
      confirmedTick: 0,
      stalls: 0,
      lastRollbackFrom: 0,
      desyncs: 0,
    };
  }

  get state(): GameState {
    return this.current;
  }

  get tick(): number {
    return this.current.tick;
  }

  /**
   * The state as it stood at a past tick, if still in history.
   *
   * This is what two peers can meaningfully be compared on. Above the confirmed
   * frontier both sides are predicting, and predictions are *supposed* to
   * differ: that is the entire mechanism. Only confirmed history is agreed, so
   * only confirmed history is a correctness claim.
   */
  stateAt(tick: number): GameState | null {
    return this.states.get(tick) ?? null;
  }

  /** The last tick for which both players' real inputs are known. */
  get confirmedTick(): number {
    return this.confirmedThrough();
  }

  /** The remote player's slot. */
  private get remote(): 0 | 1 {
    return this.local === 0 ? 1 : 0;
  }

  /**
   * The guess for a remote input we have not received.
   *
   * Repeat the last one we did receive. This is the standard choice and it is
   * standard because it is right: over 40ms a paddle continues doing roughly
   * what it was doing. Predicting "neutral" instead would be wrong nearly
   * every tick and would roll back constantly.
   */
  private predictRemote(tick: number): Input {
    const known = this.inputs[this.remote];
    for (let t = tick - 1; t >= tick - MAX_ROLLBACK && t >= 0; t--) {
      const found = known.get(t);
      if (found) return found;
    }
    return NEUTRAL_INPUT;
  }

  private inputAt(player: 0 | 1, tick: number): Input {
    return this.inputs[player].get(tick) ?? this.predictRemote(tick);
  }

  addLocalInput(tick: number, input: Input): void {
    this.inputs[this.local].set(tick, input);
  }

  /** The packet to send for this tick, carrying recent history for redundancy. */
  frameFor(tick: number): InputFrame | null {
    return buildFrame(this.inputs[this.local], tick);
  }

  /**
   * Apply a received packet.
   *
   * Every input in it is offered, not just the newest. That is the whole point
   * of the redundancy: the older ones are usually already known and cost a map
   * lookup, and occasionally one of them is an input whose own packet was lost,
   * which is the case that stops the two peers drifting apart forever.
   */
  addRemoteFrame(frame: InputFrame): boolean {
    let rolled = false;
    for (const [i, input] of frame.inputs.entries()) {
      if (this.addRemoteInput(frame.from + i, input)) rolled = true;
    }
    return rolled;
  }

  /**
   * Take a remote input, which may be for a tick already simulated.
   *
   * Returns true if it forced a rollback, which the caller can surface. The
   * page shows the count, because a netcode you cannot see working is
   * indistinguishable from one that is not.
   */
  /**
   * Take a remote input, which may be for a tick already simulated.
   *
   * The rule is strict, and it has to be: **the state must be a pure function
   * of the inputs currently known and the tick reached.** Nothing about when a
   * packet happened to arrive may survive into the state, because the two peers
   * see different arrival orders and would then compute different games.
   *
   * So any previously unknown input for a tick already simulated forces a
   * replay, even when the value turns out to match what was predicted.
   *
   * There is an obvious optimisation here that this deliberately does not take:
   * compare the arriving input against the guess that was used, and skip the
   * replay when they agree. It was built, measured, and dropped.
   *
   * Not because it was shown to be wrong. It was tested over 1200 ticks at 12%
   * loss across several seeds and confirmed history stayed identical, so as far
   * as the tests can tell it is fine. It was dropped because its correctness
   * argument is subtle and the unconditional version's is one line: the state
   * is whatever the known inputs produce. `predictRemote` steps over holes, so
   * filling one changes what later ticks would predict even when the hole's own
   * value was guessed right, and reasoning about whether that can survive into
   * confirmed history takes real effort. Replaying eight ticks of integer Pong
   * costs nothing measurable. Simple and provable beat clever and probably
   * fine, on the one property this whole repo exists to hold.
   *
   * Returns true if a replay happened, which the page surfaces.
   */
  addRemoteInput(tick: number, input: Input): boolean {
    const known = this.inputs[this.remote];
    const previous = known.get(tick);

    // Inputs are immutable once known, so a repeat is genuinely nothing to do.
    // This is the common case by far, since every packet carries eight of them.
    if (previous !== undefined) return false;

    known.set(tick, input);

    // Not yet simulated: it arrived before it was needed, which is the happy
    // case and the one redundancy is trying to produce.
    if (tick > this.current.tick) return false;

    this.rollbackTo(tick);
    return true;
  }

  private rollbackTo(tick: number): void {
    const from = Math.max(0, tick - 1);
    const snapshot = this.states.get(from);
    if (!snapshot) {
      // A correction arrived for a tick whose snapshot is gone, so it cannot be
      // applied. Returning quietly here was the original bug: the peer keeps
      // playing with a state it knows to be wrong, and the two games differ
      // from that moment on with nothing reporting it. Counting it makes the
      // failure visible on the page and in the tests, which is the whole
      // reason `desyncs` exists rather than a silent `return`.
      this.stats.desyncs += 1;
      return;
    }

    const depth = this.current.tick - from;
    this.stats.rollbacks += 1;
    this.stats.lastRollbackFrom = from;
    if (depth > this.stats.deepestRollback) this.stats.deepestRollback = depth;

    const target = this.current.tick;
    this.current = cloneState(snapshot);
    while (this.current.tick < target) {
      this.simulateOne();
    }
  }

  private simulateOne(): void {
    const next = this.current.tick + 1;
    const localInput = this.inputs[this.local].get(next) ?? NEUTRAL_INPUT;

    const stored = this.inputs[this.remote].get(next);
    const remoteInput = stored ?? this.predictRemote(next);

    const in0 = this.local === 0 ? localInput : remoteInput;
    const in1 = this.local === 0 ? remoteInput : localInput;

    this.current = step(this.current, in0, in1);
    this.states.set(this.current.tick, cloneState(this.current));
    this.prune();
  }

  /**
   * Advance one tick, unless doing so would put us further ahead of confirmed
   * input than a rollback could ever recover.
   *
   * Stalling is the correct behaviour at that point. Simulating on regardless
   * would mean a correction that cannot be applied, and two peers quietly
   * showing different games is far worse than one frame of hitching.
   */
  advance(): boolean {
    if (this.current.tick - this.confirmedThrough() >= MAX_ROLLBACK) {
      this.stats.stalls += 1;
      return false;
    }
    this.simulateOne();
    this.recomputeStats();
    return true;
  }

  private confirmedThrough(): number {
    const remote = this.inputs[this.remote];
    let t = this.confirmed;
    while (remote.has(t + 1)) t += 1;
    this.confirmed = t;
    return t;
  }

  private recomputeStats(): void {
    this.stats.confirmedTick = this.confirmedThrough();
    this.stats.predictedTicks = Math.max(0, this.current.tick - this.stats.confirmedTick);
  }

  /** Keep the histories bounded. A session runs for minutes; the maps must not. */
  private prune(): void {
    const keep = this.current.tick - MAX_ROLLBACK * 4;
    if (keep <= 0) return;
    for (const map of [this.states, this.inputs[0], this.inputs[1]]) {
      for (const t of map.keys()) if (t < keep) map.delete(t);
    }
  }
}
