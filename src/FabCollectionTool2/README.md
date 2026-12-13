# FabCollectionTool 2.11.1

Verwaltung einer Flesh-and-Blood-Kartensammlung im Browser. Keine Installation, kein Server,
keine Abhängigkeiten.

## Start

**Online:** <https://jazzman1976.github.io/FabCollectionTool/> – die GitHub Page wird bei jedem
Push auf `main` automatisch neu veröffentlicht (`.github/workflows/pages.yml`: erst der
Selbsttest, dann das Deployment dieses Ordners).

**Lokal:** `index.html` in diesem Ordner per Doppelklick öffnen; das funktioniert direkt aus
dem Repository-Checkout über `file://`.

**Browser:** unterstützt wird Google Chrome (Microsoft Edge beruht auf derselben Technik).
Firefox und Safari können nicht in Dateien schreiben und werden nicht unterstützt; die App
zeigt dort einen Hinweis und speichert nur als Download. Apple-Geräte sind ungetestet.

Beim ersten Besuch ohne
Bestand startet der Einrichtungs-Assistent, danach eine kurze Tour (wiederholbar über
*Hilfe → Einrichtung* und *Hilfe → Tutorial*).

**Die ausführliche Anleitung für Anwender steht in [`doku.html`](doku.html)** (in der App:
*Hilfe → Dokumentation*): Arbeitsordner und Speichern, Spalten, Tastatur, Status und
Kartenbilder, Editiermodus, Filter mit Häkchen und Platzhaltern, Gliederung, Sets anzeigen,
Stammdaten mit Branch-Auswahl, Protokoll und Rückgängig, Import/Export, Backup, Diagnose,
häufige Fragen.

Was sich je Version geändert hat, steht in [`RELEASE-NOTES.md`](RELEASE-NOTES.md).

## Überblick

| Bereich | Funktion |
|---|---|
| **Bestand** | *Neu*, *Öffnen*, *Speichern* (Strg+S), *Backup*, *Ordner …* (Arbeitsordner), *Sets anzeigen …*, *Leere Zeilen entfernen …*, *Verkauf austragen …* (kopierte Cardmarket-Verkaufsseite) |
| **Import / Export** | Import: ODS (die FabCollectionTool-1.0-Tabelle), Fabrary · Export: Fabrary, Cardmarket (Wants-Liste) |
| **Preise** | Stand der Cardmarket-Preise, *Aktualisieren …* (Preisliste herunterladen und auswählen); Spalten *Wert*, *↓ Preis*, *↑ Preis*, Gesamtwert in der Statuszeile |
| **Stammdaten** | Branch des Datensatzes, Stand, *Aktualisieren*, *Übernehmen …* (je Karte), *Info* |
| **Ansicht** | Design (Auto, Hell, Dunkel), Schriftgröße, Lage der Meldungen, *Editiermodus* |
| **Hilfe** | *Einrichtung* (Assistent), *Tutorial*, *Dokumentation*, *Diagnose* (Log herunterladen) |
| **Filter** | Suche, Schnellfilter, *Spalten*, *Filter zurücksetzen*; in der Tabelle Häkchen- und Textfilter je Spalte |
| **Gliederung** | Gruppierung, Reihenfolge der Sets, Ebenen **1** / **2** / **3** |

In der Tabelle: Spalte *Exklusiv* und gleichnamiger Schnellfilter für Karten, die es nur in
einem einzigen Set gibt (nur Anzeige, aus den Stammdaten). Kartenbilder in einer eigenen Spalte
nach der Kartennummer (Vorschau beim
Überfahren, groß per Klick mit Details und allen Reprints der Karte; die
Bilder lädt der Browser aus dem Internet), einklappbarer Block der Rechenspalten, × zum Löschen
eines Filters.

