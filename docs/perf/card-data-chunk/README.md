# Messungen zum Kartendaten Chunk (Draft PR #50)

Dieser Ordner hält die Messskripte und Rohdaten zum Kandidaten in PR #50 fest (Branch `claude/card-data-chunk`,
Head 72950a6 auf main e968f29). Er ändert kein Produkt: der Branch `claude/card-data-chunk-bench` enthält nur diesen
Ordner auf main e968f29.

## Umgebung

| Teil | Version |
|---|---|
| Node | 22.23.4 |
| next | 16.4.6 (lokale Builds brechen teils mit `SecurityFatalError` zur bekannten Warnung ab; wiederholt, nicht umgangen) |
| vinext | 1.4.7, mit vite 8.4.1, react und react-dom 19.3.1 (nur in der Messkopie installiert) |
| Browser | Chromium «Chrome for Testing» 153.0.8010.12, playwright-core 1.56.1 |
| Handyprofil | 390 × 844, deviceScaleFactor 2, Touch, CPU 4×, 1,6 Mbit/s, 150 ms Latenz, Upload 750 kbit/s |

## Builds

Je eine Kopie des Repos pro Build mit `scripts/vite.config.ts` (`plugins: [vinext()]`):

```bash
npm i --no-save vinext@1.4.7 vite@8.4.1 react@19.3.1 react-dom@19.3.1
npx vinext init --platform node --skip-check --no-install
npx vinext build
npx vinext start --port <port>
```

| Port | Build |
|---|---|
| 8830 | main e968f29 |
| 8831 | e968f29 mit `card-data-chunk.patch` |
| 8832 | main c4ab9c0 (Release davor) |
| 8833 | c4ab9c0 mit `card-data-chunk.patch` |

Davor:

```bash
node scripts/gzip-proxy.mjs 8840 8830     # kalt A
node scripts/gzip-proxy.mjs 8841 8831     # kalt B
node scripts/deploy-proxy.mjs 8850 8830   # Release Lauf A, Ziel per /__target?port=N
node scripts/deploy-proxy.mjs 8851 8831   # Release Lauf S
```

`deploy-proxy.mjs` setzt für `/_next/static/` den Header der Live Seite (`public, max-age=0, must-revalidate`, ETag
bleibt), komprimiert mit gzip wie die Live Seite und schaltet den Build hinter derselben Adresse um.

## Läufe

Die Skripte tragen absolute Pfade der Messumgebung (Scratch Ordner der Sitzung); vor einem erneuten Lauf anpassen.
Gestartet aus dem Build Ordner von main, mit `NODE_PATH` auf die `node_modules` des Repos:

```bash
AB_RUNS=4 AB_OUT=raw/cold-split.json node --import tsx scripts/ab.test.ts        # kalt, A/B abwechselnd
AB_RUNS=4 AB_OUT=raw/deploy-split.json node --import tsx scripts/deploy.test.ts  # nach Release
node --import tsx scripts/reveal.test.ts     # Walkout, reduzierte Bewegung, Kaltkauf, Offline früh und spät
node --import tsx scripts/timing.ts          # Wasserfall und Hauptthread bis zur Bereitschaft
python3 -I scripts/make-workingset-copy.py <kopie>/app && node --import tsx scripts/workingset.ts
```

Bereitschaft: das Zielpanel (`.app-shell.section-cup .cup-panel`, `.section-squad .feature-panel`,
`.section-packs .feature-panel`) ist sichtbar und hat Text, gemessen per `requestAnimationFrame`.

## Rohdaten

Logs tragen die Endung `.log.txt`, weil `.gitignore` alle `*.log` ausschliesst.


* `raw/deploy-split.*`: nach Release c4ab9c0 → e968f29, 48 Durchgänge. Kandidat 24 von 24 Paaren schneller,
  0,89 bis 1,10 s, 396 statt 623 KiB JS bis zur Bereitschaft.
