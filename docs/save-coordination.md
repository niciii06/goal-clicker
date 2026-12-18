# Speichervertrag zwischen Tabs

Gilt für alles, was den gemeinsamen Spielstand im Browser ändert: Laden aus Datei, Wiederherstellen, Autosave alle paar Sekunden, Speichern beim Verstecken, Zurückkommen und Schliessen der Seite, Belohnungen und das Speichern vor einem Upload. Code: `app/game/save-lock.ts`, `save-fence.ts`, `save-writer.ts`, `pending-save.ts`, `storage.ts`.

## Gemeinsamer Spielstand

Hauptspielstand, Backup, Recovery, Kopie zum Wiederherstellen samt wartender Kopie, Revision, Writer Schlüssel und Cloud Metadaten. Diese Schlüssel teilen sich alle Tabs.

## Regeln

1. **Nur mit Lock.** Gibt es Web Locks, ändert ein Tab den gemeinsamen Spielstand nur, solange er den exklusiven Lock `goal-clicker-save` hält. Kein Timer und kein letztes Nachlesen ersetzt den Lock.
2. **Erst aufholen, dann entscheiden.** IndexedDB ist für alle Tabs einer Herkunft geordnet, der Browserspeicher erreicht andere Tabs dagegen erst einen Moment später. Wer den Lock hält, liest in IndexedDB (`goal-clicker-save-fence`) die Absicht des letzten Inhabers: ein Ticket, dessen Tab und die Revision, von der er ausging. Er entscheidet erst, wenn sein Browserspeicher dieses Ticket zeigt (`goalClickerSaveTicketV1`). Da die Schreibzugriffe eines Tabs in Reihenfolge ankommen, sieht er dann alles, was der letzte Inhaber geschrieben hat. Kommt das Ticket nicht innerhalb von 3 Sekunden an, schreibt er nichts. Die Wartezeit begrenzt nur das Warten, sie regelt keinen Zugriff.
3. **Absicht vor dem ersten Schreiben.** Bevor ein Inhaber etwas schreibt, legt er seine eigene Absicht mit neuem Ticket in IndexedDB ab. Scheitert das, schreibt er nichts: Der Autosave bleibt ausstehend, Laden und Wiederherstellen melden `saveFile.locksBusy`. Sein Ticket schreibt er als letzten Zugriff in den Browserspeicher, auch wenn sein Ablauf mit einem Fehler endet.
4. **Eigener Platz für Unfertiges.** Kann ein Tab gerade nicht committen (Lock besetzt, Revision noch nicht angekommen, Seite wird versteckt oder geschlossen), legt er sein Spiel unter seinem eigenen Schlüssel `goalClickerPendingV1:<Tab>` ab. Dort schreibt nur dieser Tab. Der Eintrag nennt die Revision, auf der das Spiel aufbaut, und das Konto.
5. **Kein Erfolg ohne Commit.** «Gespeichert» meldet ein Tab nur für einen Commit unter dem Lock. Ein Spiel im eigenen Platz ist «ausstehend» und wird nicht als gespeichert angezeigt.
6. **Ersetzen nur mit Garantie.** Laden aus Datei und Wiederherstellen laufen nur mit Web Locks und lesbarem IndexedDB. Fehlt eines davon, ist der Lock zu lange besetzt, kommt das Ticket nicht an oder lässt sich die Absicht nicht ablegen, wird nichts geschrieben (Meldung `saveFile.locksUnavailable` bzw. `saveFile.locksBusy`).

## Wie ausstehender Fortschritt überlebt

* **Lock besetzt (Autosave).** Das Spiel kommt in den eigenen Platz, der nächste Takt versucht es wieder. Ist der Lock frei, wird es committet und der Platz geleert.
* **Seite versteckt oder geschlossen.** Zuerst wird synchron der eigene Platz geschrieben, erst dann wird der Lock angefragt. Ist die Seite weg, bevor der Lock kommt, bleibt der Platz.
* **Nächster Start.** Ein Platz desselben Kontos, der genau auf der aktuellen Revision aufbaut und weiter ist als der Hauptspielstand, wird geladen (nichts wurde danach committet). Der Tab, der so startet, gilt danach nicht als veraltet und committet beim nächsten Takt.
* **Anderer Tab hat ausstehenden Fortschritt.** Ein Commit oder ein Wechsel in einen Tab schreibt nicht über einen weiteren Platz auf derselben Revision: Der Tab lädt neu und übernimmt ihn.
* **Ersetzt während des Wartens.** Lief ein Laden oder Wiederherstellen, während ein Platz auf der Revision davor wartete, wird dieser Platz nach dem Schliessen seines Tabs zur Kopie zum Wiederherstellen, sofern er weiter ist als sie. Die Kopie merkt sich dafür die ersetzte Revision.
* **Aufräumen.** Unter dem Lock entfernt ein Commit Plätze geschlossener Tabs (erkannt am fehlenden Lock `goal-clicker-tab:<Tab>`), sobald ein gespeicherter Stand sie enthält. Plätze offener Tabs bleiben unangetastet.

## Ohne Web Locks

Ohne Web Locks, oder wenn der Browser die Lock Anfrage verweigert, speichert der Autosave direkt wie bisher. Laden und Wiederherstellen sind dort gesperrt, es kann also kein Ersetzen mit einem Autosave kollidieren. Ohne IndexedDB, oder wenn es sich nicht lesen lässt, committet der Autosave unter dem Lock ohne diesen Nachweis, Laden und Wiederherstellen sind gesperrt.

## Offene Fälle

* Cloud Laden (`applyCloudSave`) schreibt weiterhin ausserhalb dieses Vertrags, gesichert durch seine eigene Markierung.
* Vor einem Upload und beim Wechsel vom Gast ins Konto wird der Fortschritt nur noch im eigenen Platz gesichert und danach committet. Ein Upload direkt danach kann die letzten Sekunden noch nicht enthalten; der nächste Upload holt sie nach.
* Ist der Tab der letzten Absicht geschlossen, kam sein Ticket nie an und ist die Revision nicht über seinen Ausgangspunkt gestiegen (er brach vor dem Ticket ab, oder dessen Schreiben scheiterte), kann niemand beweisen, was er geschrieben hat. Laden und Wiederherstellen schreiben dann nichts; ein gewöhnliches Speichern läuft nach der Wartezeit weiter und setzt eine neue Absicht.
* Lässt sich IndexedDB in einem Tab nicht lesen, in einem anderen aber schon, committet der erste ohne Nachweis.
* Ein Platz, den ein gewöhnlicher Commit eines anderen Tabs überholt hat und den kein gespeicherter Stand enthält, bleibt liegen. Er wird nicht angeboten.
* Seiten aus dem Back Forward Cache und echtes Safari sind nicht geprüft.
