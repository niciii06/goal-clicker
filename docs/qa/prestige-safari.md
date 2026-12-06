# Prestige auf iPhone und iPad (Safari): Abnahme von Hand

Stand 6. Dezember 2026, main 55ea024. Gehört zum Notion P0 «Prestige: Spezialkarten, gewählte Karte und Reset korrekt behandeln». Regeln: `docs/prestige.md`.

## Was schon belegt ist und was nicht

| Bereich | Stand |
|---|---|
| Regeln (Reset, Sperren, +10 % je Prestige, alte Spielstände ohne `runHighestDivision`) | automatisch getestet: `tests/prestige.test.ts`, `tests/prestige-reset.test.ts`, `tests/prestige-unlocks.test.ts` |
| Prestige, Abbrechen, Doppeltippen und Neuladen im Browser | Chromium Smoke Tests in `tests/browser/smoke.test.ts` |
| Import eines alten und eines neuen Prestige Spielstands über «Spielstand aus Datei laden» | Chromium Smoke Test «save file import …» |
| Linux WebKit (Playwright, Simulation) | Der Webprozess stürzt beim **zweiten** Neuladen ab, wenn die Seite vorher einen Verlaufseintrag mit `history.pushState` angelegt hat (z.B. durch Antippen von «Spiele»). Das passiert genauso ohne Prestige und auf einer leeren Seite ohne App Code, in Chromium nie. Es ist ein Fehler dieser WebKit Version, kein Fehler der App. |
| Gespeicherter Spielstand | In allen Läufen (WebKit und Chromium, mit und ohne Absturz) korrekt: nach Prestige Prestige 1, Liga 15, Upgrades auf Stufe 0, Tore auf 0, Album und Statistik erhalten. Ein neuer Tab startet normal. |
| Echtes Safari auf iPhone und iPad | **ungeprüft**. Dafür ist diese Checkliste. |

## Ligabezeichnung

Im Spiel steht immer «Liga N». Liga 15 ist die unterste Liga, dort beginnt jedes neue Spiel und jeder neue Prestige Lauf. Liga 1 ist die oberste, Platz 1 dort ist die Hall of Fame. Im Code zählt `seasonMode.division` umgekehrt (`leagueForTier`: Stufe 15 wird als Liga 1 angezeigt). Diese Checkliste nennt nur, was auf dem Bildschirm steht.

## Testspielstände (synthetisch, ohne Spielerdaten)

In `docs/qa/prestige-safari/`, beide im Format von «Spielstand als Datei sichern»:

* `hall-of-fame-prestige-bereit.json`: Hall of Fame in Liga 1, noch nie Prestige, 5 Bio. Tore, 122 Karten (mit GOAT Nicu und Mätthu), Club Office Stufen 12 / 30 / 2.
* `alter-prestige-spielstand.json`: ein Spielstand, der Prestige 1 schon vor dem Feld `runHighestDivision` gemacht hat. Jetzt Liga 13, beste Liga 1, 2 Bio. Tore, Club Office Stufen 4 / 2 / 1.

Beide zeigen beim Laden «9'000'000'000'000 Tore insgesamt, 14 Saisons, 10 Sterne».

## Vorbereitung

* [ ] Gerät, iOS Version und Safari Version notieren (Einstellungen › Allgemein › Info).
* [ ] Beide Testdateien in die Dateien App legen (AirDrop oder iCloud Drive).
* [ ] In Safari einen **privaten Tab** öffnen und Goal Clicker aufrufen. **Nicht anmelden**, nur als Gast. Mit einem Konto würde der geladene Spielstand im Profil gespeichert. Nie das eigene Spielerkonto verwenden.
* [ ] Der erste Bildschirm zeigt «TUTORIAL · 1 / 5». «Überspringen», dann bei «Tutorial beenden?» «Beenden».

## A. Datei laden (für jede Testdatei einmal, jeweils in einem neuen privaten Tab)

