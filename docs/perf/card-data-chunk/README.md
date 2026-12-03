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
