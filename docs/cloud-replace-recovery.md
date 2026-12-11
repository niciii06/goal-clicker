# Cloud Spielstand austauschen: Wiederherstellungsdatensatz

Stand: Entwurf #105. Nur Beschreibung, nichts davon ausser dem Abschnitt "Umgesetzt" ist implementiert.

## Umgesetzt

Der Austausch schreibt zuerst einen Wiederherstellungsdatensatz (Markierung `goalClickerCloudReplacePendingV1`) mit den
exakten bisherigen Werten, liest ihn zurück und ändert erst dann etwas. Die Markierung gehört der Transaktion, die sie
geschrieben hat, und wird nie ungeprüft entfernt.

Die Markierung darf nur unter diesen Bedingungen entfernt werden:

1. Abschluss (`finalize`, für Austausch, Rollback und Wiederherstellung): Die Markierung ist beim Lesen genau der eigene
   Datensatztext, alle betroffenen Schlüssel lesen sich als erwarteter Zustand zurück, und nach dem Entfernen zeigt ein
   weiteres Lesen weiterhin den erwarteten Zustand. Sonst wird der eigene Datensatz zurückgeschrieben (nur wo die
   Markierung fehlt) und alles bleibt gesperrt.
2. Aufräumen vor dem ersten Schreiben (`clearOwnPartialRecord`): Der Schreibversuch fand statt, und die Markierung liest
   sich jetzt (a) genau als der eigene Text oder (b) als nicht leerer, echter Anfang des eigenen Texts (abgeschnittenes
   Schreiben; ein fremder vollständiger Datensatz kann nie ein echter Anfang unseres Datensatzes sein). Eine fehlende
   Markierung braucht kein Aufräumen.

In jedem anderen Fall bleibt der Speicher unverändert: fremde, leere, unlesbare oder unbekannte Markierung, Lesefehler
vor dem Schreiben (es wurde nie geschrieben), eine Markierung, die nach der ersten Prüfung von einem anderen Tab
installiert wurde. Eine verbleibende Markierung sperrt Spielen, Speichern und Hochladen (auch nach dem Neuladen).

## Beleg nach vorübergehendem Speicherfehler (umgesetzt)

Problem: Fiel der Speicher direkt nach dem Entfernen der Markierung aus, sperrte sich nur die Seite im Arbeitsspeicher.
Nach einem Neuladen fehlten Datensatz und der exakte alte Spielstand.

Umsetzung ohne Migration, ein zusätzlicher Schlüssel `goalClickerCloudReplaceEvidenceV1`:
* `finalize` schreibt vor dem Entfernen der Markierung eine zweite Kopie desselben Datensatztexts und liest sie zurück.
  Gelingt das nicht, bleibt die Markierung stehen und alles gesperrt.
* Erst nach dem Entfernen der Markierung und der erneuten Prüfung des erwarteten Zustands wird die Belegkopie entfernt
  und zurückgelesen. Scheitert eines davon, kommt die Markierung zurück (oder die Seite sperrt sich), die Kopie bleibt.
* Solange die Belegkopie existiert, gilt der Austausch als ungeklärt (`replacementMarkerState`): kein Autosave, kein Upload,
  kein Start, in jedem Tab und nach jedem Neuladen. Wer den Datensatz liest (`snapshotRecord`), schreibt bei fehlender
  Markierung die Kopie als Markierung zurück; danach ist der exakte alte Spielstand wie gewohnt über die Wiederherstellung
  erreichbar (nur für den Eigentümer, Gast und fremdes Konto sehen weiterhin den neutralen Sperrbildschirm).
* Ein bereits offener zweiter Tab hört auf `storage` Ereignisse der beiden Schlüssel und zeigt sofort den Sperrbildschirm
  statt Spielelementen; sobald der andere Tab den Austausch sauber abschliesst, lädt er neu.

Folge: Scheitert nach einem erfolgreichen Austausch nur das Entfernen der Belegkopie, wird der Austausch vorsichtshalber
zurückgerollt (verifiziert) statt als sauber zu gelten. Das ist fail closed, kostet im Fehlerfall einen Austausch.

Verbleibende Grenze: Fällt der Speicher aus, bevor die Belegkopie geschrieben werden konnte, bleibt die Markierung stehen
(sicher). Fällt er danach aus, bleibt die Kopie (sicher). Ist der Speicher dauerhaft weg oder vom Browser gelöscht
(Websitedaten löschen, privates Fenster beendet), gibt es keinen Beleg mehr. Ein Beleg zwischen Prüfen und Schreiben über
Tabs hinweg bleibt nicht atomar.

## Ehrliche Release Grenze

localStorage hat weder Transaktionen noch Sperren über Tabs. Die Absicherung ist Vergleichen und Zurücklesen des exakten
Datensatztexts; ein Tab kann zwischen Prüfen und Schreiben dazwischenkommen. Das ist erkannt und fail closed, aber nicht
atomar. Alle Invarianten über Tabs hinweg wären nur mit einem grösseren Umbau erreichbar:
* ein Journal in IndexedDB mit einer Transaktion über alle betroffenen Daten, oder
* ein einziger localStorage Schlüssel, der Spielstand, Meta und Revision gemeinsam enthält (ein Schreibvorgang), oder
* die Web Locks API für den Austausch (asynchrone Schnittstelle, betrifft alle Aufrufer).

Das ist eine Speichermigration und wird hier bewusst nicht umgesetzt.
