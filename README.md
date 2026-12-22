# Schätz-Poker – Heiligabend-Edition

Ein Familienspiel aus Schätzfragen und Poker. Alle tippen geheim eine Schätzung ins Handy, dann wird gesetzt, geblufft und gezittert. Nach jeder Setzrunde kommt ein Hinweis, zum Schluss die Antwort. Wer am Ende noch drin ist und am nächsten dran liegt, gewinnt den Pot.

## Spielen (Website, nichts installieren)

1. Am Fernseher, Laptop oder Tablet **https://meutermarcel.github.io/schaetzpoker/** öffnen. Das ist der große Bildschirm.
2. Alle scannen den QR-Code mit der Handykamera oder öffnen die Adresse und geben den **Spielcode** ein.
3. Namen eingeben, am großen Bildschirm auf **„Spiel starten“** klicken.

Die Handys können im WLAN oder über mobile Daten mitspielen. Der große Bildschirm muss die ganze Zeit offen bleiben, denn dort läuft das Spiel.

## Eigene Seite auf Render.com (gratis Server)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/meutermarcel/schaetzpoker)

1. Auf den Knopf oben klicken und mit GitHub bei Render anmelden. Das ist kostenlos, eine Kreditkarte ist für den Free-Plan nicht nötig.
2. **„Apply“** bzw. **„Deploy Blueprint“** klicken. Render liest `render.yaml` und startet den Python-Server aus `laptop-version/`.
3. Nach 1–2 Minuten ist die Seite unter `https://schaetzpoker-xxxx.onrender.com` erreichbar. Die genaue Adresse steht im Render-Dashboard.
   - Großer Bildschirm: `https://…onrender.com/tv`
   - Handys: QR-Code auf dem großen Bildschirm scannen.

Hinweise zum Gratis-Plan:
- Nach 15 Minuten ohne Besuch schläft der Server ein, und das erste Öffnen dauert dann bis zu einer Minute. Öffne `/tv` deshalb ein paar Minuten vor dem Spiel. Solange der große Bildschirm offen ist, bleibt der Server wach.
- Schläft der Server ein, ist der Spielstand weg. Während des Spiels passiert das nicht.
- Der erste Bildschirm, der `/tv` öffnet, wird Spielleitung. Ein anderer Bildschirm kann die Leitung auf Nachfrage übernehmen.

## Ablauf einer Frage

1. Alle schätzen geheim auf dem Handy.
2. Setzrunde wie beim Poker (Small und Big Blind, Aussteigen, Mitgehen oder Schieben, Erhöhen, All-in).
3. Hinweis 1, dann Setzrunde. Hinweis 2, dann Setzrunde. Antwort, dann letzte Setzrunde.
4. Auflösung: Die Schätzungen landen auf einem Zahlenstrahl, und wer am nächsten dran ist, gewinnt (mit Nebentöpfen bei All-in).

Vor dem ersten Spiel erklärt der große Bildschirm das Spiel in sechs kurzen Schritten. Man kann sie überspringen und in der Lobby über „So geht’s“ jederzeit wieder ansehen.

Weitere Regeln:
- Alle starten mit 10.000 Coins. Zum Schätzen gibt es 60 Sekunden, bei der ersten Frage doppelt so viel. Wenn die Zeit um ist, entscheidet die Spielleitung, ob es ohne die Fehlenden weitergeht.
- In jeder Setzrunde beginnt dieselbe Person: die nach dem Big Blind.
- Wer aussteigt, dessen Schätzung bleibt geheim.
- Zwischen zwei Fragen kann man auf dem Handy Coins verschenken. Wer keine mehr hatte, ist damit wieder dabei.
- Coins, Blinds, Schätzzeit und Zahl der Fragen stehen in den Einstellungen. Dort kann man auch spielen, bis nur noch eine Person Coins hat.

## Inhalt

| Ordner | Was |
|---|---|
| `/` | Website-Version für GitHub Pages: `index.html` ist der große Bildschirm, `play.html` das Handy |
| `laptop-version/` | Python-Server: läuft auf dem Laptop im Heimnetz (ohne Internet) oder auf Render.com (`render.yaml`) |
| `pc/` | PC-Version ohne Handys: allein gegen Computer-Gegner oder zu mehreren an einem PC. Eine einzige Datei, läuft auch ohne Internet. Online: https://meutermarcel.github.io/schaetzpoker/pc/ |
| `einzelgeraet/` | Erste Version: ein Gerät, das herumgereicht wird |

### Technik der Website

- `engine.js`: Spielregeln. Sie laufen im Browser des großen Bildschirms, und der Spielstand wird dort gespeichert.
- `net.js`: Verbindung über einen öffentlichen MQTT-Broker (HiveMQ und EMQX gleichzeitig). Jedes Spiel hat einen eigenen Code. Jedes Handy bekommt seine eigene, geheime Ansicht, deshalb sieht niemand die Schätzungen der anderen vor der Auflösung.
- `fragen.js`: 558 eingebaute Fragen aus 16 Kategorien (Weihnachten, Film, Musik, Geschichte, Persönlichkeiten, Geografie, Bauwerke, Natur, Sport, Wissenschaft …). Eigene Fragen trägst du in der Lobby unter „Einstellungen“ ein, im Format `Frage | Hinweis 1 | Hinweis 2 | Antwort | Einheit`.

Frohe Weihnachten!
