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
7. **Cloud Laden ist ein Schreiber wie die anderen.** Beim Anmelden entscheidet die Seite (`planInitialSync`) und ersetzt den Spielstand (`applyCloudSave`) in einem Durchgang unter dem Lock, nach Regel 2 und 3 (`app/cloud-save-lock.ts`). Dasselbe gilt für «Kontospielstand laden» im Auswahlfenster und für einen neueren Cloud Spielstand während des Spiels. Ist der Lock zu lange besetzt, kommt das Ticket nicht an oder lässt sich die Absicht nicht ablegen, wird nichts entschieden und nichts geschrieben: beim Start erscheint «Ein anderer Tab speichert» mit «Erneut versuchen» (`gate.saveBusy`), im Spiel die Meldung `sync.cloudBusy`; der Spielstand hier speichert weiter, der Abgleich bleibt bis zum nächsten Start angehalten. Konten, Versionen, Markierung (`goalClickerCloudReplacePendingV1`) und Uploads bleiben unverändert. Die Entscheidung beim Anmelden sieht einen Platz, den der nächste Start laden würde (Regel 4, «Nächster Start»), als lokalen Spielstand; Uploads lesen weiterhin nur den gespeicherten Spielstand.

8. **Laden und Wiederherstellen mit Wiederherstellungsdatensatz.** Bevor sie den ersten bestehenden Schlüssel ändern, legen beide die exakten bisherigen Werte aller betroffenen Schlüssel (Spielstand, Backup, Recovery, beide Kopien, Begleitschlüssel, alte Versionen, Cloud Metadaten, Revision) in `goalClickerCloudReplacePendingV1` ab und lesen sie zurück (`runFileReplacement` in `app/cloud-sync.ts`). Gelingt das nicht, bleibt alles unverändert. Der Datensatz geht erst weg, wenn der neue oder der bisherige Stand Byte für Byte bestätigt ist. Solange er da ist, wird nichts gespeichert, geladen, hochgeladen oder gelöscht. Der nächste Start setzt einen abgebrochenen Vorgang unter dem Lock auf den bisherigen Stand zurück, aber nur, wenn jeder Schlüssel seinen bisherigen oder einen Wert dieses Vorgangs enthält. Ein fremder, also neuerer Wert wird nie überschrieben: Der Datensatz bleibt, das Fenster «Spielstand nicht vollständig geladen» erscheint und der bisherige Stand lässt sich als Datei sichern.

## Wie ausstehender Fortschritt überlebt

* **Lock besetzt (Autosave).** Das Spiel kommt in den eigenen Platz, der nächste Takt versucht es wieder. Ist der Lock frei, wird es committet und der Platz geleert.
* **Seite versteckt oder geschlossen.** Zuerst wird synchron der eigene Platz geschrieben, erst dann wird der Lock angefragt. Ist die Seite weg, bevor der Lock kommt, bleibt der Platz.
* **Nächster Start.** Ein Platz desselben Kontos, der genau auf der aktuellen Revision aufbaut und weiter ist als der Hauptspielstand, wird geladen (nichts wurde danach committet). Der Tab, der so startet, gilt danach nicht als veraltet und committet beim nächsten Takt.
* **Anderer Tab hat ausstehenden Fortschritt.** Ein Commit oder ein Wechsel in einen Tab schreibt nicht über einen weiteren Platz auf derselben Revision: Der Tab lädt neu und übernimmt ihn.
* **Ersetzt während des Wartens.** Lief ein Laden oder Wiederherstellen, während ein Platz auf der Revision davor wartete, wird dieser Platz nach dem Schliessen seines Tabs zur Kopie zum Wiederherstellen, sofern er weiter ist als sie. Die Kopie merkt sich dafür die ersetzte Revision.
* **Aufräumen.** Unter dem Lock entfernt ein Commit Plätze geschlossener Tabs (erkannt am fehlenden Lock `goal-clicker-tab:<Tab>`), sobald ein gespeicherter Stand sie enthält. Plätze offener Tabs bleiben unangetastet.

## Ohne Web Locks

Ohne Web Locks, oder wenn der Browser die Lock Anfrage verweigert, speichert der Autosave direkt wie bisher, und Cloud Laden läuft wie vor diesem Vertrag. Laden und Wiederherstellen sind dort gesperrt, es kann also kein Ersetzen mit einem Autosave kollidieren. Ohne IndexedDB, oder wenn es sich nicht lesen lässt, committen Autosave und Cloud Laden unter dem Lock ohne diesen Nachweis (das Anmelden bleibt so möglich), Laden und Wiederherstellen sind gesperrt.

## Offene Fälle

* Lässt sich die Absicht in IndexedDB dauerhaft nicht ablegen, wird weder committet noch aus der Cloud geladen: Der Fortschritt bleibt im eigenen Platz, das Anmelden zeigt «Ein anderer Tab speichert». Verfügbarkeit gegen Sicherheit, bewusst zugunsten der Sicherheit.
* Ein Platz, der beim Cloud Laden auf der ersetzten Revision wartete, wird nicht zur Kopie zum Wiederherstellen (das gibt es nur für Laden und Wiederherstellen aus Datei); er bleibt liegen, wie ein von einem gewöhnlichen Commit überholter Platz. Die Entscheidung beim Anmelden hat ihn vorher gesehen.
* Während ein neuerer Cloud Spielstand im Spiel auf den Lock wartet (höchstens 10 Sekunden), ist das lokale Speichern dieses Tabs angehalten; wird danach nichts ersetzt, speichert er weiter, sonst lädt die Seite den Cloud Spielstand.
* Vor einem Upload und beim Wechsel vom Gast ins Konto wird der Fortschritt nur noch im eigenen Platz gesichert und danach committet. Ein Upload direkt danach kann die letzten Sekunden noch nicht enthalten; der nächste Upload holt sie nach.
* Ist der Tab der letzten Absicht geschlossen, kam sein Ticket nie an und ist die Revision nicht über seinen Ausgangspunkt gestiegen (er brach vor dem Ticket ab, oder dessen Schreiben scheiterte), kann niemand beweisen, was er geschrieben hat. Laden und Wiederherstellen schreiben dann nichts; ein gewöhnliches Speichern läuft nach der Wartezeit weiter und setzt eine neue Absicht.
* Lässt sich IndexedDB in einem Tab nicht lesen, in einem anderen aber schon, committet der erste ohne Nachweis.
* Ein Platz, den ein gewöhnlicher Commit eines anderen Tabs überholt hat und den kein gespeicherter Stand enthält, bleibt liegen. Er wird nicht angeboten.
* Ein Tab mit einer älteren Version des Spiels, die den Datensatz aus Regel 8 nicht kennt, speichert trotz ihm weiter. Dessen Stand wird nicht überschrieben, der Vorgang bleibt aber ausstehend. Einen Weg, den Datensatz im Spiel zu verwerfen, gibt es bewusst noch nicht.
* Der Datensatz braucht vorübergehend so viel Platz wie alle betroffenen Schlüssel zusammen. Ist der Speicher fast voll, wird Laden oder Wiederherstellen deshalb abgelehnt, bevor etwas geändert ist.
* Seiten aus dem Back Forward Cache und echtes Safari sind nicht geprüft.
