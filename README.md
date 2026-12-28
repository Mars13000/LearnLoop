# Karteikarten Trainer

Eine kostenlose, lokal gespeicherte Web-App (PWA) für iPhone und Laptop. Fächer, Themen, Karten, Bilder und Lernstände bleiben im Browser auf dem jeweiligen Gerät. Es gibt keinen Server und kein Benutzerkonto. Der Backup-Export überträgt den kompletten Stand zwischen Geräten.

## Lokal starten

Im Projektordner einen lokalen Webserver starten, zum Beispiel:

```sh
python3 -m http.server 8000
```

Dann `http://localhost:8000` im Browser öffnen. Service Worker und Installierbarkeit benötigen einen sicheren Kontext (HTTPS oder localhost). Für iPhone-Installation kann die statische App später kostenlos über HTTPS veröffentlicht werden; in Safari dann „Teilen“ → „Zum Home-Bildschirm“. Nach dem ersten Laden ist die App offline nutzbar.

## Funktionen

- Hierarchie Fach → Thema/Kapitel → Karte
- Text- und Bildinhalte auf Frage- und Antwortseite
- Optional umgedrehte Abfrage mit eigenständigem Lernstand
- Geschriebene Antwort mit normalisiertem Textvergleich oder Selbsteinschätzung
- Acht einstellbare Phasenintervalle pro Fach (Vorgabe: 1, 2, 4, 7, 14, 30, 60, 120 Tage)
- Richtige Antwort: eine Phase weiter; falsche Antwort: Phase 1
- Fachübergreifende Labels: Ein Label kann Karten aus verschiedenen Fächern markieren und beim Lernen als gemeinsamer Abfragestapel gefiltert werden
- CSV-Import mit `subject,topic,question,answer,reverse,labels` (alternativ deutsche Überschriften); mehrere Labels pro Karte mit `|` trennen
- JSON-Backup enthält auch Bilder und Lernstände; Import ersetzt den lokalen Datenbestand nach Bestätigung

## Kostenlos mit GitHub Pages auf dem iPhone einrichten

GitHub Pages stellt diese statische App kostenlos unter einer `github.io`-Adresse bereit. Es ist kein Serverprogramm und keine Apple-Developer-Lizenz erforderlich. Damit GitHub Pages auf dem kostenlosen Tarif verfügbar ist, wähle beim Erstellen des Repositorys **Public**. Der App-Quellcode wird dadurch öffentlich sichtbar. Deine Fächer, Karten, Bilder und Lernstände werden nicht ins Repository geladen: Sie bleiben lokal im Browser.

### 1. Dateien zu GitHub hochladen

1. Melde dich auf [github.com](https://github.com) an oder erstelle ein kostenloses Konto.
2. Klicke auf **New repository** (oder **+ → New repository**).
3. Vergib einen Namen, zum Beispiel `karteikarten-trainer`, wähle **Public** und klicke **Create repository**.
4. Im neuen Repository: **Add file → Upload files**.
5. Lade die Projektdateien und Ordner hoch. Wichtig: `index.html` muss direkt im Hauptordner des Repositorys liegen, nicht in einem zusätzlichen Unterordner. Lade keine exportierten JSON-Backups oder privaten Lerninhalte hoch.
6. Klicke **Commit changes**.

### 2. GitHub Pages einschalten

1. Öffne im Repository **Settings → Pages**.
2. Bei **Build and deployment** wähle **Deploy from a branch**.
3. Als Branch **main** und Ordner **/(root)** wählen, dann **Save**.
4. Warte kurz und lade die Pages-Einstellungsseite erneut. GitHub zeigt dort die veröffentlichte Adresse an. Sie sieht üblicherweise so aus: `https://DEIN-BENUTZERNAME.github.io/karteikarten-trainer/`.
5. Öffne genau diese Adresse einmal online in Safari auf dem iPhone und warte, bis die Seite vollständig geladen ist. Dieser erste Besuch lädt die App für die Offline-Nutzung.

### 3. Zum iPhone-Home-Bildschirm hinzufügen

1. Öffne die veröffentlichte Adresse in **Safari** (nicht in einem eingebetteten Browser einer anderen App).
2. Tippe auf **Teilen** (das Quadrat mit dem Pfeil nach oben). Falls nötig, scrolle im Menü nach unten.
3. Tippe **Zum Home-Bildschirm**. Bei neueren iOS-Versionen kannst du **Als Web-App öffnen** eingeschaltet lassen.
4. Tippe **Hinzufügen**. Starte die App anschließend über das neue Symbol auf dem Home-Bildschirm.

Öffne die Adresse zunächst mit Internet, damit die Offline-Dateien zwischengespeichert werden. Danach kann die App auch ohne Verbindung gestartet werden. Einmal online öffnen ist ebenfalls sinnvoll, nachdem eine neue App-Version veröffentlicht wurde.

### App aktualisieren

Wenn du später geänderte Projektdateien in GitHub hochlädst und **Commit changes** bestätigst, veröffentlicht GitHub Pages die neue Version. Öffne die App auf dem iPhone danach einmal mit Internet. Bei Änderungen an Offline-Dateien erhöhe `APP_VERSION` in `sw.js` und die Versionsnummer in den Datei-Adressen in `index.html` (zum Beispiel von `v=5` zu `v=6`). So lädt die App auch bei einem bereits installierten Service Worker sicher die neuen Dateien statt eine alte zwischengespeicherte Version zu verwenden.

## Gerätewechsel und Datensicherung

Der Stand auf `localhost` (lokaler Testserver) und der Stand auf der GitHub-Pages-Adresse sind getrennte lokale Speicher. Um Daten vom Computer zur veröffentlichten iPhone-App zu übertragen, wähle am Computer **Export**, übertrage die JSON-Datei beispielsweise via AirDrop oder iCloud Drive und importiere sie auf dem iPhone über **Import**. Der Import ersetzt den dort vorhandenen Datenbestand. Exportiere regelmäßig Backups und lade sie nicht ins öffentliche GitHub-Repository hoch.
