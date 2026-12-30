# Karteikarten Trainer

Eine lokal gespeicherte Web-App (PWA) für iPhone und Laptop. Fächer, Themen, Karten, Bilder und Lernstände bleiben im Browser auf dem jeweiligen Gerät. Es gibt keinen Server und kein Benutzerkonto. Der Backup-Export überträgt den kompletten Stand zwischen Geräten.

## Lokal starten

Im Projektordner einen lokalen Webserver starten, zum Beispiel:

```sh
python3 -m http.server 8000
```

Dann `http://localhost:8000` im Browser öffnen. Service Worker und Installierbarkeit benötigen einen sicheren Kontext (HTTPS oder localhost). Für iPhone-Installation kann die statische App später kostenlos über HTTPS veröffentlicht werden; in Safari dann „Teilen“ → „Zum Home-Bildschirm“. Nach dem ersten Laden ist die App offline nutzbar.

## Funktionen

- Hierarchie Fach → Thema/Kapitel → Karte
- Themen im Kartenbereich lassen sich auf- und zuklappen; standardmäßig sind sie zugeklappt
- Text- und Bildinhalte auf Frage- und Antwortseite
- Optional umgedrehte Abfrage mit eigenständigem Lernstand
- Geschriebene Antwort mit normalisiertem Textvergleich oder Selbsteinschätzung
- Acht einstellbare Phasenintervalle pro Fach (Vorgabe: 1, 2, 4, 7, 14, 30, 60, 120 Tage)
- Richtige Antwort: eine Phase weiter; falsche Antwort: Phase 1 und ans Ende des aktuellen Abfragestapels
- Fachübergreifende Labels: Ein Label kann Karten aus verschiedenen Fächern markieren und beim Lernen als gemeinsamer Abfragestapel gefiltert werden
- Die automatische Abfrage kann gleichzeitig nach Label und Thema/Kapitel gefiltert werden
- Karten lassen sich im Kartenbereich über „Phase ändern“ manuell in eine beliebige Phase zwischen 1 und 8 verschieben
- Im Kartenbereich lassen sich mehrere Karten auswählen und gemeinsam in eine Phase verschieben
- Dort können außerdem alle Karten des aktuell ausgewählten Fachs auf einmal markiert oder abgewählt werden
- Beim Aufdecken der Lösung bleibt die eingegebene eigene Antwort darüber zum Vergleichen sichtbar
- Individuelle Abfragen lassen sich nach Fach, Thema/Kapitel und Label filtern, benennen und speichern
- „Phase 1 abfragen“ startet im Lernen-Tab direkt eine individuelle Abfrage mit allen Karten in Phase 1
- Im Kartenbereich steht bei jeder Karte, wann sie das nächste Mal abgefragt wird (bei umgedrehter Abfrage für beide Richtungen)
- Tab „Analyse“ (nach Fach filterbar): Karten pro Phase, fällige Abfragen der nächsten 14 Tage, Lernstand je Fach und Thema, Problemkarten mit direkter Abfrage, Trefferquote pro Woche, Fach und Phase sowie Lernaktivität mit Lernserie
- Dafür wird pro Abfrage lokal nur gespeichert, ob sie richtig oder falsch war, dazu Zeitpunkt, Karte, Fach, Phase, Abfragerichtung und ob es eine individuelle Abfrage war. Eingetippte Antworten werden nicht gespeichert. Diese Daten sind Teil des JSON-Backups. Die Trefferquote pro Phase zählt nur fällige Abfragen, keine individuellen
- Die gerade abgefragte Karte kann direkt im Lernen-Tab über „Bearbeiten“ geändert werden
- In individuellen Abfragen kommen falsche Karten ans Ende des Stapels und bleiben offen, bis sie richtig beantwortet werden; korrekt beantwortete Karten werden entfernt und eine vollständig abgeschlossene Abfrage wird automatisch gelöscht
- CSV-Import mit `subject,topic,question,answer,reverse,labels` (alternativ deutsche Überschriften); mehrere Labels pro Karte mit `|` trennen
- ZIP-Import für Karten mit Bildern: ZIP mit einer CSV-Datei und den Bilddateien auswählen. Optional `questionImage,answerImage` (oder deutsche Bildspalten) verwenden und darin die Dateinamen angeben
- JSON-Backup enthält auch Bilder und Lernstände; Import ersetzt den lokalen Datenbestand nach Bestätigung

## Format der Karten-Upload-Datei

Für reine Textkarten wird eine CSV-Datei importiert. Für Karten mit Bildern wird eine ZIP-Datei importiert. Die ZIP-Datei enthält genau eine CSV-Datei und die darin referenzierten Bilddateien.

### CSV-Spalten

| Englischer Name | Deutscher Name | Erforderlich | Bedeutung |
|---|---|---:|---|
| `subject` | `fach` | ja | Fach, in dem die Karte angelegt wird |
| `topic` | `thema` oder `kapitel` | ja | Thema innerhalb des Fachs |
| `question` | `frage`, `vorderseite` | mindestens eine Seite | Text auf der Frageseite |
| `answer` | `antwort`, `rückseite` | mindestens eine Seite | Text auf der Antwortseite |
| `reverse` | `umgedreht` oder `vertauschen` | nein | `true`, `1`, `yes`, `ja` oder `x` aktiviert die umgedrehte Abfrage |
| `labels` | `label`, `tags` oder `etiketten` | nein | Mehrere Labels werden mit `\|` getrennt |
| `questionImage` | `fragebild` oder `vorderseitebild` | optional | Dateiname des Bildes auf der Frageseite |
| `answerImage` | `antwortbild` oder `rückseitebild` | optional | Dateiname des Bildes auf der Antwortseite |

