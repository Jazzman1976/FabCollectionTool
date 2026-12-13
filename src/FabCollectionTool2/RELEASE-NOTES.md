# Release Notes FabCollectionTool 2

Versionsschema **Major.Minor.Release** (seit 2.4.0; bis 2.3.1.0 mit vierter Stelle *Build*,
die nie genutzt wurde). Eine neue Version entsteht als Branch `release/<Version>` von
`develop`. Jede Erweiterung oder Korrektur auf dem Release-Branch erhöht die dritte Stelle
(z. B. 2.4.0 → 2.4.1). Nach dem Test wird der Branch nach `main` gemergt (Veröffentlichung als
GitHub Page, Tag) und danach zurück nach `develop`.

## 2.11.1 – 13.12.2026

### Korrigiert
- **Geänderte Dateien haben immer Vorrang.** Hattest du Bestand oder Konfiguration außerhalb der
  Anwendung geändert, konnte ein älterer Stand aus dem Browser sie wieder überschreiben.
  - Die Anwendung vergleicht jetzt beim Start, bei der Rückkehr in ihr Fenster und vor jedem
    Speichern mit den Dateien. Sind sie neuer, lädt sie die Dateien neu. Der Dialog „Datei wurde
    außerhalb geändert“ entfällt.
  - Hast du gleichzeitig in der Anwendung etwas geändert, gilt trotzdem die Datei. Dein Stand
    liegt dann als `collection-konflikt-<Zeit>.csv` im Arbeitsordner, und ein Hinweis nennt die
    Änderungen.
  - Eine nicht lesbare Datei wird nicht überschrieben.
  - Die Kopie im Browser bleibt als Sicherheit, z. B. für Änderungen, die noch nicht gespeichert
    waren.
- Neue Stammdaten füllen beim Laden leere Felder (z. B. „First In“). Das galt bisher als eigene
  Änderung und löste das Überschreiben aus.
- Nach dem Start kommen auch Protokoll und Konfiguration aus den Dateien. Die Warnung bei einem
  doppelten Cardmarket-Verkauf kennt damit auch Einträge aus einer anderen Sitzung.

### Entwicklung
- Neue Datei `app/file-sync.js`, dazu Prüfungen im Selbsttest.

## 2.11.0 – 13.12.2026

