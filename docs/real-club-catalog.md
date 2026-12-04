# Echte Clubs im Startkatalog

Regel von Nicolas (16. November 2026): Fiktive KI Clubs dürfen nur in der untersten Liga (Liga 15) **starten**. Alle Clubs, die in Liga 14 bis Liga 1 beginnen, müssen echte Clubs mit offiziellem Namen sein. Ein fiktiver Club, der aus Liga 15 aufsteigt, bleibt erlaubt. Auf und Abstieg (ein Club hoch, einer runter, `SEASON_PROMOTION_PLACES` und `SEASON_RELEGATION_PLACES` je 1) ändern sich nicht.

Stand: Branch `claude/sonnet-real-club-catalog` auf main `308007b`. **Phase 1 ist umgesetzt (Weltliga), der Rest ist offen und unten pro Region aufgelistet.** Der Test `tests/real-club-catalog.test.ts` hält den Rest als genaue Zahlen fest; sie dürfen nur sinken.

## Phase 1: Weltliga (Liga 1), alle vier Heimstädte

Die sechs Clubs tragen jetzt ihren offiziellen Namen. IDs und Spielorte bleiben, es gibt weder neue Koordinaten noch neue Routen. Die alten Parodienamen stehen weiter in `LEGACY_POOLS`, damit gespeicherte Tabellen und Reisen denselben Spielort finden.

| Stabile ID (Altspielstände) | Früherer Name | Jetzt | Spielort (Katalog) |
|---|---|---|---|
| `world-real-madreto` | Real Madreto | Real Madrid CF | Santiago Bernabéu |
| `world-fc-barceloneta` | FC Barceloneta | FC Barcelona | Camp Nou |
| `world-liverpuhl-fc` | Liverpuhl FC | Liverpool FC | Anfield |
| `world-manchester-cite` | Manchester Cité | Manchester City | Etihad Stadium |
| `world-bayern-muenchan` | Bayern Münchan | FC Bayern München | Allianz Arena |
| `world-paris-saint-german` | Paris Saint German | Paris Saint-Germain | Parc des Princes |

**Quellen für die Namen (abgerufen am 21. November 2026):**
* realmadrid.com: «Real Madrid CF official website».
* fcbarcelona.com: «Official FC Barcelona Website».
* liverpoolfc.com: «Liverpool FC».
* psg.fr: «PSG.FR, Official site of Paris Saint-Germain».
* mancity.com und fcbayern.com blockieren automatische Abrufe (403), nicht umgangen. Zweitquelle: de.wikipedia.org «Fußball-Club Bayern München e. V., kurz FC Bayern München» und en.wikipedia.org «Manchester City F.C.» (Spielname «Manchester City»). Diese beiden Namen sind damit nur durch eine Zweitquelle belegt.

Die Spielorte sind die bereits geprüften Katalogeinträge (`VENUES`, Audit in `app/stadium-audit.json`) und bleiben unverändert. Camp Nou: Der Katalog führt weiter den geprüften Ankerpunkt, auch wenn der Club zeitweise im Estadi Olímpic spielte.

Weitere Anpassung: `app/match-colours.ts` erkennt jetzt auch «Real Madrid» und «Manchester City» (vorher nur die Parodienamen), damit die Trikotfarben bleiben.

## Rest: fiktive Clubs ausserhalb von Liga 15 (Stand `308007b`, unverändert)

Pro Welt 89 Clubs, 15 Ligen. Fiktiv und zu ersetzen:

| Heimstadt | Gemeinsame Plätze Liga 4 bis 7 | Regionale Ligen 8 bis 14 (42 Clubs) | Summe |
|---|---|---|---|
| Bern | 0 | 0 fiktiv, 42 echt (Heimberg, Stettlen 08, Oberdiessbach, Grosshöchstetten-Schlosswil, Goldstern, Orpund Safnern, Ittigen ersetzt, siehe unten) | 0 |
| Zürich | 0 | 37 fiktiv, 5 echt (FC Oerlikon/Polizei ZH, FC Seefeld ZH, FC Wiedikon ZH, FC Urdorf, FC Richterswil) | 37 |
| Basel | 0 | 24 fiktiv, 18 echt (FC Amicitia Riehen, FC Pratteln, SC Dornach, FC Black Stars, SV Muttenz, FC Allschwil, SC Binningen, FC Liestal, FC Aesch, FC Reinach, FC Röschenz, FC Laufen, FC Birsfelden, FC Therwil, FC Bubendorf, FC Breitenbach, FC Gelterkinden, FC Lausen 72) | 24 |
| Genève | 0 | 37 fiktiv, 5 echt (Signal FC Bernex-Confignon, Meyrin FC, Lancy FC, FC Vernier, FC Veyrier Sports) | 37 |

**Gemeinsame Plätze (wirken in allen vier Welten, deshalb zuerst):** ~~`extra-4-fc-alpenfestung`~~ (ersetzt durch Yverdon Sport FC), ~~`extra-5-fc-gotthard-murmeltiere`~~ (ersetzt durch FC Wil 1900), ~~`extra-6-fc-l-man-mouettes`~~ (ersetzt durch FC Rapperswil-Jona), ~~`extra-7-fc-z-risee-b-tler`~~ (ersetzt durch FC Locarno). Ihre Spielorte sind geliehene geprüfte Plätze anderer Clubs der Liga.

**Nur Bern, Liga 8 bis 14:** ~~`extra-8-fc-r-stigraben-united`~~ (ersetzt durch FC Orpund Safnern), `extra-9-fc-seeland-hechte`, `extra-10-fc-emmental-k-sekicker`, `extra-11-fc-g-rbetal-kickers`, ~~`extra-11-fc-g-rbetal-kickers`~~ (ersetzt durch FC Stettlen 08), ~~`extra-12-fc-worblental-rangers`~~ (ersetzt durch FC Heimberg), ~~`extra-13-sc-marzili-bern`~~ (ersetzt durch FC Goldstern), ~~`extra-14-fc-aaref-chse-bern`~~ (ersetzt durch SC Ittigen).

**Zürich, Basel, Genève:** IDs `zh-D-N`, `bs-D-N`, `ge-D-N` (Division D = 2 bis 8, Liga 16 minus D), pro Liga bis zu sechs fiktive Clubs. Anzahl je Liga (Liga 14, 13, ..., 8): Zürich 5, 6, 6, 6, 6, 6, 6. Basel 5, 6, 5, 6, 6, 6, 5. Genève 6, 6, 5, 6, 6, 5, 6.

## Warum nicht mehr in diesem Schritt

* **Belegte Plätze fehlen.** Für jeden Ersatz braucht es den offiziellen Vereinsnamen, den Heimplatz laut Vereinsseite und eine geprüfte Koordinate (OSM Fussballfeld ab 3500 m², Eintrag in `app/stadium-audit.json`). Verbandsseiten (football.ch, FVRZ, FVNWS, ACGF) untersagen maschinelle Zugriffe, Overpass ist aus dieser Umgebung nicht erreichbar, viele Vereinsseiten antworten nicht. Das ist derselbe Stand wie im Datenpaket `docs/home-cities-data.md`.
* **Keine ungeprüften Koordinaten.** Ein neuer Spielort bekäme sonst eine Koordinate ohne Audit und eine Strecke nur als Ersatzlinie (kein Routencache).

## Kandidaten für die vier gemeinsamen Plätze (Vereinsseite nennt den Heimplatz, Koordinate und Audit fehlen noch)

| Club | Heimplatz laut Vereinsseite | Noch nötig |
|---|---|---|
| Yverdon Sport FC | Stade Municipal, Yverdon-les-Bains (yverdonsport.ch) | OSM Feld und Audit, Routen |
| FC Wil 1900 | Lidl Sportpark Bergholz (fcwil.ch); Nominatim kennt OSM way 38526031 («sports_centre») | Fussballfeld Polygon und Audit, Routen |
| FC Schaffhausen | FCS Arena, Schaffhausen (fcschaffhausen.ch) | OSM Feld und Audit, Routen |
| FC Rapperswil-Jona | Stadion Grünfeld (fcrj.ch) | OSM Feld und Audit, Routen |
| FC Locarno (Reserve) | Stadio Comunale Lido, Locarno (fclocarno.ch) | OSM Feld und Audit, Routen |

Ligazuordnung wäre wie bei den übrigen Clubs eine Karrierestufe, keine exakte Abbildung der Schweizer Pyramide. Für Liga 8 bis 14 der drei neuen Heimstädte und die sieben Berner Plätze gibt es bisher keine belegten Kandidaten.

## Plan für die Ablösung der übrigen Clubs (ohne Spielstände zu verändern)

* **IDs bleiben.** Ein ersetzter Club behält seine ID (`extra-4-...`, `zh-9-3`, ...), damit `seasonMode.aiLeagues`, Tabellen (`clubId`) und `lastAiMoves` gültig bleiben. Nur `name`, `venue` und `fictional` ändern sich.
* **Alte Namen finden ihren Platz.** Wie bei der Weltliga: Der frühere fiktive Name bleibt als Alias, damit eine laufende Tabelle oder Reise ihren Spielort behält (`venueForClubName`).
* **Laufende Saison:** gespeicherte Tabellenzeilen tragen den alten Namen bis zum Saisonende, danach gilt der Katalog.
* **Aufgestiegene Liga 15 Clubs** behalten Identität, Name und Platz (Test deckt das ab).

## Getrennte Unklarheiten (nicht Teil dieser Änderung)

1. **Anzahl Aufsteiger:** Code und Tests nutzen 1 und 1 (Entscheid vom 12. November). Hier unverändert.
2. **Turnier, Transfer und News Texte** (`app/features/catalog.ts`, `app/features/news-data.ts`) nennen weiter die Parodienamen (zum Beispiel «Real Madreto», «Liverpuhl FC») und Parodien der Spielernamen. Ob diese ebenfalls echt werden sollen (auch aus Marken und Lizenzgründen), ist nicht entschieden und gehört nicht in den Start Katalog der Ligen.
3. **Der sechste Club der eigenen Liga** (`defaultAiLeagues`) spielt in der untersten Liga. Sobald die fiktiven sechsten Clubs ersetzt sind, kann dort ein echter Club starten; das erlaubt die Regel, ändert aber die gewohnte Zusammensetzung von Liga 15.

## Phase 2, erster regionaler Platz: FC Heimberg (Bern, Liga 12)

Ersetzt `extra-12-fc-worblental-rangers` (FC Worblental Rangers). **Die ID bleibt**, damit gespeicherte Ligazuteilungen, Tabellen und `lastAiMoves` gültig bleiben. Der alte Name führt weiter zu seinem früheren Spielort (`REPLACED_CLUB_GROUNDS`), solange eine gespeicherte Tabelle oder Reise ihn trägt. Liga 12 ist wie bei allen Katalogclubs eine Karrierestufe, keine Abbildung der Schweizer Pyramide.

| Angabe | Beleg |
|---|---|
| Heimspielstätte, Hauptplatz Naturrasen 96 × 61 m mit Flutlicht, Trainingsplatz 84 × 42 m, Club an der Schützenstrasse 73 | Anlageneintrag «Waldgarten» des FVBJ (von Work abgerufen, Matchcenter blockiert automatische Zugriffe) und fcheimberg.ch/verein/ (hinter einer Browser Prüfseite, nicht abgerufen) |
| Adresse Schützenstrasse 73, 3627 Heimberg bei 46.79110, 7.59736 | swisstopo Adressdienst (Bundesregister), 56 m vom Platzmittelpunkt |
| Platz: OpenStreetMap way 93077552, beleuchtet, Rasen, 6232 m² inklusive Auslauf, kleinstes Rechteck 98.8 × 63.2 m | passt zu 96 × 61 m (Auslauf je 1.4 m). Die beiden Nachbarplätze way 333174875 (94 × 54 m) und way 333174873 (91 × 44 m, wohl der Trainingsplatz) passen nicht |
| Platzmittelpunkt 46.7908374, 7.5979965 | Schwerpunkt des OSM Polygons, liegt innerhalb |
| Öffentlicher Fahrzeugpunkt 46.791334, 7.597882 | Schützenstrasse (öffentlich, ohne Zufahrtsbeschränkung in OSM), nächste befahrbare Strasse nach OSRM, 56 m vom Platzmittelpunkt |

Die Strecke von Bern zum Platz ist neu im Routencache (`bus:46.94689,7.39373:46.79084,7.59800`, 34.1 km, 30 Minuten) und endet auf diesem Punkt an der Schützenstrasse, die letzten 56 m bis zum Platz sind geschätzt (wie bei anderen Plätzen). Es wurden keine bestehenden Routen verändert. `app/stadium-audit.json` führt den Platz mit OSM way und Fläche.

**Bern Rest:** 6 fiktive Plätze (Liga 8, 9, 10, 11, 13, 14) und die gemeinsamen Plätze Liga 4 bis 7. Offen bleiben ausserdem Goldstern (Waldruhe, Löhrwaldweg 9, Adresse und Platz belegt, aber Spielstätte der 1. Mannschaft gegenüber Bremgarten und öffentliche Zufahrt noch offen) und die anderen Kandidaten aus dem Notion Kommentar.

## Phase 2, zweiter regionaler Platz: FC Stettlen 08 (Bern, Liga 11)

Ersetzt `extra-11-fc-g-rbetal-kickers` (FC Gürbetal Kickers). **Die ID bleibt**, der alte Name führt weiter zu seinem früheren Spielort (`REPLACED_CLUB_GROUNDS`). Liga 11 passt zur Entfernung (Walkringen liegt 17 km vom Heimstadion, wie Rubigen, Belp, Jegenstorf der Liga); die echte Spielklasse des Clubs ist tiefer, die Katalogstufe ist wie überall eine Näherung.

| Angabe | Beleg |
|---|---|
| Heimspiele «auf dem Naturrasen beim Schulhaus in Walkringen» (Training in Stettlen, Winter in der Halle) | Vereinsseite fcstettlen08.ch/teams/aktive, Abschnitt «Spieltag» (am 23.11.2026 abgerufen) |
| Schulareal Primar- und Sekundarschule Walkringen bei 46.94925, 7.61889, Adresse Dornistrasse 10, 3512 Walkringen | swisstopo Ortsnamen und Adressdienst |
| Platz: OSM way 318117223, 6198 m², kleinstes Rechteck 96.4 × 65.5 m, der **einzige** kartierte Fussballplatz in Walkringen, 45 m vom Schulareal | OpenStreetMap (Quelle Bing, 2014, ohne Belagsangabe) |
| Platzmittelpunkt 46.9496329, 7.6190465 | Schwerpunkt des OSM Polygons, liegt innerhalb |
| Strassenendpunkt | OSRM Route endet bei 46.949452, 7.618341 auf der Servicestrasse am Schulparkplatz (57 m vom Mittelpunkt, kein Zugangsverbot in OSM), die Dornistrasse (öffentlich) liegt 126 m entfernt |

Neu im Routencache ist nur `bus:46.94689,7.39373:46.94963,7.61905` (26.2 km, 32 Minuten). Die Matchcenter Seite des FVBJ blockiert automatische Zugriffe; die Platzangabe stützt sich auf die Vereinsseite.

## Phase 2, Plätze drei und vier: FC Oberdiessbach (Liga 9) und FC Grosshöchstetten-Schlosswil (Liga 10)

Beide Plätze stützen sich auf die FVBJ Anlageneinträge (von Work am 23. November 2026 abgerufen; das Matchcenter blockiert automatische Zugriffe). Die IDs der ersetzten Clubs bleiben (`extra-9-fc-seeland-hechte`, `extra-10-fc-emmental-k-sekicker`), die alten Namen führen weiter zu ihrem früheren Spielort. Die Ligen sind Näherungen nach Entfernung: Oberdiessbach liegt 21 km vom Heimstadion (Liga 9: Münsingen, Köniz, Muri), Grosshöchstetten 19 km (Liga 10: Langnau, Burgdorf, Emmental).

| | FC Oberdiessbach, Sportanlage Leimen | FC Grosshöchstetten-Schlosswil, Arniacher |
|---|---|---|
| FVBJ Eintrag | Hauptplatz Naturrasen 100 × 64 m, Kunstrasenplatz 90 × 57.6 m, Helisbühlstrasse | Hauptplatz 100 × 64 m |
| OSM Hauptplatz | way 208125381: Rasen, beleuchtet, 106.5 × 69.4 m, 7374 m² | way 185813961: Rasen, 107.0 × 70.9 m, 7498 m² |
| Abweichung zum FVBJ Mass | +6.5 / +5.4 m (Auslauf der Karte) | +7.0 / +6.9 m (Auslauf der Karte) |
| Gegenprobe | der zweite Platz way 208125372 (Kunstrasen, 95.6 × 63.5 m) liegt ebenfalls rund 6 m über dem FVBJ Mass 90 × 57.6 m, also gleiche Auslaufbreite | der einzige Fussballplatz beim Flurnamen Arniacher (swisstopo, 95 m entfernt); die nächsten Plätze liegen 580 m (108 × 45 m) und 1 km weg |
| Adresse | Helisbühlstrasse 6a (swisstopo) bei 46.83212, 7.61709, 70 m vom Mittelpunkt | keine Adresse im FVBJ Text, Flurname und Platz genügen für die Lage |
| Mittelpunkt | 46.8321558, 7.6161992 | 46.9112538, 7.6317333 |
| Strassenendpunkt | Route endet bei 46.832562, 7.615532 auf der Thunstrasse (Kantonsstrasse), 68 m vom Mittelpunkt | Route endet bei 46.911278, 7.632258 auf dem Gwattbergweg (asphaltiert, ohne Zugangsbeschränkung), 40 m vom Mittelpunkt |
| Neue Route | `bus:46.94689,7.39373:46.83216,7.61620`, 29.3 km, 31 Minuten | `bus:46.94689,7.39373:46.91125,7.63173`, 22.3 km, 31 Minuten |