* `raw/cold-split.*`: kalt, 48 Durchgänge. Neutral, 15 von 24, im Mittel −18 ms, 2 KiB und 2 Anfragen mehr.
* `raw/reveal-split.log.txt`: Walkout und Offline wie main.
* `raw/timing-main.log.txt`: Wasserfall von main, der Hauptchunk läuft von 2,1 bis 4,4 s.
* `raw/files-vx-*.txt`: Dateinamen der Chunks pro Build.
* `raw/flags-discarded/`: der verworfene Flaggen Versuch (Offline Lücke), nur zur Nachvollziehbarkeit.
* `logs/`: lokale Testläufe auf 72950a6 und der gzip Baseline Fehler auf main (`main-account19.log.txt`).

## Bekannter Baseline Fehler

`tests/browser/account.test.ts` › «… save answers are compressed once» erwartet `content-encoding: gzip` und scheitert
lokal auf main e968f29 genauso wie mit dem Patch. In der CI (Run 47083335640 auf 72950a6) ist derselbe Schritt grün.
Er ist an die lokale Testumgebung gebunden und weder unterdrückt noch geändert.

## Nachtrag: Fehlerwege, Abhilfe 2408956 und weitere Release Paare

### Fehlerwege im Browser mit Service Worker

`scripts/failure.test.ts` mit `scripts/deploy-proxy.mjs` (Endpunkt `/__fail?name=X`: Header und die ersten 8 KB des
nächsten passenden Chunks kommen an, dann bricht die Verbindung ab; ohne Bytes wiederholt Chromium die Anfrage selbst).

```bash
PROXY_FAIL=1 SCENARIOS=reset-first-game,reset-first-data,reset-deploy-game,reset-deploy-data,stale,offline-reload,offline-session \
  node --import tsx scripts/failure.test.ts
```

| Fall | main | 72950a6 | 2408956 |
|---|---|---|---|
| Spielchunk bricht beim Erststart ab | Startfehlerbildschirm, 1 Ablehnung, «Nochmals laden» startet | gleich | gleich |
| nur Datenchunk bricht beim Erststart ab | (kein Datenchunk) | Startfehlerbildschirm, **2** Ablehnungen | 1 Ablehnung, wie main |
| Spielchunk bricht nach einem Release ab, Service Worker aktiv | 1 Ablehnung, Retry startet | gleich | gleich |
| Datenchunk nach einem Release | (kein Datenchunk) | kein Fehler, der Service Worker hat ihn | gleich |
| veraltetes Release, alte Datei 404 | 1 Ablehnung, Retry startet | gleich, Datenchunk kommt aus dem neuen Release | gleich |
| Offline Neuladen, Offline in der Sitzung mit Walkout | gleich wie vorher, Flaggen da | gleich | gleich |

Die eine Ablehnung in allen Builds stammt aus dem bestehenden `void loadGame()` in `app/page.tsx`. Rohdaten:
`raw/failure-before-remedy.log.txt`, `raw/failure-stale-offline-before-remedy.log.txt`, `raw/failure-remedy.log.txt`,
`raw/failure-remedy-summary.txt`.

### Release Paare mit unveränderten Spielerdaten

Spielerdaten und ihre Abhängigkeiten wurden zuletzt in ac381de (29.10.2026) geändert. Neu zu ladende Dateien pro
Release (`raw/release-pairs.txt`, Dateilisten `raw/files-*`):

| Release | main | Kandidat 2408956 | Datenchunk |
|---|---|---|---|
| 66db534 → 11b9dfd | 543,6 KiB gzip | 395,7 KiB | `lkp8HpX-.js` → `lkp8HpX-.js` |
| 11b9dfd → c4ab9c0 | 622,7 KiB | 395,8 KiB | gleich |
| c4ab9c0 → e968f29 | 623,8 KiB | 396,9 KiB | gleich |

