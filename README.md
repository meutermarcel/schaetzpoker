# Schätz-Poker – Heiligabend-Edition

Ein Familienspiel aus Schätzfragen und Poker. Alle tippen geheim eine Schätzung ins Handy, dann wird gesetzt, geblufft und gezittert. Nach jeder Setzrunde kommt ein Hinweis, zum Schluss die Antwort. Wer am Ende noch drin ist und am nächsten dran liegt, gewinnt den Pot.

## Spielen (Website, nichts installieren)

1. Am Fernseher, Laptop oder Tablet **https://meutermarcel.github.io/schaetzpoker/** öffnen. Das ist der große Bildschirm.
2. Alle scannen den QR-Code mit der Handykamera oder öffnen die Adresse und geben den **Spielcode** ein.
3. Namen eingeben, am großen Bildschirm auf **„Spiel starten“** klicken.

Die Handys können im WLAN oder über mobile Daten mitspielen. Der große Bildschirm muss die ganze Zeit offen bleiben, denn dort läuft das Spiel.

## Ablauf einer Frage

1. Alle schätzen geheim auf dem Handy.
2. Setzrunde wie beim Poker (Small und Big Blind, Aussteigen, Mitgehen oder Schieben, Erhöhen, All-in).
3. Hinweis 1, dann Setzrunde. Hinweis 2, dann Setzrunde. Antwort, dann letzte Setzrunde.
4. Auflösung: Die Schätzungen landen auf einem Zahlenstrahl, und wer am nächsten dran ist, gewinnt (mit Nebentöpfen bei All-in).

## Inhalt

| Ordner | Was |
|---|---|
| `/` | Website-Version für GitHub Pages: `index.html` ist der große Bildschirm, `play.html` das Handy |
| `laptop-version/` | Version mit kleinem Python-Server für das Heimnetz (ohne Internet spielbar) |
| `einzelgeraet/` | Erste Version: ein Gerät, das herumgereicht wird |

### Technik der Website

- `engine.js`: Spielregeln. Sie laufen im Browser des großen Bildschirms, und der Spielstand wird dort gespeichert.
- `net.js`: Verbindung über einen öffentlichen MQTT-Broker (HiveMQ, Ersatz EMQX). Jedes Spiel hat einen eigenen Code. Jedes Handy bekommt seine eigene, geheime Ansicht, deshalb sieht niemand die Schätzungen der anderen vor der Auflösung.
- `fragen.js`: 43 eingebaute Fragen. Eigene Fragen trägst du in der Lobby unter „Einstellungen“ ein, im Format `Frage | Hinweis 1 | Hinweis 2 | Antwort | Einheit`.

Frohe Weihnachten!
