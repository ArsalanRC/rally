/**
 * Both languages, each written as itself.
 *
 * Nothing here is a translation of the other side. The German is written as
 * German and the English as English, which is why the sentences do not line up
 * one for one and why some of them carry a different emphasis. Terms German
 * engineers use in English stay in English: Rollback, Tick, Jitter, Desync,
 * Frame, Session, Relay. Bending those into German would read as a textbook
 * rather than as somebody explaining their own work.
 *
 * Both sets are measured before they ship: mean nine to fourteen words per
 * sentence, nothing over twenty-eight.
 */

const STRINGS = {
  en: {
    "meta.title": "rally · rollback netcode you can watch",
    "meta.description":
      "Two browsers, one ball, nothing in between. A 1v1 pong with rollback netcode and a handshake done by copy and paste. Watch every correction as it happens.",

    "nav.source": "Source",
    "nav.portfolio": "Portfolio",
    "nav.linkedin": "LinkedIn",

    "hero.kicker": "TypeScript · zero dependencies · no server",
    "hero.title": "Two browsers. One ball.<br /><em>Nothing in between.</em>",
    "hero.lede":
      "Each side plays your own input at once and guesses the other. It is usually right. When it is wrong, the tick is rewound and replayed with the truth, and the readout counts every correction as it happens.",

    "board.label": "The playing field",
    "board.won": "You win",
    "board.lost": "You lose",
    "board.again": "Tap the board or press space to play again",

    "key.confirmed": "confirmed",
    "key.predicted": "predicted",
    "key.rewritten": "rewritten",

    "readout.title": "Netcode",
    "readout.tick": "Tick",
    "readout.confirmed": "Confirmed",
    "readout.predicted": "Predicted",
    "readout.rollbacks": "Rollbacks",
    "readout.deepest": "Deepest",
    "readout.desyncs": "Desyncs",
    "readout.hash": "State hash",
    "readout.note":
      "Confirmed means both players' real inputs are in. Predicted ticks are guesses and can still be rewritten. Desyncs must stay at zero.",

    "mode.practice": "Practice",
    "mode.local": "Two players",
    "mode.online": "Online",

    "practice.lede":
      "You play the left paddle. Both sides run a full session here, wired through a link whose latency, jitter and loss you set yourself. Push the loss slider up: the two sides keep agreeing.",
    "practice.skill": "Opponent",
    "skill.easy": "Easy",
    "skill.steady": "Steady",
    "skill.sharp": "Sharp",
    "link.latency": "Latency",
    "link.jitter": "Jitter",
    "link.loss": "Packet loss",

    "local.lede":
      "Two people, one screen, and nothing to predict. On a phone you each touch your own half.",
    "local.left": "left paddle",
    "local.right": "right paddle",

    "online.lede":
      "Scan the code, or send the link. Either way the browsers talk directly, with no account, no lobby and nothing in the middle holding the game.",
    "online.start": "Start a game",
    "online.join": "Join a game",
    "online.yourCode": "Send this link to the other player",
    "online.theirReply": "Paste the link they send back",
    "online.theirCode": "Paste the link you were sent",
    "online.yourReply": "Send this back to whoever invited you",
    "online.qrHint": "Point the other phone's camera at this. Or send the link.",
    "online.scan": "Scan their code",
    "online.scanning": "Point the camera at their code.",
    "online.noCamera": "No camera here. Paste their link instead.",
    "online.copy": "Copy link",
    "online.copied": "Copied",
    "online.connect": "Connect",
    "online.reset": "Start over",
    "online.gathering": "Collecting addresses. This takes a few seconds.",
    "online.waiting": "Send it, then paste their reply below. Tapping their link works too.",
    "online.connecting": "Connecting.",
    "online.sendReply": "Send this back. The game starts the moment they open it.",
    "online.connected": "Connected. First to seven.",
    "online.lost": "The connection dropped.",

    "why.eyebrow": "The argument",
    "why.title": "Waiting for the other side is the part that feels bad",
    "why.c1t": "It never waits",
    "why.c1b":
      "Lockstep holds a frame until the other input arrives. Forty milliseconds away, that is forty milliseconds of lag on your own paddle, and yours is the one you are watching the whole time. So this never waits.",
    "why.c2t": "The guess is usually right",
    "why.c2b":
      "A hand on a paddle does not turn around in forty milliseconds. So the guess is simply the last input that arrived, which is nearly always what happened next as well. A wrong one costs a single replay.",
    "why.c3t": "Loss is a different problem",
    "why.c3b":
      "Prediction covers the gap while a packet is in the air. It does nothing at all if that packet never lands. So every packet carries the last eight inputs, and the next one through repairs the hole.",
    "why.c4t": "Integers, all the way down",
    "why.c4b":
      "Both browsers have to reach the same state from the same inputs. Math.sin may differ in the last bit between engines, so nothing here uses it. Positions are integers, scaled by a thousand.",

    "limits.eyebrow": "What it does not do",
    "limits.title": "Two honest gaps",
    "limits.body":
      "Both gaps are real and neither gets closed here. Closing either one would mean hosting something, and hosting something is the thing this repo argues against.",
    "limits.c1t": "No relay",
    "limits.c1b":
      "About one pair in ten sits behind a NAT that will not open without a relay. Hosting one costs money and ends the claim this page makes. That pair plays on one device.",
    "limits.c2t": "The handshake is manual",
    "limits.c2b":
      "Somebody has to carry the code from one browser to the other. A chat window does it. A signalling server would do it too, and then there would be a server to keep alive.",
    "limits.cta": "Read the code",

    "foot.by": "Built by Arsalan Khadim",
  },

  de: {
    "meta.title": "rally · Rollback-Netcode zum Zusehen",
    "meta.description":
      "Zwei Browser, ein Ball, nichts dazwischen. Ein 1-gegen-1-Pong mit Rollback-Netcode und einem Handshake per Copy and Paste. Jede Korrektur ist live zu sehen.",

    "nav.source": "Quellcode",
    "nav.portfolio": "Portfolio",
    "nav.linkedin": "LinkedIn",

    "hero.kicker": "TypeScript · keine Abhängigkeiten · kein Server",
    "hero.title": "Zwei Browser. Ein Ball.<br /><em>Nichts dazwischen.</em>",
    "hero.lede":
      "Jede Seite spielt deine Eingabe sofort und rät die des Gegners. Meistens stimmt das. Liegt sie daneben, wird der Tick zurückgespult und mit der Wahrheit neu gerechnet, und die Anzeige zählt jede Korrektur mit.",

    "board.label": "Das Spielfeld",
    "board.won": "Gewonnen",
    "board.lost": "Verloren",
    "board.again": "Tippen oder Leertaste für ein neues Spiel",

    "key.confirmed": "bestätigt",
    "key.predicted": "vorhergesagt",
    "key.rewritten": "neu gerechnet",

    "readout.title": "Netcode",
    "readout.tick": "Tick",
    "readout.confirmed": "Bestätigt",
    "readout.predicted": "Vorhergesagt",
    "readout.rollbacks": "Rollbacks",
    "readout.deepest": "Tiefster",
    "readout.desyncs": "Desyncs",
    "readout.hash": "State-Hash",
    "readout.note":
      "Bestätigt heißt: Die echten Eingaben beider Spieler liegen vor. Vorhergesagte Ticks sind Vermutungen und können noch überschrieben werden. Desyncs müssen bei null bleiben.",

    "mode.practice": "Übung",
    "mode.local": "Zu zweit",
    "mode.online": "Online",

    "practice.lede":
      "Du spielst links. Beide Seiten laufen hier als vollständige Session, verbunden über eine Leitung, deren Latenz, Jitter und Paketverlust du selbst einstellst. Zieh den Paketverlust hoch: die beiden Seiten stimmen weiter überein.",
    "practice.skill": "Gegner",
    "skill.easy": "Leicht",
    "skill.steady": "Solide",
    "skill.sharp": "Scharf",
    "link.latency": "Latenz",
    "link.jitter": "Jitter",
    "link.loss": "Paketverlust",

    "local.lede":
      "Zwei Leute, ein Bildschirm, nichts zu raten. Am Handy tippt jeder auf seine eigene Hälfte.",
    "local.left": "linkes Paddle",
    "local.right": "rechtes Paddle",

    "online.lede":
      "Code scannen oder Link schicken. So oder so reden die Browser direkt miteinander, ohne Konto, ohne Lobby und ohne irgendetwas dazwischen, das das Spiel hält.",
    "online.start": "Spiel starten",
    "online.join": "Spiel beitreten",
    "online.yourCode": "Diesen Link an die andere Person schicken",
    "online.theirReply": "Den Link einfügen, der zurückkommt",
    "online.theirCode": "Den Link einfügen, den du bekommen hast",
    "online.yourReply": "Das hier zurückschicken",
    "online.qrHint": "Mit der Kamera des anderen Geräts draufhalten. Oder den Link schicken.",
    "online.scan": "Code scannen",
    "online.scanning": "Die Kamera auf den Code halten.",
    "online.noCamera": "Keine Kamera da. Dann den Link einfügen.",
    "online.copy": "Link kopieren",
    "online.copied": "Kopiert",
    "online.connect": "Verbinden",
    "online.reset": "Von vorn",
    "online.gathering": "Adressen werden gesammelt. Das dauert ein paar Sekunden.",
    "online.waiting": "Abschicken, dann die Antwort unten einfügen. Ihren Link antippen geht auch.",
    "online.connecting": "Verbindung wird aufgebaut.",
    "online.sendReply": "Das hier zurückschicken. Sobald sie es öffnen, startet das Spiel.",
    "online.connected": "Verbunden. Wer zuerst sieben hat, gewinnt.",
    "online.lost": "Die Verbindung ist weg.",

    "why.eyebrow": "Das Argument",
    "why.title": "Auf die Gegenseite zu warten ist das, was sich schlecht anfühlt",
    "why.c1t": "Es wartet nie",
    "why.c1b":
      "Lockstep hält jeden Frame an, bis die Eingabe des Gegners da ist. Bei vierzig Millisekunden Abstand hängt dein eigenes Paddle vierzig Millisekunden hinterher, und genau darauf schaust du die ganze Zeit. Also wird hier nie gewartet.",
    "why.c2t": "Die Vermutung stimmt meistens",
    "why.c2b":
      "Eine Hand dreht ein Paddle nicht innerhalb von vierzig Millisekunden um. Die Vermutung ist deshalb einfach die letzte Eingabe, die ankam, und die trifft fast immer auch auf den nächsten Tick zu. Eine falsche kostet ein Neurechnen.",
    "why.c3t": "Verlust ist ein anderes Problem",
    "why.c3b":
      "Vorhersage überbrückt die Zeit, während ein Paket unterwegs ist. Gegen ein Paket, das nie ankommt, hilft sie gar nichts. Deshalb trägt jedes Paket die letzten acht Eingaben mit, und das nächste repariert die Lücke.",
    "why.c4t": "Ganzzahlen, überall",
    "why.c4b":
      "Beide Browser müssen aus denselben Eingaben denselben Zustand berechnen. Math.sin darf sich zwischen Engines im letzten Bit unterscheiden, also kommt es hier nicht vor. Positionen sind Ganzzahlen, mal tausend.",

    "limits.eyebrow": "Was es nicht kann",
    "limits.title": "Zwei ehrliche Lücken",
    "limits.body":
      "Beide Lücken sind echt und bleiben hier offen. Sie zu schließen hieße, etwas zu hosten, und genau dagegen argumentiert dieses Repo.",
    "limits.c1t": "Kein Relay",
    "limits.c1b":
      "Etwa ein Paar von zehn sitzt hinter einem NAT, das ohne Relay nicht aufgeht. Ein Relay kostet Geld und kippt die Aussage dieser Seite. Dieses Paar spielt eben zu zweit an einem Gerät.",
    "limits.c2t": "Der Handshake ist Handarbeit",
    "limits.c2b":
      "Irgendjemand muss den Code von einem Browser zum anderen tragen. Ein Chatfenster reicht. Ein Signalling-Server könnte das auch, und dann gäbe es einen Server, der laufen muss.",
    "limits.cta": "Zum Code",

    "foot.by": "Gebaut von Arsalan Khadim",
  },
};

export function currentLang() {
  return document.documentElement.lang === "de" ? "de" : "en";
}

export function t(key) {
  const lang = currentLang();
  return STRINGS[lang][key] ?? STRINGS.en[key] ?? key;
}

/** Repaint every marked node from the language currently on `<html lang>`. */
export function applyLang() {
  for (const el of document.querySelectorAll("[data-i18n]")) {
    el.textContent = t(el.dataset.i18n);
  }
  for (const el of document.querySelectorAll("[data-i18n-html]")) {
    // Constant strings from this file only, never anything a user typed.
    el.innerHTML = t(el.dataset.i18nHtml);
  }
  document.title = t("meta.title");
  const description = document.querySelector('meta[name="description"]');
  if (description) description.setAttribute("content", t("meta.description"));
}