Gepaarte Messung nach Release c4ab9c0 → e968f29 mit 2408956 (`raw/deploy-remedy.*`, 2 Läufe): 12 von 12 Paaren
0,90 bis 1,03 s früher bereit, 396 statt 622 KiB JS bis zur Bereitschaft.

### Vorschau

Für ChatGPT Sites ist keine Vorschau ausserhalb der Produktion dokumentiert (HOSTING.md: die Site baut nur den
übernommenen Stand von `main`). Für PR #50 gibt es keine Commit Status, Deployments oder Vorschau Kommentare.
Angelegt wurde keine.

## Re-check on the fresh head d9d9d06 (after #51 and #52), active service worker

Head d9d9d0682619616f9e83a10afd4a8131f80858a5 merges main 9d8cab4 (#51, #52) into the branch. `app/page.tsx` keeps #52's
`loadGame().catch(() => undefined)` and imports the card data chunk next to it, also with `.catch`. Against main the PR
still changes only `app/card-data-chunk.ts` and `app/page.tsx`; `public/sw.js`, save code and deployment configuration
are untouched. CI on the exact head: https://github.com/niciii06/goal-clicker/actions/runs/47127117872 (green).

Local vinext builds (same toolchain as above): `vx-main` e968f29 and `vx-split` (2408956 product) as yesterday's
release, `vx-n-main` 9d8cab4 and `vx-n-split` d9d9d06 as today's. `scripts/sw-proxy.mjs` in front (gzip, live cache
headers, build switch); with an active service worker the page's CDP throttling does not reach the worker's own
requests, so latency 150 ms and 1.6 Mbit/s are applied in the proxy, CPU 4× via CDP. Every measurement runs in its own
browser context, so old and new caches (service worker, Cache Storage, HTTP cache) never mix between runs or builds.
No save, no external requests (host resolver rule, 0 in all runs).

```bash
node scripts/sw-proxy.mjs 8850 8834; node scripts/sw-proxy.mjs 8851 8835   # A main, S candidate
NEWS_ID=2026-10-29-100er RUNS=6 OUT=raw/d9d9d06/sw-release.json node scripts/sw-release.mjs
```

| /spiele, 6 alternating pairs | main 9d8cab4 | candidate d9d9d06 |
|---|---|---|
| cold, panel ready (ms) | 4945 / 5063 / 5072 / 4947 / 5034 / 4986 | 4958 / 4887 / 4965 / 5035 / 4910 / 5004 |
| cold, paired Δ | | median −47 ms, faster in 3/6 (neutral) |
| cold, KiB until ready / total | 784 / 1073 | 795 / 1074 |
| after release, panel ready (ms) | 3882 / 3846 / 3881 / 3941 / 3852 / 3804 | 3572 / 3554 / 3493 / 3390 / 3484 / 3441 |
| after release, paired Δ | | median −366 ms, faster in 6/6 (−292 to −551) |
| after release, KiB downloaded | 552 | 485 |

Files new in this release (gzip): main 5 files 544.7 KiB; candidate 10 files 475.9 KiB, `lkp8HpX-.js` unchanged. Two
candidate chunks (40.5 and 33.9 KiB) only change their hashed names. Both builds load `j7nKqWQX.js` (~300 KiB) after
readiness (`scripts/sw-cold-paths.mjs`).

Failure paths with an active service worker, Next builds of main 9d8cab4 (as 27524d7) and d9d9d06, chunk dropped from
the worker cache, downloads cut by `scripts/deploy-proxy.mjs` (`/__fail?name=X&count=N`), 2 rounds:

| Case | main | candidate |
|---|---|---|
| game chunk, one cut | starts, 0 page errors | same |
| game chunk, every download cut | start error screen, 0; retry starts | same |
| game chunk, first retry also cut | 0; second retry starts | same |
| data chunk (candidate only), one cut / every cut / retry cut | | starts / error screen and retry starts / second retry starts; 0 page errors, the error stays in the console |

