# Prestige auf iPhone und iPad (Safari): Abnahme von Hand

Stand 6. Dezember 2026, main 55ea024. Gehört zum Notion P0 «Prestige: Spezialkarten, gewählte Karte und Reset korrekt behandeln». Regeln: `docs/prestige.md`.

## Was schon belegt ist und was nicht

| Bereich | Stand |
|---|---|
| Regeln (Reset, Sperren, +10 % je Prestige, alte Spielstände ohne `runHighestDivision`) | automatisch getestet: `tests/prestige.test.ts`, `tests/prestige-reset.test.ts`, `tests/prestige-unlocks.test.ts` |
| Prestige, Abbrechen, Doppeltippen und Neuladen im Browser | Chromium Smoke Tests in `tests/browser/smoke.test.ts` |
| Import eines alten und eines neuen Prestige Spielstands über «Spielstand aus Datei laden» | Chromium Smoke Test «save file import …» |
| Linux WebKit (Playwright, Simulation) | In dieser Simulation ist der Browser Tab beim wiederholten Neuladen nach einem Prestige abgestürzt. Dasselbe Verhalten trat in der Simulation auch ohne Prestige auf. Eine Ursache in der App ist damit nicht belegt, ebenso wenig ein Verhalten von echtem Safari. |
| Gespeicherter Spielstand | In allen Läufen der Simulation (WebKit und Chromium, mit und ohne Absturz) korrekt: nach Prestige Prestige 1, Liga 15, Upgrades auf Stufe 0, Album und Statistik erhalten. |
| Echtes Safari auf iPhone und iPad | **ungeprüft**. Dafür ist diese Checkliste. |

## Ligabezeichnung

Im Spiel steht immer «Liga N». Liga 15 ist die unterste Liga, dort beginnt jedes neue Spiel und jeder neue Prestige Lauf. Liga 1 ist die oberste, Platz 1 dort ist die Hall of Fame. Im Code zählt `seasonMode.division` umgekehrt (`leagueForTier`: Stufe 15 wird als Liga 1 angezeigt). Diese Checkliste nennt nur, was auf dem Bildschirm steht.

## Wo «Spielstand aus Datei laden» liegt

Der Bereich heisst in der Hauptnavigation je nach Breite verschieden:

* iPhone (Tab Leiste unten): «Club».
* iPad hoch und quer sowie Desktop: «Club & Mehr».

Beide führen zur selben Seite (Adresse `/club`). Dort im Abschnitt «SPIELSTAND / DATEI» («Deinen Spielstand sichern.») der Knopf «Spielstand aus Datei laden». Unten steht der Weg als «Club» › «Spielstand aus Datei laden».

## Testspielstände (synthetisch, ohne Spielerdaten)

In `docs/qa/prestige-safari/`, beide im Format von «Spielstand als Datei sichern»:

* `hall-of-fame-prestige-bereit.json`: Hall of Fame in Liga 1, noch nie Prestige, 5 Bio. Tore zum Ausgeben, 122 Karten (mit GOAT Nicu und Mätthu), Club Office Stufen 12 / 30 / 2.
* `alter-prestige-spielstand.json`: ein Spielstand, der Prestige 1 schon vor dem Feld `runHighestDivision` gemacht hat. Jetzt Liga 13, beste Liga 1, 2 Bio. Tore zum Ausgeben, Club Office Stufen 4 / 2 / 1.

Beide enthalten ausserdem:

* 9'000'000'000'000 Tore insgesamt, 14 Saisons, 10 Sterne (so zeigt sie das Fenster beim Laden).
* 12'345 Fragmente.
* Einen Eintrag im Verlauf: «Testeintrag Safari Abnahme».

## Isolation der Tests

Die Tests dürfen keinen echten Goal Clicker Spielstand berühren und keinen erzeugen, der später mit einem echten verwechselt wird. Eine der zwei Varianten wählen:

* **Empfohlen:** eine eigene Vorschau Adresse (Preview Deployment oder lokaler Testserver), auf der dieses Gerät noch nie echt gespielt hat.
* Oder eine **frische, wegwerfbare private Sitzung** in Safari, ohne echte Goal Clicker Gastdaten. Frisch heisst hier nicht «ein neuer privater Tab», sondern: Beim ersten Aufruf erscheint «TUTORIAL · 1 / 5», und in A zeigt das Fenster beim aktuellen Spielstand «0 Tore insgesamt, 0 Saisons, 0 Sterne». Zeigt Goal Clicker stattdessen einen vorhandenen Spielstand, abbrechen und nicht weitertesten.

