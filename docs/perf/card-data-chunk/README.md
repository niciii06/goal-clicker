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