Es kamen nur diese zwei Routen in den Cache, bestehende Routen blieben unverändert.

## Geprüft, aber (noch) nicht übernommen

| Kandidat | Stand | Was fehlt |
|---|---|---|
| SC Aegerten Brügg, Moos | FVBJ: Hauptplatz 102 × 64 m, Moosweg 14 (swisstopo: 47.11648, 7.28313). Drei beleuchtete Rasenplätze in OSM: way 35960672 (97.3 × 62.8 m), way 35960673 (110.0 × 68.0 m, am nächsten zu Moosweg 14), way 35960674 (103.2 × 72.1 m) | Keiner passt: der erste ist kleiner als das FVBJ Mass, der zweite 8 m länger, der dritte 8 m breiter (Auslauf der Karte rund +3 bis +7 m). Die Karte stimmt hier nicht sicher mit der Anlage überein, ein Orthofoto Abgleich oder die Masse des Platzes 2 und 3 aus dem FVBJ Eintrag würden es klären |
| FC Steffisburg, Schönau | Schönau ist ein Neubau (Schul, Kultur und Sportanlage), der alte Platz ist Eichfeld | aktuelle Heimspielstätte |

## Phase 3: die ersten zwei gemeinsamen Plätze, in allen vier Welten (Yverdon Sport FC Liga 4, FC Wil 1900 Liga 5)

Ersetzen `extra-4-fc-alpenfestung` und `extra-5-fc-gotthard-murmeltiere` in Bern, Zürich, Basel und Genève zugleich (die gemeinsamen Plätze Liga 4 bis 7 gehören zu jedem Katalog). IDs bleiben, die alten Namen führen weiter zu ihrem früheren Platz. Beide Clubs spielen heute in der Challenge League; die Katalogstufe ist wie überall eine Näherung (Liga 4 enthält schon fünf Challenge League Clubs, Liga 5 Promotion League Clubs).

| | Yverdon Sport FC (Liga 4) | FC Wil 1900 (Liga 5) |
|---|---|---|
| Heimstadion laut Club | Stade Municipal, Rue des Pêcheurs 16, 1400 Yverdon-les-Bains, Parkplatz Patinoire (yverdonsport.ch/stade-municipal) | Lidl Arena im Sportpark Bergholz, Kunstrasenstadion, Heimstadion seit 2013/14, 6000 Plätze (fcwil.ch/wir/sportpark-bergholz) |
| Stadiongebäude (swisstopo) | «Stade municipal d'Yverdon-les-Bains» bei 46.78357, 6.64639; Rue des Pêcheurs 16 bei 46.78309, 6.64602 | «Lidl Arena» bei 47.45815, 9.03685 |
| OSM Stadionfeld | way 79701353: Rasen, beleuchtet, 105.6 × 67.9 m (Standardmass), 7131 m², Mittelpunkt 46.7833023, 6.6470583 | way 581466821: im Umriss way 398357405 «Lidl Arena», beleuchtet, 111.8 × 75.0 m (Standardmass plus Auslauf), 8257 m², Mittelpunkt 47.4585499, 9.0369799 |
| Gegenprobe | die anderen Plätze der Anlage haben kein Standardmass (96 × 62 m zweimal, 100 × 64 m, 95 × 87 m) und liegen östlich, 80 bis 270 m weiter | der Umriss way 398357405 (128.8 × 98.9 m) trägt den Namen, innerhalb liegt nur dieses Feld; die anderen Plätze der Anlage liegen 150 bis 400 m weg. OSM führt das Feld als «grass», der Club nennt Kunstrasen (Eintrag in OSM veraltet, Lage und Mass stimmen) |
| Strassenendpunkt | Rue des Pêcheurs (Wohnstrasse, öffentlich), 73 m vom Mittelpunkt | Parkplatz des Stadions (Servicestrasse parking_aisle, ohne Zugangsbeschränkung), erreicht über die öffentliche Bergholzstrasse, 80 m vom Mittelpunkt |
| Neue Routen | Bern bis Stade Municipal: 71.1 km, 54 Minuten | Bern bis Lidl Arena: 179.9 km, 129 Minuten; Winterthur bis Lidl Arena: 32.9 km (bestehender Zürcher Stützpunkt) |

Es kamen nur diese drei Routen neu in den Cache, bestehende Routen blieben unverändert. Die Matchcenter Seite des FVBJ ist für Super und Challenge League nicht zuständig (SFL Clubs).

## Phase 4: FC Goldstern (Bern, Liga 13)

Ersetzt `extra-13-sc-marzili-bern` (SC Marzili Bern). **Die ID bleibt**, der alte Name führt weiter zu seinem früheren Spielort (`REPLACED_CLUB_GROUNDS`). Liga 13 («Berner Stadtliga», bis 5 km) passt zur Entfernung: Bremgarten bei Bern liegt 4.5 km vom Heimstadion.

**Korrektur gegenüber dem früheren Stand:** Die erste Mannschaft (2. Liga regional) spielt ihre Ligaspiele auf dem Hauptplatz der **Sportanlage Bremgarten bB**, nicht am Clubhaus Waldruhe (FVBJ Ligaspiel vom 5.9. und 24.10.2026). Die Adresse Löhrwaldweg 9 und das Feld way 26531887 bei Uettligen gehören nur zum Clubhaus.

| Angabe | Beleg |
|---|---|
| FVBJ Anlage: Kalchackerstrasse, 3047 Bremgarten, genau ein Kunstrasenfeld 90,2 × 57,7 m | FVBJ Anlageneintrag (von Work abgerufen, Matchcenter blockiert automatische Zugriffe) |
| Platz: OSM way 72707053, Kunstrasen, 6074 m², kleinstes Rechteck 96.1 × 63.6 m | passt auf 90,2 × 57,7 m plus rund 5,9 m Auslauf je Richtung (gleiche Auslaufbreite wie in Leimen und Arniacher); der einzige Kunstrasenplatz der Anlage, die anderen Felder sind kleiner (45 × 43, 45 × 41, 24 × 16 m) |
| Mittelpunkt 46.9767239, 7.4337845 | Schwerpunkt des OSM Polygons, liegt innerhalb |
| Strasse | Kalchackerstrasse (Tertiärstrasse) 136 m vom Mittelpunkt, Johanniterstrasse (Wohnstrasse, öffentlich) 68 m |
| Parkplatz | Die Gemeinde bestätigt öffentliche Parkplätze bei den Sportanlagen (Parkierungsverordnung vom 1.9.2025, Art. 1). In OSM: Strassenparkplätze ohne Gebühr 64 und 89 m, öffentlicher Parkplatz mit 28 Plätzen 114 m vom Mittelpunkt |
| Strassenendpunkt | Route Bern bis Sportanlage: 8,1 km, 12 Minuten, endet bei 46.977333, 7.433776 auf der Johanniterstrasse, 68 m vom Mittelpunkt (die letzten Meter sind geschätzt) |

Nur diese eine Route kam neu in den Cache, bestehende Routen blieben unverändert.

## Phase 5: FC Rapperswil-Jona (Liga 6, alle vier Welten)

Ersetzt `extra-6-fc-l-man-mouettes` (FC Léman Mouettes) in Bern, Zürich, Basel und Genève zugleich. **Die ID bleibt**, der alte Name führt weiter zu seinem früheren Platz. Der Club spielt in der Promotion League; Liga 6 enthält Promotion League und 1. Liga Clubs (Näherung wie überall).

**Welches Feld ist das Hauptspielfeld?** OFV Anlageneintrag: Hauptplatz 105 × 68 m. Die Gemeinde nennt ein «Hauptspielfeld mit Zuschauertribüne (800 Plätze), Garderobentrakt und Clubraum (FC Rapperswil-Jona)». Der Übersichtsplan der Gemeinde (Sportanlagen Grünfeld, Juli 2024) ist mit Norden **unten** gezeichnet: Tennisplätze und Tennishalle liegen im Plan links unten, in OSM nordöstlich; die Sporthalle und die Grünfeldstrasse liegen im Plan unten, in OSM nördlich der Felder; das Kunstrasenfeld 3 (G11) liegt im Plan oben, in OSM der einzige Kunstrasenplatz im Südwesten. Mit dieser Drehung um 180 Grad ist «Fussballfeld 1» (G1) neben «Fussballstadion, Garderoben» das Feld unmittelbar an der in OSM kartierten Tribüne (way 220366252, 7 m Abstand).

| | Beleg |
|---|---|
| Feld | OSM way 203508979: Rasen, beleuchtet, 115.6 × 76.1 m (105 × 68 m plus Auslauf der Stadionanlage, 5 m je Seite), 8730 m², Mittelpunkt 47.2205209, 8.8415371 |
| Nachbarfeld | way 203509029 (G2, 102.4 × 70.6 m) liegt ebenfalls 6 m neben der Tribüne, ist aber kürzer als das 105 m lange Hauptfeld und scheidet damit aus; way 195667482 (106.1 × 70.0 m) liegt 88 m von der Tribüne entfernt und ist nach Plan nicht das Stadionfeld |
| Gebäude | swisstopo «Stadion Grünfeld» bei 47.22098, 8.84158 (die Tribüne), Anschrift laut Club Grünfeldstrasse 3, laut Gemeinde Grünfeldstrasse 8, 8645 Jona |
| Zufahrt laut Club | Keine direkte Zufahrt über die Blumenaustrasse; der Zugang erfolgt vom Parkplatz an der Grünfeldstrasse über den Fussweg vor der Grünfeld-Halle zum Stadion (fcrj.ch/pages/stadionordnung und /verkehrsanbindung); Zufahrt über die Blaubrunnenstrasse nur mit Bewilligung |
| Strassenendpunkt | Die Standardroute (OSRM, nächste Strasse) würde auf der Blaubrunnenstrasse 47 m südlich des Feldes enden, in OSM `motor_vehicle=agricultural`. Deshalb endet die Route am gebührenpflichtigen öffentlichen Parkplatz an der Grünfeldstrasse (OSM way 26458013, Parkierungsweg bei 47.22211, 8.844756), erreicht über die Grünfeldstrasse (öffentlich), und läuft von dort zum Feld. Der Parkplatz liegt 190 m vom Feld. |
| Neue Routen | Bern bis Stadion Grünfeld: 167.5 km, 122 Minuten; Zürich bis Stadion Grünfeld: 42.5 km, 36 Minuten (der bestehende Zürcher Stützpunkt) |

Die Routen wurden mit dem Parkplatz als Routenziel erzeugt, der letzte Punkt der Strecke bleibt das Feld. Dieselbe Regel steht jetzt in `scripts/travel/fetch-real-routes.mts` (`routeTarget`): ohne sie würde eine Neuerzeugung die Blaubrunnenstrasse wählen.

## Phase 6: FC Locarno (Liga 7, alle vier Welten), die letzte gemeinsame Stelle

Ersetzt `extra-7-fc-z-risee-b-tler` (FC Zürisee Böötler) in Bern, Zürich, Basel und Genève zugleich. **Die ID bleibt**, der alte Name führt weiter zu seinem früheren Platz. Damit sind alle vier gemeinsamen Plätze (Liga 4 bis 7) echt.

| Angabe | Beleg |
|---|---|
| Heimstadion, Hauptfeld 105 × 68 m | Club (fclocarno.ch/societa/stadio) und regionale Tourismusstelle; Tessiner Verband (FTC): Via Respini, «Terreno principale» |
| Stadion in OSM | way 486867520 «Stadio Lido» (`leisure=stadium`, mit Laufbahn, 195 × 114 m, geprüft 15.5.2026) |
| Feld innerhalb der Laufbahn | way 278977348: alle vier Ecken liegen im Stadionumriss, einziges Fussballfeld darin; Mittelpunkt 46.1626832, 8.8015333, 6397 m² |
| Trainingsfelder ausserhalb | way 278977344 (100.1 × 62.5 m) und way 486872270 (76.2 × 68.4 m): keine Ecke im Stadionumriss |
| Grösse | die Karte zeichnet das Feld 99.9 × 64.4 m, also 5 m kürzer als die offiziellen 105 × 68 m (wohl enger gezeichnet). Es dient nur der Lage; der Mittelpunkt des Feldes ist davon kaum betroffen |
| Gebäude | swisstopo «Stadio del Lido, Locarno» bei 46.16316, 8.80154, 53 m vom Mittelpunkt |
| Strassenendpunkt | Route endet bei 46.162161, 8.801525 auf der Via della Posta, an der Kreuzung mit Viale al Lido und Viale Gioacchino Respini (öffentliche Wohnstrassen ohne Einschränkung, 58 m vom Mittelpunkt). Öffentliche gebührenpflichtige Strassenparkplätze am Viale Respini (OSM way 1390613598 und 1390613601) 114 und 150 m |
| Neue Routen | Bern bis Stadio del Lido: 275.9 km, 209 Minuten; Lugano bis Stadio del Lido: 38.6 km, 39 Minuten (bestehender Tessiner Stützpunkt) |

Die Stelle von Schaffhausen (Stadion Breite, zwei verschachtelte Umrisse) bleibt offen und hat keinen freien gemeinsamen Platz mehr; sie käme nur als Austausch eines echten Clubs in Frage.

## Phase 7: SC Ittigen (Liga 14) und FC Orpund Safnern (Liga 8), die letzten zwei Berner Plätze

Damit hat die **Berner Welt ausserhalb von Liga 15 keinen fiktiven Club mehr**. Beide Clubs ersetzen die fiktiven Plätze `extra-14-fc-aaref-chse-bern` (FC Aarefüchse Bern) und `extra-8-fc-r-stigraben-united` (FC Röstigraben United) und behalten deren IDs; die alten Namen führen weiter zu ihrem früheren Platz. Die Liga ergibt sich aus der Entfernung: Worblaufen liegt 5.9 km vom Heimstadion (Liga 14 «Berner Quartier», Clubs bis rund 6 km), Orpund 22 km (Liga 8 «Nachbarkantone», die fernste der Berner Regionalligen). Beide Clubs spielen in der 3. Liga, die Katalogstufe ist wie überall eine Näherung.

| | SC Ittigen (Liga 14) | FC Orpund Safnern (Liga 8) |
|---|---|---|
| Heimspiele der Herren laut Club | scittigen.ch/infrastruktur: «Hubelgut: Hier trägt der SC-Ittigen die Heimspiele in den Meisterschaften aus», Herren 1. Mannschaft 3. Liga | fcorpundsafnern.ch: Fussballplatz «an der Aare in Orpund», 3. Liga Herren, Garderobeneinteilung Orpund (Heimspiele 2027 gelistet); Name seit der Fusion «FC Orpund Safnern» |
| FVBJ Hauptplatz | 96 × 62 m | 99 × 60 m (Anlage «Aare») |
| OSM Hauptplatz | way 26463168: Rasen, 101.8 × 63.9 m, 6398 m², Mittelpunkt 46.9786904, 7.4563938; der einzige Vollfeld Platz, daneben nur ein kleiner Tartanplatz | way 228514411 mit der Beschreibung «Aare Hauptplatz FC Orpund»: 99.7 × 63.5 m, 6264 m², Mittelpunkt 47.1367418, 7.310109; way 228514412 «Aare Nebenplatz FC Orpund» ist das Trainingsfeld, 60 m südlich |
| Adresse | Hubelgutstrasse 1, 3048 Worblaufen (swisstopo) bei 46.9799, 7.45598 | Sportanlage Aare, 2552 Orpund |
| Strassenendpunkt | Tiefenaustrasse (Hauptstrasse, öffentlich) bei 46.97871, 7.457047, 50 m vom Mittelpunkt | Byfangstrasse (Wohnstrasse, öffentlich) und Servicestrasse am Platz, bei 47.137119, 7.310013, 43 m vom Mittelpunkt |
| Neue Route | Bern bis Hubelgut: 7.4 km, 11 Minuten | Bern bis Aare: 45.9 km, 39 Minuten |

Der FVBJ Anlageneintrag und die Spielansetzung (Matchcenter) sind für automatische Zugriffe gesperrt; Masse und aktuelle Teamspiele stammen aus den Notion Notizen, die Heimspielorte zusätzlich aus den Seiten der Clubs.

**Folge für den Start:** In `defaultAiLeagues` spielt der sechste Club der eigenen Liga in der untersten Liga. Wer in Liga 8 oder Liga 14 startet, trifft in Liga 15 jetzt einen echten Club statt einen erfundenen; die Regel erlaubt das ausdrücklich.

## Phase 3, weiter geprüft und nicht übernommen