Für beide Varianten gilt:

* **Nicht anmelden**, nur als Gast. Mit einem Konto würde der geladene Spielstand im Profil gespeichert. Nie das eigene Spielerkonto verwenden.
* **Nur ein Test Tab** mit Goal Clicker zur selben Zeit. Ob ein weiterer (auch privater) Tab einen eigenen Speicher bekommt, wird hier nicht vorausgesetzt. Ein neuer Tab gilt deshalb nie als Trennung zwischen Testspielständen.
* Einen anderen Testspielstand lädt man im selben Tab über «Spielstand aus Datei laden». Er ersetzt den vorherigen.
* Wer die Seite neu laden soll, lädt den **selben Tab** neu.

## Vorbereitung

* [ ] Gerät, iOS Version und Safari Version notieren (Einstellungen › Allgemein › Info).
* [ ] Beide Testdateien in die Dateien App legen (AirDrop oder iCloud Drive).
* [ ] Isolation wie oben einrichten und Goal Clicker im einzigen Test Tab öffnen.
* [ ] Der erste Bildschirm zeigt «TUTORIAL · 1 / 5». «Überspringen», dann bei «Tutorial beenden?» «Beenden».

## A. Datei laden (zuerst `alter-prestige-spielstand.json`)

* [ ] «Club» › «Spielstand aus Datei laden», Testdatei wählen.
* [ ] Das Fenster «Spielstand aus Datei laden?» zeigt bei der Datei «9'000'000'000'000 Tore insgesamt, 14 Saisons, 10 Sterne» und bei «Aktueller Spielstand:» «0 Tore insgesamt, 0 Saisons, 0 Sterne». Zeigt es beim aktuellen Spielstand etwas anderes, ist die Sitzung nicht frisch: abbrechen. Sonst «Spielstand ersetzen» antippen.
* [ ] Safari bietet die Sicherung des bisherigen Spielstands als Datei an (`goal-clicker-spielstand-….json`). Sie kann verworfen werden.
* [ ] **Erwartet:** die Seite lädt **genau einmal** neu und bleibt dann ruhig (etwa 10 Sekunden beobachten). Kein Fenster bleibt offen.

Nach `alter-prestige-spielstand.json`:

* [ ] Kopfzeile: iPad «Prestige 1 · +10 % Tore», iPhone «+10 % Tore» (der Teil «Prestige 1 ·» fehlt auf schmalen Bildschirmen).
* [ ] «Saison» zeigt Liga 13.
* [ ] Home › Club Office › «Alle»: keines der 27 Upgrades ist gesperrt. «Packs & Album» (iPhone «Packs»): kein Pack ist gesperrt.
* [ ] Einmal neu laden: alles gleich.

## B. Prestige abbrechen (im selben Tab `hall-of-fame-prestige-bereit.json` laden)

* [ ] «Club» › «Spielstand aus Datei laden», `hall-of-fame-prestige-bereit.json` wählen, «Spielstand ersetzen». Wieder genau ein Neuladen.
* [ ] Kopfzeile zeigt «★ Prestige bereit».
* [ ] «Spiele» › «Prestige starten». Das Fenster «Prestige 1 starten?» zeigt «Torbonus +0 % → +10 %», «Upgrades 44 Stufen → Stufe 0» und «Kader 122 Karten → 3 Karten».
* [ ] «Abbrechen». **Erwartet:** nichts ändert sich. Kopfzeile weiter «★ Prestige bereit», Torstand weiter «5.0T», «Prestige starten» weiter da.
* [ ] Fenster erneut öffnen und **mit offenem Fenster** neu laden. Danach ist das Fenster zu und der Stand unverändert.

## C. Prestige einmal bestätigen