### Neu
- **Cardmarket-Verkauf austragen** (#116): *Bestand → Verkauf austragen …* nimmt die Karten eines
  Verkaufs in einem Schritt aus dem Bestand.
  - Den Text der Verkaufsseite von „Sale #…“ bis zur letzten Karte kopieren und einfügen. Eine
    Vorschau zeigt je Karte die Menge vorher und nachher; erst *Austragen* ändert etwas.
  - Passen mehrere Zeilen deines Bestands, z. B. verschiedene Sprachen, wählst du die richtige.
    Geraten wird nichts, und keine Menge geht unter 0.
  - Jeder Eintrag im Protokoll heißt „Verkauf #…“ mit der Bestellnummer. Fügst du denselben
    Verkauf noch einmal ein, warnt die Vorschau mit Tag und Karten (soweit das Protokoll
    zurückreicht). Einen stornierten Verkauf nimmst du dort mit *Rückgängig* zurück.
  - Name und Adresse des Käufers liest die Anwendung nicht aus, der Text wird nicht gespeichert.
  - Optional kopiert das Userscript
    [„Cardmarket copy order details“](https://gist.github.com/Jazzman1976/ac5d60159deb757b82128cb986002c0d)
    den Verkauf mit einem Klick und liefert die Sprache der Karten mit.

### Geändert
- **Stammdaten aus dem neuesten Branch** (#118): Standard ist jetzt `outbreak` statt `develop`.
  the-fab-cube übernimmt neue Sets erst Monate später nach `develop`; der neueste Branch enthält
  alle anderen. Wer „develop (Standard)“ gewählt hatte, wechselt automatisch. Gibt es den
  Standard-Branch einmal nicht mehr, lädt die Anwendung `develop`.
- **Import aus Fabrary:** Nennt Fabrary ein Treatment anders als die Stammdaten, trägt der
  Import das der Stammdaten ein. Sonst würde der nächste Export diese Zeilen auslassen.

### Korrigiert
- **Rückgängig** geht jetzt auch, wenn die letzte Karte einer Zeile ausgetragen wurde und die
  Zeile wieder grau (○) ist. Bisher hieß es „wurde inzwischen geändert“.

### Stammdaten
- the-fab-cube `outbreak` auf `f30ed31` vom 30.11.2026 (#118): 12.196 statt 11.243 Drucke.
  - *Usurp the Shadow Throne* (IAR) ist vollständig. Neu sind u. a. *Armory Deck – Malice* (AMA)
    und die Silver-Age-Decks SAT und SBW.
  - Auch das noch nicht erschienene *Outbreak* (OBK) ist enthalten. Seine Daten können sich
    noch ändern.
- Fabrary-Zuordnung neu (Fabrary-Export vom 12.12.2026): Fabrary hat rund 60 Varianten umbenannt,
  dazu kommen die neuen Sets.
- Cardmarket-Zuordnung unverändert (Stand 28.10.2026).

### Entwicklung
- Neue Datei `app/cardmarket-sale.js`. `tools/build-reference.mjs` verlangt jetzt auch den Branch.
- Selbsttest: Cardmarket-Verkauf, Standard-Branch, umbenannte Treatments beim Fabrary-Import.

## 2.10.2 – 11.12.2026

### Geändert
- **Reiter Meldungen und Protokoll zählen nur Neues** (#109): Neue Meldungen holen den Reiter
  nicht mehr nach vorn und klappen den Bereich nicht mehr auf. Stattdessen zählt eine Zahl am
  Reiter die Einträge, die du noch nicht gesehen hast. Sie steht wieder auf null, sobald du
  den Reiter ansiehst. Ist ein Fehler darunter, ist die Zahl rot und hat ein Ausrufezeichen
  („! 3“). Meldungen, die sagen, dass etwas gescheitert ist, gelten als Fehler.
- Beim Protokoll zählt die Zahl nur Änderungen, während es nicht zu sehen ist. Dahinter steht
  wie bisher „· n offen“ für Einträge, die noch nicht in der Protokolldatei stehen. Die Zahl
  gilt für die laufende Sitzung; was beim Öffnen geladen wird, gilt als gesehen.

### Stammdaten
- the-fab-cube `develop` auf `cd479c9` vom 30.11.2026 (#112):
  - **Armory Deck – Dr. Mortimer** (AMO) mit 27 Drucken.
  - Promo **Savor Bloodshed** LGS459 (Cold Foil, Alternate Art, Extended Art).
  - Korrigierte Typzeile bei *Comet Collision*.
- Fabrary-Zuordnung: LGS459 mit Fabrarys Treatment.
- Cardmarket-Zuordnung unverändert (Stand 28.10.2026); AMO hat deshalb noch keine Preise.

## 2.10.1 – 28.10.2026

### Geändert
- **Cardmarket-Preise für Sets aus Vorschau-Branches** (#103): Neue Sets stehen bei
  the-fab-cube lange in eigenen Branches, bevor sie nach `develop` kommen. Die mitgelieferte
  Cardmarket-Zuordnung berücksichtigt diese Branches jetzt. Wählst du bei den Stammdaten
  z. B. `usurp-the-shadow-throne` oder `outbreak`, zeigen auch die neuen Sets Preise. Bisher
  hatte etwa *Usurp the Shadow Throne* (IAR) keinen einzigen Preis.

### Stammdaten
- the-fab-cube `develop` unverändert auf `b121866` vom 16.10.2026.
- Cardmarket-Zuordnung neu (Katalog vom 28.10.2026, Preisliste vom 28.10.2026), mit den Sets
  aus den Branches `outbreak` (`f954ebc`) und `usurp-the-shadow-throne` (`74f8b5f`): AMA, AMG,
  IAR, OBK, SAT, SBW, SFC und SLV. IAR ist zu 96 % zugeordnet.

### Entwicklung
- `tools/build-cardmarket-map.mjs` lädt zusätzlich alle Branches von the-fab-cube außer
  `develop` und `main` und nimmt ein Set aus dem Branch mit den meisten Drucken davon
  (`FCT.cardmarketMap.mergeReference`). Neue Optionen `--branches <a,b>` und `--no-branches`.
- Selbsttest: Zusammensetzen der Stammdaten aus Branches.

## 2.10.0 – 28.10.2026

### Neu
- **Wert der Sammlung mit Cardmarket-Preisen** (#95, #93, #94):
  - Neue Spalte **Wert**: je Zeile Menge × Cardmarket-Preis (30-Tage-Durchschnitt,
    ersatzweise Trend), zusammengezählt über ST, RF, CF und GF. Unten in der Statuszeile
    stehen der Wert des ganzen Bestands, bei Filtern zusätzlich der angezeigten Zeilen, und das
    Datum der Preise.
  - Daneben **↓ Preis** und **↑ Preis**: der niedrigste und der höchste Preis je Karte unter
    den Foilings der Variante, unabhängig von der Menge.
  - `≈` heißt geschätzte Zuordnung, `?` eine Menge ohne Preis. Die Beträge sind blau wie alles
    Anklickbare. Überfahren zeigt eine Vorschau mit Tabelle je Foiling (Menge, Preis je Karte,
    Summe, Zuordnung); ein Klick oder die Leertaste öffnet die Cardmarket-Zuordnung.
  - **Preise holen:** Gruppe *Preise* → *Aktualisieren …* → Link `price_guide_16.json`
    anklicken (der Browser lädt Cardmarkets Preisliste herunter) → *Datei auswählen …*. Die
    App speichert die Preise in `cardmarket-prices.json` im Arbeitsordner (für alle Bestände
    darin). `collection.csv` ändert sich dadurch nie, und die Preise bleiben auf deinem
    Rechner. Es gibt keine Erinnerungen, nur das Datum der Preise wird angezeigt.
  - **Zuordnung prüfen und korrigieren:** Das Cardmarket-Fenster zeigt je Foiling das Produkt
    mit Link zur Produktseite. *geprüft* heißt „Produkt und Preis auf Cardmarket
    nachgesehen“. Unter *andere ID* trägst du eine andere Produkt-ID ein; sie gilt als
    ungeprüft, bis du sie anhakst. Der Knopf mit der ursprünglichen ID und ↺ (z. B.
    „600570 ↺“) setzt zurück. Korrekturen stehen in `cardmarket-prices.json`.
  - Die mitgelieferte **Cardmarket-Zuordnung** (`reference/cardmarket-map.js`) ordnet 92 % der
    Drucke zu. Grundlage sind nur Cardmarkets öffentliche Dateien und the-fab-cube:
    - Eindeutige Fälle sind *sicher*.
    - Foilings einer Karte werden über den Preis unterschieden (Standard < Rainbow < Cold <
      Gold) und sind *geschätzt*.
    - Alpha bzw. First und Unlimited werden ebenfalls über den Preis getrennt: Unlimited ist
      billiger.

### Geändert
- **Kartenbild:** Die Vorschau sagt „Klicken für große Detailansicht“, das Symbol wird beim
  Überfahren unterstrichen und sitzt jetzt auf der Höhe der Nachbartexte (vorher etwas zu
  tief).

### Stammdaten
- the-fab-cube `develop` auf `b121866` vom 16.10.2026 (vorher `18b2d9d` vom 30.09.2026):
  geänderte Kartentexte bei *Line Crossers*, *Extinguish the Flames* und *Celebrant Broadsword*
  (#99).
- Cardmarket-Zuordnung neu (Katalog vom 27.10.2026, Preisliste vom 28.10.2026).
- Fabrary-Zuordnung: diesmal nicht gegen einen aktuellen Sammlungsexport geprüft (auf Elmars
  Wunsch ausgelassen); unverändert.

### Entwicklung
- `tools/build-cardmarket-map.mjs` erzeugt `reference/cardmarket-map.js`. Mit `--local`
  übernimmt es geprüfte Korrekturen aus der App.
- Neue Dateien: `app/cardmarket-map.js` (Schlüssel und Regeln der Zuordnung) und
  `app/cardmarket-prices.js` (Preisdatei, Wert einer Zeile).
- Raster (`app/grid.js`), neue Spaltenoptionen:
  - `decimal`: Sortieren und Filtern mit Nachkommastellen;
  - `open`: Klick oder Leertaste öffnet Details;
  - `hover`: eigenes Vorschaufenster statt Tooltip.
- `card-image.js`: `show()` für andere Inhalte im Vorschaufenster.
- Selbsttest: Cardmarket-Zuordnung (Datei und Regeln) und Preise (Preisdatei, Wert, Spanne,
  Aufräumen von Korrekturen).
- **Definition of Done** (#100): Ein Issue wird geschlossen, sobald das Feature getestet,
  dokumentiert und nach `develop` gemergt ist. Die Action für Merges nach `develop` schließt
  die Issues aus den `Closes`-Zeilen selbst. `CLAUDE.md` ist entsprechend angepasst, und es
  gibt dort eine Regel, dass Cardmarket-Preise nur lokal liegen.

## 2.9.1 – 04.10.2026

Ergänzung auf dem Release-Branch; 2.9.0 wurde nicht veröffentlicht.

### Geändert
- **Backside Name so breit wie Name:** Die Spalte *Backside Name* hat jetzt dieselbe feste
  Breite wie *Name* und verhält sich genauso – längere Texte enden mit „…“, der Tooltip der
  Zelle zeigt sie vollständig. Bisher war sie so breit wie ihr längster Inhalt. Auch die
  Einzelspalten *Backside Name* und *Translated Backside Name* sind so breit wie *Name* und
  *Translated Name*.

## 2.9.0 – 04.10.2026

### Neu
- **Dialog „Neue Zeile einfügen“** (#82): ＋ in den Aktionen übernimmt nichts mehr ungefragt
  von der Zeile darüber, sondern öffnet ein Fenster.
  - **Kartennummer** ist Pflicht. Der Haken „Nummer der Zeile darüber hochzählen“ belegt sie
    auf Wunsch vor (`MON062` → `MON063`).
  - Kennen die Stammdaten die Nummer, werden ihre Werte ausgefüllt (Name, Typen, Pitch,
    Playset …). Gibt es mehrere **Varianten** (Edition, Art Treatment), wählst du eine aus;
    Varianten, die du schon hast, sind gekennzeichnet.
  - Unter **„Aus der Zeile darüber übernehmen“** hakst du die Spalten an, deren Werte die
    neue Zeile bekommen soll. Bei bekannter Nummer haben die Stammdaten Vorrang; nur der
    Set-Name bleibt innerhalb desselben Sets der der Zeile darüber, damit die Zeile in ihrer
    Gruppe bleibt. Bei unbekannter Nummer gelten allein deine Haken. Mengen werden nie
    übernommen.
  - Der Browser merkt sich die Auswahl für das nächste Mal.
- **Mengen mit einem Klick** (#78): **−** und **+** erscheinen in den Mengenspalten schon,
  wenn die Maus über einer Zelle steht. Ein Klick zählt sofort; die Zelle muss nicht erst
  angeklickt werden.
- **Eingeklappte Rechenspalten zeigen *Have (total)*** (#80): Die schmale Spalte **Σ** ist
  nicht mehr leer, sondern zeigt je Zeile den Wert von *Have (total)*; die Farbe für „fehlt“
  und „Überschuss“ bleibt.

### Geändert
- **Bearbeiten vereinfacht** (#79):
  - Zellen der Tabelle lassen sich nur noch im **Editiermodus** bearbeiten – auch Zellen,
    die von den Stammdaten abweichen (≠) oder lokal geändert sind (✱). Ausgenommen sind wie
    bisher die **Mengen** und die **Notiz**: Sie bleiben immer bearbeitbar.
  - Im Editiermodus gilt für jede Zelle: erster Klick wählt sie, zweiter Klick oder
    <kbd>F2</kbd> bearbeitet sie. <kbd>Enter</kbd> geht weiter eine Zeile nach unten.
  - Die **ganze Zeile** bearbeitest du nur noch über den **Stift** in den Aktionen – das geht
    auch ohne Editiermodus und zeigt alle Werte neben den Stammdaten. Ein Klick auf das
    Statussymbol am Zeilenanfang wählt nur noch die Zeile aus.
  - Abweichende Zellen haben **orange Schrift** und sind nicht mehr unterstrichen (das sah
    wie ein Link aus).
- **Exklusiv mit Haken** (#76): Die Spalte zeigt **✓** statt „ja“. Ihr Filter ist kein
  Textfeld mehr, sondern die Auswahl mit Häkchen: *(leer)* und *ja*.
- **Peculiarity steht hinten** (#77): Die Spalte ist fast immer leer und steht jetzt zwischen
  *Exklusiv* und `Note` statt zwischen Name und Art Treatment. Werte, Auswahlliste, Filter
  und Rechnung sind unverändert.
- **`collection.csv` in neuer Spaltenfolge:** Die Datei folgt wie immer der Tabelle:
  `…, Translated Backside Name, Art Treatment, Pitch, Playset, ST, RF, CF, GF, Edition,
  Language, First In, Peculiarity, Note, Overrides`. Bestehende Bestände werden über die
  Spaltennamen gelesen (Info-Meldung „ältere Reihenfolge“) und beim nächsten Speichern in der
  neuen Reihenfolge geschrieben; an den Werten ändert sich nichts.

### Stammdaten
- Vor dem Release geprüft: the-fab-cube `develop` unverändert auf `18b2d9d` vom 30.09.2026.
- Fabrary-Zuordnung gegen den Sammlungsexport vom 03.10.2026 geprüft: unverändert.

### Entwicklung
- `CLAUDE.md`: Das Label „in development“ wird erst gesetzt, wenn ein Issue auf *In progress*
  geht.
- Raster (`app/grid.js`): neue Spaltenoptionen `display` und `tip` (Anzeige und Tooltip statt
  des Werts) und `summary` (Wert der eingeklappten Spaltengruppe).
- Selbsttest: Prüfungen *Editable cells* und *New row values* an das neue Verhalten
  angepasst; `model.commonValues` ist durch `model.variants` und `model.newRowValues` ersetzt.

## 2.8.0 – 03.10.2026

### Neu
- **Zusammengelegte Spalten** (#69, #72): Die Tabelle zeigt die Bestandteile einer Art in
  einer Zelle statt in vielen meist leeren Spalten – **Talent**, **Class**, **Type** und
  **Subtype** (z. B. „Demon Ally“) sowie **Name** mit der Übersetzung dahinter
  (`Name (DE: Übersetzter Name)`). *Backside Name* zeigt ebenso die Übersetzung der Rückseite
  und ist wie bisher nicht in der Standardansicht. Die Tabelle wird dadurch deutlich schmaler.
  - **Filtern:** Talent, Class, Type und Subtype haben den Häkchenfilter über die einzelnen
    Werte – „Runeblade“ findet die Karte auch, wenn es an zweiter Stelle steht. Die
    Namensspalten haben einen Textfilter über den angezeigten Text.
  - **Bearbeiten:** F2, Doppelklick oder Lostippen öffnet immer ein Fenster mit den
    Einzelfeldern der Zelle untereinander (z. B. Sub1, Sub2, Sub3) – wie *Zeile bearbeiten*,
    nur auf diese Felder beschränkt. <kbd>Entf</kbd> leert eine zusammengelegte Zelle nicht.
  - **Breite:** Die zusammengelegten Spalten sind so breit wie ihr längster Inhalt. *Name* ist
    fest so breit, dass rund 90 % der Namen hineinpassen; längere enden mit „…“, der Tooltip
    zeigt sie vollständig.
  - **Einzelspalten** (Talent1, Class2, Sub3, Translated Name …) gibt es weiter: unter
    *Spalten* im Abschnitt „Einzelspalten“. Eine gemerkte Spaltenauswahl wird einmalig
    umgestellt.
  - *Art Treatment* bleibt eine eigene, immer sichtbare Spalte mit Häkchenfilter; die Suche
    oben findet es jetzt ebenfalls.
  - **`collection.csv` ändert sich nicht:** Die Datei behält ihre Einzelspalten in derselben
    Reihenfolge.

### Geändert
- **„Sets anzeigen“ statt „Sets aufnehmen“** (#67): Welche Sets die Tabelle zeigt, ist nur
  noch eine Frage der Ansicht und ändert die Bestandsdatei nie. Der Dialog *Sets in der Liste
  anzeigen* hat eine Liste aller Sets (neueste zuerst, Suche, „nur angezeigte“); der Haken
  bedeutet „in der Tabelle anzeigen“, daneben steht, wie viele Zeilen du davon hast.
  - **Sets ausblenden:** Auch ein Set mit Zeilen lässt sich abhaken. Es verschwindet aus der
    Tabelle; die Zeilen bleiben unverändert in `collection.csv`, zählen weiter in *Have /
    Need / Left (total)* und gehen weiter in den Fabrary- und Cardmarket-Export. Wieder
    anhaken bringt alles zurück.
  - Die Statuszeile nennt ausgeblendete Sets mit Zeilen („2 Sets ausgeblendet“). Führt *Zur
    Zeile* oder *Rückgängig* im Protokoll zu einer ausgeblendeten Zeile, bietet ein Hinweis
    *Set anzeigen* an.
  - Die Auswahl steht in `<bestand>-config.json` (`hiddenSets`, nur wenn es welche gibt).
  - **Entfallen:** „Als Zeilen mit leeren Mengen in den Bestand schreiben“. Eine Zeile entsteht
    weiter, sobald du eine Menge einträgst.

### Stammdaten
- Vor dem Release geprüft: the-fab-cube `develop` unverändert auf `18b2d9d` vom 30.09.2026.
- Fabrary-Zuordnung gegen den Sammlungsexport vom 03.10.2026 geprüft: unverändert.

### Entwicklung
- `CLAUDE.md`: Die Tabelle darf Bestandteile einer Art zusammengelegt zeigen; die CSV behält
  die Einzelspalten.
- Selbsttest: neue Prüfungen *Combined columns*, *Hide a set with rows*, *Show a hidden set
  again* und *Show and hide a set without rows*.

## 2.7.0 – 03.10.2026

### Verbessert
- **Detailspalten hinter dem Rechenblock** (#62): `Edition`, `Language`, `First In` und
  *Exklusiv* stehen jetzt hinter *Left (total)* und vor `Note`. Direkt nach `Id` und dem
  Kartenbild folgt wieder `Rarity`, sodass Mengen und *Have / Need / Left* ohne Scrollen im
  Bild sind. `Edition` und `Language` bleiben immer sichtbar, nur weiter rechts; der Tooltip
  am ○ nennt den Unterschied einer Variante weiterhin.

### Geändert
- **`collection.csv` in neuer Spaltenfolge:** Die Datei folgt wie immer der Tabelle:
  `Set, Id, Rarity, …, Playset, ST, RF, CF, GF, Edition, Language, First In, Note, Overrides`.
  Bestehende Bestände werden über die Spaltennamen gelesen (Info-Meldung „ältere
  Reihenfolge“) und beim nächsten Speichern in der neuen Reihenfolge geschrieben; an den
  Werten ändert sich nichts.
- **`collection.csv` ist keine Schnittstelle für externe Tools.** Sie kann als Quelle
  herhalten, es gibt aber keine Zusage zu Aufbau oder Reihenfolge. Für unterstützte externe
  Tools gibt es stets eine eigene Exportdatei (Fabrary, Cardmarket).

### Stammdaten
- Vor dem Release geprüft: the-fab-cube `develop` unverändert auf `18b2d9d` vom 30.09.2026.

### Entwicklung
- **Board:** neue Spalten *Changes requested* (Rückmeldung aus dem Test) und *Closed*
  (veröffentlicht, abgelehnt oder nicht reproduzierbar). *Done* heißt: nach `develop` gemergt,
  aber noch nicht veröffentlicht; das Issue bleibt bis zum Release offen.
- Die Action `note-merge-on-develop.yml` (bisher `close-issues-on-develop.yml`) vermerkt den
  Merge nach `develop` nur noch als Kommentar im Issue und schließt es nicht mehr.
- `CLAUDE.md`: Regeln für den Release-Abschluss nach Elmars Freigabe (Merges, Tag, Aufräumen,
  Issues schließen und auf *Closed* setzen).
- Selbsttest: Prüfung „Column order“ um die neue Spaltenfolge erweitert.

## 2.6.0 – 03.10.2026

### Neu
- **Edition und Sprache getrennt** (#53): `Edition` enthält nur noch *Alpha*, *First* oder
  *Unlimited* und ist bei Sets ohne Editionen leer. Die Sprache steht in der neuen Spalte
  **`Language`** direkt dahinter (EN, DE, FR, ES, IT, JP) und ist nie leer; ohne Angabe gilt
  EN. Beide Spalten lassen sich getrennt filtern.
  - **Bestehende Bestände werden beim Öffnen umgestellt:** Stand in `Edition` eine Sprache,
    wandert sie nach `Language`; alle anderen Zeilen werden EN. Eine Meldung nennt die Zahl
    der Zeilen. Beim nächsten Speichern hat `collection.csv` die neue Spalte
    (`Set, Edition, Language, Id, …`) – **wichtig für externe Tools, die die Datei lesen**.
    Dasselbe gilt für den Import der 1.0-Tabelle.
  - Zeilen aus den Stammdaten (○, *Sets aufnehmen*, Fabrary-Import) sind EN; eine neue Zeile
    übernimmt die Sprache der Zeile darüber.
- **Exklusive Karten erkennen** (#54): Die neue Spalte **Exklusiv** (hinter `First In`) zeigt
  *ja*, wenn es eine Karte nur in einem einzigen Set gibt – kein Reprint, auch nicht als
  Promo. Der Schnellfilter **„Exklusiv (nur in einem Set)“** zeigt nur diese Karten; zusammen
  mit dem Filter `>0` auf *Need (set)* findest du die, die dir noch fehlen. Die große
  Bildansicht nennt die Exklusivität ebenfalls. Die Spalte ist nur Anzeige und steht nicht
  in `collection.csv`.

### Verbessert
- **`First In` kommt aus den Stammdaten** (#51): Die Spalte ist jetzt immer gefüllt – mit dem
  Set-Code des Sets, in dem die Karte zuerst erschien (frühestes Erscheinungsdatum; bei
  gleichem Datum das größere Set, z. B. `MON` vor `CHN`; Sets ohne Datum zuletzt). Bisher
  blieb sie bei Zeilen aus den Stammdaten leer.
  - **Reprints sind hervorgehoben:** Weicht `First In` vom eigenen Set ab, steht der Wert in
    Akzentfarbe und fett; sonst ist er gedämpft.
  - Von Hand eingetragene Werte, die von den Stammdaten abweichen, bleiben erhalten und werden
    als lokale Änderung (✱) markiert. *Stammdaten → Übernehmen …* holt den Stammdatenwert.
  - Folge für den Fabrary-Export: „Extra for trade“ erkennt Reprints jetzt auch in Zeilen,
    deren `First In` bisher leer war.
- **Tastatur springt nicht mehr in die Bildmitte** (#52): Beim Bewegen mit Pfeiltasten, Tab
  oder Bild auf/ab bleibt die Liste stehen, solange die aktive Zelle sichtbar ist, und scrollt
  erst am oberen oder unteren Rand zeilenweise mit. Nur ein Sprung zu einer Zeile außerhalb
  des Bildes (z. B. Klick auf eine Meldung) zeigt sie weiter mittig.
- **Filter und Gliederung hinter Hilfe** (#50): Die Werkzeugleiste ist nur noch eine Leiste.
  Die Gruppen *Filter* und *Gliederung* folgen direkt auf *Hilfe* und brechen erst um, wenn
  der Platz fehlt – die Tabelle bekommt eine Zeile mehr Höhe.

### Geändert
- **Cardmarket-Export:** „Setname und Edition“ hängt nur noch eine echte Edition an (Alpha,
  First, Unlimited). Die Sprache (bisher z. B. „ - EN“) entfällt am Zeilenende.
- ***Leere Zeilen entfernen*** erfasst jetzt auch EN-Zeilen ohne Menge und Notiz sowie Zeilen,
  die außer `First In` nichts Eigenes haben. Zeilen in einer anderen Sprache bleiben immer.
- Das Protokoll nennt die Sprache in der Variante (z. B. „Alpha, EN“).

### Stammdaten
- Vor dem Release geprüft: the-fab-cube `develop` unverändert auf `18b2d9d` vom 30.09.2026.

### Entwicklung
- Selbsttest: neue Prüfungen „First In from reference data“, „Exclusive cards“ und „Edition
  and language“.
- Release Notes aller veröffentlichten 2.x-Versionen stehen zusätzlich in der `README.md` im
  Wurzelordner.

## 2.5.0 – 30.09.2026

### Neu
- **Details und Reprints in der großen Bildansicht** (#26): Neben dem großen Kartenbild (in
  einem schmalen Fenster darunter) stehen jetzt
  - die **Karte**: Typzeile, Cost, Power, Defense, Keywords und wo sie nicht legal ist;
  - **Diese Variante**: Set mit Erscheinungsdatum, Edition, Art Treatment, Seltenheit,
    Artist, Foilings und deine Mengen;
  - **Alle Varianten und Reprints** der Karte aus allen Sets, neueste zuerst, jeweils mit
    deinem Bestand und zusammen im Verhältnis zum Playset. Ein Klick auf eine Kartennummer
    zeigt Bild und Details dieser Variante.
- **Shift+→ / Shift+← ändern Mengen** (#37): In den Spalten ST, RF, CF, GF und Playset zählen
  sie wie Shift+↑ / Shift+↓ bzw. + / − eins hoch oder runter. In anderen Spalten bewegen sie
  weiter den Zellcursor, auf einer Set-Zeile klappen sie weiter alle Gruppen des Sets auf/zu.

### Verbessert
- **← / → beim Bearbeiten** (#39): Wie in Tabellenprogrammen übernehmen die seitlichen
  Pfeiltasten den Wert und springen in die Nachbarzelle, wenn du durch Tippen zu bearbeiten
  begonnen hast. Mit F2 oder Doppelklick bewegen sie zuerst die Einfügemarke und verlassen die
  Zelle erst am Anfang bzw. Ende des Textes.
- **Farbkennung nur im Rechenblock** (#36): Rot (fehlt zum Playset) und Grün (mehr als ein
  Playset) färben nur noch die Spalten *Have (set)* bis *Left (total)*, eingeklappt die Spalte
  Σ. Kartenbild, Typen, Cost … Kartentext bleiben neutral. Der Balken am Zeilenanfang bleibt.
- **Gruppen-Knöpfe links** (#38): Im Set-Kopf liegen Auf/zu-Pfeil, **⊞** und **⊟** jetzt
  zusammen am linken Rand. Der Titel bleibt mittig.
- **Cardmarket: „Set am Zeilenende: nicht anhängen“ auch bei „fehlend je Set“** (#35): Die
  Option war bisher abgeschaltet. Jetzt ist sie wählbar; die Mengen einer Karte aus allen
  gewählten Sets stehen dann zusammengezählt in einer Zeile.

### Korrigiert
- Gruppenzeilen: Beim waagerechten Scrollen blieben Titel und Knöpfe nicht im sichtbaren
  Bereich, sondern wanderten mit der Tabelle aus dem Bild (#38).

### Stammdaten
- the-fab-cube `develop` auf `18b2d9d` vom 30.09.2026 (vorher `e56071b` vom 21.08.2026):
  Power von Hyper Inflation (Yellow 3, Blue 2), Fähigkeitstext von Redwood Hammer, Keyword
  „Go again“ bei Meganetic Lockwave und Hyper Scrapper; die Variante FAB407 Gold Foil hat
  the-fab-cube entfernt.

### Entwicklung
- **Fester Ort für den aktuellen Fabrary-Export** (#31): `.ignore/ressources/fabrary-export.csv`
  (von Git ignoriert, auch per `.gitignore` der Repository). Selbsttest und
  `tools/build-fabrary-map.mjs` nehmen die Datei automatisch; `--fabrary-current` nur noch für
  eine andere Datei. Ohne Datei (z. B. in der Action) werden diese Prüfungen übersprungen.
- Selbsttest: neue Prüfungen „Cardmarket per set without set name“ und „Card reprints“.

## 2.4.0 – 29.09.2026

### Neu
- **Set-Gruppen gemeinsam auf- und zuklappen** (#27): Im Kopf jedes Sets öffnet **⊞** das
  Set mit allen Talent/Class-Gruppen darunter, **⊟** schließt alle Gruppen und lässt das Set
  offen – wie die Gliederung 3 bzw. 2, aber nur für dieses Set. Auf der Set-Zeile geht das
  auch mit **Shift+→** / **Shift+←**. Der Zustand wird gemerkt wie jedes Auf- und Zuklappen.

### Verbessert
- **Leere Abweichungen sichtbar** (#25): Ein leeres Feld, das von den Stammdaten abweicht,
  zeigt in der Tabelle **„[leer]“** in der Farbe der Markierung (orange, lokal geändert
  violett). Im Zeilendialog steht „[leer]“ in der Spalte *Stammdaten*, wenn dort nichts steht,
  und als Platzhalter eines geleerten Felds. „[leer]“ ist nur eine Anzeige: Es wird nie
  gespeichert, kopiert, gesucht oder exportiert.

### Entwicklung
- **Versionsnummer dreistellig**: *Major.Minor.Release*, die ungenutzte Build-Stelle entfällt.
- `CLAUDE.md` im Wurzelordner hält die Arbeitsregeln fest (Sprache, Code, Board, GitFlow,
  Release, Selbsttest), damit jede Sitzung – auch ein Cloud-Agent – gleich arbeitet.
- Stammdaten vor dem Release geprüft: the-fab-cube `develop` unverändert auf `e56071b`.

## 2.3.1.0 – 29.09.2026

### Korrigiert
- **Veröffentlichung von 2.3.0.0**: Die GitHub Action hat die Page nicht erneuert, weil drei
  Prüfungen des Selbsttests einen aktuellen Fabrary-Export brauchten, den die Action nicht hat
  (er liegt bewusst nicht im Repository). Die App selbst ist unverändert. Diese Version
  enthält alles aus 2.3.0.0.

### Entwicklung
- Selbsttest: Die Prüfungen der Fabrary-Zuordnung an einem aktuellen Fabrary-Export laufen
  nur noch mit `--fabrary-current <Datei>` (vor einem Release) und werden sonst übersprungen.
  Die Prüfung der eigenen Zuordnung braucht keine Fabrary-Datei mehr und läuft auch in der
  Action.

## 2.3.0.0 – 29.09.2026

### Neu
- **Fabrary-Export aus the-fab-cube** (#17): Der Export enthält jetzt **alle Karten** aus den
  Stammdaten, jede Variante in jedem Foiling, das es gibt, aus allen Sets. Karten, die du nicht
  hast, stehen mit **0** darin, damit Fabrary sie als fehlend anzeigt. Das mitgelieferte
  Fabrary-Skelett entfällt. Bestandszeilen, deren Variante die Stammdaten nicht kennen, nennt
  der Bericht.
- **Fabrary-Zuordnung** (#17): Wo Fabrary anders benennt – Set-Namen, alle Treatments einer
  Variante („Alternate Art, Alternate Border, Extended Art“), Identifier ohne Punkte –, schreibt
  der Export Fabrarys Namen. Dafür bringt die App eine Zuordnung mit, erzeugt aus einem
  aktuellen Fabrary-Export. Karten wie ANQ006 (Fyendal's Spring Tunic) oder „Argh… Smash!“, die
  Fabrary bisher nicht erkannte, kommen jetzt an.
  - *Export → Zuordnung …* zeigt die Zuordnung je Set und je Variante. Eigene Einträge gehen
    vor und stehen in der Konfigurationsdatei des Bestands.
  - *Mit Fabrary-Export abgleichen …* liest eine Sammlungs-CSV von Fabrary und zeigt nur die
    Abweichungen zur geltenden Zuordnung: eindeutige angehakt, unklare zur Auswahl.
- **Sets aufnehmen ohne leere Zeilen** (#18): Die Varianten eines aufgenommenen Sets stehen
  standardmäßig nur grau (○) in der Tabelle. Erst eine Menge schreibt eine Zeile in die
  Bestandsdatei. Wie bisher als Zeilen mit leeren Mengen aufzunehmen, ist im Dialog wählbar
  (die Wahl wird gemerkt).
  - Werden alle Mengen einer Zeile geleert und hat sie sonst nichts Eigenes (Notiz,
    abweichendes Playset, lokale Änderung ✱), wird sie wieder grau.
  - *Bestand → Leere Zeilen entfernen …* räumt vorhandene leere Zeilen auf; ihre Sets bleiben
    gesammelt, Rückgängig ist möglich.
  - Sets, die du ohne Zeilen sammelst, lassen sich im Dialog *Sets aufnehmen* wieder aufgeben.
- **Konfigurationsdatei** (#18): `<bestand>-config.json` neben Bestand und Protokoll hält, was
  nicht in die CSV gehört: die ohne Zeilen gesammelten Sets und die eigene Fabrary-Zuordnung.
  Ohne Arbeitsordner merkt sich das nur der Browser.

### Verbessert
- **Einrichtungsassistent** (#3): Er kündigt an, welche Datei im nächsten Fenster gewählt wird,
  bevor sich das Dateifenster des Browsers öffnet, und nach einem Import das Speichern.
- **Doku zu den Stammdaten**: Abschnitt „Online geladen oder mitgeliefert“ erklärt, woher die
  Kartendaten kommen und was ohne Internet gilt.

### Entwicklung
- Stammdaten vor dem Release geprüft: the-fab-cube `develop` steht unverändert auf Commit
  `e56071b` (21.08.2026).
- Neues Wartungsskript `tools/build-fabrary-map.mjs` erzeugt die Fabrary-Zuordnung aus einem
  Fabrary-Export. Der Selbsttest prüft sie an einem aktuellen Fabrary-Export, der wie alle
  eigenen Daten außerhalb des Repositorys liegt.
- Pläne stehen nur noch als Kommentar im Issue, Abweichungen und Abnahme in der
  PR-Beschreibung. Neue Branches heißen `feature/issue-<n>-<kurzname>`.

## 2.2.0.0 – 28.09.2026

### Neu
- **Export nach Cardmarket** (#7): Der Button *Export → Cardmarket* erzeugt eine Wants-Liste
  der Karten, die für ein Playset noch fehlen. Sie wird bei Cardmarket unter Wants → „Add Deck
  List“ eingefügt. Im Dialog wählbar:
  - ein Set oder mehrere Sets zusammen, jeweils mit Anzahl der fehlenden Karten
  - Seltenheiten
  - Menge: fehlend gesamt oder je Set
  - Setname und Edition am Zeilenende
  - nur die Zeilen der aktuellen Ansicht
  
  Das Format entspricht dem des ersten Tools. Karten mit gleichem Namen und Pitch zählen
  zusammen, auch mit CC Label. Den Pitch schreibt der Export nur bei Karten, die es in
  mehreren Pitches gibt.
- **Pitch-Farben** (#4): Ein farbiger Punkt vor Red, Yellow, Blue und Purple, in der Tabelle
  und in der Filterliste der Spalte, im hellen und im dunklen Design.

### Korrigiert
- **Pitch „4“ heißt „Purple“** (#4): Lila Karten des neuesten Sets kamen mit dem Wert „4“ in
  Stammdaten und Bestand. Bestände und 1.0-Tabellen mit „4“ werden beim Laden umgestellt, dazu
  erscheint eine Info-Meldung.

### Entwicklung
- Arbeit über das Projekt-Board: Issues auf *Approved* sind freigegeben. Jedes Issue bekommt
  einen eigenen `feature/`-Branch mit PR nach `develop`.
- Eine GitHub Action schließt beim Merge nach `develop` die Issues, die im PR in einer eigenen
  Zeile mit „Closes“ genannt sind. Das Board setzt sie dann auf *Done*.

## 2.1.0.0 – 25.09.2026
Erste öffentliche Version als GitHub Page (<https://jazzman1976.github.io/FabCollectionTool/>).
Unterstützt wird Chrome (und Edge), Firefox nicht mehr.