Jede Karte braucht auf der Frage- und auf der Antwortseite mindestens einen Text oder ein Bild. Die Karte wird bei fehlendem Text trotzdem unterstützt, wenn die entsprechende Bildspalte einen gültigen Dateinamen enthält.

Die CSV-Datei muss UTF-8 kodiert sein. Kommas oder Semikolons werden automatisch als mögliche Trennzeichen erkannt. Enthält ein Feld selbst Kommas oder Zeilenumbrüche, muss die gesamte Zellangabe mit Anführungszeichen eingeschlossen werden. In Anführungszeichen werden doppelte Anführungszeichen als ein normales Anführungszeichen geschrieben, zum Beispiel `"Ein ""wichtiger"" Begriff"`.

Kartentexte unterstützen eine kleine, sichere Formatierung. Verwende `**fett**` oder `__fett__` für Fett, `*kursiv*` oder `_kursiv_` für Kursiv und `***fett kursiv***` beziehungsweise `___fett kursiv___` für beides. HTML wird nicht ausgeführt. Andere Zeichen wie `<b>` werden als Text angezeigt. Zeilenumbrüche bleiben in der Karte erhalten.

Bei längeren Kartentexten wird die Schriftgröße automatisch verkleinert, damit die Karte übersichtlich bleibt.

### Beispiel für eine reine CSV-Datei

```csv
subject,topic,question,answer,reverse,labels
Biologie,Zellen,"Welche Zellstruktur ist abgebildet?","Mitochondrium",false,Biologie|Klausur
```

### Beispiel für eine Karten-ZIP-Datei

```text
karten.zip
├── karten.csv
├── zelle.png
└── mitochondrium.png
```

Inhalte von `karten.csv`:

```csv
subject,topic,question,answer,reverse,labels,questionImage,answerImage
Biologie,Zellen,Welche Zellstruktur ist abgebildet?,Mitochondrium,false,Biologie|Klausur,zelle.png,mitochondrium.png
```

Die Bildspalten enthalten Dateinamen relativ zur ZIP-Datei oder nur den Dateinamen. Unterordner in der ZIP-Datei sind möglich, zum Beispiel `bilder/zelle.png`; derselbe Pfad muss in der CSV-Spalte stehen. Unterstützt werden JPEG, PNG, GIF, WebP und SVG. Beim Import werden Bilder als lokale App-Daten gespeichert.

Topic: Kap. 1, Kap. 2, etc
Label: Definition, Interpretation, Abgrenzung, Konzept, etc

## Kostenlos mit GitHub Pages auf dem iPhone einrichten

GitHub Pages stellt diese statische App kostenlos unter einer `github.io`-Adresse bereit. Es ist kein Serverprogramm und keine Apple-Developer-Lizenz erforderlich. Damit GitHub Pages auf dem kostenlosen Tarif verfügbar ist, wähle beim Erstellen des Repositorys **Public**. Der App-Quellcode wird dadurch öffentlich sichtbar. Deine Fächer, Karten, Bilder und Lernstände werden nicht ins Repository geladen: Sie bleiben lokal im Browser.


### 1. GitHub Pages einschalten

1. Öffne im Repository **Settings → Pages**.
2. Bei **Build and deployment** wähle **Deploy from a branch**.
3. Als Branch **main** und Ordner **/(root)** wählen, dann **Save**.
4. Warte kurz und lade die Pages-Einstellungsseite erneut. GitHub zeigt dort die veröffentlichte Adresse an. Sie sieht üblicherweise so aus: `https://DEIN-BENUTZERNAME.github.io/karteikarten-trainer/`.
5. Öffne genau diese Adresse einmal online in Safari auf dem iPhone und warte, bis die Seite vollständig geladen ist. Dieser erste Besuch lädt die App für die Offline-Nutzung.

### 2. Zum iPhone-Home-Bildschirm hinzufügen

1. Öffne die veröffentlichte Adresse in **Safari** (nicht in einem eingebetteten Browser einer anderen App).
2. Tippe auf **Teilen** (das Quadrat mit dem Pfeil nach oben). Falls nötig, scrolle im Menü nach unten.
3. Tippe **Zum Home-Bildschirm**. Bei neueren iOS-Versionen kannst du **Als Web-App öffnen** eingeschaltet lassen.
4. Tippe **Hinzufügen**. Starte die App anschließend über das neue Symbol auf dem Home-Bildschirm.

Öffne die Adresse zunächst mit Internet, damit die Offline-Dateien zwischengespeichert werden. Danach kann die App auch ohne Verbindung gestartet werden. Einmal online öffnen ist ebenfalls sinnvoll, nachdem eine neue App-Version veröffentlicht wurde.

### App aktualisieren

Wenn du später geänderte Projektdateien in GitHub hochlädst und **Commit changes** bestätigst, veröffentlicht GitHub Pages die neue Version. Der Service Worker prüft bei jedem Laden auf Updates und verwendet für App-Dateien network-first: Neue Dateien werden zuerst aus dem Netz geladen, nur ohne Verbindung wird der Offline-Cache genutzt. Nach einem erfolgreichen Update lädt die installierte Seite einmal automatisch neu.

## Gerätewechsel und Datensicherung

Der Stand auf `localhost` (lokaler Testserver) und der Stand auf der GitHub-Pages-Adresse sind getrennte lokale Speicher. Um Daten vom Computer zur veröffentlichten iPhone-App zu übertragen, wähle am Computer **Export**, übertrage die JSON-Datei beispielsweise via AirDrop oder iCloud Drive und importiere sie auf dem iPhone über **Import**. Der Import ersetzt den dort vorhandenen Datenbestand. Exportiere regelmäßig Backups und lade sie nicht ins öffentliche GitHub-Repository hoch.
