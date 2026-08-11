# rally

**English** · [Deutsch](./README.de.md)

Two browsers, one ball, and nothing in between.

**[Play it](https://arsalanrc.github.io/rally/)**

Two people play this over the internet with no server in the middle. Not a cheap
one, not a free tier, none. The handshake is one code each, pasted into a chat
window, and after that the browsers talk to each other directly.

The game is Pong. The game is not the point.

## The argument

Lockstep holds a frame until the other player's input arrives. Forty
milliseconds away, that is forty milliseconds of lag on your own paddle, and
yours is the one you are watching the whole time. It feels bad straight away.

So this never waits. Your input plays at once and the opponent's is guessed. The
guess is simply the last input that arrived, which is nearly always right,
because a hand does not turn a paddle around inside forty milliseconds. When it
is wrong the simulation rewinds to that tick and replays with the truth.

You can watch it happen. The page counts rollbacks, the deepest one so far, how
many ticks are still predicted and how many are confirmed. Under the board a
ribbon draws one bar per tick, coloured by which of those it is. A correction
turns the bars it rewrites amber for a moment.

## The three parts worth knowing about

**Nothing in the simulation is allowed to drift.** Two browsers must reach the
same state from the same inputs, or the ball is somewhere else on each screen
and there is no game left. So the whole simulation is integers, scaled by a
thousand. Doubles would in fact be reproducible, since IEEE 754 rounds the four
operations and `sqrt` correctly. `Math.sin`, `Math.cos` and `Math.pow` are the
problem: the spec allows implementation-defined precision, so two engines can
differ in the last bit. Keeping a list of which functions are safe is a worse
plan than using none of them. The serve direction comes from a seeded generator
that lives in the state, and nothing anywhere reads the clock.

**Prediction handles latency and does nothing whatsoever about loss.** Those are
two different problems and it took a test to see it. Prediction covers the gap
while a packet is in the air, and when it lands the simulation corrects. If the
packet never lands there is nothing to correct to. The local peer keeps its
guess forever while the remote peer has the truth, and the two games drift apart
with both screens looking fine. So every packet carries the last eight inputs as
well as the current one. Redundancy rather than retransmission, because an
input that arrives 200ms late is worthless at 60Hz.

**Two peers only ever agree on confirmed history.** Above that frontier both
sides are guessing what the other will do next, and those guesses are meant to
differ. That is the mechanism, not a fault in it. Asserting that two live states
match is asserting that the netcode is switched off, which cost an afternoon
before the tests said it in one line.

## What it will not do

**There is no relay.** About one pair in ten sits behind a NAT that will not
open without one. Hosting a TURN server costs money and would end the claim this
repo makes, so that pair plays on one device instead. The page offers that mode.

**STUN is a server, and pretending otherwise would be a lie.** A browser learns
its own public address by asking one. Without that you get host candidates only,
so the game works on a LAN and nowhere else. It is a single request that
returns an address. No game data touches it, it holds no state, and the list is
replaceable with your own or with nothing.

**The handshake is manual.** Somebody has to carry the code from one browser to
the other. A chat window does it. A signalling server would do it too, and then
there would be a server to keep alive.

## The handshake code

Scan a code, or send a link. Nobody copies anything.

```
https://arsalanrc.github.io/rally/#j=r2o3b.AARZdWhXGENrSkZsa3hBUHBlKzFSVHBpanY…
```

Open it and the game starts the handshake with the code already in, makes the
reply, and hands you a second link to send back. The fragment never leaves the
browser, which suits a repo with nothing to send it to.

Two devices in the same room skip the messenger: the host shows a QR, the guest
points their own camera at it, and the page opens. The encoder is in `src/qr`,
written out rather than installed, because one package would have ended the
zero-dependency claim. A wrong QR encoder does not throw. It makes a neat square
that no camera reads, so this one was checked against the browser's own
`BarcodeDetector` at every version it supports. That found two bugs no unit test
would have.

**The code is 177 characters, down from 999.** Almost none of an SDP carries
information. A data-channel offer is the same boilerplate every time. What
actually differs is the ICE credentials, the fingerprint, which way round the
handshake goes, and the addresses. Those get packed into bytes and the SDP is
rebuilt on the other side. Chrome writes its host candidate as a 36-character
mDNS name, which is 16 bytes. An IPv6 candidate is 37 characters, also 16 bytes,
and that one mattered most.

**It cannot be a four-character room code.** The fingerprint is a SHA-256 of a
certificate the browser generated. Neither peer chooses it, it does not
compress, and without it there is nothing to check the DTLS handshake against.
Add the credentials and one address and ninety bytes is the floor. A short code
is only possible if something stores the blob and hands out the key, and that
something is a server.

Rewriting an SDP this code did not write is a real risk. So the sender checks
its own work: it decodes the code it just made and hands the result to a
throwaway `RTCPeerConnection`. If that browser will not parse it, the long form
goes out instead. Either box takes a link or a bare code, and finds it inside a
pasted chat message either way.

## Run it locally

Node 18 or newer, and pnpm.

```bash
git clone https://github.com/ArsalanRC/rally.git
cd rally && pnpm install
pnpm test
```

The page needs the engine compiled to ES modules first:

```bash
pnpm build:site
python3 -m http.server 8080 --directory site
```

Two machines on the same network can play with the STUN list emptied, since host
candidates are enough there.

**No runtime dependencies.** `typescript` and `vitest` are the whole
`devDependencies` block. 106 tests on Node 18, 20 and 22.

## Author

Arsalan Khadim, software architect and full-stack engineer.

- [Portfolio](https://arsalanrc.github.io)
- [LinkedIn](https://www.linkedin.com/in/muhammad-arsalan-khadim-b87550259/)
- [GitHub](https://github.com/ArsalanRC)

## Licence

MIT. See [LICENSE](./LICENSE).