Not covered: Safari and WebKit (no WebKit engine is installed in this environment), real iPhones and iPads, the
home-screen app.

## Nachtrag 3.12.2026: weitere Release Paare mit aktivem Service Worker

`scripts/sw-release.mjs` (Ports per `A_PREV`, `A_CUR`, `S_PREV`, `S_CUR`), `scripts/sw-proxy.mjs`, 4 abwechselnde
Paare je Serie, jede Messung in einem eigenen Browserkontext, kein Spielstand, keine externen Anfragen, 0 Seitenfehler.
Der Split ist in Wegwerf Builds auf beide historischen Endpunkte angewendet (sauber anwendbar). Rohdaten:
`raw/pairs-2026-12-03/`, Dateinamen und neu zu ladende Bytes pro Build: `chunk-survival.txt` (`scripts/survive.py`).

| Release | Rückkehr, Δ Kandidat − main | KiB bis bereit (main / Kandidat) | Kalt, Δ Median |
|---|---|---|---|
| 11b9dfd → c4ab9c0 | −1048 / −1081 / −1155 / −1071 ms, 4 von 4 | 630 / 405 | −72 ms, 4 von 4 |
| c4ab9c0 → e968f29 | −1039 / −1015 / −1134 / −1162 ms, 4 von 4 | 632 / 406 | +17 ms, 2 von 4 |
| e968f29 → 9d8cab4 (Messung von heute früh, 6 Paare) | Median −366 ms, 6 von 6 | 552 / 485 | −47 ms, 3 von 6 |

In allen drei Paaren behält der Datenchunk `lkp8HpX-.js` (147 KiB gzip) seinen Namen. Neu sind beim Kandidaten nur der
Spielchunk (rund 291 KiB) und kleine Hüllenchunks; bei main der ganze Spielchunk mit den Daten (438 KiB).

### Gegenbeispiele mit geänderten Spielerdaten (synthetisch)

In allen geprüften historischen Releases seit dem ersten Commit waren die Spielerdaten unverändert, es gibt also kein echtes Release dafür (künftige Datenänderungen sind möglich). Deshalb ein
Wegwerf Build mit einer geänderten Wertung (`synthetic-data-change.diff`, eine Zeile in `fc27-ratings.ts`):

| Release | Rückkehr, Δ Kandidat − main | KiB bis bereit (main / Kandidat) | Kalt, Δ Median |
|---|---|---|---|
| e968f29 → 9d8cab4 mit Datenänderung | **+283 / +225 / +239 / +308 ms, 0 von 4** | 552 / 633 | +14 ms, 2 von 4 |
| 9d8cab4 → 9d8cab4 mit Datenänderung (nur Daten) | −99 / −55 / −158 / −1 ms, 4 von 4 | 552 / 553 | −92 ms, 4 von 4 |

Ändern sich die Daten, bekommen Daten- und Spielchunk des Kandidaten neue Namen, der Vorteil fällt weg. Ein reines
Datenrelease ist gleich teuer wie main. Im ersten Gegenbeispiel kommen beim Kandidaten zusätzlich zwei Hüllenchunks
(`wNv75V1U.js` 40,5 KiB, `Brba0nTo.js` 33,9 KiB) mit neuen Namen dazu, die main behält; daher rund 81 KiB und 0,26 s mehr.
Solche Umbenennungen kleiner gemeinsamer Chunks hängen vom Release ab und treffen mal main, mal den Kandidaten.

### Vorschau auf ChatGPT Sites

HOSTING.md, README.md und docs/ beschreiben keine getrennte Sites Vorschau: Sites übernimmt nur `main` auf Anweisung
des Besitzers, Netlify Deploy Previews sind historisch, der Neon Branch `migration-staging` betrifft nur die Datenbank.
Ein Nachweis des Chunkings auf Sites ohne die Live Seite braucht also eine vom Besitzer eingerichtete zweite Site.