| Kandidat | Was fehlt |
|---|---|
| FC Steffisburg, Schönau | FVBJ: aktuelle Spiele auf dem Hauptplatz Schönau, Anlage Schönauweg 46 (3612 Steffisburg, Schulhaus Schönau), Hauptplatz 100 × 64 m. In OpenStreetMap ist dort **kein Fussballfeld** kartiert: die Anlage ist neu. Das nächste Grasfeld (way 334213888, 110 × 81 m, `sport=multi`, bearbeitet am 3.11.2025) liegt 285 m von der Adresse entfernt und passt nicht zu 100 × 64 m (+10/+17 m). Ohne Feldpolygon bleibt der Mittelpunkt offen (kein provisorischer Punkt). Der Parkplatz beim Schulhaus ist in OSM kartiert (way 124614207, 10 m von der Adresse) |
| FC Schaffhausen, Stadion Breite | Zwei verschachtelte OSM Umrisse mit demselben Namen (111.0 × 76.5 m und 107.7 × 73.9 m), kein Mass des Clubs, das den Feldumriss bestimmt |

## Phase 6: erste regionale Plätze ausserhalb Berns (Zürich, Basel, Genève)

Je ein fiktiver Platz pro Welt wird echt. Die Slot ID (`zh-3-6`, `bs-7-1`, `ge-2-1`) bleibt. Die Liga folgt wie bei allen regionalen Plätzen dem Distanzprofil des Slots (`docs/home-cities-data.md`), nicht der echten Spielklasse. Die Namen der übrigen fiktiven Clubs bleiben gleich: der ersetzte Platz verbraucht seinen fiktiven Namen weiter (`legacy` in `app/home-cities.ts`), der alte Name führt über `venueForClubName` zum alten Platz.

**Étoile Carouge ist ausgenommen.** `docs/home-cities-data.md` schliesst den Profiklub aus den Genfer Regionalligen aus. Stattdessen gilt Lancy FC (1. Liga Classic).

**Duplikate:** Keiner der drei Namen steht in einer der vier Welten oder in `app/swiss-clubs.json`. Lancy FC ist nicht Servette (dessen Stade de Genève liegt auf Lancyer Gemeindegebiet, ist aber ein anderer Platz).