* [ ] «Prestige starten», eine normale Karte wählen, Namen notieren, «Prestige 1 starten» **einmal** antippen. Die Meldung «Prestige gestartet» erscheint.
* [ ] **Erwartet gleich nach der Bestätigung:** Die Tore zum Ausgeben stehen auf «0». Danach dürfen sie durch passives Einkommen wieder steigen. Kein «Prestige starten» mehr.
* [ ] Im selben Tab neu laden, danach **noch einmal** neu laden. **Erwartet:** die Seite lädt normal, kein «Ein Problem ist wiederholt aufgetreten», keine leere Seite.
* [ ] Kopfzeile: iPad «Prestige 1 · +10 % Tore», iPhone «+10 % Tore».
* [ ] «Saison» zeigt Liga 15.
* [ ] Club Office › «Alle»: 21 von 27 Upgrades gesperrt, z.B. «Nachwuchsakademie, Verfügbar ab Liga 14». «Packs & Album»: nur das Schrottpack ist kaufbar.

**Erwartet erhalten** (alles aus der Testdatei):

* [ ] Tore insgesamt, Saisons und Sterne: «Club» › «Spielstand aus Datei laden», eine der Testdateien wählen und beim Fenster nur die Zeile «Aktueller Spielstand:» lesen. Sie zeigt mindestens «9'000'000'000'000 Tore insgesamt» (durch passives Einkommen meist etwas mehr), «14 Saisons» und «10 Sterne». Dann **«Abbrechen»**, nicht ersetzen.
* [ ] Fragmente: «Packs & Album» › «Sammelalbum» zeigt «12'345 FRAGMENTE».
* [ ] Kader: genau 3 Karten bleiben im Kader, nämlich die gewählte normale Karte (Name von oben) und die beiden Spezialkarten GOAT Nicu und Mätthu. Der Verlaufseintrag «Prestige 1 gestartet» nennt «3 Karten bleiben im Kader (mit …)» mit dem Namen der gewählten Karte.
* [ ] Sammelalbum: Das Album bleibt vollständig, nicht nur die 3 Kaderkarten. Es zeigt weiterhin «122 / … Karten». Eine frühere Karte, die nicht im Kader ist, zeigt «Gesammelt · Nicht im Kader».
* [ ] Verlauf: «Club» › «Verlauf» zeigt «Testeintrag Safari Abnahme» und darüber neu «Prestige 1 gestartet».

## D. Gegenprobe (nur wenn C beim zweiten Neuladen fehlschlägt)

Jede Gegenprobe beginnt mit sauber neu eingerichteter Isolation und einer frisch geladenen Testdatei. Lässt sich nicht sicher bestätigen, dass die Sitzung frisch ist (erster Bildschirm «TUTORIAL · 1 / 5» und im Ladefenster «Aktueller Spielstand: 0 Tore insgesamt, 0 Saisons, 0 Sterne»), hier **aufhören** und das so festhalten. Nie mit einem Stand aus einem früheren Schritt weitermachen.

* [ ] Isolation neu einrichten (siehe oben), `hall-of-fame-prestige-bereit.json` laden, **ohne** Prestige «Spiele» antippen, zweimal neu laden. Schlägt auch das fehl, ist Prestige nicht nötig, um das Symptom auszulösen. Eine Ursache ist damit nicht belegt.
* [ ] Isolation neu einrichten, Testdatei laden, die Adresse mit `/spiele` am Ende direkt eingeben, Prestige wie in C, zweimal neu laden.
* [ ] Nach jedem Fehler Goal Clicker in einem neuen Tab öffnen, nachdem der alte geschlossen ist (wieder nur ein Test Tab): Der Spielstand muss dem erwarteten Stand entsprechen (nach C: Prestige 1, Liga 15). Das prüft nur den gespeicherten Stand; dieser Tab ist keine saubere Ausgangslage für eine weitere Gegenprobe.

## Ergebnis festhalten

Je Gerät: Gerät, iOS und Safari Version, gewählte Isolation (Vorschau Adresse oder private Sitzung), A bis C bestanden oder nicht, bei einem Fehler Schritt, Uhrzeit und Bildschirmfoto. Bis ein Gerät eingetragen ist, gilt echtes Safari als ungeprüft.

Danach die Testdaten der Vorschau Adresse bewusst entfernen (Safari Einstellungen, Websitedaten dieser Adresse löschen). Dass das Schliessen eines Tabs die Testspielstände entfernt, wird nicht vorausgesetzt. Für einen späteren Durchgang die Isolation deshalb immer neu einrichten und am ersten Bildschirm sowie in A prüfen.
