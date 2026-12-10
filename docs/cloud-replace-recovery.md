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

## Kleinster Weg: Beleg nach vorübergehendem Speicherfehler behalten (nicht umgesetzt)

Problem: Fällt der Speicher nach dem Entfernen der Markierung aus, kann die Seite den Datensatz nicht zurückschreiben und
sperrt sich nur im Speicher der Seite. Wird der Speicher später wieder beschreibbar und die Seite lädt neu, fehlt der Beleg.

Kleinste Änderung ohne Migration:
* Das Modul hält den Datensatztext der eigenen Transaktion im Arbeitsspeicher (`lostEvidence`), solange ein Abschluss nicht
  verifiziert wurde. Es ist ein neuer Zustand im Modul, kein neuer Speicherschlüssel.
* Bei jedem späteren Anlass (`pageshow`, `visibilitychange`, nächster Autosave Versuch, wiederholt mit Pause) wird
  `ensureMarker(lostEvidence)` aufgerufen. Das schreibt nur, wenn die Markierung fehlt; eine vorhandene wird nie angefasst.
* Nach erfolgreichem Zurückschreiben wird der Zustand wie üblich über `finalize` oder die Wiederherstellung abgeschlossen.
* Optional und ohne Auswirkung auf andere Tabs: eine Kopie des Datensatzes in `sessionStorage`, die ein Neuladen im selben
  Tab übersteht. Sie ist pro Tab, geht beim Schliessen verloren und darf die Sperre nie allein aufheben.

Grenze: Wird die Seite geschlossen oder neu geladen, bevor der Speicher wieder beschreibbar ist, geht der Arbeitsspeicher
Beleg verloren. Das lässt sich mit localStorage allein nicht schliessen.

## Ehrliche Release Grenze

localStorage hat weder Transaktionen noch Sperren über Tabs. Die Absicherung ist Vergleichen und Zurücklesen des exakten
Datensatztexts; ein Tab kann zwischen Prüfen und Schreiben dazwischenkommen. Das ist erkannt und fail closed, aber nicht
atomar. Alle Invarianten über Tabs hinweg wären nur mit einem grösseren Umbau erreichbar:
* ein Journal in IndexedDB mit einer Transaktion über alle betroffenen Daten, oder
* ein einziger localStorage Schlüssel, der Spielstand, Meta und Revision gemeinsam enthält (ein Schreibvorgang), oder
* die Web Locks API für den Austausch (asynchrone Schnittstelle, betrifft alle Aufrufer).

Das ist eine Speichermigration und wird hier bewusst nicht umgesetzt.