| Club | Welt, Liga | Platz | Beleg Feld | Strassenende (OSM) |
|---|---|---|---|---|
| FC Seefeld ZH | Zürich, Liga 13 (`zh-3-6`) | Sportanlage Lengg, R1, OSM way 40808587, Mittelpunkt 47.34924, 8.57108 | Sportamt Zürich: R1 Naturrasen 100 × 64 m, 1. Liga tauglich, Betrieb FC Seefeld, «Keine Parkplätze vorhanden». Kartiert 110 × 71 m (Feld plus Auslauf), 7739 m². FVRZ Heimspiel der ersten Mannschaft auf Lengg R1 | Auf der Anlage gibt es keine Parkplätze, deshalb endet die Route auf der Bleulerstrasse (OSM way 652006889, `residential`, öffentlich) bei 47.348989, 8.570622, 50 m vom Feld. Route 8,4 km, 15 Minuten |
| FC Black Stars | Basel, Liga 9 (`bs-7-1`) | Sportplatz Buschweilerhof, OSM way 39976253, Mittelpunkt 47.55941, 7.5625 (derselbe Platz, den der alte fiktive Club schon hatte) | Heimspiel 105653 gegen SC Buochs am 15.11.2026 auf Platz A (FVNWS); Vereinsseite blackstars.ch nennt Restaurant Buschweilerhof und Platzwart. Nachtrag aus dem Notion Hinweis vom 23.11.: Platz A ist laut FVNWS Kunstrasen 100 × 64 m, das Nebenfeld B nur 42 × 34 m ([FVNWS Anlage](https://matchcenter.fvnws.ch/default.aspx?a=sa&lng=1&oid=8&sa=583104&v=409)). Das kartierte Feld way 39976253 (107 × 71 m, in OSM noch mit `surface=grass`) ist das einzige Vollfeld der Anlage und passt mit 7 m Auslauf zu 100 × 64 m; der Trainingsplatz way 147639501 (46 × 30 m) entspricht Feld B und scheidet aus. Der OSM Belag ist veraltet, die Lage ist eindeutig | Nidwaldnerstrasse (OSM way 24511727, `residential`, 30 km/h) bei 47.559355, 7.563063, 49 m vom Feld. Route 7,9 km, 11 Minuten |
| Lancy FC | Genève, Liga 14 (`ge-2-1`) | Stade de Marignac, Terrain 1, OSM way 49722965, Mittelpunkt 46.179, 6.12285 | Erste Mannschaft (1. Liga Classic) am 12.09. und 26.09. auf Terrain 1 (Naturrasen); Naturrasen 100 × 64 m laut Erste Liga ([Verband](https://dev-matchcenter.el-pl.ch/default.aspx?a=sa&lng=1&oid=3&sa=599502&v=1047707)), Anschrift Chemin des Rambossons 27 von der [Stadt Lancy](https://www.lancy.ch/annuaire/stade-de-marignac) bestätigt (ACGF Seite sperrt Automaten, nicht umgangen). Kartiert 100 × 64 m, 6439 m², einziges Vollfeld der Anlage | Chemin des Rambossons (OSM way 27951875, `residential`, 30 km/h) bei 46.17769, 6.123535, 158 m vom Feld. Die letzten 86 m bis zum Stadion sind ein Servicezugang ohne Zugangsangabe in OSM, deshalb endet die Route vorher auf der öffentlichen Strasse. Route 4,3 km, 7 Minuten |

**Quellen:** Seefeld [Sportamt Zürich](https://www.stadt-zuerich.ch/de/stadtleben/sport-und-erholung/sport-und-badeanlagen/rasensportanlagen/lengg.html) und [FVRZ](https://matchcenter.fvrz.ch/default.aspx?lng=1&oid=11&tg=4314168&v=1590) (eine eigene Vereinsseite war nicht erreichbar); Black Stars [blackstars.ch](https://www.blackstars.ch/), [FVNWS](https://matchcenter.fvnws.ch/default.aspx?lng=1&oid=8&tg=4315770&v=409), [Kanton Basel-Stadt](https://www.bs.ch/medienmitteilungen/bvd/2004-sportplatz-buschweilerhof-saniert); Lancy FC [Verbandsmatch 105351](https://matchcenter-acvf.football.ch/default.aspx?lng=2&ls=25795&oid=16&sg=70237&t=66170&tg=4315468&v=1364768) und [105366](https://matchcenter-acvf.football.ch/Default.aspx?ln=&lng=2&oid=16&tg=4315483&v=777823).

**Routen:** Je eine neue Strassenroute vom Heimplatz der Stadt (nur diese drei Einträge im Cache, `app/route-cache/part-10.json`). Alle anderen Routen blieben unverändert.

**Tests:** `tests/real-club-catalog.test.ts` (Backlog Zürich 13: 5, Basel 9: 5, Genève 14: 5; Namen, Alias, Eindeutigkeit, Feldpolygon mit Grösse, Strassenende, Reise), `tests/home-cities.test.ts` (Quellenregel: eigene Vereinsseite oder offizielle Seite, die den Heimplatz nennt).

**Offen:** Verbandsseiten sperren Automaten; die Platzgrössen von Black Stars und Lancy FC stammen aus den Notion Hinweisen (FVNWS, Erste Liga), nicht aus einem von hier abgerufenen Verzeichnis. Alle drei Plätze sind durch die jeweils einzige passende Vollfeldfläche der Anlage eindeutig. Echtes iPhone, iPad und Safari wurden nicht geprüft.

## Phase 7: SV Muttenz, CS Chênois, FC Altstetten (nichts übernommen)

Geprüft nach dem Notion Hinweis vom 23.11. auf Stand `8bea2d7`. Keiner der drei ist eindeutig genug, es gab deshalb keine Katalogänderung. Der Stand der Plätze bleibt: Zürich 40, Basel 38, Genève 39 fiktive Regionalplätze.

| Club | Ergebnis | Grund |
|---|---|---|
| CS Chênois | **Übersprungen, schon vertreten** | Steht als echter Club `cs-chenois` (Stade des Trois-Chêne, Liga 6) in `app/swiss-clubs.json` und damit in allen vier Welten. Ein zweiter Eintrag in der Genfer Regionalliga wäre ein Doppelgänger. Das fiktive Genfer Feld «Stade des Trois-Chêne» wurde schon vom Lancy FC Slot abgelöst |
| SV Muttenz | **Nachträglich übernommen** (siehe unten) | Der fehlende amtliche Beleg kam später (FVNWS und Erste Liga) |
| FC Altstetten | **Zurückgestellt, Feld nicht eindeutig** | Das Sportzentrum Buchlern hat laut [Sportamt Zürich](https://www.stadt-zuerich.ch/de/stadtleben/sport-und-erholung/sport-und-badeanlagen/rasensportanlagen/buchlern.html) elf Plätze, darunter mehrere Naturrasen der Grössen 100 × 64 m (R4, R10), 104 × 66 m (R9, 1. Liga) und 100 × 59 m (R8). Die Platznummer des Heimspiels 164081 ist vor Ort variabel, ohne Zusatzbeleg lässt sich kein Feldpolygon zuordnen. Öffentliche Parkplätze (kostenpflichtig) sind vorhanden |

**Was zur Freigabe fehlt:** Altstetten: die Platznummer des Heimspiels (Verband oder Vereinsseite).

## CS Chênois: Platz und Anreise nachgeführt (Liga 6, alle vier Welten)

Der Club war schon vertreten, sein Platz aber nur die Gemeindemitte von Chêne-Bourg (Näherung, die Prüfung in `app/stadium-audit.json` war mit HTTP 509 gescheitert). Nach dem amtlichen ACGF Eintrag ([Stade des Trois-Chêne](https://dev-matchcenter.acgf.ch/Default.aspx?a=sa&lng=2&oid=14&sa=628516&v=829)): Hauptfeld A Naturrasen 105 × 68 m, Route de Sous-Moulin 22, direkte Zufahrt wegen Bauarbeiten gesperrt, empfohlen wird der P+R Sous-Moulin.

| | Beleg |
|---|---|
| Feld | OSM way 132470618, 114 × 75 m (105 × 68 m plus Auslauf), 8562 m², Mittelpunkt 46.191811, 6.190674. Die anderen Felder der Anlage sind kürzer (way 132470606: 99 × 66 m, way 132470670: 106 × 65 m, schmaler als 68 m) |
| Anschrift | swisstopo Route de Sous-Moulin 22 bei 46.19226, 6.19159, 86 m vom Feld; Gebäude «Stade des Trois-Chêne» 40 m vom Feld |
| Anreise | Route endet am öffentlichen P+R Sous-Moulin (OSM way 35514353, `access=yes`, mehrstöckig), konkret auf der Route Blanche (`primary`) am Eingang, 9 m von der Strasse, ca. 220 m vom Feld. Bern bis Stade: 156,3 km, 113 Minuten; letzte Strecke ab Genève Cornavin 5,6 km, 10 Minuten |

Nur zwei neue Routeneinträge, die alten Routen zur früheren Gemeindemitte bleiben ungenutzt im Cache. ID `cs-chenois`, Name und Liga sind unverändert. Wichtig für Muttenz und Altstetten: Eine Freigabe verlangt den genauen Spielfeldnachweis; die Stadt Zürich nennt auf Buchlern mehrere für die 1. und 2. Liga taugliche Felder.

## SV Muttenz (Basel, Liga 9, `bs-7-2`)

Der amtliche Beleg ist da: FVNWS ([Anlage](https://matchcenter.fvnws.ch/Default.aspx?a=sa&lng=1&oid=8&sa=610216&v=498)) und Erste Liga ([Anlage](https://matchcenter.el-pl.ch/default.aspx?a=sa&lng=1&oid=3&sa=610216&v=498)) nennen Feld 1 als Hauptplatz, Naturrasen 100 × 64 m, Sandgrubenweg 10, 1. Liga. Dazu das Heimspiel 105642 (07.11.) und der Parkplatz auf [svmuttenz.ch](https://www.svmuttenz.ch/kontakt_und_situationsplan). Duplikat: «SV Muttenz» kommt in keiner Welt vor. Der Slot `bs-7-2` (Distanzprofil, 3,87 km vom Basler Heimpunkt) verliert den fiktiven «Real Homburg» (Name und Platz Sportplatz Au bleiben als Alias erreichbar).

| | Beleg |
|---|---|
| Feld | OSM way 946997664, Rasen, 101 × 65 m (100 × 64 m plus 1 m), 6477 m², Mittelpunkt 47.53013, 7.63209. Andere Felder der Anlage passen nicht: way 450070177 (96 × 68 m), way 59609073 (109 × 70 m, grösser) und der Kunstrasen way 113617204 (97 × 60 m) |
| Anschrift | swisstopo Sandgrubenweg 10 bei 47.530617, 7.632445, 60 m vom Feld |
| Parkplatz | OSM way 216256986 «Sportanlage Margelacker», `access=yes`, `fee=no`, höchstens 3 Stunden (passt zur Angabe des Clubs). Die Route endet im Parkplatz bei 47.529627, 7.631809 (60 m vom Feld) nach der Münchensteinerstrasse (`secondary`). Route 6,5 km, 8 Minuten |

Quelle im Katalog: svmuttenz.ch (Parkplatzangabe) und die FVNWS Anlage. Eine neue Route im Cache, die übrigen blieben unverändert.

## FC Wiedikon ZH (Zürich, Liga 13, `zh-3-3`)

FVRZ Heimspiele der ersten Mannschaft 163483 und 163522 auf Heuried. Die [Stadt Zürich](https://www.stadt-zuerich.ch/de/stadtleben/sport-und-erholung/sport-und-badeanlagen/rasensportanlagen/heuried.html) führt dort genau einen Platz: KR1 Kunstrasen 100 × 64 m, beleuchtet, 2. Liga tauglich, öffentliche Parkplätze (kostenpflichtig). Duplikat: «FC Wiedikon ZH» kommt in keiner Welt vor. Der Slot `zh-3-3` (Distanzprofil, 5,95 km vom Zürcher Heimpunkt) verliert den fiktiven «SV Hönggerberg Igel» (Sportanlage Letzi), der Name bleibt als Alias erreichbar.

| | Beleg |
|---|---|
| Feld | OSM way 34945595, Kunstrasen, 109 × 70 m (100 × 64 m plus Auslauf), 7641 m², Mittelpunkt 47.36655, 8.50341; in OSM mit `alt_name=KR1` und Betreiber Sportamt Zürich getaggt. Andere Felder im Umkreis sind kleiner (way 34945596: 51 × 47 m, way 32857644: 64 × 54 m) |
| Parkplatz | OSM way 505081213, `access=yes`, `fee=yes`, 214 m vom Feld (die Stadt nennt kostenpflichtige öffentliche Parkplätze). Die Route endet im Parkplatz bei 47.365132, 8.501444, erreicht über die Paul-Clairmont-Strasse (`residential`, 30 km/h, `motor_vehicle=destination`: nur Zufahrt zum Ziel, was die Anreise zur Anlage ist) und eine Zufahrt ohne Einschränkung. Route 7,7 km, 13 Minuten |

Eine neue Route im Cache, alle anderen unverändert. Der Club hat keine erreichbare eigene Seite; Quelle im Katalog ist die Seite der Stadt, die Spielnummern stammen aus dem Notion Hinweis (FVRZ). FC Altstetten bleibt zurückgestellt, bis die genaue Platznummer des ersten Teams belegt ist.

## FC Allschwil (Basel, Liga 14, `bs-2-1`)

FVNWS belegt die Meisterschaftsspiele 110808 und 110795 der ersten Mannschaft auf Im Brüel, Feld 1; das [Anlagenverzeichnis](https://matchcenter.fvnws.ch/default.aspx?a=sa&lng=1&oid=8&sa=696821&v=483) führt das Hauptfeld als Naturrasen 105 × 68 m, die kleinere Kunstrasenfläche 2 getrennt. Die Vereinsseite [fcallschwil.ch](https://www.fcallschwil.ch/) nennt die «Sportanlage im Brüel». Der frühere Hinweis in `docs/home-cities-data.md` (Hauspunkt Hegenheimermattweg 132 beim Restaurant, kein Feld bestätigt) ist damit überholt. Duplikat: «FC Allschwil» kommt in keiner Welt vor. Der Slot `bs-2-1` (nächstes Distanzprofil, 6,11 km vom Basler Heimpunkt) verliert den fiktiven «Sporting Dreiländereck» (Sportplatz am Rhein), der Name bleibt als Alias erreichbar.

| | Beleg |
|---|---|
| Feld | OSM way 503051595, Rasen, beleuchtet, 6747 m², kartiert 104 × 67 m, Mittelpunkt 47.55652, 7.54764. Das ist 1 m weniger als das offizielle Mass (die Karte enthält keinen Auslauf). Die anderen Rasenfelder der Anlage passen nicht: 102 × 69 m (way 503051598, zu kurz), 106 × 61 m (way 503051599, zu schmal), 96 × 63 m (way 503051596, kleiner; wohl die Fläche 2). Eindeutig ist die Zuordnung nur über diese Masse, nicht über eine Platzbezeichnung in OSM |
| Anreise | Die Route endet auf dem Grabenmattweg (OSM way 30080971, `residential`, `access=permissive`, `motor_vehicle=destination`: Zufahrt zum Ziel), 72 m vom Feld, bei 47.555876, 7.54751. Route 8,1 km, 13 Minuten. Der Parkplatz am Hegenheimermattweg (way 503051581, `access=yes`, `fee=no`) liegt 324 m vom Feld und wurde nicht gewählt |

Eine neue Route im Cache, die anderen blieben unverändert.

## FC Vernier (Genève, Liga 11, `ge-5-3`)

ACGF belegt die erste Mannschaft in den Spielen 108678 und 108691 auf Hauptfeld A, Kunstrasen 100 × 64 m, Avenue Louis-Pictet 17 ([Spiel](https://matchcenter.acgf.ch/default.aspx?lng=2&oid=14&tg=4319042&v=886), [Anlage](https://matchcenter.acgf.ch/Default.aspx?a=sa&lng=2&oid=14&sa=599480&v=512919)). Der frühere Stand («zurückgestellt», `cfa40ac`) fand im Centre sportif zwei fast gleich grosse Vollfelder (106 × 70 und 106 × 71 m) und verwarf das 125 × 71 m Polygon. Das war falsch gewichtet: der Projektingenieur der Stadt, [SABERT SA, Dossier 3371](https://www.sabert.ch/wp-content/uploads/2023/08/3371-Vernier-Transformation-Terrain-A-site-ok.pdf) (Bauherrin Ville de Vernier, Projekt 2017), nennt für das Terrain A «gazon synthétique (100 × 64 m) sur un terrain en gazon naturel» und «une aire d'entraînement (25 × 64 m)». Das Terrain A ist also **ein** zusammenhängendes Kunstrasenfeld von rund 125 m Länge: Spielfläche plus Trainingsfläche.

| | Beleg |
|---|---|
| Polygon | OSM way 87345848, 125,2 × 70,5 m (aus Orthophotos 2011 kartiert, also noch das frühere Naturrasenfeld), die einzige Fläche der Anlage dieser Länge. Die 106 × 70 und 106 × 71 m grossen Felder daneben sind andere Plätze |
| Orthofoto | swisstopo swissimage (aktuell), Zoom 19 und 20, mit dem OSM Polygon überlagert: auf einem durchgehenden Kunstrasen liegt am südlichen Ende das aufgemalte Spielfeld mit Mittelkreis und Strafraum, am anderen Ende folgen die kleineren Tore und der Strafraum der Trainingsfläche. Die Aufteilung entspricht 100 m plus 25 m |
| Marker | Mittelpunkt des Mittelkreises, 46.21964, 6.08251. Er liegt 55 m von der südlichen und 70 m von der nördlichen Kante des Polygons; das 100 × 64 m Spielfeld um ihn liegt vollständig im Polygon, hinter ihm bleiben rund 20 m Trainingsfläche (25 m minus Auslauf). Der alte Marker (Mittelpunkt des ganzen Sportzentrums) lag 70 m daneben |
| Anschrift | swisstopo Avenue Louis-Pictet 17 bei 46.21907, 6.08513, 79 m vom Marker |
| Anreise | Die Strasse zur Adresse führt über Servicewege ohne öffentliche Angabe, deshalb endet die Route auf dem Chemin de Morglas (OSM way 27461834, `unclassified`, 50 km/h, keine Zugangsbeschränkung) bei 46.220044, 6.081715, 76 m vom Marker. Route 9,3 km, 16 Minuten |

Der Slot `ge-5-3` (7,17 km vom Genfer Heimpunkt) verliert den fiktiven «FC Jura Vaudois»; er stand schon im selben Sportzentrum (alter Marker 70 m entfernt), der Name bleibt als Alias erreichbar. Duplikat: «FC Vernier» fehlt in allen Welten. Eine neue Route im Cache.

## FC Veyrier Sports (Genève, Liga 14, `ge-2-2`)

ACGF belegt die erste Mannschaft in den Spielen 108625 und 108681 auf Veyrier-Village, Feld A; das einzige Feld der Anlage ist ein Naturrasen von 100 × 64 m am Chemin des Rasses (Angaben aus dem Notion Beleg, die ACGF Seiten selbst sind von hier nicht abrufbar). Duplikat: «FC Veyrier Sports» kommt in keiner Welt vor.

| | Beleg |
|---|---|
| Feld | OSM way 133087559, 100 × 65 m (6478 m²), Mittelpunkt 46.16663, 6.17965, innerhalb des Sportzentrums way 38346111 (105 × 70 m). Es ist das einzige Spielfeld der Anlage; das 1 m breitere Mass ist die Karte, nicht ein zweites Feld |
| Widerspruch | Ein Verzeichnis eines Dritten (sporteden.com) nennt für Veyrier Sports das Stade du Grand-Donzel (Chemin des Sylvains 20, Vessy), das rund 1,1 km entfernt zwei grössere Felder hat (114 × 74 und 106 × 70 m). Die Verbandsangabe (ACGF, Spielort Veyrier-Village, 100 × 64 m am Chemin des Rasses) passt zur Grösse des Rasses Feldes und hat Vorrang; das Verzeichnis wird nicht verwendet |
| Anreise | Die Route endet auf dem Chemin des Rasses (OSM way 26300046, `residential`, 30 km/h, keine Zugangsbeschränkung) bei 46.166198, 6.179552, 55 m vom Feld. Route 4,3 km, 8 Minuten. P+R de l'Uche (`access=yes`) liegt 260 m weiter nordöstlich |

Der Slot `ge-2-2` (2,36 km, nächstes Distanzprofil) verliert den fiktiven «FC Plainpalais Puces» (Centre sportif de Sous-Moulin); der Name bleibt als Alias erreichbar. Quelle im Katalog ist das ACGF Matchcenter (ohne Einzellink, die Spielnummern stehen im Zitat). Eine neue Route im Cache.

## SC Binningen (Basel, Liga 14, `bs-2-2`)

Der Unterscheider ist da: das offizielle [FVNWS Anlagenverzeichnis](https://matchcenter.fvnws.ch/default.aspx?a=sa&lng=1&oid=8&sa=583085&v=487) führt Platz 1 als Hauptplatz, Kunstrasen FIFA 1 Star, 100 × 64 m, Ziegelweg 4a, und Platz 2 als Naturrasen 100 × 64 m. Dazu Heimspiel 142866 und das Spiel gegen Zwingen auf Spiegelfeld Platz 1 (Notion Beleg). Platz 1 ist damit das Kunstrasenfeld unmittelbar südlich der Laufbahn. Duplikat: «SC Binningen» kommt in keiner Welt vor.

| | Beleg |
|---|---|
| Polygon | OSM kennt nur das gemeinsame Polygon `way 435937555` (142 × 104 m). Das Feld stammt deshalb aus dem swissimage Orthofoto (aktuell, Zoom 20): Der Mittelkreis des Kunstrasenfelds liegt bei 47.533869, 7.568553, die Mittellinie misst auf dem Foto 63 m (Spielfeldbreite 64 m). Das 100 × 64 m Rechteck um den Mittelkreis, parallel zu den Linien, wurde über das Foto gelegt und deckt die gemalten Seiten- und Torlinien; seine vier Ecken stehen im Test. Der Marker (47.53387, 7.56855) liegt auf dem Mittelkreis und innerhalb des OSM Polygons |
| Anschrift | swisstopo Ziegelweg 4a bei 47.533466, 7.568282, 53 m vom Marker (Anschrift der Anlage laut FVNWS) |
| Anreise | Die Route endet auf dem Ziegelweg (OSM way 1229492075 und 23075751, `residential`, keine Zugangsbeschränkung) bei 47.533422, 7.568294 an der Anschrift der Anlage, 53 m vom Marker. Route 7,3 km, 11 Minuten |

Der Slot `bs-2-2` (5,65 km vom Basler Heimpunkt, nächstes freies Distanzprofil) verliert den fiktiven «Atletico Morgestraich» (Sportplatz Dorf); der Name bleibt als Alias erreichbar. Quelle im Katalog ist die Vereinsseite scbinningen.ch (nennt das Spiegelfeld auf der Startseite nicht), der Platzbeleg das FVNWS Verzeichnis. Eine neue Route im Cache. Die Zuordnung zu den gemalten Linien ist eine Messung am Orthofoto (Genauigkeit rund 1 bis 2 m), nicht eine vermessene Koordinate.

## FC Urdorf (Zürich, Liga 11, `zh-5-1`) und FC Richterswil (Zürich, Liga 10, `zh-6-2`)

Beide Vereine fehlten in allen Welten (Duplikatprüfung). Heimspiele der ersten Mannschaft laut FVRZ: Urdorf 163525 (Chlösterli, Platz 1), Richterswil 163910 (Chalchbüel, Platz 1). Slots nach Distanzprofil (10,62 und 25,62 km vom Zürcher Heimpunkt); die fiktiven «SV Limmattal Lerchen» und «Olympia Türlersee» bleiben als Alias erreichbar. Beide Messungen sind Kartenmessungen am Orthofoto und OSM, nicht vermessen (Genauigkeit rund 3 bis 5 m).

| | FC Urdorf | FC Richterswil |
|---|---|---|
| Feld | OSM way 38913829, Naturrasen, 102,1 × 68,4 m, Mittelpunkt 47.382185, 8.418846. Platz 2 (Kunstrasen, way 1014284327) ist ein anderes Feld | OSM way 80588668, 101,6 × 71,4 m, Mittelpunkt 47.198515, 8.700365; einziges Rasenfeld mit Mittelkreis, daneben eine Sand- bzw. Hartfläche |
| Beleg Platz | Gemeinde unterscheidet Hauptspielfeld und Kunstrasen; FVRZ 163473 führt den Kunstrasen als Platz 2 | Gemeinde bestätigt Chalchbüel als Heimspielfeld; Anlagenbauer nennt Chalchbüel 1 |
| Anreise | Route endet am Eingang des Parkplatzes Zwischenbächen (OSM way 66959601, `access=yes`, `fee=yes`, 160 Plätze; der Endpunkt 47.383891, 8.421416 liegt auf dem Rand des Polygons) via Birmensdorferstrasse; der Pin des Vereins (47.383692, 8.4211888) liegt im selben Parkplatz, 244 m vom Mittelpunkt. Der Verein schliesst eine Zufahrt zum Clubhaus aus. Route 19,4 km, 18 Minuten | Route endet im Parkplatz way 296774112 (`access=yes`, `fee=no`) bei 47.199292, 8.699035 via Mülibachstrasse (`residential`, `access=permissive`, `motor_vehicle=yes`), 140 m vom Mittelpunkt. Route 32,2 km, 31 Minuten. Der nähere Serviceweg wurde mangels Zugangsangabe verworfen |

**Grenzen:** Eine Befahrbarkeit für Reisebusse (Wenden, Fahrzeughöhe) ist weder für Urdorf noch für Richterswil belegt; die Spiellogik nutzt ein Teambus-Modell ohne Fahrzeugmasse. Für Richterswil fehlt eine Vereinsanfahrt, das Strassenende stützt sich auf OSM Tags. Offizielle FVRZ Platzmasse waren von hier nicht abrufbar. Zwei neue Routen im Cache, die anderen unverändert.

## FC Liestal (Basel, Liga 13, `bs-3-2`)

Der Verein fehlte in allen Welten (Duplikatprüfung). Slot nach Distanzprofil (12,74 km vom Basler Heimpunkt, der ersetzte Slot lag bei 12,19 km); der fiktive «SC Birsig» bleibt als Alias erreichbar. Der Vereinsname stammt aus dem Katalogeintrag, die Spielstätte Gitterli zusätzlich aus dem Wikipedia Spiegel dewiki.de (FC Liestal, gegründet 1895, Spielstätte Gitterli, 2. Liga interregional Gruppe 3); die Vereinsseite fcliestal.ch liefert ohne JavaScript keinen Inhalt.

| | FC Liestal |
|---|---|
| Beleg Heimspiel | FVNWS Spiel 110757 (2. Liga interregional), Stadion Gitterli, Feld 1. **Das Matchcenter blockiert automatische Abrufe (403, nicht umgangen); die Angabe stammt aus der Notion Dokumentation der Koordination, nicht aus einem eigenen Abruf.** Dort steht auch, dass andere FVNWS Ansichten Feld 2 (Kunstrasen) führen |
| Feld | OSM way 222182867 («Stadion Gitterli», Rasenfläche innerhalb der Laufbahn, 73,5 × 103,4 m, Mittelpunkt 47.480286, 7.742442). Das Orthofoto (swissimage) zeigt genau einen Kunstrasenplatz (hellgrün, nordöstlich, OSM way 222182866 = Feld 2) und dieses Naturrasenfeld im Stadion; Feld 1 ist damit das Stadionfeld. Der Umriss ist die Rasenfläche im Oval, nicht das gemalte Spielfeld (im Orthofoto sind dort keine Linien erkennbar) |
| Anreise | Route endet bei 47.479926, 7.741378 an der Kasernenstrasse (OSM `primary`, öffentlich) an der Einmündung der Gitterlistrasse, 90 m vom Mittelpunkt. Route 18,2 km, 17 Minuten. Eine neue Route im Cache |

**Grenzen:** Die Zuordnung «Feld 1 = Stadionfeld» ist ein Schluss aus Orthofoto, Platzname und der FVNWS Angabe (nur über die Dokumentation); das amtliche Anlagenverzeichnis mit Belag und Platzmassen war nicht abrufbar. Eine Befahrbarkeit für Reisebusse ist nicht belegt.

## FC Aesch (Basel, Liga 13, `bs-3-1`)

**Status: abgeleiteter Kandidat, unabhängige Prüfung ausstehend; keine Freigabe zum Release.** Die Feldzuordnung (Feld B) ist ein Schluss aus mehreren Quellen, keine ausdrückliche Beschriftung.

Der Verein fehlte in allen Welten (Duplikatprüfung). Der Slot lag schon auf der Anlage Löhrenacker (Sportzentrum, Knoten 2132935004), der fiktive «FC Gundeli Gnome» bleibt als Alias auf diesem alten Punkt erreichbar (rund 35 m vom neuen Mittelpunkt). Distanz 10,66 km vom Basler Heimpunkt.

| | FC Aesch |
|---|---|
| Beleg Heimspiel | FVNWS Spiel 142850 (2. Liga), Löhrenacker, Feld 1. **Das Matchcenter blockiert automatische Abrufe (403, nicht umgangen); Spiel und die Angaben des Anlagenverzeichnisses (Feld 1 = Hauptplatz, Naturrasen, 100 × 64,8 m, Beleuchtung 2024; Feld 2 90 × 58 m, Beleuchtung 1987; Feld 5 100 × 64 m Kunstrasen) stammen aus der Notion Dokumentation der Koordination, nicht aus einem eigenen Abruf.** |
| Hauptplatz ≠ Feld A | Die Vereinsseite fcaesch.ch führt «Hauptplatz», «Feld A», «Aussensport» und «Grosser Kunstrasen» getrennt (Platzstatus). Der Gemeindeplan «Löhrenacker Gelände» (Bericht Bedarfsabklärung, S. 16) nennt Naturrasenfeld B 105 × 68 m mit Clubhaus FCA und Naturrasenfeld A 90 × 68 m mit Garderoben/WC; **Tribüne und Flutlicht stehen dort beim Kunstrasenfeld F (105 × 68 m), nicht bei Feld A.** Die Reihenfolge West nach Ost (C, B, A) deckt sich mit OSM. |
| Feld | OSM way 203389839 («Feld B», Rasen, 68 × 101 m, Mittelpunkt 47.47302, 7.58776). Das Orthofoto (swissimage) zeigt B und A als zwei Rasenfelder nebeneinander (B westlich, A östlich), das Clubhaus liegt an der Südwestecke von B. B ist das einzige Naturrasenfeld der Anlage mit 100 m oder mehr (A 89 m, Feld G 90 × 68 m auf dem Leichtathletikfeld), passend zu Feld 1 mit 100 × 64,8 m. Der frühere Vorschlag way 203389470 («Feld A») ist damit verworfen. |
| Anreise | Route endet bei 47.473559, 7.588005 auf der Landskronstrasse (OSM `residential`, Asphalt, öffentlich), 63 m vom Mittelpunkt; der Gemeindeplan führt dort die Parkplätze der Anlage (GV 2020, S. 19). Route 13,6 km. Eine neue Route im Cache |

**Grenzen:** Die Zuordnung «Feld 1 = Feld B» ist ein Schluss aus Vereinsseite, Gemeindeplan, Orthofoto und den über die Dokumentation weitergegebenen Massen; das Anlagenverzeichnis selbst war nicht abrufbar und eine ausdrückliche Beschriftung «Hauptplatz = Feld B» fand sich in keiner erreichbaren Quelle. Eine Befahrbarkeit für Reisebusse ist nicht belegt.

## FC Reinach (Basel, Liga 14, `bs-2-3`)

**Status: Kandidat mit unabhängig belegter Feldzuordnung; Beleg des Heimspiels und des Anlagenverzeichnisses über die Koordination weitergegeben; keine Freigabe zum Release.**

Der Verein fehlte in allen Welten (Duplikatprüfung, auch nicht als «FC Reinach» oder «Reinach BL»). Der Slot lag schon in Reinach (Sportplatz Einschlag, 8,25 km), der fiktive «Dynamo Waggis» bleibt als Alias auf dem alten Punkt erreichbar (rund 1,4 km vom neuen Platz). Distanz 9,43 km vom Basler Heimpunkt.

| | FC Reinach |
|---|---|
| Beleg Heimspiel | FVNWS Cup Spiel **513493**, FC Reinach (2. FAEW) gegen FC Pratteln, Fiechten 1 (Korrektur: nicht Spiel 513375). **Das Matchcenter war nicht abrufbar (403 bzw. dev-matchcenter nicht erreichbar, nicht umgangen); Spiel und Anlagenverzeichnis stammen aus den weitergegebenen Angaben.** |
| Heutige Nummerierung | Das offizielle FVNWS Anlagenverzeichnis ([sa=583094](https://dev-matchcenter.fvnws.ch/Default.aspx?a=sa&lng=1&oid=8&sa=583094&v=502)) führt live Platz 1 als Kunstrasen von 2019, Platz 2 als Kunstrasen von 2021 und Platz 3 als Naturrasen von 1980. |
| 2019 gegen 2021 | Datierte Orthofotos (swissimage Jahrgänge): 2019 und 2020 zeigen noch kein Feld (Baustelleneinrichtung); 2021 und 2022 zeigen das **Nordfeld fertig (Kunstrasen) neben dem neuen Clubhaus mit Solardach** und das **Südfeld erst als dunklen Unterbau**. Damit ist das Nordfeld das ältere (2019) und das Südfeld das jüngere (2021). Grenze: die Jahrgänge sind Mosaike, das genaue Flugdatum je Jahr wurde nicht geprüft; die Folge (Nord zuerst, Süd danach) ist aber eindeutig. |
| Gemeindevorlage 2016 | Der Vorschlag der Gemeinde (Vorlage 1138/16) nummeriert das Anfangsprojekt anders (bestehendes Gras «Platz 1», erstes Kunstrasenfeld «Platz 2»). Sie dient hier nur für Geometrie und Clubhaus von 2019, nicht für die heutige Feldnummer; erreichbar waren nur die Beschlüsse der 445. und 448. Sitzung des Einwohnerrats. |
| Feld | OSM way 1028666615 (Kunstrasen, 70 × 106 m, Mittelpunkt 47.48494, 7.58651); Südfeld way 1028666616 ist Platz 2. |
| Anreise | Route endet bei 47.48474, 7.58746 auf dem Klusweg, 80 m vom Mittelpunkt. Amtliche Prüfung (swisstopo swissTLM3D «Strassen und Wege», Abfrage über api3.geo.admin.ch): Der Klusweg ist nördlich der Einmündung bei 47.484921, 7.587544 eine «3m Strasse» (hart, Beschränkung «Keine») und am Routenende, 21 m weiter südlich, ein «2m Weg» (hart, Beschränkung «Keine»). Die Zihlackerstrasse nördlich ist eine «4m Strasse» (hart, keine Beschränkung). Das Landesmodell erfasst keine Eigentümer und keine Fahrverbote nach Signalisation; das letzte Stück ist damit als befestigter, nicht beschränkter Weg belegt, nicht als signalisierte Strasse. Die Gemeindeunterlagen zur Erschliessung waren nicht abrufbar (die Dokumente der Sport und Freizeit Strategie und des Mitwirkungsberichts liefern 404). Route 12,4 km. Eine neue Route im Cache |
| Stärke | Slot in Liga 14 neben FC Allschwil, SC Binningen und FC Amicitia Riehen. Die Liga «2. FAEW» der ersten Mannschaft ist nur als weitergegebene Angabe belegt, eine Tabelle war nicht erreichbar; die Zuordnung folgt dem Slot. |

**Grenzen:** Spiel und Anlagenverzeichnis nur über die Koordination, nicht selbst abgerufen. Die letzten rund 20 m der Anreise sind ein 2 m breiter befestigter Weg ohne erfasste Beschränkung; die Einmündung 21 m davor ist eine 3 m Strasse. Ein sicherer öffentlicher Endpunkt ist damit nur bis zur Einmündung amtlich als Strasse belegt; Befahrbarkeit für Reisebusse nicht belegt.

**Zufahrt laut Gemeinde (ER Vorlage 1081, Erschliessungsplanung, abgerufen):** Die Antwort zur Zihlackerstrasse nennt sie «ab Fiechtenweg» eine Sackgasse, Wanderweg und reinen Zubringer, im Hinblick auf einen **zukünftigen Ausbau der Sportzone Fiechten** festgelegt; wird dieser realisiert, soll die Haupterschliessung über die Zihlackerstrasse und nicht über den Klusweg erfolgen. Das ist eine Planungsabsicht der Gemeinde, kein Nachweis des Ist Zustands. Ein Bauabnahmeplan (as built) liegt nicht vor. Der Streckenendpunkt über den Klusweg bleibt deshalb unbestätigt und wird nicht verschoben; die Zihlackerstrasse wird nicht als belegte heutige Hauptzufahrt behauptet.

## FC Röschenz (Basel, Liga 12, `bs-4-2`)

**Status: Kandidat mit weitergegebenem Primärbeleg (FVNWS Anlageübersicht); keine Freigabe zum Release.**

Der Verein fehlte in allen Welten (Duplikatprüfung). Der Slot lag an der Sportanlage Grien in Breitenbach (18,48 km), der fiktive «Dynamo Diegter Bach» bleibt als Alias auf diesem alten Punkt erreichbar. Distanz 19,74 km vom Basler Heimpunkt.

| | FC Röschenz |
|---|---|
| Beleg Heimspiel | Die FVNWS Anlagenliste (sa=610232) bestätigt das Cup Spiel **513498** (gegen FC Lausen 72) und das Meisterschaftsspiel 146964 der ersten Mannschaft auf Feld 1. Die FVNWS Anlageübersicht ([dev-matchcenter](https://dev-matchcenter.fvnws.ch/default.aspx?a=sa&lng=1&oid=8&sa=610232&v=519), auch [club.football.ch](https://club.football.ch/de/club/sportanlagen/anlage/anlageuebersicht/%26v%3D519%26sa%3D610232)) führt **Feld 1 als Hauptplatz, Naturrasen, 96 × 62 m**, Feld 2 als Kunstrasen Juniorenfeld 55,2 × 41 m und die Anlagenanschrift **Fluhstrasse 38, 4244 Röschenz**. Die Terminliste (pt, t=63246) ordnet einem Naturrasen Schönwetteranlass den Sportplatz Fluh 1 zu. **Das Matchcenter war nicht abrufbar (403, nicht umgangen); die Angaben stammen aus den weitergegebenen Seiten.** |
| Feld | OSM way 796368536 (Rasen, beleuchtet, Mittelpunkt 47.41913, 7.47813). Der kartierte Umriss (68 × 105 m) enthält den Auslauf; die Spielfeldlinien im Orthofoto messen rund 97 × 61 m und stimmen mit den 96 × 62 m der Anlageübersicht überein. Das Kunstrasenfeld daneben (way 203658164, 47 × 60 m Umriss) ist Feld 2. Der Umriss wird nicht an die Spielfeldmasse angepasst. |
| Adressen | «Fluhstrasse 38» ist die Anlagenanschrift der FVNWS und liegt in OSM bei einem Wohnhaus im Dorf (Adressknoten 12512985317, 47.42193, 7.47521), rund 380 m nordwestlich des Feldes; die Schule hat Fluhstrasse 66 (Knoten 12512985397, 47.42015, 7.47694). Beide sind nicht der Eingang und werden nicht als Endpunkt verwendet. «Vor der Fluh 29» (Belagsbauer) ist ein Hof (Knoten 4957390062). |
| Anreise | Das Konzept Verkehrsberuhigung der Gemeinde (Stand 1.9.2020, [PDF](https://www.roeschenz.ch/_doc/2734739)) nennt die Zufahrten zum Schulhaus Fluh mit Aula und Sportanlagen über Sinsen-, Fluh- und Schindelhofstrasse (Sammelstrassen) und den gepflästerten Platz am Zusammentreffen von Fluhstrasse, Sinsenstrasse und Vor der Fluh, über den auch die Parkplätze erschlossen werden; «Vor der Fluh» ist dort eine Erschliessungsstrasse. Die Route endet bei 47.419283, 7.478746 auf der Strasse «Vor der Fluh» (OSM `residential`, ohne Zugangsbeschränkung), 49 m vom Mittelpunkt, rund 190 m südöstlich dieses Platzes; das Orthofoto zeigt Parkplatzmarkierungen entlang dieser Strasse neben dem Feld. Die Fluhstrasse (OSM way 46249791) führt vom Platz nordwestlich ins Dorf zur Anschrift Fluhstrasse 38. Route 26,9 km. Eine neue Route im Cache |
| Stärke | Das Meisterschaftsspiel 146964 gegen SC Dornach ist in der FVNWS Anlagenliste als **3. Liga, Gruppe 2** beschriftet (weitergegeben; datierter Spielbeleg, keine Aussage zur aktuellen Tabelle). Der Slot in Liga 12 passt zum Schema (FC Aesch, 2. Liga = Liga 13; FC Pratteln im selben Liga 12 Slotblock). Der in `bs-8-1` stehende SC Dornach (Liga 8) wäre nach diesem Beleg zu tief eingeordnet; das ist ein offener Punkt der älteren Einträge und wird hier nicht geändert. |

**Grenzen:** Spiel und Terminliste nur über die Koordination, nicht selbst abgerufen; die Feldzuordnung (Feld 1 = Hauptplatz 96 × 62 m) ist jetzt durch die weitergegebene Anlageübersicht und die Linienmasse im Orthofoto gestützt. Ein amtlicher Katasterplan der Parkplätze war nicht erreichbar; das Konzept der Gemeinde belegt die öffentliche Erschliessung der Anlage, aber nicht den genauen Parkplatz. Befahrbarkeit für Reisebusse nicht belegt.

## FC Laufen (Basel, Liga 12, `bs-4-1`)

**Status: Kandidat mit weitergegebenem Primärbeleg (FVNWS Anlage 611614 und Spiele); keine Freigabe zum Release.**

Der Verein fehlte in allen Welten (Duplikatprüfung). Der Slot `bs-4-1` bleibt mit seiner ID erhalten, der fiktive «Atletico Ergolz» bleibt als Alias auf dem alten Punkt erreichbar (Sportplatz in Arboldswil). Distanz 18,35 km vom Basler Heimpunkt.

| | FC Laufen |
|---|---|
| Beleg Heimspiel | Erste Mannschaft, 3. Liga Gruppe 1, Spiel **143003** gegen FC Bubendorf (Im Nau, Feld 1) und Cup Spiel **513502**. Die FVNWS Anlage **611614** ([Matchcenter](https://matchcenter.fvnws.ch/Default.aspx?a=sa&lng=1&oid=8&sa=611614&v=520)) führt genau ein Feld in voller Grösse: Hauptfeld, Kunstrasen, **102,5 × 65,3 m**, Anschrift Schliffweg 5. **Das Matchcenter war nicht abrufbar (nicht umgangen); die Angaben stammen aus den weitergegebenen Seiten.** Die Liga ist ein datierter Spielbeleg, keine Aussage zur aktuellen Tabelle. |
| Bestätigung Stadt | Die [Stadt Laufen](https://www.laufen-bl.ch/leben/sport-freizeit-kultur/sport/fussballplaetze.html/243) nennt das Hauptfeld neben dem Freibad und der Kunsteisbahn; die [Anreiseseite](https://www.laufen-bl.ch/leben/sport-freizeit-kultur/schwimmbad-nau/oeffnungszeiten-und-anreise.html/452) nennt öffentliche Parkplätze am Schliffweg. |
| Feld | OSM way 162564902 (nur `leisure=pitch`, `sport=soccer`, Mittelpunkt 47.42166, 7.50696). Der kartierte Umriss (rund 114 × 70 m) enthält den Auslauf; die Spielfeldlinien im Orthofoto messen rund 103 × 65 m und passen zu den 102,5 × 65,3 m der Anlageübersicht. Der Umriss wird nicht an die Spielfeldmasse angepasst. |
| Anreise | Die Route endet bei 47.421186, 7.507102 auf dem **Schliffweg** südlich des Feldes (swissTLM3D: 4 m Strasse, befestigt, ohne Beschränkung), rund 55 m vom Mittelpunkt. Die Route ist 24,7 km lang; die letzten rund 55 m bis zum Feldmittelpunkt sind nur eine angenäherte gerade Kartenlinie, keine Strasse und keine Busanfahrt. Das Ende wurde bewusst nicht auf die Parkplatzgasse nördlich des Feldes gelegt (OSM `service`, `parking_aisle`, way 1355641252), weil deren öffentliche Nutzung nicht belegt ist. |

**Grenzen:** Spiele und Anlagenverzeichnis nur über die Koordination, nicht selbst abgerufen. Der Planungsbericht des Kantons (Seite 7) war nicht abrufbar (404), er wurde nicht zum Beleg herangezogen. Die Stadtangabe belegt den öffentlichen Parkplatz am Schliffweg, nicht den genauen Standort. Befahrbarkeit für Reisebusse nicht belegt.

## FC Birsfelden (Basel, Liga 12, `bs-4-4`)

**Status: Kandidat mit weitergegebenem Primärbeleg (FVNWS Heimspiel); keine Freigabe zum Release.**

Der Verein fehlte in allen Welten (Duplikatprüfung). Der Slot `bs-4-4` bleibt mit seiner ID erhalten, der fiktive «Racing Blauen» bleibt als Alias auf dem alten Punkt (Sportplatz Seichel, Nunningen) erreichbar. Distanz 1,32 km vom Basler Heimpunkt.

| | FC Birsfelden |
|---|---|
| Beleg Heimspiel | Meisterschaftsspiel **147017** gegen FC Amicitia Riehen, 3. Liga Gruppe 2, auf Sternenfeld, Feld A ([FVNWS](https://matchcenter.fvnws.ch/default.aspx?ln=&lng=1&oid=8&tg=4361294&v=0)). **Das Matchcenter war nicht abrufbar (nicht umgangen); die Angaben stammen aus der weitergegebenen Seite.** Die Liga ist ein datierter Spielbeleg, keine Aussage zur aktuellen Tabelle. |
| Feld | Das Benutzungsreglement der Gemeinde ([§31 Abs. 3 lit. a](https://lex.birsfelden.ch/api/de/versions/190/pdf_file#page=8)) nennt Feld A das Naturrasen Hauptspielfeld und Feld B das Kunstrasenfeld. Die Gemeinde verlinkt den Standort 47.5532873, 7.6315950, der in OSM way 546831309 (Rasen, beleuchtet, 68 × 100 m) liegt. Die Spielfeldlinien sind im aktuellen Orthofoto kaum zu erkennen, in den Jahrgängen 2015, 2021 und 2023 aber klar: rund **99,7 × 67,5 m**, deckungsgleich mit dem kartierten Umriss. Der zweite Rasenplatz (way 546831310, 65 × 90 m) und das Kunstrasenfeld (way 123344655) sind nicht Feld A. |
| Anreise | §21 des Reglements verbietet Motorfahrzeuge im Areal, deshalb endet die Route nicht im Gelände, sondern bei 47.5541, 7.63076 auf der öffentlichen **Rebackerstrasse** (OSM way 143768880, `residential`, Zone 30, Parkstreifen beidseits; swissTLM3D: befestigt, ohne Beschränkung), rund 110 m vom Feldmittelpunkt. Die Route ist 3,6 km lang; die letzten rund 110 m bis zum Feldmittelpunkt sind nur eine angenäherte gerade Kartenlinie, keine Strasse und keine Busanfahrt. Der gepflasterte Parkplatz «Sportplatz» (OSM way 143768921) liegt direkt daneben und ist nicht der Endpunkt. |
| Parkierung | Die [Gemeinde](https://www.birsfelden.ch/de/verwaltung/dienstleistungen/179_parkieren) beschreibt öffentliches Parkieren, überwiegend Blaue Zone und tagsüber gebührenpflichtig. Die Seite nennt den Sportplatz Parkplatz nicht ausdrücklich. |
| Stärke | Der Slot in Liga 12 passt zu den übrigen 3. Liga Vereinen (FC Laufen, FC Röschenz, FC Pratteln). Der Gegner FC Amicitia Riehen steht im Katalog in Liga 14; das ist ein offener Punkt der älteren Einträge und wird hier nicht geändert. |

**Grenzen:** Spiel nur über die Koordination, nicht selbst abgerufen. Dass der Sportplatz Parkplatz öffentlich nutzbar ist, ist nicht amtlich belegt; belegt ist nur die öffentliche Strasse. Befahrbarkeit für Reisebusse nicht belegt.

## FC Therwil (Basel, Liga 12, `bs-4-5`)

**Status: Kandidat mit weitergegebenem Primärbeleg (FVNWS Heimspiel); keine Freigabe zum Release.**

Der Verein fehlte in allen Welten (Duplikatprüfung). Der Slot `bs-4-5` bleibt mit seiner ID erhalten, der fiktive «Olympia Gempen Geissen» bleibt als Alias auf dem alten Punkt (Sportanlage Buenacher, Wallbach) erreichbar. Distanz 9,70 km vom Basler Heimpunkt.

| | FC Therwil |
|---|---|
| Beleg Heimspiel | Erste Mannschaft, 3. Liga Gruppe 1, Meisterschaftsspiel **143053** auf Känelboden, Feld 1 ([FVNWS](https://matchcenter.fvnws.ch/default.aspx?lng=1&oid=8&tg=4357320&v=412)). **Das Matchcenter war nicht abrufbar (nicht umgangen); die Angaben stammen aus der weitergegebenen Seite.** Die Liga ist ein datierter Spielbeleg, keine Aussage zur aktuellen Tabelle. |
| Feld | Die Seite des Frauenclubs [FFC Therwil](https://ffctherwil.ch/fussball/sportanlage-clubhaus.html) (gemeinsame Anlage, abgerufen) führt am Känelboden einen **Naturrasen von 100 × 64 m** und ein davon getrenntes **Kunstrasenfeld von 90 × 48 m**; weitere Plätze (Känelmatt I und II, Mühleboden) liegen anderswo. In OSM ist der Naturrasen way 113208555 (Rasen, beleuchtet, Umriss rund 108 × 73 m), das Kunstrasenfeld way 113202580 (95 × 53 m Umriss). Im Orthofoto 2023 messen die Spielfeldlinien des Naturrasens (Eckbögen) rund **99,7 × 63,2 m** und stimmen mit den 100 × 64 m überein; der Umriss enthält den Auslauf. Dass Feld 1 der Naturrasen ist, folgt aus der Vereinsangabe, die Feldnummer selbst steht im nicht abrufbaren Anlagenverzeichnis. |
| Anreise | Der Planungsbericht der Gemeinde ([Revision Zonenplanung, Seite 72 des PDF](https://www.therwil.ch/de/03_62025_Revision_ZPS_PLANUNGSBERICHT_Bereinigt_nach_kantVorpruefung_20250730.pdf#page=72)) nennt den **Känelrain** eine Erschliessungsstrasse; er stellt dort allerdings keinen ausdrücklichen Bezug zur Sportanlage her. Die Route endet bei 47.4942296, 7.5569583 auf dem unbeschränkten Teil des Känelrains (OSM way 24420768, `residential`, asphaltiert; swissTLM3D: 3 m Strasse, befestigt, ohne Beschränkung), rund 15 m vor der Einmündung von Stefanstrasse und Stutzweg. Der benachbarte Känelrain (OSM way 48359750) ist dort mit `motorcar=no` und `motorcycle=no` getaggt und wird nicht benutzt; die Route erreicht den Punkt über Vogesenstrasse, Hochfeldweg und way 24420768 (geprüft: keine beschränkte Strecke). Von dort bis zum Feldmittelpunkt (rund 170 m) verbindet nur eine **angenäherte gerade Kartenlinie**, keine Strasse und keine Busanfahrt; die Quelle im Routencache sagt das ausdrücklich. Der Stutzweg (OSM `track`, asphaltiert) führt zur Anlage. Die Route ist 14,6 km lang. |

**Grenzen:** Spiel nur über die Koordination, nicht selbst abgerufen. Der Kantonsbeleg zum Parkieren an der Sportanlage (Sportamt, Strecke Birs und Birsigtal, Seite 4) war nicht abrufbar (404, nicht umgangen) und wird nicht verwendet. Der Weg vom Känelrain zum Feld (Stutzweg) ist amtlich nur als befestigte Strasse ohne Beschränkung belegt, nicht als öffentlich befahrbar. Befahrbarkeit für Reisebusse nicht belegt.

## FC Bubendorf (Basel, Liga 13, `bs-3-4`)

**Status: nur Kandidat in #47 mit weitergegebenem Primärbeleg (FVNWS Heimspiel); keine Freigabe zum Release, kein Merge. Die normale Strassengeometrie bleibt unverändert, die Sperrung der Düblerstrasse (Nov. 2026) ist eine ungeklärte Unsicherheit für den Endpunkt.**

Der Verein fehlte in allen Welten (Duplikatprüfung auf Namen, Aliasse und Spielorte in allen vier Katalogen). Der Slot `bs-3-4` bleibt mit seiner ID erhalten, der fiktive «Inter Chrischona» bleibt als Alias auf dem alten Punkt (Sportplatz Sappeten, Bubendorf, rund 700 m entfernt) erreichbar. Distanz 14,37 km vom Basler Heimpunkt.

| | FC Bubendorf |
|---|---|
| Beleg Heimspiel | Erste Mannschaft, 2. Liga (FAEW), Meisterschaftsspiel **142809** gegen FC Amicitia Riehen auf Brühl, Feld 1 ([FVNWS](https://matchcenter.fvnws.ch/default.aspx?lng=1&ls=20005&oid=8&sg=57748&t=32002&tg=4357076&v=490), weitergegeben, das Matchcenter war nicht abrufbar). Die [Vereinsseite](https://fcbubendorf.ch/tvo292w7973914900-8jzg76930/content/adm/index.php?nanz_id=14292&th=teams_new.php&tm=6&tmn=1) (abgerufen) führt die 1. Mannschaft als 2. Liga, nicht als interregional. Der Slot Liga 13 passt zu FC Aesch und FC Liestal. |
| Feld | Am Brühl kartiert OSM den Kunstrasen way 203524868 (105 × 69 m Umriss) westlich des Clubhauses und way 247628487 (78 × 39 m Umriss, Tartan) östlich davon. **Nur das westliche Feld ist ein Elferfeld**, die Spielfeldlinien im Orthofoto 2024 messen rund **99,2 × 63,5 m** (Eckbögen); das östliche (rund 82 × 45 m) ist zu klein für ein Meisterschaftsspiel der 2. Liga. Damit ist Feld 1 das westliche Kunstrasenfeld. Die Feldnummer selbst steht im nicht abrufbaren Anlagenverzeichnis. Der [Zustandsbericht Ersatz Kunststoffrasen Sportanlage Brühl](https://www.bubendorf.swiss/de/politik/Archiv-Einwohnergemeindeversammlung/2023/4.-Einwohnergemeindeversammlung-23.11.2023/03-Unterlagen-Ersatz-Kunstrasen-Bruehl.pdf) (Sutter Ingenieur, 29. Juni 2022, Anhang zur Gemeindeversammlung vom 23.11.2023, abgerufen) bezeichnet auf seinem Luftbild zwei Kunstrasenflächen, das **Hauptfeld** (ca. 7500 m², 100 × 64 m, Baujahr 2010, FIFA 2 Star) am Rand der Düblerstrasse und nördlich davon den **Trainingsplatz** (ca. 3000 m²). Das Hauptfeld liegt an der Stelle von way 203524868 (der Trainingsplatz an der von way 203524907, `multi`), die gemessenen 99,2 × 63,5 m passen zu 100 × 64 m. **Das Dokument nennt die Felder «Hauptfeld» und «Trainingsplatz», nicht «Feld 1»; dass das Hauptfeld die FVNWS Bezeichnung Feld 1 trägt, bleibt ein Schluss aus der Grösse und nicht ein Wortlaut.** Dass beide Plätze 2025 neu mit Kunstrasen belegt wurden (Referenzseite von Realsport, nicht abrufbar, Cloudflare 403, nicht umgangen), ändert die Zuordnung nicht; der Belag steht auch in OSM als Kunstrasen (2010 gebaut). |
| Anreise | Die [Anfahrtsseite des Clubs](https://www.fcbubendorf.ch/index.php?kat_id=&th=lageplan.php) nennt die **Düblerstrasse** (Adresse Sportanlage Düblerstrasse, 4416 Bubendorf; der Sportplatz liegt rund 150 m nach dem Kreisel auf der rechten Seite). Die Route endet bei 47.457753, 7.736041 auf der Düblerstrasse (OSM `residential`, swissTLM3D: befestigt, ohne Beschränkung), rund 50 m vom Feldmittelpunkt, vor dem Zaun; davor liegt ein Längsparkstreifen (OSM way 247628478). Die Route ist 20,8 km lang; die letzten rund 50 m bis zum Feldmittelpunkt sind nur eine angenäherte gerade Kartenlinie, keine Strasse und keine Busanfahrt. **Vorübergehende Sperrung (Stand November 2026, nicht Teil der Routengeometrie):** Der [Info Flyer der Gemeinde](https://www.bubendorf.swiss/de/aktuelles/meldungen/PDF/Info-Flyer-Bubendorf-Totalsperrung-Dueblerstrasse.pdf) kündigt wegen Leitungs- und Belagsarbeiten (Ersatz Wasserleitung und Kanalisation Brühlstrasse) eine Totalsperrung der Düblerstrasse für Fahrzeuge von der Brühlstrasse bis zum Morgentalweg an: «Fahrbahn gesperrt von KW 46 bis 48», rund 2 bis 3 Wochen, Ziel Abschluss der Arbeiten bis Ende 2026; ein Wiedereröffnungsdatum ist nicht bestätigt. Zweiräder werden über die Parkplätze geführt, Parkplätze beim Fussballplatz bleiben in geringer Zahl nutzbar, Fussgänger haben immer Zugang. Gegen die rot markierte Fläche der Flyer Skizze (Orthofoto, Mass aus Pixeln, Genauigkeit einige Meter) liegt der Routenendpunkt rund 7 m östlich der Kreuzung Brühlstrasse und damit voraussichtlich noch im markierten Abschnitt, dessen Ostrand rund 16 m östlich der Kreuzung liegt. Die Anfahrt von Osten über die Düblerstrasse ausserhalb der markierten Fläche ist in der Skizze nicht gesperrt. **Die Route bleibt auf der normalen Strassengeometrie; es wird keine Umleitung und kein Endpunkt für die Bauzeit festgelegt, und die aktuelle Befahrbarkeit für Fahrzeuge wird nicht behauptet.** Nach Ende der Arbeiten ist der Endpunkt an der Strasse neu zu prüfen, falls sich Strassenverlauf oder Verkehrsregime ändern. |

**Grenzen:** Spiel nur über die Koordination, nicht selbst abgerufen. Der Parkstreifen ist in OSM als `street_side` kartiert, eine amtliche Aussage zur öffentlichen Parkierung fehlt. Befahrbarkeit für Reisebusse nicht belegt. Die Sperrung der Düblerstrasse (Nov. 2026, Wiedereröffnung unbestätigt) ist zeitlich begrenzt und nicht im Routencache abgebildet.

## FC Breitenbach (Basel, Liga 13, `bs-3-6`)

**Status: Kandidat mit weitergegebenem Primärbeleg (FVNWS Anlageübersicht); keine Freigabe zum Release.**

Der Verein fehlte in allen Welten (Duplikatprüfung auf Namen, Aliasse und Spielorte in allen vier Katalogen). Die «Sportanlage Grien» (OSM way 1135372726) war nur der alte Punkt des Slots `bs-4-2` (heute FC Röschenz) und ist kein Spielort eines echten Clubs. Der Slot `bs-3-6` (Liga 13, bisher «Sporting Belchen» am Sportplatz Dittingen, rund 12 km entfernt) bleibt mit seiner ID erhalten, der fiktive Name bleibt als Alias auf dem alten Punkt erreichbar. Gewählt nach dem Distanzprofil: der Slot der Liga 13 mit dem nächsten Abstand (16,55 km) zum neuen Punkt (18,43 km vom Basler Heimpunkt).

| | FC Breitenbach |
|---|---|
| Beleg Heimspiel | Erste Mannschaft, 2. Liga (FAEW), Heimspiel **142876** gegen SC Binningen auf Sportanlage Grien, Feld 1 ([FVNWS](https://matchcenter.fvnws.ch/Default.aspx?ln=&lng=1&oid=8&tg=4357143&v=495), weitergegeben, das Matchcenter war nicht abrufbar und wurde nicht umgangen). Die FVNWS [Anlageübersicht](https://matchcenter.fvnws.ch/default.aspx?a=sa&lng=1&oid=8&sa=610237&v=523) (aus dem öffentlichen Suchindex weitergegeben, nicht selbst abgerufen) führt **Feld 1 als Hauptplatz, Naturrasen, 100 × 64 m, 400 Sitzplätze und 3000 Stehplätze**; Feld 2 und 3 sind Nebenplätze (Naturrasen, 95 × 61 m). Die Liga ist ein datierter Spielbeleg. |
| Feld | Feld 1 ist das **Stadionfeld mit Leichtathletikbahn und Tribünen im Osten**, OSM way **207392990** (Naturrasen, Umriss rund 100,5 × 63,6 m). Im Orthofoto (swissimage, z20) fallen die vier Eckpunkte des Polygons auf die Spiellinien (Abweichung höchstens rund 1 m), die Eckbögen und der Mittelkreis (rund 18 m Durchmesser) passen; damit stimmen Polygon und die 100 × 64 m der Anlageübersicht überein. Die beiden Rasenplätze im Westen sind Feld 2 und 3 (95 × 61 m; way 207392988 ist der nördliche davon, der mittlere hat kein OSM Polygon). Die [Vereinsmitteilung](https://www.fcbreitenbach.ch/post/wichtige-informationen-fuer-das-testspiel-fc-basel-vs-fc-breitenbach) zum Testspiel vom 7. November 2023 spricht vom «Stadion Grien» mit Stehrampen und Zuschauereingang am Langackerweg. Die Gemeinde führt die [Anlage](https://www.breitenbach.ch/sportfreizeit) mit «Fussballfeld, 2 Rasenfelder, Allwetterplatz» ohne Nummern. |
| Anreise | Die [Vereinsseite](https://www.fcbreitenbach.ch/basler-cup) nennt Sportplatz Grien, **Grienackerweg 20**, 4226 Breitenbach, und die Beschilderung zur Sportanlage ab dem Kreisel. Die Route (25,9 km) folgt der Laufenstrasse (Kantonsstrasse 267) und endet bei **47.409297, 7.538744 auf dem Grienackerweg** (OSM `residential`, asphaltiert; swissTLM3D: befestigt, ohne Verkehrsbeschränkung), rund 14 m vor dem Parkplatz Grien (OSM way 207392739, dort beginnt die Einbahn Parkierungsschleife) und rund 150 m vom Mittelpunkt von Feld 1. Der Endpunkt liegt damit **vor** dem Parkplatz und vor jeder Anlagenfläche. Der Endpunkt ist ausschliesslich ein **Kartenübergang** von der Strassengeometrie zur Verbindungslinie, **kein Halte oder Parkpunkt**: Der [Verhaltenskodex des Vereins](https://www.fcbreitenbach.ch/_files/ugd/da5f4a_07b085fcbd1346b1bc98b54cb823bf2f.pdf#page=9) (Leitfaden, Kapitel 7.3 «Verhaltenskodex Spielgelände», Seite 9, abgerufen) verbietet das Parkieren im Zufahrtsbereich zur Sportanlage, die Zufahrt muss für Rettungsfahrzeuge frei sein; ausserhalb des Parkplatzes, auf dem Rasen und beim Kinderspielplatz darf ebenfalls nicht geparkt werden. Der Langackerweg (Zuschauereingang) ist in OSM für Motorfahrzeuge gesperrt (`motorcar=no`) und wird nicht als Endpunkt verwendet. Die letzten rund 150 m bis zum Feldmittelpunkt sind nur eine angenäherte gerade Kartenlinie, keine Strasse und keine Busanfahrt (so auch im Routencache vermerkt). |

**Grenzen:** Spiel und Anlageübersicht nur über die Koordination, nicht selbst abgerufen (FVNWS 403, nicht umgangen). Die Vereinsmitteilung 2023 sagt, es seien nur sehr wenige Parkplätze vorhanden und die Anreise solle mit dem ÖV erfolgen. Das Parkverbot im Zufahrtsbereich ist belegt (siehe Anreise), es ist eine Halte und Parkregel und **kein Fahrverbot**; eine Befahrbarkeitsbeschränkung des Grienackerwegs ist damit nicht belegt (swissTLM3D: ohne Verkehrsbeschränkung). Ein Schild an der Strasse oder ein amtlicher Plan, der das öffentliche Ende des Grienackerwegs festlegt, liegt nicht vor; der Endpunkt folgt dem OSM Verlauf der Strasse vor dem Parkplatz. Befahrbarkeit für Reisebusse nicht belegt.

## FC Gelterkinden (Basel, Liga 12, `bs-4-6`)

**Status: Kandidat mit weitergegebenem Primärbeleg (FVNWS Heimspiel) und Gemeindeunterlagen; keine Freigabe zum Release.**

Der Verein fehlte in allen Welten (Duplikatprüfung auf Namen, Aliasse und Spielorte in allen vier Katalogen). Der Slot `bs-4-6` (Liga 12, bisher «FC Hülften» am «Sportplatz MZH», 20,29 km) bleibt mit seiner ID erhalten, der fiktive Name bleibt als Alias auf dem alten Punkt erreichbar. Der Slot der Liga 13 (`bs-3-5` Möhlin) kam nicht infrage: dort hebt ein Platz bei 21,8 km den Mittelwert der Liga 13 über die Grenze von 15 km des Tests `travel stays comparable to Bern`.

| | FC Gelterkinden |
|---|---|
| Beleg Heimspiel | Erste Mannschaft, 2. Liga (FAEW), Heimspiel **142810** gegen FC Reinach am 5. September 2026 auf **Wolfstiege, Feld 1** ([FVNWS](https://matchcenter.fvnws.ch/default.aspx?lng=1&ls=23440&oid=8&sg=65632&t=32060&tg=4357077&v=495), Gruppenbestätigung [hier](https://matchcenter.fvnws.ch/default.aspx?a=msp&ln=13013&lng=1&ls=25779&oid=8&s=2027&sg=70209); aus dem öffentlichen Suchindex weitergegeben, das Matchcenter war nicht abrufbar und wurde nicht umgangen). Die FVNWS [Anlageübersicht](https://matchcenter.fvnws.ch/Default.aspx?a=sa&lng=1&oid=8&sa=612843&v=1759727) führt den **Hauptplatz**. |
| Feld | OSM way **54106153** (Kunstrasen im Orthofoto, Umriss rund 104,2 × 67,3 m), Mittelpunkt 47.45706, 7.87076. Die Spiellinien messen im Orthofoto (swissimage, z20) rund 99,2 × 63,2 m bei weniger als 1 m Mittelpunktsabweichung. Die 106 × 70 m der Gemeindeversammlung vom 24. Juni 2020 (Seite 19, Dimensionen wie vom Auftraggeber angegeben, das Dokument unter der genannten Adresse lieferte 404) sind das Anlagemass mit Auslauf, nicht die Linien. Das kleine Feld (way 1264127967, `access=private`, rund 48,7 × 40,5 m, im Dokument 43 × 34 m) ist nicht Feld 1. |
| Anreise | Die [Gemeindeseite](https://www.gelterkinden.ch/de/kultur-und-freizeit/hallen-freibad/anreise/) nennt Lachmattstrasse 22 und gebührenpflichtige Gemeindeparkplätze gegenüber, das Dokument verweist Besucher auf das Parkangebot des Hallen-Freibads. Die Route (29,3 km) endet bei **47.45897, 7.864947 auf der Lachmattstrasse** an der Einmündung Bleichiring (swissTLM3D: befestigt, ohne Verkehrsbeschränkung), **vor** den Parkplatzgassen des Bades, rund 485 m vom Mittelpunkt des Felds. Der Endpunkt ist ausschliesslich ein **Kartenübergang** von der Strassengeometrie, kein Halte oder Parkplatz und keine Busanweisung; der letzte Abschnitt ist eine ungefähre gerade Verbindung ohne Strasse. Der Zugang zum Feld liegt laut Strassennetzplan über eine neue Einmündung und die Brücke im Badareal und ist nicht als öffentlich befahrbar belegt. |

**Grenzen:** Spiel und Anlageübersicht nur über die Koordination, nicht selbst abgerufen (FVNWS 403, nicht umgangen). Die Seite 19 der Gemeindeunterlage wurde nicht selbst gelesen (Adresse 404), die Masse sind wie angegeben zitiert. Reale Parkmöglichkeiten für Reisebusse sind nicht belegt und werden nicht angenommen. Der Wolfstiege Platz ist zugleich Spielort der fiktiven Slots `bs-5-3` (Liga 11) und, vorher, `bs-6-5`; damit er höchstens zwei Vereine trägt (Test), zog der fiktive «SC Eggflue» (`bs-6-5`, Liga 10) auf den frei gewordenen «Sportplatz MZH» im selben Dorf (20,29 km); sein Slot und sein Name bleiben unverändert. Echte iPhone, iPad und Safari Abnahme bleibt offen.

### Geprüft und nicht übernommen (Stand 3. Dezember 2026)

* **FC Möhlin-Riburg/ACLI (Basel, Liga 13, `bs-3-5`), nur Belege, nicht übernommen (Stand 3. Dezember 2026):** Heimspiel 142816 (2. Liga FAEW) auf Sportzentrum Steinli, A 01, wie angegeben aus dem öffentlichen Suchindex (Matchcenter nicht abgerufen, nicht umgangen). Die [Vereinsseite](https://www.fcmoehlin-riburg.ch/verein/sportanlage_steinli) nennt zwei Hauptfelder und zahlreiche Trainingsplätze, Parkmöglichkeiten in ausreichender Zahl. In OSM liegen zwei gleich grosse Rasenfelder nebeneinander: way 127885993 (Mittelpunkt 47.57062, 7.84447, Umriss rund 105,0 × 68,6 m) und way 127885995 (47.57028, 7.84362, rund 103,5 × 68,4 m). Nach einer Referenzseite von Realsport (nur über die Suchzusammenfassung, Seite 403) hat die Gemeinde nach dem Platz A1 auch den Platz A2 als Naturrasen (7420 m²) saniert (Herbst 2025); damit sind beide Felder Naturrasen und nur über die Bezeichnung A1 und A2 unterscheidbar. **Warum nicht übernommen:** Keine öffentliche Quelle ordnet A 01 räumlich einem der beiden Felder zu (Gemeindebotschaften 2007 bis 2013, Vereinsseite und Dokumentenliste nennen keine Lage). Im Orthofoto (swissimage) ist nur das östliche Feld mit Linien markiert, das westliche ist unmarkiert (vermutlich frisch angesät); eine Linienmarkierung zu einem Aufnahmezeitpunkt beweist die Nummer nicht. Die beiden Mittelpunkte liegen rund 70 m auseinander, ein geratenes Feld wäre eine unbelegte Zuordnung. Der heutige Slot behält den fiktiven Platz (Schul- und Sportanlage Steinli/Storeboden, way 110444114, Schule, kein Fussballfeld). **Zugang:** Die Gemeinde meldet am 24. April 2026 eine Sperrung der Steinligasse für den Durchgangsverkehr (Zugang zu Grundstücken gewährleistet, Zugang von der Riburgerstrasse nicht möglich, Umleitungsplan); die Anlage liegt am Sportplatzweg (OSM `unclassified`), ein Strassenende ist nicht belegt und es wird keine Befahrbarkeit behauptet. Nachtrag (4. Dezember 2026, vom Auftraggeber weitergegeben): Die Verbandsanlage bestätigt A 01 und A 02 als je 100 × 64 m, ohne die Lage anzugeben; damit bleibt der Ausschluss bestehen. Nächster Schritt: eine Anlagen oder Belegungsübersicht, die A 01 auf einem der zwei Felder verortet.
* **FC Wallbach-Zeiningen (Basel, 2. Liga FAEW), nur Belege, nicht übernommen (Stand 4. Dezember 2026):** Belegt (weitergegeben, Matchcenter nicht abgerufen und nicht umgangen): Cupspiel 515151 der ersten Mannschaft gegen FC Aesch auf Buhnacker, Feld 1, und die 2. Liga FAEW 2026/27 der ersten Mannschaft (nicht die 4. Liga am Unter Reben). Die Reglementsangabe (Art. 7: FC Wallbach primärer Nutzer von Buhnacker für Ligaspiele) liess sich nicht selbst prüfen, die Adresse `wallbach.ch/_doc/1737187` lieferte 404. Nicht doppelt: In keinem Katalog gibt es den Verein oder einen Alias; am Platz spielt nur der fiktive Slot `bs-8-5` (Liga 8, Ground «Sportanlage Buenacher», OSM relation 4472843, 20,1 km). **Feld:** Das Vereinshaus «FC Wallbach 1949» (Buenacherweg 1, way 1421675782) liegt an einem einzigen markierten Vollfeld, OSM way 1467354488 (Flutlicht, Umriss rund 100,2 × 63,9 m, Mitte 47.56345, 7.89623). Im Orthofoto (swissimage, z20) fallen die vier Eckpunkte auf die Spiellinien samt Eckbögen (Linien rund 99,8 × 63,9 m); weitere Spielfelder sind dort nicht markiert, daher ist es Feld 1 durch Ausschluss. Eine amtliche Abmessung (FVNWS Anlageübersicht) liegt nicht vor, und die Schreibweise «Buhnacker» (Verband) gegenüber «Buenacher» (OSM, Strassenname Buenacherweg) wurde nicht amtlich gleichgesetzt. **Warum nicht übernommen:** (1) Slot und Distanz: Der Platz liegt 20,1 km vom Basler Heimpunkt. Die Liga 13 (`bs-3-3`, `bs-3-5`, die einzigen freien 2. Liga Slots) hat einen Mittelwert von 14,45 km, die Grenze im Test `travel stays comparable to Bern` ist 15 km; mit Wallbach würde er 15,1 km (geprüft im Test, Datei danach zurückgesetzt). In Liga 12 ist kein fiktiver Slot frei, die Grenze wird nicht angehoben. (2) Strassenende: Es wurde kein gesetzlich öffentlicher Strassenübergang vor dem Vereinsgelände belegt (Buenacherweg ist in OSM `service`; ein Parkplatz liegt direkt am Vereinshaus). Das Finstergässli 9 ist eine Garderobe am Sandgrube und kein Spielfeld oder Busziel; der zweite Fussballplatz in OSM (way 189030488, Sandgrube, 101,7 × 82,9 m Umriss) ist nicht Feld 1. Nächster Schritt: ein Slot der Liga 12 oder 13 mit passender Distanz oder ein beschlossener Verzicht auf die Grenze, sowie ein belegtes öffentliches Strassenende.
* **AS Timau Basel (2. Liga FAEW), Feld belegt, Polygon nicht belegt, nicht übernommen (Stand 4. Dezember 2026):** Gemeldet (weitergegeben): Heimspiel 142826 gegen SV Muttenz und FFV Basel 114118, beide auf Rankhof, Feld 1 (Verbandsseiten zum Teil 403 oder 502, nicht umgangen). Die öffentlich indizierte [FVNWS Anlageübersicht 522533](https://matchcenter.fvnws.ch/Default.aspx?a=sa&lng=1&oid=8&sa=522533&v=1956) (wie angegeben, nicht selbst abgerufen) führt Feld 1 als 2025 gebautes, zertifiziertes Kunstrasen Hauptfeld (FIFA Quality) 100 × 64 m mit 1500 Sitz und 1500 Stehplätzen, Feld 3 als Naturrasen 104 × 64 m und Feld 4 als Kunstrasen 91 × 55 m ohne Zertifikat. Zusammen mit dem [Bauprojekt bs.ch](https://www.bs.ch/schwerpunkte/bauprojekte/seiten/hochbauprojekte/sportzentrum-rankhof-neubau) (einziges Stadion mit Tribünen im Sportzentrum, Grenzacherstrasse 351) ist Feld 1 das **Stadionfeld**, in OSM way 26807500 (Umriss 99,0 × 63,5 m, Mitte 47.56124, 7.62011). Nicht doppelt (kein Name, Alias oder Spielort «Rankhof» im Katalog); Distanz rund 2,5 km, ein Liga 13 Slot (`bs-3-5` Möhlin) wäre möglich, die Grenze von 15 km würde nicht berührt. **Warum nicht übernommen:** Das Kriterium «Polygon gegen die gemalten Linien und die Abmessung» ist nicht erfüllbar: das einzige verfügbare swissimage (Stand 2024, Aufnahme vor dem Umbau) zeigt noch den alten Naturrasen, auch im kontrastverstärkten Bild sind keine Spielfeldlinien erkennbar, und das Polygon liegt rund 3 bis 5 m innerhalb der Rasenfläche zwischen den Tribünenwänden. Die 99,0 × 63,5 m des Umrisses passen zu den amtlichen 100 × 64 m, sind aber eine von Hand gezeichnete Näherung, kein Linienabgleich; die Eckpunkte des Polygons wurden nicht gegen Eckbögen geprüft. Das neue Kunstrasenfeld von 2025 kann abweichend markiert sein. Die frühere Sperrung (November 2025, Wasserstau) ist kein Beleg für heute, die beiden Spiele 2026 sprechen für einen Betrieb. Das Strassenende an der Grenzacherstrasse wurde wegen des offenen Polygons nicht festgelegt und kein Route erzeugt. **Nächster Schritt:** ein Orthofoto oder Plan nach dem Umbau 2025 (swissimage 2025 oder 2026, Plan des Sportamts), dann Polygon aus den Linien, Strassenende an der Grenzacherstrasse (kein Halte oder Parkhinweis) und Eintrag in `bs-3-5`. **Nachtrag (4. Dezember 2026, Situationsplan, Grossratsvorlage und Schrägluftbild 2026):** Der [Situationsplan Rankhof](https://media.bs.ch/original_file/64c6fb7f7f7df61a035dd3c0cc6e54d0556cd986/situationsplan-rankhof.pdf) (selbst gelesen, Stand 10.03.2012) beschriftet «Feld 1 Stadion 100 × 64 m», «Feld 3 100 × 64 m», Feld 2 sowie 9 bis 11 je 90 × 58 m, «Winternaturrasenfeld 95 × 55 m» und «Landhockey (KR) 91 × 55 m». Der [Ratschlag vom 14. Juni 2024](https://grosserrat.bs.ch/media/files/tagesordnungen/sammelmappe_to_2024-12-11.pdf) (Ziffer 3.2, selbst gelesen) verlegt den Kunstrasen von Feld 3 in das Stadion («einziger neuer Standort», Normgrösse 100 × 64 m, das Spielfeld kann dort «auf allen Seiten um jeweils drei Meter vergrössert werden», damit auch 1. Liga und American Football): Feld 1 ist damit gesichert das Stadionfeld und heute Kunstrasen. Der Plan ist von 2012 und beweist die Linien nach dem Umbau nicht. Im öffentlichen [MapBS 3D](https://3d.geo.bs.ch/v/public/?&state=oblique) (Schrägluftbilder Frühling 2026, im Headless Browser geladen, Adresse Grenzacherstrasse 351) ist das Stadionfeld mit gemalten weissen und gelben Linien zu sehen, aber **nicht prüfbar** sind: (1) die Lage der vier Polygonecken gegen die Linien, weil die Ansicht eine Perspektive ohne Koordinatenanzeige ist und das Orthofoto 2026 laut Kanton erst gegen Ende Jahr folgt; (2) die genaue gemalte Abmessung (mehrere Linienscharen übereinander, gelb und weiss); (3) das öffentliche Strassenende an der Grenzacherstrasse im Bild. Aus dem Orthofoto 2024 (vor dem Umbau) ergibt sich eine Rasenfläche von rund 108 m Länge und mindestens 67 m Breite (die Nordseite wird vom Tribünendach verdeckt), um das OSM Polygon (99,0 × 63,5 m) mittig, was zu 100 × 64 m plus rund 3 m Zuschlag passt, aber kein Linienabgleich ist. Eine Aufnahme mit einer Näherung von rund 2 m wäre eine Entscheidung des Auftraggebers.
* **Weitere Basel Kandidaten (Stand 4. Dezember 2026):** Die veröffentlichte Wettbewerbsliste der Gruppe (dev-matchcenter) war nicht erreichbar, weitere Vereine liessen sich daher nicht belegt ableiten; nichts übernommen. Zu FC Magden fand sich kein Platz oder Ligabeleg.
* **FC Münchenstein (Sportplatz Au, Feld 1, Stand 3. Dezember 2026):** Die Vereinsseite (fcmuenchenstein.ch/verein/sportanlage) nennt für den Sportplatz Au den Hauptplatz mit Kunstrasen (FIFA Quality, 100 × 64 m, gebaut 2023, berechtigt für die 2. Liga interregional); das Cup Spiel 513495 (4. Liga) auf Au, Feld 1, ist als Heimspielbeleg weitergegeben. Das Orthofoto (2024) zeigt den dunkelgrünen Kunstrasen im Westen und zwei Rasenplätze daneben. **Nicht übernommen, weil es in OSM kein Polygon für den Kunstrasen gibt:** way 62166398 (Rasen, 62 × 101 m) liegt zur Hälfte auf dem Kunstrasen und zur Hälfte auf dem mittleren Rasenplatz und trifft keines der beiden Felder; way 610052376 (`sand`, 36 × 85 m) passt nicht. Die Katalogquelle ist immer ein OSM Objekt mit Polygon, ein selbst gezeichnetes Polygon wäre eine Schätzung. Der Slot «Sportplatz Au» (way 29312043) wird weiter von einem fiktiven Club genutzt.
* **FC Affoltern a/A (Im Moos, Platz 2):** Die Anlage Moos hat in OSM sechs Fussballfelder (Rasen und ein Kunstrasen 64 × 100 m); wie «Platz 2» des FVRZ zugeordnet ist, geht aus keiner erreichbaren Quelle hervor (FVRZ blockiert, die Vereinsseite lädt ihre Inhalte per JavaScript). Mehrfeldanlage, nicht übernommen.
* **FC Ettingen (Toggesematt, Landskronweg 32, Stand 3. Dezember 2026):** Belegt (weitergegeben): Heimspiel **143022** der ersten Mannschaft gegen FC Therwil, 3. Liga Gruppe 1, auf Toggesematten, Feld 1; das öffentlich indizierte FVNWS Anlagenverzeichnis nennt Feld 1 Hauptplatz, Naturrasen, 100 × 64 m, 500 Stehplätze, Feld 2 Nebenplatz mit gleichen Massen und 100 Stehplätzen (die abgerufene Seite sa=1647167 selbst blieb 403, nicht umgangen). Die [Projektbroschüre der Gemeinde](https://www.ettingen.ch/_Resources/Persistent/55809e5ef8dfe827773d6bd686a535c1d7a016a5/NEUE%20SPORTANLAGEN%20TOGGESSENMATTEN%20ETTINGEN.pdf) (abgerufen, Plan von 2021) nennt zwei Naturrasen Fussballfelder mit Sitzstufenanlage, Zu- und Wegfahrt für motorisierte Fahrzeuge **ausschliesslich über den Brühlmattweg** und 55 Parkplätze entlang dem Landskronweg; der Plan zeigt zwei Felder von je 106 × 70 m nebeneinander (Gesamtbreite 142,2 m) mit der Sitzstufenanlage an der Ostseite des östlichen Feldes. Das Orthofoto 2024 zeigt die fertige Rasenfläche (rund 144 × 104 m) **ohne sichtbare Spielfeldlinien und ohne erkennbare Grenze zwischen den beiden Feldern**; 2023 war noch Baustelle. In OSM ist nur das zusammengefasste way 1312673029 (`soccer;fitness`, 8 Eckpunkte) kartiert, das beide Felder umfasst und nicht als einzelnes Feld verwendet wird. **Nicht übernommen, weil fehlen:** (1) ein einzeln überprüfbares Polygon für das Hauptfeld (kein eigenes OSM Objekt, keine Linien im Orthofoto, die Aufteilung der 144 m Breite stammt nur aus dem Entwurfsplan), (2) die Bestätigung im Ist Zustand, dass das Ostfeld Feld 1 ist (nur aus der Lage der Sitzstufen im Plan gefolgert), (3) ein geprüfter Strassenendpunkt am Brühlmattweg. Mit einem eigenen OSM Objekt für das Hauptfeld wäre FC Ettingen ein Kandidat für Liga 12.
* **FC Zwingen (Eichhölzli, Feld 1, Stand 3. Dezember 2026):** Die erste Mannschaft (2. Liga FAEW) spielt laut weitergegebener FVNWS Seite Heimspiel **142815** gegen FC Aesch auf Eichhölzli, Feld 1; die 5. Liga Mannschaft nutzt dasselbe Feld (143858) und zählt nicht für die Liga Einstufung. Das Orthofoto (2023) zeigt am Eichhölzli zwei Spielfelder: ein Hauptfeld mit Mittelkreis, Spielerbänken und Vereinshaus (Linien rund 100 × 58 m, deckungsgleich mit OSM way 687342149, 101 × 60 m) und ein kleineres Nebenfeld (rund 66 × 45 m) auf der anderen Seite des Weges, das nach Angabe des Vereins als Trainingsfeld dient und in OSM fehlt. Das Hauptfeld ist damit sehr wahrscheinlich Feld 1. **Nicht übernommen, weil zwei Tatsachen fehlen:** (1) Das Anlagenverzeichnis (sa=609129) war nicht abrufbar (403, nicht umgangen) und nicht als Text weitergegeben, Feldnummern und Masse sind also nicht amtlich gelesen; die Vereinsseite lädt ihren Inhalt per JavaScript (fairgate) und die Gemeinde Zwingen nennt keine Sportanlage. (2) Der Zufahrtsweg zum Feld ist in OSM ein `track` namens Eichhölzlistrasse, in swissTLM3D eine 3 m Strasse, befestigt, ohne Beschränkung, aber mit unbekanntem Eigentümer; die öffentliche Befahrbarkeit ist nicht belegt. Die nächste belegt öffentliche Stelle (Ende der Wohnstrasse mit gebührenpflichtigem Parkplatz, OSM way 988651929) liegt rund 330 m vom Feld. **Zweite Prüfung (3. Dezember 2026, ohne neuen Beleg):** Die FVNWS Anlageübersicht sa=609129 ist weiter nicht lesbar (403 auf matchcenter und club.football.ch, die Entwicklungsseite lieferte 502; nicht umgangen), und die öffentliche Suche liefert weder die Seite noch einen Auszug davon. Eine Websuche nach Anfahrt, Parkplatz oder Reglement des Sportplatzes ergab nichts zum Eichhölzli. Das Zonenreglement Siedlung der Gemeinde (Stand 8.11.2016, oereblex.bl.ch) kennt nur die allgemeine «Zone für öffentliche Werke und Anlagen» (§ 39) und nennt weder Eichhölzli noch eine Sportanlage. swisstopo: Das amtliche Strassenverzeichnis führt die Eichhölzlistrasse mit Hausnummern 1 bis 19 im Norden (bis rund 47.4318); die Strecke von dort bis zum Feld (rund 160 m, Mittelpunkt 47.43003, 7.52883) hat keine Hausnummer. swissTLM3D führt die Eichhölzlistrasse als 3 m Strasse, befestigt, ohne Verkehrsbeschränkung, aber mit Eigentümer «unbekannt» (Code 999997, auch bei den benachbarten Wohnstrassen). Das belegt weder die Öffentlichkeit des letzten Stücks noch die Feldnummer; in OSM wird das letzte Stück vom `residential` Ende (47.43082, 7.52868) an als `track` geführt. Es liegt damit weiter **kein positiver Beleg für den öffentlichen Zugang und keine amtlich gelesene Feldnummer** vor; FC Zwingen bleibt nicht übernommen. **Dritte Prüfung (3. Dezember 2026, Feld 1 gelöst, Zugang offen):** Die FVNWS [Anlageübersicht](https://matchcenter.fvnws.ch/Default.aspx?a=sa&lng=1&oid=8&sa=609129&v=522) (aus dem öffentlichen Suchindex weitergegeben, nicht selbst abgerufen, der direkte Zugang bleibt gesperrt und wurde nicht umgangen) führt **genau ein homologiertes Feld, Feld 1: Hauptplatz, Naturrasen, 100 × 59 m, zugelassen für die 2. Liga**. Die [Sponsoringbroschüre des Vereins](https://fczwingen.ch/uploads/992/content/7bb742c2f4ef2194624825e7e6bc3cb1a4e55b37545de5e4cc20b3fc3a87b5e7.pdf#page=2) (abgerufen) nennt den Hauptplatz (Einweihung 1958), das 2017 neu erstellte Garderobengebäude mit Clubrestaurant und hält fest, die ganze Infrastruktur Eichhölzli sei im **Eigentum des FC Zwingen**; sie nennt keine Feldmasse und keine Zufahrt. **Geometrie bewiesen:** OSM way 687342149 (Umriss 100,4 × 59,8 m, Mittelpunkt 47.43003, 7.52883); im Orthofoto (swissimage, z20) liegen alle vier Ecken auf den Spiellinien (Abweichung höchstens rund 1,5 m), die Eckbögen und der Mittelkreis passen. Die Zuordnung Feld 1 = Hauptplatz ist damit amtlich belegt; das kleinere Nebenfeld nordöstlich des Weges (rund 66 × 45 m, in OSM nicht kartiert) ist nicht homologiert und nicht Feld 1. **Zugang weiter unbelegt:** Das amtliche Strassenverzeichnis (swisstopo) führt die Eichhölzlistrasse mit den Hausnummern 1 bis 21 im Norden (bis rund 47.4316, 7.5280) und mit den Nummern 20, 20a und 22 am Garderobengebäude (rund 47.4298, 7.5297); das ist ein Adressbeleg, kein Eigentums oder Widmungsbeleg. swissTLM3D führt die Strasse als 3 m Strasse, befestigt, ohne Verkehrsbeschränkung, aber mit Eigentümer «unbekannt» (Code 999997, bei der Kantonsstrasse Zwingenstrasse steht dagegen ein bestimmter Code); der Broschürentext spricht für Vereinseigentum der Anlage. Die Seite [Mietanfrage](https://fczwingen.ch/mietanfrage) ist eine Formularseite für das Clubhaus ohne Zufahrts oder Parkregeln, `/anfahrt` und `/kontakt` liefern 404; ein Strassen oder Erschliessungsplan der Gemeinde liegt nicht vor. Damit ist auch der nördliche Abschnitt mit den Hausnummern nicht als öffentlich befahrbar belegt, und das letzte Stück (rund 160 m vom OSM `residential` Ende 47.43082, 7.52868 an `track`) liegt auf Anlagen oder Vereinsland. **Bleibendes Hindernis: ein Beleg, dass ein öffentlicher Strassenpunkt bis zur Anlage reicht (Gemeindestrassenplan, Widmung oder Zufahrtsregel des Vereins); ein Kartenübergang an der letzten adressierten Stelle der Eichhölzlistrasse wäre ohne diesen Beleg eine Annahme.** Mit einer Quelle dafür wäre FC Zwingen ein Kandidat für Liga 13 (2. Liga).
* **FC Oberdorf BL (z'Hof, Feld 1, Kunstrasen, Stand 4. Dezember 2026), nicht übernommen:** Gemeldet (weitergegeben, Matchcenter 403 und nicht umgangen): erste Mannschaft, Heimspiel **142975** auf z'Hof, Feld 1. Der Verein ist in keinem der vier Kataloge (Name, Alias, Spielort) vorhanden. Die Unterlagen der Gemeinde (Mitteilungsblatt zur Gemeindeversammlung vom 16. März 2026 Seite 12, Präsentation und Beschlussprotokoll) lieferten von hier alle HTTP 404 und wurden nicht umgangen. Nur aus dem Suchindex weitergegeben und nicht selbst gelesen: Der Kunstrasen z'Hof stammt von 2007, misst 106 × 70 m (Anlagemass), die Gemeindeversammlung bewilligte am 16. März 2026 mit 249 zu 48 Stimmen den Ersatz des Kunstrasens samt Arealanpassung (Gemeindeanteil 290 000 Franken, vorher 530 000 Franken abgelehnt). Damit ist nach dem Umbau weder die Lage, noch die Grösse, die Linien oder der Zugang des Feldes belegt, und das Orthofoto 2024 zeigt den Zustand vor dem Umbau; ein Polygon und ein Strassenendpunkt lassen sich nicht beweisen. Fehlende Beleglinie: der gelesene Plan oder Bericht der Arealanpassung und ein Orthofoto nach der Fertigstellung (Zeitpunkt der Fertigstellung nicht belegt). Nicht übernommen.
* **FC Oberwil (Eisweiher, Feld 1, Stand 4. Dezember 2026), Verein und Strassenpunkt belegt, Feldpolygon nicht belegt, nicht übernommen:** Der Verein fehlt in allen vier Katalogen (Name, Alias, Spielort), kein Duplikat. Belegt (wie angegeben, FVNWS nicht selbst abgerufen): erste Mannschaft, Heimspiel **142969** gegen FC Concordia Basel auf Eisweiher, Feld 1; Anlagenverzeichnis 583080: Feld 1 Hauptplatz Naturrasen **91 × 59,5 m**, Feld 8 84 × 57 m und Feld 2 64,5 × 44 m sind eigene Felder; laut Gemeinde ist das grosse Feld nur auf Reservation nutzbar. **Kein Feld 1 Polygon:** OSM kennt am Eisweiher nur den Umriss way 192095835 («Sportplatz Eisweiher», Rasen, beleuchtet), vier Eckpunkte, kleinstes Rechteck **116,3 × 95,1 m**; das ist die gesamte Rasenfläche und passt nicht zu 91 × 59,5 m (Abweichung rund 25 m und 36 m). Das swisstopo Orthofoto (aktuelle Ebene) zeigt eine einzige zusammenhängende Rasenfläche ohne erkennbare Spielfeldlinien, nur schwache Mähstreifen, und keine Ecken eines Feldes 1, die sich zu einem Polygon messen liessen; die Lage der Felder 2 und 8 auf oder neben dieser Fläche ist ebenfalls nicht erkennbar. Ein Polygon aus dem Umriss wäre falsch, eines aus geratenen Ecken eine Annahme. **Strassenpunkt vorbereitet, nicht verwendet:** Sägestrasse (OSM `residential`, asphaltiert) bei 47.51094, 7.55765, rund 120 m westlich des Feldmittelpunkts; swissTLM3D: Belag hart, Beschränkung «Keine». Der Strassenzug endet weiter nordwestlich an einem kartierten Poller (Node 2133159161, bei 47.51155, 7.55664), der Punkt läge davor und trüge keine Parkplatz oder Zufahrtsaussage; die Kartenlinie zum Feld wäre rund 120 m lang. Fehlende Beleglinie: ein Orthofoto mit sichtbaren Linien oder ein Plan der Anlage (Feld 1 mit Ecken), danach Slot nach Distanz (Oberwil liegt rund 4 km vom Heimpunkt, Liga 14 oder 13 nach Distanzprofil, nur ein freier fiktiver Slot mit passender Distanz, nicht gewählt). Nicht übernommen.
* **FC Grand-Saconnex (Blanché, Hauptplatz A, Kunstrasen):** Zwei gleich grosse Elfer Felder (OSM way 111557200 und 111557210, letzteres als `grass` getaggt). Der AGFC Stadionkatalog nennt genau einen Elfer Kunstrasen («T11.B»), das Orthofoto legt das östliche Feld nahe (gleichmässig, kein Mähmuster), steht aber im Widerspruch zum OSM Tag. Ohne amtlichen Belagsnachweis nicht übernommen.

## FC Lausen 72 (Basel, Liga 13, `bs-3-3`)

Der Verein fehlte in allen Welten (Duplikatprüfung auf Namen, Aliasse und Spielorte in allen vier Katalogen). Der Slot `bs-3-3` (Liga 13, bisher «SV Wiese Wellen» in Magden, 14,40 km) behält seine ID, der fiktive Name bleibt als Alias auf dem alten Punkt erreichbar. Der Platz liegt bei 14,28 km Luftlinie; die Liga ergibt sich aus der Entfernung (siehe «Regel für die Ligazuordnung»), das Distanzlimit der Liga 13 und die Vergleichsgrenze zu Bern bleiben unberührt. Eine frühere Fassung dieses Abschnitts (Head 383b04e) setzte den Verein auf `bs-5-1` (Liga 11) mit der Begründung, die Liga 12 trage die 2. Liga; das war falsch (Belege unten) und ist korrigiert. `bs-5-1` ist wieder der unveränderte fiktive «SC Kleinbasler Kämpfer» in Diegten.

### Regel für die Ligazuordnung (aus Repository und Notion belegt)

* **Die Liga der Spielpyramide ergibt sich aus der Entfernung des Platzes zum Heimpunkt, nicht aus der realen Spielklasse.** Belegt in diesem Dokument: «Die Liga ergibt sich aus der Entfernung» (Phase 7: SC Ittigen, 3. Liga, in Liga 14 bei 5,9 km; FC Orpund Safnern, 3. Liga, in Liga 8 bei 22 km), «Slot nach Distanzprofil» (FC Liestal). `docs/master-update.md`: «Die Zuordnung ist eine Spielpyramide; insbesondere die regionalen und Amateurstufen entsprechen nicht exakt der realen Schweizer Ligastruktur.»
* **Die Notion Aufgabe «Dynamischer Auf und Abstieg für KI Vereine»** verlangt nur «passende realistische Liga, Region und Stärkezuordnung», ausdrücklich ohne feste Zuordnung realer Spielklassen zu Spielligen; bestehende IDs, Orte und Routen bleiben stabil.
* **Folge für Basel:** Liga 12 trägt vier Vereine der 3. Liga (Röschenz, Laufen, Birsfelden, Therwil) und einen der 2. Liga (Gelterkinden); Liga 13 trägt Vereine der 2. Liga (Aesch, Liestal, Bubendorf, Breitenbach). Eine Ordnung nach realer Spielklasse gibt es also nicht, und die frühere Aussage «Liga 12 trägt die 2. Liga» ist nicht haltbar.
* **Offene Produktfrage, nicht entschieden:** Ob die reale Spielklasse künftig die Liga mitbestimmen soll, wäre eine Produktentscheidung (sie würde bestehende Slots verschieben). Sie wird hier nicht getroffen; die Entfernungsregel bleibt in Kraft.

| Punkt | Beleg |
|---|---|
| Heimspiel | Erste Mannschaft, 3. Liga, Gruppe 1, Spiel **142972** gegen FC Gelterkinden auf **Bifang, Feld 1** ([FVNWS](https://matchcenter.fvnws.ch/default.aspx?lng=1&ls=20017&oid=8&sg=57772&t=32235&tg=4357239&v=509); aus dem öffentlichen Suchindex weitergegeben, das Matchcenter war nicht abrufbar und wurde nicht umgangen) |
| Vereinsangabe | [fclausen.ch/sportplaetze](https://fclausen.ch/sportplaetze/): Hauptplatz Bifang, Naturrasen, 2023 saniert, **101 × 64 m**; Stutz und Schelligacker je 90 × 58 m |
| Polygon | OSM way 107543125 (Rasen, beleuchtet), Umriss 101,0 × 64,1 m, Mittelpunkt 47.47410, 7.76254. Die Masse stimmen mit dem Verein auf den Meter überein; die gemalten Eckbögen im swisstopo Orthofoto 2024 liegen höchstens rund 1,5 m neben den vier Eckpunkten |
| Abgrenzung | Die Seite [schule-lausen.ch](https://www.schule-lausen.ch/de/kultur-freizeit/sport/) verortet den Sportplatz Bifang an der Grammontstrasse bei der Turnhalle. Der Platz unmittelbar hinter der Turnhalle ist das Kinderfeld (way 676831895, OSM Umriss 45,5 × 39 m, laut Verein 44,5 × 33 m); das 101 × 64 m Feld liegt rund 150 m östlich. Die Zuordnung zum Hauptfeld beruht auf dem Massabgleich und der Angabe des Vereins, nicht auf einer eigenen Feldbeschriftung |
| AC Rossoneri | In den abgerufenen Quellen nicht als Nutzer des Hauptfelds belegt, deshalb kein zweiter Eintrag und keine Verwechslung |
| Anreise | Die Route endet bei 47.47444, 7.760069 auf der Grammontstrasse (OSM `residential`, swissTLM3D Hartbelag, Beschränkung «Keine»), 189 m vom Mittelpunkt, noch vor der Zufahrt zum Parkplatz «Sportanlage Bifang» und zur Turnhalle. Der Endpunkt liegt weder auf einem Parkplatz, noch auf einer Schulzufahrt, und er behauptet keine Fahrzeugzufahrt. Das letzte Stück zum Feld ist eine angenäherte gerade Kartenlinie, keine Strasse und keine Busanfahrt |

**Grenzen:** Das Heimspiel stammt nur aus dem weitergegebenen Suchindex (FVNWS 403). Eine amtliche Feldbeschriftung für way 107543125 gibt es nicht. Reale Parkmöglichkeiten für Reisebusse sind nicht belegt. Echte iPhone, iPad und Safari Abnahme bleibt offen.