* [ ] «Club & Mehr» › «Spielstand aus Datei laden», Testdatei wählen.
* [ ] Das Fenster «Spielstand aus Datei laden?» zeigt «9'000'000'000'000 Tore insgesamt, 14 Saisons, 10 Sterne». «Spielstand ersetzen» antippen.
* [ ] Safari bietet die Sicherung des bisherigen Spielstands als Datei an (`goal-clicker-spielstand-….json`). Sie kann verworfen werden.
* [ ] **Erwartet:** die Seite lädt **genau einmal** neu und bleibt dann ruhig (etwa 10 Sekunden beobachten). Kein Fenster bleibt offen.

Nach `alter-prestige-spielstand.json`:

* [ ] Kopfzeile: iPad «Prestige 1 · +10 % Tore», iPhone «+10 % Tore» (der Teil «Prestige 1 ·» fehlt auf schmalen Bildschirmen).
* [ ] «Saison» zeigt Liga 13.
* [ ] Home › Club Office › «Alle»: keines der 27 Upgrades ist gesperrt. «Packs & Album»: kein Pack ist gesperrt.
* [ ] Einmal neu laden: alles gleich.

## B. Prestige abbrechen (Testdatei `hall-of-fame-prestige-bereit.json`)

* [ ] Kopfzeile zeigt «★ Prestige bereit».
* [ ] «Spiele» › «Prestige starten». Das Fenster «Prestige 1 starten?» zeigt «Torbonus +0 % → +10 %», «Upgrades 44 Stufen → Stufe 0» und «Kader 122 Karten → 3 Karten».
* [ ] «Abbrechen». **Erwartet:** nichts ändert sich. Kopfzeile weiter «★ Prestige bereit», Torstand weiter «5.0T», «Prestige starten» weiter da.
* [ ] Fenster erneut öffnen und **mit offenem Fenster** neu laden. Danach ist das Fenster zu und der Stand unverändert.

## C. Prestige einmal bestätigen

* [ ] «Prestige starten», eine normale Karte wählen, Namen notieren, «Prestige 1 starten» **einmal** antippen. Die Meldung «Prestige gestartet» erscheint.
* [ ] Im **selben Tab** neu laden, danach **noch einmal** neu laden. Hier stürzt Linux WebKit ab. **Erwartet auf Safari:** kein «Ein Problem ist wiederholt aufgetreten», keine leere Seite.
* [ ] Kopfzeile: iPad «Prestige 1 · +10 % Tore», iPhone «+10 % Tore». Torstand «0», kein «Prestige starten» mehr.
* [ ] «Saison» zeigt Liga 15.
* [ ] Club Office › «Alle»: 21 von 27 Upgrades gesperrt, z.B. «Nachwuchsakademie, Verfügbar ab Liga 14». «Packs & Album»: nur das Schrottpack ist kaufbar.
* [ ] Sammelalbum: eine frühere Karte suchen, sie zeigt «Gesammelt · Nicht im Kader». Die gewählte Karte, GOAT Nicu und Mätthu sind im Kader.

## D. Gegenprobe zum Verlauf (nur wenn C beim zweiten Neuladen abstürzt)

* [ ] Neuer privater Tab, `hall-of-fame-prestige-bereit.json` laden, **ohne** Prestige «Spiele» antippen, zweimal neu laden. Stürzt Safari auch hier ab, ist es ein Verlaufsbefund unabhängig von Prestige.
* [ ] Neuer privater Tab, Testdatei laden, die Adresse mit `/spiele` am Ende direkt eingeben, Prestige wie in C, zweimal neu laden.
* [ ] Nach jedem Absturz einen neuen Tab öffnen: Der Spielstand muss dem erwarteten Stand entsprechen (nach C: Prestige 1, Liga 15).

## Ergebnis festhalten

Je Gerät: Gerät, iOS und Safari Version, A bis C bestanden oder nicht, bei einem Fehler Schritt, Uhrzeit und Bildschirmfoto. Zum Schluss die privaten Tabs schliessen, die Testspielstände verschwinden damit. Bis ein Gerät eingetragen ist, gilt echtes Safari als ungeprüft.