Die Stammdaten (Karten, Varianten, Sets) lädt die Anwendung beim Start automatisch aus dem offenen
Datensatz [the-fab-cube/flesh-and-blood-cards](https://github.com/the-fab-cube/flesh-and-blood-cards);
ohne Internet gelten die mitgelieferten in `reference/`.

## Wo die Daten liegen

- **Arbeitsordner** (Chrome/Edge, einmal gewählt): Bestand `<name>.csv`, Protokoll
  `<name>-log.csv` (die letzten 1.000 Änderungen), Backups `<name>-backup-<zeit>.csv`,
  Diagnose-Log `fct-diagnose.log` (bei 512 KB wird es zu `fct-diagnose.1.log`, höchstens etwa
  1 MB), Cardmarket-Preise `cardmarket-prices.json` (für alle Bestände im Ordner). Eine
  Browser-Erlaubnis für den Ordner deckt alle Dateien ab.
- **Browser** (IndexedDB): eine Kopie des letzten Bestands mit Protokoll, die Verweise auf Datei
  und Ordner, die Autosave-Entscheidung und die letzten 2.000 Diagnose-Einträge. Die
  Kopie ist nur Fallback: Wurde eine Datei außerhalb der App geändert, gilt immer die Datei
  (`app/file-sync.js`). Verglichen wird beim Start, bei der Rückkehr ins Fenster und vor jedem
  Schreiben; eigene ungespeicherte Änderungen landen dann in `<name>-konflikt-<zeit>.csv`.
- **Browser** (localStorage): nur Ansichtseinstellungen (Design, Spalten, eingeklappter
  Rechenblock, Branch der Stammdaten, Schrift, Gliederung, Tutorial/Assistent gesehen) und je
  Bestand die aufgeklappten Gruppen, die Position und den Zellcursor.


**Nutzerdaten gehören nicht ins Repository.** Die `.gitignore` in diesem Ordner schließt `*.csv`
und `*.ods` aus; den Arbeitsordner am besten ganz außerhalb des Checkouts anlegen.

## Dateiformate

### `collection.csv` (eigener Bestand)

CSV nach RFC 4180, UTF-8, jedes Feld in Anführungszeichen, eine Zeile je Variante (Id + Edition +
Language + Art Treatment):

```
Set,Id,Rarity,Metatype,Talent1,Talent2,Class1,Class2,Type1,Type2,Sub1,Sub2,Sub3,Name,
Backside Name,Translated Name,Translated Backside Name,Art Treatment,Pitch,
Playset,ST,RF,CF,GF,Edition,Language,First In,Peculiarity,Note,Overrides
```

(im Original eine Zeile). Die Reihenfolge ist **dieselbe wie in der Tabelle der Anwendung**
(ohne die berechneten Spalten): Es gibt nur eine Spaltenliste, und die Datei sieht in einer
Tabellenkalkulation aus wie in der App. Seit Issue #69 zeigt die Tabelle die Bestandteile einer
Art zusammengelegt in einer Zelle (Talent, Class, Type, Subtype, Name mit Übersetzung,
Backside Name; `model.COMBINED_COLUMNS`), jeweils an der Stelle der ersten Einzelspalte; die
Datei behält die Einzelspalten, und in der Spaltenauswahl sind sie weiter einblendbar. Sie kann sich mit der Ansicht ändern (zuletzt mit
Issue #62: `Edition`, `Language` und `First In` hinter die Mengen). Dateien
älterer Versionen mit anderer Reihenfolge werden über die Spaltennamen gelesen; beim nächsten
Speichern schreibt die Anwendung die aktuelle Reihenfolge.

**`collection.csv` ist keine unterstützte Schnittstelle für externe Tools.** Sie kann als
Quelle herhalten, es gibt aber keine bekannten Abhängigkeiten und keine Zusage zu Aufbau oder
Reihenfolge. Für unterstützte externe Tools gibt es stets eine eigene Exportdatei, die aus dem
Bestand aufbereitet wird (Fabrary, Cardmarket).

Metatype bis Sub3 folgen der
Typzeile der Karte (Regelwerk 2.14.1); die Spalte `Talent` bis 2.0.4.0 wird beim Lesen in
`Talent1` und `Talent2` aufgeteilt. `First In` ist der Set-Code des Sets, in dem die Karte zuerst
erschien; seit Issue #51 kommt er aus den Stammdaten (frühestes Erscheinungsdatum, bei gleichem
Datum das größere Set, Sets ohne Datum zuletzt). Ein leerer Wert wird beim Laden ergänzt, ein
abweichender bleibt als `Overrides`-Eintrag `First In` erhalten.
`ST`, `RF`, `CF`, `GF` sind die Mengen je Foiling (Standard, Rainbow,
Cold, Gold). `Edition` ist `Alpha`, `First`, `Unlimited` oder leer (Sets ohne Editionen),
`Language` die Sprache (`EN`, `DE`, `FR`, `ES`, `IT`, `JP`; nie leer, Standard `EN`). Bis 2.5.0
stand die Sprache in `Edition`; Dateien ohne die Spalte `Language` werden beim Lesen umgestellt
(Sprache wandert nach `Language`, alle anderen Zeilen werden `EN`), ebenso die 1.0-Tabelle beim
ODS-Import. Alle Werte bleiben so erhalten, wie sie in der Datei stehen; ungültige Zahlen werden
gemeldet und rot markiert, aber nicht verändert. Zusätzliche Spalten bleiben erhalten.
`Overrides` listet (mit `;` getrennt) die Stammdatenspalten einer Zeile, die bewusst lokal
geändert wurden. Dateien von 2.0.0.0 ohne diese Spalte lassen sich weiter öffnen.

**Playset** ist seit 2.0.3.0 eine Stammdatenspalte (Legendary 1, Helden/Ausrüstung/Token 1,
Evo-Ausrüstung 3, einhändige Waffen 2, andere Waffen 1, Chi 1, sonst 3). Beim Laden wird ein
abweichender Wert aus einer älteren Datei als `Overrides`-Eintrag `Playset` markiert und nicht
verändert; ein leerer Wert wird aus den Stammdaten ergänzt.

### `<name>-log.csv` (Änderungsprotokoll)

Spalten `Time, Action, Id, Name, Variant, Column, Old, New`; die letzten 1.000 Einträge.

### Fabrary

- **Import:** der Sammlungsexport aus Fabrary. Zeilen mit Menge werden zu Bestand; die
  Foilings werden zu `ST`/`RF`/`CF`/`GF` zusammengefasst.
- **Export:** Die Zeilen kommen aus den Stammdaten von the-fab-cube, der Quelle der Wahrheit:
  jede Karte in jeder Variante und jedem Foiling, das es gibt, aus allen Sets. *Have* und
  *Extra for trade* sind nie leer; fehlende Karten bekommen `0`, damit Fabrary sie als fehlend
  zeigt. Identifier (Name + Pitch ohne Sonderzeichen), Name und Setname wie im alten Tool;
  bei mehreren Art Treatments gilt Alternate Art vor Alternate Border vor Alternate Text vor
  Full Art vor Extended Art, „Micro Text Box“ wird zu „Extended Art“. Sprachvarianten werden
  zusammengezählt. „Extra for trade“ wird nach den Regeln des alten Tools berechnet.
  Bestandszeilen, deren Variante oder Foiling die Stammdaten nicht kennen, werden gemeldet und
  nicht geraten.
- **Fabrary-Zuordnung** (Nachtrag zu Issue #17): Wo Fabrary Set-Namen, Identifier oder
  Treatments anders schreibt, ersetzt der Export sie nach einer Zuordnung. Mitgeliefert ist
  `reference/fabrary-map.js`, erzeugt aus einem Fabrary-Export (z. B. volle Treatment-Liste
  „Alternate Art, Alternate Border, Extended Art“, Identifier ohne Punkte, „Promos“ statt
  der Promo-Setnamen). Eigene Einträge je Bestand stehen in `<bestand>-config.json` und gehen
  vor. Der Dialog *Zuordnung …* zeigt beides, nimmt eigene Werte auf und gleicht mit einem
  Fabrary-Export ab (eindeutige Funde vorausgewählt, unklare zur Wahl).

### `cardmarket-prices.json` (Cardmarket-Preise, Issue #94)

Liegt im Arbeitsordner (ohne Arbeitsordner an einem selbst gewählten Ort) und nie im
Repository. Die App erzeugt sie aus Cardmarkets öffentlicher Preisliste `price_guide_16.json`,
die der Nutzer im Browser herunterlädt und in *Preise → Aktualisieren …* auswählt (die App
greift nicht selbst auf Download-Ordner zu; Cardmarket erlaubt keinen Abruf aus der Seite):

```json
{
  "version": 1,
  "priceGuide": "2026-10-28T02:45:41+0100",
  "imported": "2026-10-28",
  "prices": { "600569": [0.14, 0.32] },
  "corrections": { "WTR005|Unlimited|Rainbow|": [600570, "confirmed"] }
}
```

`prices` hält je Cardmarket-Produkt-ID `[avg30, trend]` aller FaB-Einzelkarten (Kategorie 1601),
je Produkt statt je Variante, damit eine bessere Zuordnung ohne neuen Import greift.
`corrections` sind eigene Angaben zur Zuordnung (`confirmed` = Produkt und Preis auf Cardmarket
geprüft, `manual` = andere ID eingetragen, ungeprüft und deshalb wie geschätzt); sie bleiben beim
Aktualisieren erhalten und gehen vor `reference/cardmarket-map.js`. Die geprüften lassen sich mit
`tools/build-cardmarket-map.mjs --local` in die mitgelieferte Zuordnung übernehmen. Die
Spalte *Wert* (berechnet, nicht in `collection.csv`) ist je Zeile die Summe aus Menge × Preis
über ST, RF, CF, GF; Preis = avg30, sonst trend. *↓ Preis* und *↑ Preis* (ebenfalls berechnet)
sind der niedrigste und höchste Preis je Karte unter den Foilings der Variante, unabhängig von
der Menge. Schlüssel je Foiling:
`Id|Edition|Foiling|Art Treatment` (Foiling leer = Standard, sonst `Rainbow`, `Cold`, `Gold`).

## Grenzen dieser Fassung

- Imports ersetzen den geöffneten Bestand (kein Zusammenführen).
- Cost, Power, Defense, Keywords, Artist, Legalität und Kartentext werden nur angezeigt,
  nicht in `collection.csv` gespeichert (Grundlage:
  `docs/konzept/Recherche-Spalten-2.0.4.0.md`).
- Dragon Shield und TCGplayer folgen später. Cardmarket-Preise sind eine Schätzung; geschätzte
  Zuordnungen und Deck-Karten ohne eigene Cardmarket-Expansion siehe `reference/README.md`.

## Aufbau

Klassische Skripte ohne Build-Schritt (ES-Module sind unter `file://` gesperrt), Reihenfolge
in `index.html`: `core.js` (Namensraum, Hilfen), `log.js` (Diagnose-Log), `notices.js`
(Hinweisbereich), `settings.js`, `reference/*.js` (Stammdaten), `csv.js`,
`reference-transform.js` (Umwandlung, Branch-URL, Bild-URLs), `model.js` (Bestand,
Stammdatenabgleich, Berechnung),
`file-sync.js` (Vorrang geänderter Dateien), `changelog.js`, `storage.js` (Dateien, Arbeitsordner, IndexedDB), `diagnosis.js` (Log-Datei
mit Rotation), `grid-filter.js`, `card-image.js` (Kartenbilder) und `grid.js` (Tabelle),
Importe/Exporte, `fabrary-map.js` (Fabrary-Zuordnung und Abgleich), `cardmarket-map.js`
(Cardmarket-Zuordnung: Schlüssel, Regeln des Build-Werkzeugs), `cardmarket-prices.js`
(Preisdatei, Wert einer Zeile), `cardmarket-sale.js` (Verkaufsseite auslesen, Zeilen im
Bestand finden),
`reference-update.js`, `tour.js` (Tutorial), `onboarding.js` (Einrichtungs-Assistent),
`app.js` (Oberfläche).

## Wartung

Für Entwickler; Node.js 18 oder neuer. Die Anwendung selbst braucht kein Node.js.

- `tools/build-reference.mjs`: erzeugt `reference/*.js` neu (siehe `reference/README.md`).
- `tools/build-fabrary-map.mjs`: erzeugt `reference/fabrary-map.js` aus einem Fabrary-Export
  (siehe `reference/README.md`).
- `tools/build-cardmarket-map.mjs`: erzeugt `reference/cardmarket-map.js` (Printing →
  Cardmarket-Produkt-ID) aus dem öffentlichen Katalog und der Preisliste von Cardmarket und
  übernimmt Korrekturen aus der App; berücksichtigt auch die Set-Branches von the-fab-cube
  (siehe `reference/README.md`).
- `tools/selftest.mjs`: automatische Prüfungen (CSV, ODS-Import, Fabrary-Import/-Export,
  Round-Trip, Fabrary-Zeilen aus den Stammdaten, Fabrary-Zuordnung, Cardmarket-Zuordnung,
  Cardmarket-Verkauf, Typzeilen-Zerlegung, `Overrides`, Stammdatenabgleich,
  Gruppen, Änderungsprotokoll, Erscheinungsdaten, Lückenfüllung, Übernehmen ohne Änderung
  des Bestands, Wertelisten, Platzhalter, Sets anzeigen und ausblenden, Playset, bearbeitbare Zellen,
  Grenzen von Protokoll und Diagnose-Log, Spaltenreihenfolge, Kartenbilder, Branch-URL,
  Vorrang geänderter Dateien, Zeilenlänge):
  `node tools/selftest.mjs <altes.ods> <fabrary-export.csv> [Ordner mit Quell-CSVs]
  [--fabrary-current <aktueller Fabrary-Export.csv>]`. Die GitHub Action ruft ihn mit
  `docs/example.ods` und `docs/Fabrary Export Beispiel.csv` auf. Zusätzlich wird die
  Fabrary-Zuordnung an einem aktuellen Fabrary-Export geprüft: an der Datei am festen lokalen
  Ort `.ignore/ressources/fabrary-export.csv` (im Wurzelordner der Repository, von Git
  ignoriert, weil sie die eigene Sammlung enthält) oder an einer anderen Datei per
  `--fabrary-current`. Ohne beides werden diese Prüfungen übersprungen (so in der Action).
  Die Datei vor jedem Release mit dem neuesten Sammlungsexport aus Fabrary überschreiben.
