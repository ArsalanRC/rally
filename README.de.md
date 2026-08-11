# rally

[English](./README.md) · **Deutsch**

Zwei Browser, ein Ball, nichts dazwischen.

**[Spielen](https://arsalanrc.github.io/rally/)**

Zwei Leute spielen das übers Internet, ohne Server dazwischen. Kein günstiger,
kein Free Tier, gar keiner. Der Handshake ist ein Code pro Seite, eingefügt ins
Chatfenster, danach reden die Browser direkt miteinander.

Das Spiel ist Pong. Um das Spiel geht es nicht.

## Das Argument

Lockstep hält jeden Frame an, bis die Eingabe des Gegners da ist. Bei vierzig
Millisekunden Abstand hängt dein eigenes Paddle vierzig Millisekunden hinterher,
und genau darauf schaust du die ganze Zeit. Das fällt sofort auf.

Also wird hier nie gewartet. Deine Eingabe läuft sofort, die des Gegners wird
geraten. Geraten wird schlicht die letzte Eingabe, die ankam, und die stimmt fast
immer, denn eine Hand dreht ein Paddle nicht innerhalb von vierzig Millisekunden
um. Stimmt sie nicht, spult die Simulation auf diesen Tick zurück und rechnet
ihn mit der Wahrheit neu.

Man kann dabei zusehen. Die Seite zählt Rollbacks, den tiefsten bisher, wie viele
Ticks noch vorhergesagt sind und wie viele bestätigt. Unter dem Spielfeld
zeichnet ein Band einen Balken pro Tick, eingefärbt nach genau diesem Zustand.
Eine Korrektur lässt die Balken, die sie überschreibt, kurz gelb aufleuchten.

## Die drei Stellen, die man kennen sollte

**In der Simulation darf nichts driften.** Beide Browser müssen aus denselben
Eingaben denselben Zustand berechnen, sonst liegt der Ball auf jedem Bildschirm
woanders und es gibt kein Spiel mehr. Deshalb rechnet die Simulation
ausschließlich mit Ganzzahlen, skaliert mal tausend. Doubles wären eigentlich
reproduzierbar, denn IEEE 754 rundet die vier Grundrechenarten und `sqrt`
korrekt. Das Problem sind `Math.sin`, `Math.cos` und `Math.pow`: die Spezifikation
erlaubt implementierungsabhängige Genauigkeit, zwei Engines dürfen sich also im
letzten Bit unterscheiden. Eine Liste zu pflegen, welche Funktionen sicher sind,
ist der schlechtere Plan. Die Aufschlagrichtung kommt aus einem Generator mit
Seed, der Teil des Zustands ist, und nirgendwo wird die Uhr gelesen.

**Vorhersage löst Latenz und gegen Verlust hilft sie gar nicht.** Das sind zwei
verschiedene Probleme, und erst ein Test hat das gezeigt. Vorhersage überbrückt
die Zeit, während ein Paket unterwegs ist, und beim Eintreffen korrigiert die
Simulation. Kommt das Paket nie an, gibt es nichts zu korrigieren. Die lokale
Seite behält ihre Vermutung für immer, die andere hat die Wahrheit, und die
beiden Spiele laufen auseinander, während beide Bildschirme in Ordnung aussehen.
Deshalb trägt jedes Paket die letzten acht Eingaben mit. Die Lösung ist
Redundanz und nicht Neuübertragung, denn eine Eingabe, die 200ms zu spät kommt,
ist bei 60Hz wertlos.

**Zwei Peers sind sich immer nur über bestätigte Historie einig.** Oberhalb
davon raten beide Seiten, was die andere als Nächstes tut, und diese Vermutungen
sollen sich unterscheiden. Das ist der Mechanismus, kein Fehler darin. Zu
behaupten, die beiden Live-Zustände müssten übereinstimmen, heißt zu behaupten,
der Netcode sei abgeschaltet. Das hat einen Nachmittag gekostet, bevor die Tests
es in einer Zeile gesagt haben.

## Was es nicht kann

**Es gibt kein Relay.** Etwa ein Paar von zehn sitzt hinter einem NAT, das ohne
Relay nicht aufgeht. Ein TURN-Server kostet Geld und würde die Aussage dieses
Repos kippen, also spielt dieses Paar eben zu zweit an einem Gerät. Diesen Modus
gibt es auf der Seite.

**STUN ist ein Server, und alles andere zu behaupten wäre gelogen.** Ein Browser
erfährt seine eigene öffentliche Adresse, indem er dort nachfragt. Ohne das
bekommt man nur Host-Kandidaten, das Spiel läuft also im LAN und sonst nirgends.
Es ist eine einzige Anfrage, die eine Adresse zurückgibt. Keine Spieldaten gehen
darüber, der Dienst hält keinen Zustand, und die Liste lässt sich austauschen
oder leeren.

**Der Handshake ist Handarbeit.** Irgendjemand muss den Code von einem Browser
zum anderen tragen. Ein Chatfenster reicht. Ein Signalling-Server könnte das
auch, und dann gäbe es einen Server, der laufen muss.

## Der Handshake-Code

Eine ununterbrochene Zeile, rund 730 Zeichen, und lesbar:

```
rally1.o.1s8hcee.v=0~no=- 5293674749075900571 2 IN IP4 127.0.0.1~ns=-~nt=0 0~n...
```

Es ist das SDP mit herausmaskierten Zeilenumbrüchen, kein Base64 und nicht
komprimiert. Base64 würde den Code um ein Drittel aufblähen, ohne etwas zu
bringen. Ein Kompressor ist eine weitere Stelle, die bei genau einem Browser
subtil falsch sein kann. Zwei Escape-Regeln reichen, und beide Richtungen sind
exakt.

Eine Zeile ist wichtig, weil Mail- und Chatfenster mehrzeilige Blöcke gern neu
umbrechen. Jeder Zeilenumbruch in einem ankommenden Code ist damit Schaden und
nie Inhalt, also entfernt der Decoder ihn und das Einfügen klappt trotzdem.

## Lokal starten

Node 18 oder neuer, dazu pnpm.

```bash
git clone https://github.com/ArsalanRC/rally.git
cd rally && pnpm install
pnpm test
```

Für die Seite muss die Engine erst zu ES-Modulen kompiliert werden:

```bash
pnpm build:site
python3 -m http.server 8080 --directory site
```

Zwei Rechner im selben Netz spielen auch mit leerer STUN-Liste, dort reichen
Host-Kandidaten.

**Keine Laufzeitabhängigkeiten.** `typescript` und `vitest` sind der komplette
`devDependencies`-Block. 66 Tests auf Node 18, 20 und 22.

## Autor

Arsalan Khadim, Software-Architekt und Full-Stack-Entwickler.

- [Portfolio](https://arsalanrc.github.io)
- [LinkedIn](https://www.linkedin.com/in/muhammad-arsalan-khadim-b87550259/)
- [GitHub](https://github.com/ArsalanRC)

## Lizenz

MIT. Siehe [LICENSE](./LICENSE).
