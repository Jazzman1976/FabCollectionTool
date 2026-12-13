/*
 * app.js - wiring of the user interface: state, toolbar, row actions, edit mode, reference
 * data, change log, view settings, status and messages.
 */
FCT.app = (function () {
    var util = FCT.util;
    var el = util.el;
    var model = FCT.model;
    var settings = FCT.settings;
    var changelog = FCT.changelog;
    var fileSync = FCT.fileSync;
    var withoutBom = fileSync.withoutBom;

    // Application state. The collection lives in its file; the browser keeps only a copy.
    var state = {
        collection: model.create(),
        file: null,            // { name, handle, inFolder } of the opened or last saved file
        folder: null,          // handle of the working folder (Chrome/Edge), see ensureFolder
        folderAccess: false,   // the browser allows writing into the working folder
        logHandle: null,       // file handle of the change log (Chrome/Edge), access checked
        logCandidate: null,    // remembered log file handle, access not yet checked
        dirty: false,
        shownRows: [],         // collection plus gap rows, as passed to the grid
        hiddenRows: [],        // rows of hidden sets: in the collection, but not shown (#67)
        rowsById: new Map(),   // rows of the collection per card number (see rebuild)
        editMode: false,
        writable: false,       // the opened file may be written without asking (autosave)
        openedText: null,      // file content when opened, offered as backup
        backupOffered: false,
        autosaveChoice: null,  // autosave decision for the open file: 'on', 'off' or null
        fileText: null,        // file content when last read or written (to notice changes)
        configText: null,      // content of the configuration file, likewise
        edits: 0,              // counts the changes, to notice new ones during a save
        saving: false,         // "Speichern" is writing the files
        fromCopy: false,       // shown from the browser copy, not yet connected to the file
        autosave: { timer: null, running: false, saved: null, error: '' },
        clipboard: null,       // copied row, see onAction('copy')
        reference: { info: null, online: false, loading: false, error: '' },
        // Cardmarket prices (issue #94): the read cardmarket-prices.json, and without
        // working folder the handle of the file chosen for it.
        prices: { file: null, handle: null }
    };
    var grid = null;

    function $(id) { return document.getElementById(id); }

    /*
     * Columns, in the order of collection.csv (model.COLUMNS), with the calculated columns
     * after the quantities. The default view shows the columns asked for in the feedback.
     * Widths are in em, so they follow the font size.
     */
    var DEFAULT_COLUMNS = ['Set', 'Id', '_image', 'Rarity', 'Metatype', '_talent', '_class',
        '_type', '_subtype', '_name', 'Art Treatment', 'Pitch', 'Playset',
        'ST', 'RF', 'CF', 'GF', '_haveSet', '_needSet', '_leftSet', '_haveTotal', '_needTotal',
        '_leftTotal', '_value', '_priceLow', '_priceHigh', 'Edition', 'Language', '_exclusive'];
    var WIDTHS = {
        Set: 12, Edition: 5.5, Language: 6, Id: 5.5, 'First In': 5, Rarity: 6.5, Metatype: 5,
        Talent1: 6.5,
        Talent2: 5, Class1: 7.5, Class2: 6.5, Type1: 7.5, Type2: 6, Sub1: 5.5, Sub2: 5,
        Sub3: 4.5, Name: 16,
        'Translated Name': 14, 'Backside Name': 16, 'Translated Backside Name': 14, Pitch: 5.5,
        Peculiarity: 7, 'Art Treatment': 8.5, Note: 15,
        _talent: 6, _class: 6.5, _type: 6.5, _subtype: 6.5, _name: 13.5, _backside: 13.5
    };
    // The name column has a fixed width instead of that of its longest content (review of
    // issue #69). Since the art treatment is a column of its own again (issue #72), 13.5em
    // hold 90 % of the rows of the example collection (docs/example.ods with its gaps; 90th
    // percentile 12.0em of text plus 1.2em of padding). Longer names end in "…", the tooltip
    // shows them in full. The back side is as wide as the name and behaves the same (2.9.1);
    // so are their single columns.
    var FIXED_WIDTH = ['_name', '_backside'];

    // Explanations of the combined columns (issue #69).
    var COMBINED_HINTS = {
        _talent: 'Talent1 und Talent2 in einer Zelle',
        _class: 'Class1 und Class2 in einer Zelle',
        _type: 'Type1 und Type2 in einer Zelle',
        _subtype: 'Sub1, Sub2 und Sub3 in einer Zelle',
        _name: 'Name, bei Sprachvarianten dahinter in Klammern die Übersetzung mit Sprache ' +
            '– z. B. „Name (DE: …)“',
        _backside: 'Name der Rückseite, dahinter in Klammern die Übersetzung mit Sprache'
    };
    var STEP_WIDTH = 5.5;

    // Columns that cannot be hidden: those that tell the variants apart.
    var FIXED_COLUMNS = model.VARIANT_COLUMNS;

    // Explanations shown when hovering over a column title (feedback on 2.0.5.0).
    var HINTS = {
        Edition: 'Alpha, First oder Unlimited; leer bei Sets ohne Editionen',
        Language: 'Sprache der Karte (EN, DE, …); ohne Angabe EN',
        'First In': 'Set, in dem die Karte zuerst erschien (aus den Stammdaten: frühestes ' +
            'Erscheinungsdatum). Hervorgehoben = Reprint aus einem anderen Set',
        ST: 'Standard: die regulären (Regular) Printings – bei Cardmarket heißen sie ' +
            '„Standard“',
        RF: 'Rainbow Foil',
        CF: 'Cold Foil',
        GF: 'Gold Cold Foil'
    };
    var CALC_WIDTH = 5.5;

    function calc(key) {
        return function (row) { return row._calc ? String(row._calc[key]) : ''; };
    }

    // Value of a field of the card of a row (reference data), e.g. 'cost'.
    function cardValue(field) {
        return function (row) {
            var printing = FCT.reference.printingFor(row);
            return printing ? printing.card[field] : '';
        };
    }

    // Functional text of the card of a row on one line, without the bold marks of the
    // reference data ("**Go again**").
    function cardText(row) {
        var printing = FCT.reference.printingFor(row);
        return printing ? printing.card.text.replace(/\*\*/g, '').replace(/\s*\n+\s*/g, ' ')
            : '';
    }

    // Pitch values get a coloured dot (issue #4); the text stays for filter, sort and search.
    var PITCH_CLASSES = { Red: 'pitch-red', Yellow: 'pitch-yellow', Blue: 'pitch-blue',
        Purple: 'pitch-purple' };

    function pitchClass(value) {
        return PITCH_CLASSES[value] || null;
    }

    // "First In" (issue #51): a reprint - first printed in another set than the row's own -
    // stands out, a first printing steps back. Without a row (filter list) nothing is marked.
    function firstInClass(value, row) {
        if (!value || !row) return null;
        return value === model.setCode(row.Id) ? 'first-print' : 'reprint';
    }

    function buildColumns() {
        var columns = model.COLUMNS.filter(function (key) {
            return model.columnKind(key) !== 'internal';
        }).map(function (key) {
            var numeric = model.NUMBER_COLUMNS.indexOf(key) >= 0;
            return {
                key: key, label: key, numeric: numeric, kind: model.columnKind(key),
                step: numeric, width: numeric ? STEP_WIDTH : WIDTHS[key] || 7,
                list: model.choices(key) !== null, hint: HINTS[key] || '',
                valueClass: key === 'Pitch' ? pitchClass : key === 'First In' ? firstInClass
                    : null
            };
        });

        // Calculated columns follow the quantities, as in the old spreadsheet.
        var calculated = [
            { key: '_haveSet', label: 'Have (set)', value: calc('haveSet') },
            { key: '_needSet', label: 'Need (set)', value: calc('needSet') },
            { key: '_leftSet', label: 'Left (set)', value: calc('leftSet') },
            { key: '_haveTotal', label: 'Have (total)', value: calc('haveTotal') },
            { key: '_needTotal', label: 'Need (total)', value: calc('needTotal') },
            { key: '_leftTotal', label: 'Left (total)', value: calc('leftTotal') }
        ].map(function (c) {
            c.numeric = true;
            c.kind = 'calc';
            c.group = 'calc';
            c.width = CALC_WIDTH;
            // The collapsed block shows "Have (total)" (issue #80).
            c.summary = c.key === '_haveTotal';
            return c;
        });
        var types = { key: '_types', label: 'Typen (Stammdaten)', width: 16, kind: 'calc',
            value: function (row) { return FCT.reference.types(row.Id); } };

        // Value of a row from the Cardmarket prices (issue #94): only shown, never saved.
        // A click shows the Cardmarket products of the row and lets the user check them.
        var worth = { key: '_value', label: 'Wert', width: 7, kind: 'calc', numeric: true,
            decimal: true, sparse: true,
            hint: 'Menge × Cardmarket-Preis (30-Tage-Durchschnitt), Summe über die Foilings. ' +
                '≈ = teils geschätzte Zuordnung, ? = Preis fehlt. Klick oder Leertaste: ' +
                'Zuordnung prüfen',
            value: valueText, display: valueDisplay, tip: valueTip,
            valueClass: function () { return 'value-cell'; },
            hover: function (action, row, td) { priceHover(action, row, td, 'value'); },
            open: function (row) {
                FCT.cardImage.leave();
                guarded(function () { return showCardmarket(row); })();
            } };

        // Lowest and highest price per card among the foilings of the variant, regardless
        // of the quantities (feedback on #96); a click shows the products as for "Wert".
        var priceRange = ['low', 'high'].map(function (end) {
            return { key: end === 'low' ? '_priceLow' : '_priceHigh',
                label: end === 'low' ? '↓ Preis' : '↑ Preis', width: 6.5, kind: 'calc',
                numeric: true, decimal: true, sparse: true,
                hint: (end === 'low' ? 'Niedrigster' : 'Höchster') + ' Cardmarket-Preis je ' +
                    'Karte unter den Foilings der Variante (30-Tage-Durchschnitt), unabhängig ' +
                    'von der Menge. ≈ = geschätzte Zuordnung. Klick oder Leertaste: ' +
                    'Zuordnung prüfen',
                value: function (row) { return rangeText(row, end); },
                display: function (text, row) { return rangeDisplay(text, row, end); },
                tip: function (text, row) { return rangeTip(row, end); },
                hover: function (action, row, td) { priceHover(action, row, td, end); },
                valueClass: worth.valueClass, open: worth.open };
        });

        // Further reference data, only shown (never saved in collection.csv, since 2.0.5.0).
        var shown = [
            { key: '_cost', label: 'Cost', width: 4.5, numeric: true, value: cardValue('cost') },
            { key: '_power', label: 'Power', width: 4.5, numeric: true,
                value: cardValue('power') },
            { key: '_defense', label: 'Defense', width: 4.5, numeric: true,
                value: cardValue('defense') },
            { key: '_keywords', label: 'Card Keywords', width: 12,
                value: cardValue('keywords') },
            { key: '_artist', label: 'Artist', width: 10, value: function (row) {
                var printing = FCT.reference.printingFor(row);
                return printing ? printing.artists : '';
            } },
            { key: '_notLegal', label: 'Nicht legal in', width: 9,
                value: cardValue('notLegal') },
            { key: '_released', label: 'Erscheinungsdatum', width: 7, value: function (row) {
                return FCT.reference.setDate(model.setCode(row.Id));
            } },
            { key: '_text', label: 'Kartentext', width: 30, value: cardText }
        ].map(function (c) {
            c.kind = 'calc';
            c.sparse = c.numeric;
            return c;
        });

        // Card picture in a column of its own right after the card number (since 2.0.7.0):
        // only a symbol, hovering shows a preview, a click the large picture.
        var picture = { key: '_image', label: 'Kartenbild', icon: 'picture', width: 2.4,
            kind: 'calc', noFilter: true, noSort: true,
            hint: 'überfahren = Vorschau, Klick = groß',
            value: function () { return ''; } };

        // Exclusive cards (issue #54): "ja" if the card exists in a single set only. Only
        // shown, never saved - the value changes as soon as another set reprints the card.
        // The cell shows a check mark instead of "ja"; the check box filter offers the values
        // "(leer)" and "ja" (issue #76).
        var exclusive = { key: '_exclusive', label: 'Exklusiv', width: 5, kind: 'calc',
            list: true,
            hint: '✓ = die Karte gibt es nur in diesem einen Set (kein Reprint, keine Promo)',
            value: function (row) { return FCT.reference.isExclusive(row) ? 'ja' : ''; },
            display: function (value) { return value ? '✓' : ''; },
            tip: function (value) {
                return value ? 'Exklusiv: die Karte gibt es nur in diesem einen Set' : '';
            },
            valueClass: function (value) { return value ? 'check' : null; } };

        // Combined columns (issue #69): the parts of a kind in one cell, each in front of
        // its first part. The parts stay columns of their own ("Einzelspalten"), hidden in
        // the default view. A combined cell is edited in a window with its single fields.
        model.COMBINED_COLUMNS.forEach(function (combined) {
            var column = {
                key: combined.key, label: combined.label, kind: 'reference',
                parts: combined.parts, list: !!combined.words,
                fit: FIXED_WIDTH.indexOf(combined.key) < 0,
                width: WIDTHS[combined.key], hint: COMBINED_HINTS[combined.key] +
                    '. Bearbeiten öffnet ein Fenster mit den Einzelfeldern',
                value: function (row) { return model.combinedValue(row, combined); },
                filterValues: combined.words
                    ? function (row) { return model.combinedParts(row, combined); } : null
            };
            columns.forEach(function (c) {
                if (combined.parts.indexOf(c.key) >= 0) c.single = true;
            });
            var first = columns.map(function (c) { return c.key; })
                .indexOf(combined.parts[0]);
            columns.splice(first, 0, column);
        });

        // The picture follows the card number, the calculated columns the quantities, the
        // value the calculated columns, and "Exklusiv" the first set (behind the calculated
        // columns since issue #62).
        var keys = columns.map(function (c) { return c.key; });
        var id = keys.indexOf('Id') + 1;
        var at = keys.indexOf('GF') + 1;
        var firstIn = keys.indexOf('First In') + 1;
        var all = columns.slice(0, id).concat([picture], columns.slice(id, at), calculated,
            [worth], priceRange, columns.slice(at, firstIn), [exclusive], columns.slice(firstIn),
            [types], shown);

        // Visibility: as last chosen by the user, otherwise the default view. Art Treatment
        // belongs to the default view since 2.0.4.0, Metatype, Talent1 and Talent2 replace
        // Talent since 2.0.5.0; a remembered choice gets them once.
        var visible = settings.get('columns', DEFAULT_COLUMNS);
        if (!settings.get('columnsArt2040', false)) {
            if (visible.indexOf('Art Treatment') < 0) visible = visible.concat(['Art Treatment']);
            settings.set('columnsArt2040', true);
            if (settings.get('columns', null)) settings.set('columns', visible);
        }
        if (!settings.get('columns2050', false)) {
            var hadTalent = visible.indexOf(model.LEGACY_TALENT) >= 0;
            visible = visible.filter(function (k) { return k !== model.LEGACY_TALENT; });
            if (hadTalent) {
                model.NEW_IN_2050.forEach(function (k) {
                    if (visible.indexOf(k) < 0) visible.push(k);
                });
            }
            settings.set('columns2050', true);
            if (settings.get('columns', null)) settings.set('columns', visible);
        }
        if (!settings.get('columns2070', false)) {
            if (visible.indexOf('_image') < 0) visible = visible.concat(['_image']);
            settings.set('columns2070', true);
            if (settings.get('columns', null)) settings.set('columns', visible);
        }
        // "Exklusiv" belongs to the default view (issue #54); a remembered choice gets it once.
        if (!settings.get('columnsExclusive', false)) {
            if (visible.indexOf('_exclusive') < 0) visible = visible.concat(['_exclusive']);
            settings.set('columnsExclusive', true);
            if (settings.get('columns', null)) settings.set('columns', visible);
        }
        // "Wert" belongs to the default view (issue #94); a remembered choice gets it once.
        if (!settings.get('columnsValue', false)) {
            if (visible.indexOf('_value') < 0) visible = visible.concat(['_value']);
            settings.set('columnsValue', true);
            if (settings.get('columns', null)) settings.set('columns', visible);
        }
        // So do "↓ Preis" and "↑ Preis" (feedback on #96).
        if (!settings.get('columnsPriceRange', false)) {
            ['_priceLow', '_priceHigh'].forEach(function (k) {
                if (visible.indexOf(k) < 0) visible = visible.concat([k]);
            });
            settings.set('columnsPriceRange', true);
            if (settings.get('columns', null)) settings.set('columns', visible);
        }
        // Combined columns replace their parts (issue #69); a remembered choice is converted
        // once: whoever showed a part gets the combined column instead.
        if (!settings.get('columnsCombined', false)) {
            model.COMBINED_COLUMNS.forEach(function (combined) {
                var had = visible.some(function (k) { return combined.parts.indexOf(k) >= 0; });
                visible = visible.filter(function (k) { return combined.parts.indexOf(k) < 0; });
                if (had && visible.indexOf(combined.key) < 0) visible.push(combined.key);
            });
            settings.set('columnsCombined', true);
            if (settings.get('columns', null)) settings.set('columns', visible);
        }
        // The columns of a variant are always shown (since 2.0.6.3).
        all.forEach(function (c) {
            c.fixed = FIXED_COLUMNS.indexOf(c.key) >= 0;
            c.hidden = !c.fixed && visible.indexOf(c.key) < 0;
        });
        return all;
    }

    /*
     * View and status
     */

    // Recalculates everything and shows the current rows. Sets that occur in the collection
    // are shown complete: missing printings appear as gap rows at their place. Rows of hidden
    // sets (issue #67) are not shown, but count in the calculation.
    function rebuild() {
        state.rowsById = new Map();
        state.collection.rows.forEach(function (row) {
            if (!state.rowsById.has(row.Id)) state.rowsById.set(row.Id, []);
            state.rowsById.get(row.Id).push(row);
        });
        var rows = model.withGaps(state.collection);
        state.shownRows = rows;
        state.hiddenRows = model.hiddenRows(state.collection);
        model.calculate(rows.concat(state.hiddenRows));
        rows.forEach(markProblems);
        grid.setRows(rows);
        updateStatus();
    }

    // Marks rows with unknown card numbers or invalid numbers for the colour mark and filter.
    function markProblems(row) {
        row._unknownId = !!row.Id && !FCT.reference.printings(row.Id).length;
        row._problem = !row._reference && (!row.Id || row._unknownId ||
            model.NUMBER_COLUMNS.some(function (c) { return isNaN(util.toInt(row[c])); }));
    }

    function updateStatus() {
        var totals = model.totals(state.collection.rows);
        var hidden = state.hiddenRows || [];
        var gaps = state.shownRows.length - (state.collection.rows.length - hidden.length);
        var hiddenSets = new Set(hidden.map(function (row) { return model.setCode(row.Id); }));
        var name = state.file ? state.file.name : 'kein Bestand geöffnet';
        $('status-file').textContent = name + (state.dirty ? ' • ungespeicherte Änderungen' : '');
        $('status-file').className = state.dirty ? 'dirty' : '';
        $('status-rows').textContent = totals.rows.toLocaleString('de-DE') +
            ' Zeilen im Bestand · ' + totals.cards.toLocaleString('de-DE') + ' Karten · ' +
            Math.max(0, gaps).toLocaleString('de-DE') + ' fehlende Varianten · ' +
            grid.viewCount().toLocaleString('de-DE') + ' angezeigt' +
            (hiddenSets.size ? ' · ' + hiddenSets.size + (hiddenSets.size === 1
                ? ' Set ausgeblendet' : ' Sets ausgeblendet') : '');
        $('status-rows').title = hiddenSets.size ? 'Ausgeblendet (Zeilen bleiben im Bestand ' +
            'und zählen mit): ' + Array.from(hiddenSets).sort().join(', ') +
            ' – ändern unter „Sets anzeigen …“' : '';
        valueStatus();
        updateSaveStatus();
        $('status-clipboard').textContent = state.clipboard
            ? 'Kopiert: ' + state.clipboard.Id + ' ' + state.clipboard.Name : '';
    }

    // Marks the collection as changed (or saved). Every change starts the autosave timer.
    // The first change is also the moment to ask the browser for write access if it is still
    // missing: it runs within the click or key press of the change, and the browser's question
    // "Save changes?" then fits what just happened.
    function setDirty(dirty) {
        state.dirty = dirty;
        if (dirty) state.edits++;
        updateStatus();
        if (dirty && needsWriteAccess()) guarded(function () {
            return askFileAccess('readwrite');
        })();
        else if (dirty) scheduleAutosave();
        if (dirty && state.writable && state.logCandidate) ensureLogAccess(true);
        rememberCurrent();
    }

    // Asks before unsaved changes would be lost.
    function confirmDiscard() {
        return !state.dirty ||
            window.confirm('Es gibt ungespeicherte Änderungen. Trotzdem fortfahren?');
    }

    // Replaces the collection. The change log starts over with it.
    function setCollection(collection, file, dirty) {
        state.collection = collection;
        state.file = file;
        state.logHandle = null;
        state.logCandidate = null;
        state.writable = false;
        state.openedText = null;
        state.backupOffered = false;
        state.autosaveChoice = null;
        state.fileText = null;
        state.fromCopy = false;
        state.configText = null;
        state.configBroken = null;
        clearTimeout(state.autosave.timer);
        state.autosave = { timer: null, running: false, saved: null, error: '', denied: false };
        state.dirty = !!dirty;
        changelog.clear();
        rebuild();
    }

    /*
     * Remembered view (feedback on 2.0.6.3): which groups are open and where the user is in
     * the table survive a restart. Kept in the view settings (localStorage) per file name,
     * for the last VIEW_FILES collections; applied when the same collection is shown again.
     * While a search or filter is active, the position is not saved (it would be the
     * filtered one).
     */
    var VIEW_DELAY = 500;
    var VIEW_FILES = 10;
    var viewTimer = null;
    var viewReady = false;       // false while a collection is loaded and its view not applied

    function scheduleViewSave() {
        if (!viewReady) return;
        clearTimeout(viewTimer);
        viewTimer = setTimeout(saveView, VIEW_DELAY);
    }

    function saveView() {
        viewTimer = null;
        if (!viewReady) return;
        var file = state.file ? state.file.name : '';
        var views = settings.get('views', null) || {};
        var old = views[file] || {};
        views[file] = {
            open: grid.openState(),
            position: grid.filtering() ? old.position : grid.viewPosition(),
            saved: Date.now()
        };
        // Only the latest collections are kept.
        Object.keys(views).sort(function (a, b) {
            return (views[b].saved || 0) - (views[a].saved || 0);
        }).slice(VIEW_FILES).forEach(function (name) { delete views[name]; });
        settings.set('views', views);
    }

    // Applies the remembered view of the collection now shown (if there is one).
    function restoreView() {
        var views = settings.get('views', null) || {};
        var file = state.file ? state.file.name : '';
        var view = views[file];
        if (view && state.collection.rows.length) {
            grid.setOpenState(view.open);
            grid.restorePosition(view.position);
            FCT.log.debug('view', 'Ansicht wiederhergestellt', file);
        }
        viewReady = true;
    }

    /*
     * Messages: every report is shown in the message area, newest first. A report never brings
     * its pane to the front (issue #109); the tab counts the reports not seen yet instead.
     */
    function renderReport(report) {
        var levels = { error: 'Fehler', warn: 'Hinweis', info: 'Info' };
        var groups = report.groups.map(function (g) {
            var summary = el('summary', {}, [
                el('span', { className: 'level ' + g.level, text: levels[g.level] }),
                ' ' + g.category + ' (' + g.count.toLocaleString('de-DE') + ')'
            ]);
            var more = g.count > g.examples.length
                ? el('li', { className: 'more', text: '… und ' + (g.count - g.examples.length) +
                    ' weitere' })
                : null;
            var list = el('ul', {}, g.examples.map(function (e) {
                return el('li', { text: e });
            }).concat([more]));
            return el('details', { className: 'group' }, [summary, list]);
        });
        return el('div', { className: 'report' }, [
            el('h3', { text: report.title + ' – ' + new Date().toLocaleTimeString('de-DE') }),
            el('ul', { className: 'summary' }, report.summary.map(function (s) {
                return el('li', { text: s });
            }))
        ].concat(groups.length || report.summary.length ? groups
            : [el('p', { text: 'Keine Auffälligkeiten.' })]));
    }

    function showReport(report) {
        addMessage(renderReport(report), report.count('error') > 0);
    }

    // A single message. level 'error' marks it as an error (something failed), which turns
    // the count on the tab red.
    function showMessage(title, text, level) {
        var report = FCT.createReport(title);
        report.summary.push(text);
        addMessage(renderReport(report), level === 'error' || report.count('error') > 0);
    }

    /*
     * Entries not seen yet (issue #109), for this session only: reports in the messages pane
     * and changes in the change log. error: one of the unseen reports is an error.
     */
    var unseen = { messages: 0, log: 0, error: false };

    // A pane is visible when its tab is active and the message area is expanded.
    function paneVisible(name) {
        return !$('messages').classList.contains('collapsed') &&
            $(name === 'log' ? 'tab-log' : 'tab-messages').classList.contains('active');
    }

    // Puts a message on top of the messages pane and counts it while the pane is not visible.
    function addMessage(element, error) {
        var box = $('messages-list');
        box.insertBefore(element, box.firstChild);
        if (paneVisible('messages')) return;
        unseen.messages++;
        if (error) unseen.error = true;
        updateTabs();
    }

    // Everything in a visible pane counts as seen.
    function markSeen() {
        if (paneVisible('messages')) {
            unseen.messages = 0;
            unseen.error = false;
        }
        if (paneVisible('log')) unseen.log = 0;
        updateTabs();
    }

    // Captions of the two tabs: name, a badge with the unseen entries, for the log the entries
    // not written to the log file yet.
    function updateTabs() {
        var count = unseen.messages;
        tabCaption($('tab-messages'), 'Meldungen', count, unseen.error, count +
            (count === 1 ? ' neue Meldung' : ' neue Meldungen') +
            (unseen.error ? ', davon Fehler' : ''), '');
        var open = changelog.pending().length;
        tabCaption($('tab-log'), 'Protokoll', unseen.log, false, unseen.log +
            (unseen.log === 1 ? ' neuer Eintrag' : ' neue Einträge'),
            open ? ' · ' + open + ' offen' : '');
    }

    // An error badge shows "!" as well, so that it does not rely on its colour alone.
    function tabCaption(tab, name, count, error, title, rest) {
        tab.textContent = name;
        if (count) {
            tab.appendChild(el('span', { className: 'tab-count' + (error ? ' error' : ''),
                text: (error ? '! ' : '') + count, title: title }));
        }
        if (rest) tab.appendChild(document.createTextNode(rest));
    }

    // Shows one of the two panes (messages or change log) and expands the area.
    function showPane(name) {
        var log = name === 'log';
        $('messages-list').hidden = log;
        $('log-list').hidden = !log;
        $('tab-messages').classList.toggle('active', !log);
        $('tab-log').classList.toggle('active', log);
        setMessagesCollapsed(false);
        if (log) renderLog();
    }

    function setMessagesCollapsed(collapsed) {
        $('messages').classList.toggle('collapsed', collapsed);
        var side = !document.body.classList.contains('msg-bottom');
        $('messages-toggle').textContent = collapsed ? (side ? '›' : '▴') : (side ? '‹' : '▾');
        markSeen();
        if (grid) grid.refresh();
    }

    // Position of the message area: bottom, left or right.
    function setMessagesPosition(position) {
        document.body.classList.remove('msg-bottom', 'msg-left', 'msg-right');
        document.body.classList.add('msg-' + position);
        $('messages-position').value = position;
        settings.set('messagesPosition', position);
        setMessagesCollapsed($('messages').classList.contains('collapsed'));
    }

    /*
     * Change log pane: newest entries first, by day; also the entries of earlier sessions
     * (see loadLog). Each entry can jump to its row, and a changed cell can be undone.
     */
    var LOG_SHOWN = 1000;
    var UNDOABLE = ['Geändert', 'Zurückgesetzt', 'Stammdaten übernommen', 'Rückgängig'];
    var logPending = false;

    function renderLog() {
        updateSaveStatus();
        updateTabs();
        var entries = changelog.entries();
        var box = $('log-list');
        if (box.hidden) return;
        box.textContent = '';
        if (!entries.length) {
            box.appendChild(el('p', { className: 'hint', text: 'Noch keine Änderungen. ' +
                'Jede Änderung am Bestand wird hier und beim Speichern in einer ' +
                'Protokolldatei festgehalten.' }));
            return;
        }
        // Rows by card number, to find the row of an entry quickly.
        var byId = new Map();
        state.shownRows.concat(state.hiddenRows).forEach(function (row) {
            if (!byId.has(row.Id)) byId.set(row.Id, []);
            byId.get(row.Id).push(row);
        });
        var list = el('ul', { className: 'log' });
        var day = null;
        entries.slice(-LOG_SHOWN).reverse().forEach(function (e) {
            var date = e.time.slice(0, 10);
            if (date !== day) {
                day = date;
                list.appendChild(el('li', { className: 'day', text: dayLabel(date) }));
            }
            list.appendChild(logItem(e, byId));
        });
        box.appendChild(list);
        if (entries.length > LOG_SHOWN) {
            box.appendChild(el('p', { className: 'hint', text: 'Ältere Einträge stehen in ' +
                'der Protokolldatei.' }));
        }
    }

    // "heute", "gestern" or the date of a day of the log.
    function dayLabel(date) {
        function iso(d) {
            return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' +
                String(d.getDate()).padStart(2, '0');
        }
        var today = new Date();
        var yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
        if (date === iso(today)) return 'Heute';
        if (date === iso(yesterday)) return 'Gestern';
        var parts = date.split('-');
        return parts.length === 3 ? parts[2] + '.' + parts[1] + '.' + parts[0] : date;
    }

    // One entry of the log with its buttons.
    function logItem(e, byId) {
        var what = e.column
            ? e.column + ': „' + e.old + '“ → „' + e.new + '“'
            : (e.new || e.old);
        var row = logRow(e, byId);
        var buttons = [];
        if (row) {
            buttons.push(el('button', { type: 'button', className: 'log-action',
                text: 'Zur Zeile', title: 'Die Zeile in der Tabelle zeigen',
                onclick: function () { if (selectRow(row)) grid.focus(); } }));
        }
        if (row && e.column && (UNDOABLE.indexOf(e.action) >= 0 || sales.isSale(e.action))) {
            buttons.push(el('button', { type: 'button', className: 'log-action',
                text: '↶ Rückgängig', title: e.column + ' wieder auf „' + e.old + '“ setzen',
                onclick: guarded(function () { undoEntry(e, row); }) }));
        }
        return el('li', {}, [
            el('span', { className: 'time', text: e.time.slice(11) }),
            ' ',
            el('strong', { text: e.action }),
            ' ' + [e.id, e.name, e.variant].filter(Boolean).join(' · '),
            buttons.length ? el('span', { className: 'log-actions' }, buttons) : null,
            what ? el('div', { className: 'what', text: what }) : null
        ]);
    }

    // The row a log entry is about: same card number and variant, preferably the same name.
    function logRow(e, byId) {
        var rows = (byId.get(e.id) || []).filter(function (row) {
            return changelog.variant(row) === e.variant;
        });
        return rows.filter(function (row) { return row.Name === e.name; })[0] || rows[0] || null;
    }

    // Undoes a changed cell, if it still has the value the entry set. A row whose last copy
    // was removed is a gap again with an empty quantity; empty and 0 are the same here.
    function undoEntry(e, row) {
        var current = row[e.column] == null ? '' : String(row[e.column]);
        var same = current === e.new || (model.QUANTITIES.indexOf(e.column) >= 0 &&
            util.toInt(current) === util.toInt(e.new));
        if (!same) {
            showMessage('Rückgängig nicht möglich', e.id + ' ' + e.column + ' wurde inzwischen ' +
                'geändert (jetzt „' + current + '“). Bitte direkt in der Tabelle anpassen.');
            selectRow(row);
            return;
        }
        changeCell(row, e.column, e.old, 'Rückgängig');
        releaseEmptied();
        FCT.log.info('log', 'Rückgängig', { id: e.id, column: e.column });
        setDirty(true);
        rebuild();
        selectRow(row);
    }

    // Many changes in a row (e.g. applying reference data) redraw the pane only once.
    function scheduleLog() {
        if (logPending) return;
        logPending = true;
        window.requestAnimationFrame(function () {
            logPending = false;
            renderLog();
        });
    }

    /*
     * Dialog: one modal dialog for import previews, row editing and information.
     * Resolves with the value of the chosen button, or 'cancel' for Escape.
     */
    function openDialog(options) {
        var dialog = $('dialog');
        $('dialog-title').textContent = options.title;
        var body = $('dialog-body');
        body.textContent = '';
        body.appendChild(options.body);
        $('dialog-hint').textContent = options.hint || '';
        dialog.classList.toggle('wide', !!options.wide);
        var menu = $('dialog-buttons');
        menu.textContent = '';

        return new Promise(function (resolve) {
            // The buttons are handled directly; the dialog's close event is not reliable.
            function finish(value, event) {
                if (event) event.preventDefault();
                dialog.removeEventListener('cancel', onCancel);
                dialog.removeEventListener('mousedown', onOutside);
                if (dialog.open) dialog.close();
                if (grid) grid.focus();
                resolve(value);
            }
            function onCancel(event) { finish('cancel', event); }

            // A click next to the dialog (on the dimmed background) cancels it, like the
            // drop-down menus.
            function onOutside(event) {
                var box = dialog.getBoundingClientRect();
                var inside = event.clientX >= box.left && event.clientX <= box.right &&
                    event.clientY >= box.top && event.clientY <= box.bottom;
                if (event.target === dialog && !inside) finish('cancel', event);
            }
            dialog.addEventListener('mousedown', onOutside);
            options.buttons.forEach(function (b) {
                var button = el('button', {
                    type: 'button', text: b.label, disabled: !!b.disabled,
                    className: [b.primary ? 'primary' : '', b.left ? 'left' : ''].join(' '),
                    onclick: function (event) {
                        if (b.onClick) { b.onClick(event); return; }
                        finish(b.value, event);
                    }
                });
                menu.appendChild(button);
            });
            dialog.addEventListener('cancel', onCancel);
            // Elements in the body can close the dialog with a value of their own.
            if (options.setup) options.setup(function (value) { finish(value); });
            dialog.showModal();
        });
    }

    // Shows an import preview and resolves true if the user accepts it.
    function preview(report, canAccept) {
        return openDialog({
            title: 'Vorschau',
            body: renderReport(report),
            hint: 'Mit „Übernehmen“ ersetzt der Import den geöffneten Bestand.',
            buttons: [
                { label: 'Abbrechen', value: 'cancel' },
                { label: 'Übernehmen', value: 'accept', primary: true, disabled: !canAccept }
            ]
        }).then(function (value) { return value === 'accept'; });
    }

    // Runs an action and reports unexpected errors instead of failing silently.
    function guarded(action) {
        return function () {
            Promise.resolve().then(action).catch(function (error) {
                FCT.log.error('app', 'Fehler bei einer Aktion', error);
                showMessage('Fehler', error && error.message ? error.message : String(error),
                    'error');
            });
        };
    }

    /*
     * File actions
     */
    /*
     * New collection (feedback on 2.0.5.0): a dialog of its own that can be cancelled. It
     * asks for the name and the place of the new file (the working folder, or the folder of
     * the file opened last) and explains that the current collection stays a file that
     * "Öffnen" loads again. Only after confirming does the current collection give way.
     * options.thenAddSets: open "Sets anzeigen" afterwards (first set of an empty folder).
     */
    function newCollection(options) {
        options = options && !options.type ? options : {};
        return ensureFolder().then(function () {
            return askNewCollection(options);
        });
    }

    function askNewCollection(options) {
        var input = el('input', { type: 'text', size: '30' });
        var folder = hasFolder() ? state.folder : null;
        var place = el('span');
        var done = null;
        input.addEventListener('keydown', function (event) {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            done('create');
        });

        // Where the new file goes; another folder can be chosen right here.
        function showPlace() {
            place.textContent = folder ? 'Arbeitsordner „' + folder.name + '“'
                : FCT.storage.canWriteBack ? 'wählst du nach „Anlegen“ im Dialog „Speichern ' +
                    'unter“ (er startet im Ordner des zuletzt geöffneten Bestands)'
                : 'Dieser Browser speichert als Download – siehe Hinweis beim ersten Speichern';
        }
        showPlace();
        var otherFolder = FCT.storage.canUseFolder ? el('button', { type: 'button',
            text: 'Anderen Ordner …', onclick: guarded(function () {
                return FCT.storage.chooseFolder().then(function (handle) {
                    if (!handle) return null;
                    folder = handle;
                    showPlace();
                    return suggestName(folder).then(function (name) { input.value = name; });
                });
            }) }) : null;

        var current = state.file ? state.file.name : '';
        var unsaved = state.dirty && !canAutosave();
        var body = el('div', {}, [
            el('p', { text: current
                ? 'Der aktuelle Bestand „' + current + '“ bleibt als Datei erhalten und lässt ' +
                    'sich jederzeit über „Öffnen“ wieder laden.'
                : state.collection.rows.length
                    ? 'Der aktuelle Bestand ist noch nicht als Datei gespeichert.'
                    : 'Es wird ein leerer Bestand angelegt.' }),
            unsaved ? el('p', { className: 'warn', text: 'Achtung: Der aktuelle Bestand hat ' +
                'ungespeicherte Änderungen. „Erst speichern“ sichert sie vorher.' }) : null,
            el('table', { className: 'info' }, [
                el('tr', {}, [el('th', { text: 'Name' }), el('td', {}, [input])]),
                el('tr', {}, [el('th', { text: 'Ort' }), el('td', {}, [place, ' ',
                    otherFolder])])
            ])
        ]);
        return suggestName(folder).then(function (name) {
            input.value = name;
            return openDialog({
                title: options.title || 'Neuer Bestand',
                body: body,
                setup: function (finish) { done = finish; },
                hint: 'Abbrechen lässt alles, wie es ist – du arbeitest im aktuellen Bestand ' +
                    'weiter.',
                buttons: [
                    { label: 'Erst speichern', value: 'save', left: true, disabled: !unsaved },
                    { label: 'Abbrechen', value: 'cancel' },
                    { label: 'Anlegen', value: 'create', primary: true }
                ]
            });
        }).then(function (value) {
            if (value === 'save') {
                return save().then(function () { return askNewCollection(options); });
            }
            if (value !== 'create') return null;
            var name = input.value.trim() || DEFAULT_NAME;
            if (!/\.csv$/i.test(name)) name += '.csv';
            return createCollectionFile(name, folder).then(function (created) {
                if (created === false) return askNewCollection(options);
                if (!created) return null;
                return startNewCollection(created, options);
            });
        });
    }

    // A file name for a new collection (feedback on 2.0.6.3: always "collection.csv"); if the
    // folder has one already, "collection-2.csv" and so on, since nothing is overwritten.
    var DEFAULT_NAME = 'collection.csv';

    function suggestName(folder) {
        if (!folder) return Promise.resolve(DEFAULT_NAME);
        return FCT.storage.listFolder(folder).then(function (names) {
            return model.freeName(DEFAULT_NAME, names);
        }, function () { return DEFAULT_NAME; });
    }

    /*
     * Creates the file of a new, empty collection: in the folder (which becomes the working
     * folder), with "Speichern unter" (Chrome/Edge without working folder), or - in browsers
     * that cannot write files - only by name (saved as a download later). Resolves with
     * { name, handle, inFolder }, null if cancelled, or false if the name exists already.
     */
    function createCollectionFile(name, folder) {
        var text = '﻿' + model.toCsv(model.create());
        if (folder) {
            return FCT.storage.folderFile(folder, name, false).then(function () {
                showMessage('Neuer Bestand', name + ' gibt es im Ordner ' + folder.name +
                    ' schon. Bitte einen anderen Namen wählen – ein vorhandener Bestand wird ' +
                    'nie überschrieben.');
                return false;
            }, function () {
                if (folder !== state.folder) {
                    FCT.storage.rememberFolder(folder);
                    setFolder(folder, true);
                    FCT.log.info('folder', 'Arbeitsordner gewählt', folder.name);
                }
                return FCT.storage.writeFolderFile(folder, name, text).then(function (handle) {
                    return { name: name, handle: handle, inFolder: true };
                });
            });
        }
        if (FCT.storage.canWriteBack) {
            var start = state.file && state.file.handle ? state.file.handle : null;
            return FCT.storage.saveAs(name, text, start).then(function (result) {
                return result ? placeFile({ name: result.name, handle: result.handle }) : null;
            });
        }
        return Promise.resolve({ name: name, handle: null, inFolder: false });
    }

    // Shows the new, empty collection of a created file.
    function startNewCollection(created, options) {
        FCT.notices.clear('restore');
        setCollection(model.create(), { name: created.name, handle: created.handle,
            inFolder: !!created.inFolder }, false);
        if (created.handle) {
            state.fileText = model.toCsv(model.create());
            state.openedText = state.fileText;
        }
        FCT.log.info('file', 'Neuer leerer Bestand', { name: created.name,
            inFolder: !!created.inFolder });
        rememberCurrent();
        updateStatus();
        showMessage('Neuer Bestand', created.name + ' ist angelegt und noch leer. Zeilen ' +
            'kommen über „Sets anzeigen …“ (Gruppe Bestand), einen Import oder ＋ dazu.');
        var asked = created.handle ? askAutosave(created.handle, null) : null;
        return Promise.resolve(asked).then(function () {
            return options.thenAddSets ? addSets() : null;
        });
    }

    // Shows a collection read from a file ({ name, text, handle, inFolder }). Resolves true
    // if loaded.
    function loadCollection(result) {
        var loaded = model.fromCsv(result.text);
        if (!loaded.collection) { showReport(loaded.report); return false; }
        setCollection(loaded.collection, { name: result.name, handle: result.handle,
            inFolder: !!result.inFolder }, false);
        state.openedText = result.text;
        state.fileText = withoutBom(result.text);
        updateStatus();
        showReport(loaded.report);
        showReport(model.validate(state.collection, 'Prüfung des Bestands'));
        FCT.log.info('file', 'Bestand geladen', { name: result.name, inFolder: !!result.inFolder,
            rows: state.collection.rows.length, chars: result.text.length });
        rememberCurrent();
        return true;
    }

    /*
     * Opens a collection: from the working folder (a list of its collections) or with the
     * file dialog. For the file opened last time the autosave decision is kept; for any other
     * file ("a new collection") the question comes again. The earlier change log of the
     * collection is loaded, so it goes on. The file is remembered for the next start.
     */
    function open() {
        if (!confirmDiscard()) return null;
        return ensureFolder().then(function () {
            return hasFolder() ? pickFromFolder() : FCT.storage.openCollection();
        }).then(function (result) {
            return result ? openResult(result) : null;
        });
    }

    function openResult(result) {
        return placeFile(result).then(function (placed) {
            viewReady = false;
            if (!loadCollection(placed)) { viewReady = true; return null; }
            restoreView();
            FCT.notices.clear('restore');
            return FCT.storage.recallFile().then(function (last) {
                return last ? FCT.storage.sameFile(last.handle, placed.handle)
                    .then(function (same) { return same ? last : null; }) : null;
            }).then(function (last) {
                // The same file as last time keeps its autosave decision and its log file.
                if (last) state.logCandidate = last.logHandle || null;
                return loadLog(last).then(function () {
                    return loadConfig(last);
                }).then(function () {
                    return askAutosave(placed.handle, last ? last.autosave || null : null);
                });
            });
        }).then(function () {
            updateStatus();
            grid.focus();
        });
    }

    /*
     * Working folder (feedback on 2.0.2.0, decided 24.09.2026). Chosen once (Chrome/Edge), it
     * holds the collection, its change log <name>-log.csv, backups and the diagnosis log
     * fct-diagnose.log. One permission of the browser for the folder covers all of them: the
     * log file no longer has to be chosen, and after a restart one question is enough. Files
     * in the folder are always reached through the folder (see placeFile). Other browsers
     * save as downloads, as before.
     */
    var folderSkipped = false;   // "without working folder" was chosen in this session

    // True if the working folder is known and may be written.
    function hasFolder() {
        return !!(state.folder && state.folderAccess);
    }

    // True if the open collection lies in the working folder and the folder may be written.
    function fileInFolder() {
        return !!(state.file && state.file.inFolder && hasFolder());
    }

    function setFolder(handle, access) {
        state.folder = handle || null;
        state.folderAccess = !!(handle && access);
        updateFolderStatus();
        if (state.folderAccess) {
            FCT.diagnosis.schedule();
            loadPrices();
        }
    }

    function updateFolderStatus() {
        var box = $('status-folder');
        var button = $('btn-folder');
        button.hidden = !FCT.storage.canUseFolder;
        if (!state.folder) {
            box.textContent = FCT.storage.canUseFolder ? 'kein Arbeitsordner' : '';
            button.title = 'Arbeitsordner für Bestand, Protokoll und Backups wählen';
            return;
        }
        box.textContent = 'Ordner: ' + state.folder.name +
            (state.folderAccess ? '' : ' (nicht verbunden)');
        button.title = 'Arbeitsordner: ' + state.folder.name + ' – klicken zum Ändern';
    }

    // Asks for the working folder the first time it is needed, with an explanation. A folder
    // remembered from earlier sessions only needs the browser's permission again.
    function ensureFolder() {
        if (state.folder && !state.folderAccess) return requestFolderAccess();
        if (!FCT.storage.canUseFolder || state.folder || folderSkipped) {
            return Promise.resolve(state.folder);
        }
        return openDialog({
            title: 'Arbeitsordner festlegen',
            body: el('div', {}, [
                el('h3', { text: 'Mit Arbeitsordner (empfohlen)' }),
                el('p', { text: 'Bestand, Änderungsprotokoll, Backups und Diagnose-Log liegen ' +
                    'zusammen in einem Ordner, z. B. in deinem OneDrive. Du wählst ihn einmal; ' +
                    'danach fragt die Anwendung nicht mehr nach einzelnen Dateien, und nach ' +
                    'einem Neustart genügt eine Erlaubnis für den ganzen Ordner. Der Browser ' +
                    'fragt gleich, ob die Anwendung Dateien in diesem Ordner ansehen und ' +
                    'bearbeiten darf – bitte erlauben.' }),
                el('h3', { text: 'Ohne Arbeitsordner (Dateien einzeln)' }),
                el('ul', {}, [
                    el('li', { text: 'Jede Datei wählst du selbst im Dateidialog: den Bestand ' +
                        'beim Öffnen und Speichern, jedes Backup einzeln.' }),
                    el('li', { text: 'Die Protokolldatei fragt die Anwendung beim ersten ' +
                        'Speichern gesondert ab.' }),
                    el('li', { text: 'Nach jedem Start fragt der Browser für jede Datei ' +
                        'einzeln nach der Erlaubnis.' }),
                    el('li', { text: 'Das Diagnose-Log kommt als Download.' })
                ])
            ]),
            hint: 'Beides lässt sich jederzeit über „Ordner …“ (Gruppe Bestand) ändern.',
            buttons: [
                { label: 'Ohne Arbeitsordner (Dateien einzeln)', value: 'skip' },
                { label: 'Ordner wählen …', value: 'choose', primary: true }
            ]
        }).then(function (value) {
            if (value !== 'choose') { folderSkipped = true; return null; }
            return chooseFolder();
        });
    }

    // Lets the user choose (or change) the working folder.
    function chooseFolder() {
        return FCT.storage.chooseFolder().then(function (handle) {
            if (!handle) return null;
            FCT.storage.rememberFolder(handle);
            setFolder(handle, true);
            FCT.log.info('folder', 'Arbeitsordner gewählt', handle.name);

            // The open collection may lie in the new folder.
            var file = state.file;
            var check = file && file.handle
                ? placeFile({ name: file.name, handle: file.handle })
                : Promise.resolve(null);
            return check.then(function (placed) {
                if (state.file) {
                    state.file.inFolder = !!(placed && placed.inFolder);
                    if (state.file.inFolder) {
                        state.file.handle = placed.handle;
                        state.writable = true;
                    }
                }
                rememberCurrent();
                updateStatus();
                FCT.notices.show('folder', 'ok', 'Arbeitsordner: ' + handle.name);
                return handle;
            });
        });
    }

    // Asks the browser again for access to the remembered folder (only right after a click).
    function requestFolderAccess() {
        var folder = state.folder;
        return FCT.storage.requestAccess(folder, 'readwrite').then(function (granted) {
            FCT.log.info('folder', 'Zugriff auf den Arbeitsordner ' +
                (granted ? 'erlaubt' : 'abgelehnt'), folder.name);
            setFolder(folder, granted);
            if (!granted) return null;
            return deriveFileHandle().then(function () { return folder; });
        });
    }

    // Takes the handle of the open collection from the folder, so its permission covers it.
    function deriveFileHandle() {
        if (!hasFolder() || !state.file || !state.file.inFolder) return Promise.resolve();
        return FCT.storage.folderFile(state.folder, state.file.name, false).then(function (h) {
            state.file.handle = h;
        }, function () {
            // The file is no longer in the folder (moved or renamed).
            state.file.inFolder = false;
            FCT.log.warn('folder', 'Bestand nicht mehr im Arbeitsordner', state.file.name);
        });
    }

    // Relates a picked file to the working folder: a file directly in it gets its handle
    // from the folder and result.inFolder = true.
    function placeFile(result) {
        if (!hasFolder() || !result.handle) return Promise.resolve(result);
        return FCT.storage.inFolder(state.folder, result.handle).then(function (inside) {
            if (!inside) return result;
            return FCT.storage.folderFile(state.folder, result.name, false).then(function (h) {
                result.handle = h;
                result.inFolder = true;
                return result;
            });
        });
    }

    /*
     * The collections in the working folder, to open with one click. An empty folder offers
     * the ways to a first collection instead (feedback on 2.0.5.0): import the 1.0 spreadsheet
     * or a Fabrary export, or take a first set from the reference data. Another working folder
     * can be chosen right here. Resolves with { name, text, handle, inFolder } of a collection
     * to open, or null (cancelled, or another way was taken).
     */
    function pickFromFolder() {
        var START = '\u0001';   // prefix of the values of the ways to a first collection
        return FCT.storage.listFolder(state.folder).then(function (names) {
            var files = names.filter(function (name) {
                return /\.csv$/i.test(name) && !/-log\.csv$/i.test(name) &&
                    !/-(backup|konflikt)-/i.test(name);
            });
            var choose = null;
            var list = el('ul', { className: 'folder-files' }, files.map(function (name) {
                return el('li', {}, [el('button', { type: 'button', text: name,
                    onclick: function () { choose(name); } })]);
            }));
            function way(value, label, what) {
                return el('li', {}, [el('button', { type: 'button', text: label,
                    onclick: function () { choose(START + value); } }),
                    el('span', { className: 'what', text: ' ' + what })]);
            }
            var empty = el('div', {}, [
                el('p', { text: 'Im Arbeitsordner liegt noch kein Bestand. Möchtest du einen ' +
                    'Bestand importieren?' }),
                el('ul', { className: 'folder-files' }, [
                    way('ods', '1.0-Tabelle importieren …', '(.ods-Datei des alten Tools)'),
                    way('fabrary', 'Fabrary-Export importieren …', '(CSV-Export von Fabrary)'),
                    way('set', 'Erstes Set aus den Stammdaten übernehmen …',
                        '(neuer Bestand in diesem Ordner, danach Sets auswählen)')
                ])
            ]);
            return openDialog({
                title: 'Bestand öffnen – Ordner ' + state.folder.name,
                body: files.length ? list : empty,
                setup: function (done) { choose = done; },
                hint: 'Ein Bestand in einem anderen Ordner: „Anderen Arbeitsordner auswählen …“.',
                buttons: [
                    { label: 'Abbrechen', value: 'cancel' },
                    { label: 'Anderen Arbeitsordner auswählen …', value: 'folder' }
                ]
            });
        }).then(function (value) {
            if (value === 'cancel') return null;
            if (value === 'folder') {
                return chooseFolder().then(function (handle) {
                    return handle ? pickFromFolder() : null;
                });
            }
            if (value === START + 'ods') return importOds(true).then(function () { return null; });
            if (value === START + 'fabrary') {
                return importFabrary(true).then(function () { return null; });
            }
            if (value === START + 'set') {
                return newCollection({ thenAddSets: true }).then(function () { return null; });
            }
            return FCT.storage.folderFile(state.folder, value, false)
                .then(FCT.storage.readHandle).then(function (result) {
                    result.inFolder = true;
                    return result;
                });
        });
    }

    // Name of a new collection file in the working folder; false if cancelled.
    function askFileName() {
        var input = el('input', { type: 'text', size: '30' });
        input.value = (state.file && state.file.name) || 'collection.csv';
        var done = null;
        input.addEventListener('keydown', function (event) {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            done('save');
        });
        return openDialog({
            title: 'Bestand speichern – Ordner ' + state.folder.name,
            body: el('label', {}, ['Dateiname: ', input]),
            setup: function (finish) { done = finish; },
            buttons: [
                { label: 'Abbrechen', value: 'cancel' },
                { label: 'Speichern', value: 'save', primary: true }
            ]
        }).then(function (value) {
            var name = input.value.trim();
            if (value !== 'save' || !name) return false;
            if (!/\.csv$/i.test(name)) name += '.csv';
            return FCT.storage.folderFile(state.folder, name, false).then(function () {
                return window.confirm(name + ' gibt es im Arbeitsordner schon. Überschreiben?')
                    ? name : false;
            }, function () { return name; });
        });
    }

    // File name of the change log of the open collection, e.g. collection-log.csv.
    function logName() {
        var base = String(state.file ? state.file.name : 'collection.csv').replace(/\.csv$/i, '');
        return base + '-log.csv';
    }

    /*
     * Loads the earlier change log of the opened collection: from its log file in the
     * working folder, otherwise from the browser copy (if it is the same file as last time).
     * Entries not written yet stay behind them.
     */
    function loadLog(last) {
        if (fileInFolder()) {
            return FCT.storage.readFolderFile(state.folder, logName()).then(function (file) {
                var records = file.text.trim() ? FCT.csv.parse(withoutBom(file.text)) : [];
                if (!records.length || records[0].join('|') !== changelog.HEADER.join('|')) {
                    return;
                }
                // Nothing to do if the file holds what is shown already.
                records = records.slice(1);
                var shown = changelog.toRecords(changelog.entries()
                    .slice(0, changelog.written()));
                if (JSON.stringify(records) !== JSON.stringify(shown)) changelog.load(records);
            }).catch(function (error) {
                FCT.log.warn('log', 'Protokolldatei nicht lesbar', error);
            });
        }
        if (last && last.log) changelog.load(last.log, last.logWritten);
        return Promise.resolve();
    }

    /*
     * Configuration file <name>-config.json next to the collection (issue #18, decided by
     * Elmar: what has to be kept besides the collection and its log goes into a file, which
     * lasts longer than the browser storage). It holds the sets shown without any row in the
     * CSV, the hidden sets (issue #67) and the collection's own Fabrary mapping (issue #17,
     * addendum), the latter two written only if there are any. It is read when a collection
     * is opened from the working folder and
     * written with the collection (also by autosave), only if its content changed. Without a
     * working folder it is kept in the copy in the browser only.
     */
    var CONFIG_VERSION = 1;

    function configName() {
        var base = String(state.file ? state.file.name : 'collection.csv').replace(/\.csv$/i, '');
        return base + '-config.json';
    }

    // The values kept in the configuration, as an object.
    function configValues() {
        var config = { collectedSets: (state.collection.collectedSets || []).slice().sort() };
        // Hidden sets (issue #67) are only written if there are any, so that configuration
        // files without them stay as they are.
        var hidden = (state.collection.hiddenSets || []).slice().sort();
        if (hidden.length) config.hiddenSets = hidden;
        var own = state.collection.fabraryOverrides;
        if (!FCT.fabraryMap.isEmpty(own)) config.fabrary = sortedMap(own);
        return config;
    }

    // A mapping with its entries sorted by key, so that the file only changes with them.
    function sortedMap(map) {
        function sorted(object) {
            var result = {};
            Object.keys(object).sort().forEach(function (k) { result[k] = object[k]; });
            return result;
        }
        return { sets: sorted(map.sets), variants: sorted(map.variants) };
    }

    function configText(values) {
        var config = Object.assign({ version: CONFIG_VERSION }, values || configValues());
        return JSON.stringify(config, null, 2) + '\n';
    }

    // The values of a configuration text in a comparable form, or null if it is not readable.
    function normalConfig(text) {
        try {
            var config = JSON.parse(withoutBom(text || '{}'));
            return JSON.stringify([(config.collectedSets || []).slice().sort(),
                (config.hiddenSets || []).slice().sort(),
                sortedMap(FCT.fabraryMap.normalize(config.fabrary))]);
        } catch (error) {
            return null;
        }
    }

    // The configuration as shown and the file text it is based on (see loadConfig).
    function openConfig() {
        return { config: configValues(), configText: state.configText };
    }

    // True if the shown configuration differs from its file and has to be written.
    function configChanged() {
        return fileInFolder() && state.configText != null &&
            fileSync.hasOwnChanges(state.configText, configText(), normalConfig);
    }

    // Takes the values of a configuration ({ collectedSets, hiddenSets, fabrary }) into the
    // open collection.
    function applyConfig(config) {
        function codes(list) {
            return (Array.isArray(list) ? list : []).filter(function (code) {
                return typeof code === 'string' && /^[A-Z0-9]{3}$/.test(code);
            });
        }
        state.collection.collectedSets = codes(config && config.collectedSets);
        state.collection.hiddenSets = codes(config && config.hiddenSets);
        state.collection.fabraryOverrides = FCT.fabraryMap.normalize(config && config.fabrary);
    }

    /*
     * Loads the configuration of the opened collection: from its file in the working folder,
     * otherwise from the browser copy (if it is the same file as last time). A missing file
     * is no error: older collections have none. own: last holds the configuration shown so
     * far ({ config, configText }); it stays only if the file is unchanged since then (see
     * file-sync.js). Resolves with true if the file brought other values.
     */
    function loadConfig(last, own) {
        state.configText = null;
        if (!fileInFolder()) {
            if (last && last.config) { applyConfig(last.config); rebuild(); }
            return Promise.resolve(false);
        }
        return FCT.storage.readFolderFile(state.folder, configName()).then(function (file) {
            if (!file.text.trim()) {
                if (own && last.config) { applyConfig(last.config); rebuild(); }
                return false;
            }
            var known = !!(own && last.config && last.configText != null);
            var shown = known ? configText(last.config) : file.text;
            var action = fileSync.decide(known ? last.configText : null, file.text, shown,
                normalConfig);
            if (action === 'unreadable') return configUnreadable(file.text);
            if (action === 'conflict') {
                keepAside([{ ending: '-config.json', text: shown }], configName(),
                    ['angezeigte und ausgeblendete Sets, Fabrary-Zuordnung']);
            }
            applyConfig(action === 'keep' ? last.config : JSON.parse(withoutBom(file.text)));
            state.configText = file.text;
            rebuild();
            rememberCurrent();
            return action !== 'keep' && !!own &&
                normalConfig(configText(last.config)) !== normalConfig(file.text);
        });
    }

    // A broken configuration file is reported once and never overwritten.
    function configUnreadable(text) {
        if (state.configBroken === text) return false;
        state.configBroken = text;
        FCT.log.warn('config', 'Konfigurationsdatei nicht lesbar', configName());
        showMessage('Konfiguration', configName() + ' ließ sich nicht lesen und wird nicht ' +
            'überschrieben. Die Auswahl der angezeigten Sets und die eigene ' +
            'Fabrary-Zuordnung fehlen deshalb oder werden nicht gespeichert.', 'error');
        return false;
    }

    // Writes the configuration file if the collection lies in the working folder and the
    // content changed. Without a working folder the copy in the browser keeps it; a notice
    // says so once, as soon as there is something to keep. If the file was changed outside
    // the app, it is loaded instead. newFile: the collection was saved as a new file, so an
    // older configuration under that name does not count.
    function saveConfig(newFile) {
        var text = configText();
        if (!fileInFolder()) {
            var keep = state.collection.collectedSets.length ||
                (state.collection.hiddenSets || []).length ||
                !FCT.fabraryMap.isEmpty(state.collection.fabraryOverrides);
            if (keep && !state.configNoticeShown) {
                state.configNoticeShown = true;
                FCT.notices.show('config', 'info', 'Welche Sets die Tabelle zeigt oder ' +
                    'ausblendet und deine Fabrary-Zuordnung stehen nur mit Arbeitsordner in ' +
                    'einer eigenen Datei neben dem Bestand. Ohne Arbeitsordner merkt sie sich ' +
                    'nur dieser Browser.', { closable: true });
            }
            return Promise.resolve();
        }
        if (text === state.configText) return Promise.resolve();
        var name = configName();
        return FCT.storage.readFolderFile(state.folder, name).then(function (file) {
            if (!newFile && file.text.trim() && file.text !== state.configText) {
                return loadConfig(openConfig(), true);
            }
            return FCT.storage.writeFolderFile(state.folder, name, text).then(function () {
                state.configText = text;
                FCT.log.debug('config', 'Konfiguration gespeichert', { name: name });
            });
        }).catch(function (error) {
            FCT.log.error('config', 'Konfigurationsdatei nicht geschrieben', error);
        });
    }

    /*
     * Copy of the last collection in the browser (decided 23.09.2026). After every load,
     * save and change (shortly delayed), the current collection is written to IndexedDB
     * together with its file handle and autosave decision. At the next start it is shown
     * at once, and it helps if the file cannot be reached. The file stays the original and
     * always wins (2.11.1, see file-sync.js, restoreLast and connectFile).
     */
    var COPY_DELAY = 1000;
    var copyTimer = null;

    function rememberCurrent() {
        clearTimeout(copyTimer);
        copyTimer = setTimeout(writeCopy, COPY_DELAY);
    }

    function writeCopy() {
        copyTimer = null;
        // An empty new collection without a file does not replace the remembered one.
        if (!state.file && !state.collection.rows.length) return;
        FCT.storage.rememberFile({
            name: state.file ? state.file.name : '',
            handle: state.file ? state.file.handle : null,
            inFolder: !!(state.file && state.file.inFolder),
            log: changelog.toRecords(changelog.entries()),
            logWritten: changelog.written(),
            logHandle: state.logHandle || state.logCandidate || null,
            autosave: state.autosaveChoice,
            config: configValues(),
            configText: state.configText,
            text: model.toCsv(state.collection),
            fileText: state.fileText,
            updated: new Date().toISOString()
        });
    }

    /*
     * Start-up: the copy of the last collection is shown at once. Then the app connects to
     * its file: automatically if the browser still allows access (e.g. "allow on every
     * visit"), otherwise with one click on "Mit Datei verbinden", because the browser only
     * asks for permission after a click.
     */
    function restoreLast() {
        return FCT.storage.recallFile().then(function (last) {
            if (!last || !last.text) return null;
            var loaded = model.fromCsv(last.text);
            if (!loaded.collection) return null;
            var copyChanged = last.fileText != null &&
                fileSync.hasOwnChanges(last.fileText, last.text);
            setCollection(loaded.collection, last.name ? { name: last.name,
                handle: last.handle || null, inFolder: !!last.inFolder } : null,
                copyChanged || !last.handle);
            changelog.load(last.log || [], last.logWritten);
            if (last.config) { applyConfig(last.config); rebuild(); }
            state.fileText = last.fileText;
            state.configText = last.configText == null ? null : last.configText;
            state.openedText = last.fileText;
            state.logCandidate = last.logHandle || null;
            state.autosaveChoice = last.autosave || null;
            state.fromCopy = true;
            updateStatus();
            var when = last.updated ? new Date(last.updated).toLocaleString('de-DE') : '';
            showMessage('Bestand wiederhergestellt', (last.name || 'Bestand ohne Datei') +
                ' wurde aus der Kopie im Browser geladen' + (when ? ' (Stand ' + when + ')' : '') +
                '. Die Datei bleibt das Original.');
            if (loaded.report.groups.length) showReport(loaded.report);
            FCT.log.info('file', 'Kopie aus dem Browser geladen', { name: last.name,
                rows: state.collection.rows.length, inFolder: !!last.inFolder,
                changed: copyChanged });
            if (!last.handle) {
                showRestoreNotice(last, null, FCT.storage.canWriteBack
                    ? 'Dieser Bestand ist noch mit keiner Datei verbunden – bitte speichern.'
                    : 'Angezeigt wird die Kopie im Browser. Dieser Browser kann nicht direkt in ' +
                        'die Datei schreiben; Strg+S speichert wie gewohnt als Download.');
                return null;
            }

            // A collection in the working folder: one permission for the folder is enough.
            if (last.inFolder && state.folder) {
                if (state.folderAccess) {
                    return deriveFileHandle().then(function () {
                        return connectFile(true);
                    });
                }
                showRestoreNotice(last, 'readwrite', 'Angezeigt wird die Kopie im Browser. ' +
                    'Ein Klick verbindet den Arbeitsordner ' + state.folder.name + ' (der ' +
                    'Browser fragt einmal nach dem Zugriff); sonst fragt er bei der ersten ' +
                    'Änderung.');
                return null;
            }
            var mode = last.autosave === 'on' ? 'readwrite' : 'read';
            return FCT.storage.queryAccess(last.handle, mode).then(function (access) {
                if (access === 'granted') return connectFile(mode === 'readwrite');

                // Diagnosis: "Allow on every visit" should make the browser answer "granted"
                // here. If it does not, the browser did not keep the permission.
                FCT.log.info('file', 'Zugriffsstatus beim Start', { name: last.name,
                    access: access });
                showRestoreNotice(last, mode, 'Angezeigt wird die Kopie im Browser. Der ' +
                    'Browser fragt bei der ersten Änderung nach dem Dateizugriff.');
                return null;
            });
        }).catch(function (error) {
            FCT.log.error('file', 'Kopie aus dem Browser nicht ladbar', error);
            return null;
        });
    }

    // Notice at the top: which copy is shown, with "connect" and "forget".
    function showRestoreNotice(last, mode, text) {
        var buttons = [];
        if (mode) {
            buttons.push({ label: last.inFolder && state.folder ? 'Arbeitsordner verbinden'
                : 'Mit Datei verbinden', primary: true,
                onClick: guarded(function () { return askFileAccess(mode); }) });
        }
        buttons.push({ label: 'Kopie vergessen',
            title: 'Kopie im Browser löschen; beim nächsten Start startet die App leer',
            onClick: function () {
                FCT.storage.forgetFile();
                FCT.notices.clear('restore');
            } });
        FCT.notices.show('restore', 'warn', ['Bestand ', el('strong',
            { text: last.name || '(ohne Datei)' }), ': ' + text], {
            buttons: buttons,
            hint: mode ? 'Der Browser verlangt für den Dateizugriff einen Klick. Erlaubt er ' +
                'ihn dauerhaft („Bei jedem Besuch zulassen“), verbindet sich die App künftig ' +
                'von selbst.' : null
        });
    }

    // Notice while the browser asks for write access, so that its question makes sense.
    function showPermissionNotice(viaFolder) {
        FCT.notices.show('permission', 'warn', viaFolder
            ? 'Der Browser fragt gerade, ob die Anwendung Dateien im Ordner „' +
                state.folder.name + '“ bearbeiten darf. Das ist die Erlaubnis für Bestand, ' +
                'Protokoll und Backups in diesem Ordner – bitte erlauben.'
            : 'Der Browser fragt gerade „Änderungen speichern?“ („Save changes?“). Das ist nur ' +
                'die Erlaubnis für das automatische Speichern dieser Datei – es wird noch ' +
                'nichts gespeichert. Mit „Speichern“ bzw. „Bearbeiten erlauben“ bestätigen.',
            { closable: false });
    }

    /*
     * Asks the browser for access to the file of the shown collection. The browser only
     * asks right after a click or key press, so this runs from the banner button, the
     * autosave button, or the first change (see setDirty). A collection shown from the
     * browser copy is compared with its file first (connectFile), and its result is returned.
     */
    var askingAccess = false;

    function askFileAccess(mode) {
        var handle = state.file && state.file.handle;
        if (!handle || askingAccess) return null;
        askingAccess = true;
        var viaFolder = !!(state.file.inFolder && state.folder);
        var target = viaFolder ? state.folder : handle;
        if (viaFolder) mode = 'readwrite';
        if (mode === 'readwrite') showPermissionNotice(viaFolder);
        return FCT.storage.requestAccess(target, mode).then(function (granted) {
            FCT.notices.clear('permission');
            FCT.log.info('file', 'Zugriff ' + (granted ? 'erlaubt' : 'abgelehnt'), {
                name: state.file.name, mode: mode, viaFolder: viaFolder });
            if (viaFolder) setFolder(state.folder, granted);
            if (!granted) {
                state.autosave.denied = true;
                updateStatus();
                showMessage('Datei', 'Der Browser hat den Zugriff auf ' + (viaFolder
                    ? 'den Arbeitsordner ' + state.folder.name : state.file.name) +
                    ' nicht erlaubt. Strg+S speichert wie bisher; „Automatisch speichern“ in ' +
                    'der Statuszeile fragt erneut.', 'error');
                return null;
            }
            return (viaFolder ? deriveFileHandle() : Promise.resolve()).then(function () {
                if (mode === 'readwrite') ensureLogAccess(true);
                if (state.fromCopy) return connectFile(mode === 'readwrite');
                state.writable = mode === 'readwrite';
                state.autosave.denied = false;
                updateStatus();
                if (state.dirty) scheduleAutosave();
                return null;
            });
        }).then(function (result) {
            askingAccess = false;
            return result;
        }, function (error) {
            askingAccess = false;
            throw error;
        });
    }

    /*
     * The remembered log file (state.logCandidate) is used again once the browser allows
     * writing it. Chrome usually grants it together with the collection file (its question
     * lists both). allowAsk: may ask the browser (only right after a click or key press);
     * otherwise the candidate is kept for later. If the browser refuses, the log file has to
     * be chosen again ("Protokolldatei festlegen").
     */
    function ensureLogAccess(allowAsk) {
        var handle = state.logCandidate;
        if (!handle || state.logHandle || fileInFolder()) return Promise.resolve();
        return FCT.storage.queryAccess(handle, 'readwrite').then(function (access) {
            if (access === 'granted') return true;
            return allowAsk ? FCT.storage.requestAccess(handle, 'readwrite') : null;
        }).then(function (granted) {
            if (granted === null || state.logCandidate !== handle) return;
            state.logCandidate = null;
            if (granted) {
                state.logHandle = handle;
                if (state.writable && changelog.pending().length) writeLog(false);
            }
            updateSaveStatus();
        });
    }

    // True if autosave is wanted but the browser has not been asked for write access yet.
    function needsWriteAccess() {
        return FCT.storage.canWriteBack && !!(state.file && state.file.handle) &&
            state.autosaveChoice !== 'off' && !state.writable && !state.autosave.denied;
    }

    /*
     * Reads the file of the open collection and compares it with the state in the app (see
     * file-sync.js). Resolves with { action, file, error }: an action of fileSync.decide,
     * 'missing' if the file is gone, or 'other' if another collection was opened meanwhile.
     */
    function compareFile() {
        var current = state.file;
        return FCT.storage.readHandle(current.handle).then(function (file) {
            if (state.file !== current) return { action: 'other' };
            return { file: file, action: fileSync.decide(state.fileText, file.text,
                model.toCsv(state.collection)) };
        }, function (error) {
            FCT.log.warn('file', 'Datei nicht lesbar', error);
            return { error: error,
                action: error && error.name === 'NotFoundError' ? 'missing' : 'unreadable' };
        });
    }

    // Explains why the file can be neither loaded nor written.
    function fileProblem(found) {
        return state.file.name + (found.action === 'missing'
            ? ' wurde nicht gefunden. Wurde die Datei verschoben oder umbenannt?'
            : ' ließ sich nicht als Bestand lesen' +
                (found.error ? ' (' + found.error.message + ')' : '') +
                ' und wird deshalb nicht überschrieben.');
    }

    /*
     * Connects the shown copy with its file. If the file is unchanged since the copy was
     * made, the copy (including changes not saved yet) stays and autosave takes over. If the
     * file was changed elsewhere, the file wins. Resolves with 'keep', 'loaded', or the
     * action that prevented it; then the copy stays on display.
     */
    function connectFile(writable) {
        return compareFile().then(function (found) {
            FCT.log.info('file', 'Mit Datei verbunden', { name: state.file && state.file.name,
                action: found.action, dirty: state.dirty });
            if (found.action === 'other') return found.action;
            if (found.action === 'missing' || found.action === 'unreadable') {
                showMessage('Datei', fileProblem(found) + ' Die Kopie im Browser bleibt ' +
                    'angezeigt. Bitte den Bestand über „Öffnen“ laden oder die Kopie mit ' +
                    '„Backup“ sichern.', 'error');
                return found.action;
            }
            FCT.notices.clear('restore');
            if (found.action !== 'keep') return takeFile(found, writable);

            // Log and configuration are read from their files, too.
            state.fromCopy = false;
            state.writable = writable;
            if (writable) ensureLogAccess(false);
            return loadLog().then(function () {
                return fileInFolder() ? loadConfig(openConfig(), true) : null;
            }).then(function () {
                if (configChanged()) state.dirty = true;
                updateStatus();
                if (state.dirty) scheduleAutosave();
                showMessage('Mit Datei verbunden', state.file.name + ' ist verbunden.' +
                    (canAutosave() ? ' Automatisches Speichern ist an.' : ''));
                return 'keep';
            });
        });
    }

    /*
     * Loads the file that was changed outside the app (found: see compareFile) instead of the
     * state in the app. Changes not saved yet are kept in a file aside. The view stays.
     */
    function takeFile(found, writable) {
        var conflict = found.action === 'conflict';
        var own = '﻿' + model.toCsv(state.collection);
        var pending = changelog.toRecords(changelog.pending());
        var last = Object.assign(openConfig(), { autosave: state.autosaveChoice,
            logHandle: state.logHandle || state.logCandidate, logWritten: changelog.written(),
            log: changelog.toRecords(changelog.entries()) });
        found.file.inFolder = state.file.inFolder;
        if (viewReady) saveView();
        viewReady = false;
        loadCollection(found.file);
        state.autosaveChoice = last.autosave;
        state.logCandidate = last.logHandle;
        state.writable = writable;
        if (writable) ensureLogAccess(false);

        // Log entries of discarded changes are left out; the notice names them.
        if (!conflict && fileInFolder()) changelog.load(pending, 0);
        if (conflict) {
            keepAside([{ ending: '.csv', text: own }], found.file.name, pending.map(changeText));
        } else {
            showMessage('Datei neu geladen', found.file.name + ' wurde außerhalb der ' +
                'Anwendung geändert und neu geladen.');
        }
        return loadLog(last).then(function () {
            return loadConfig(last, true);
        }).then(function () {
            if (configChanged()) setDirty(true);
            restoreView();
            updateStatus();
            return 'loaded';
        });
    }

    // A change log record in short form, e.g. "IAR001 Name, ST: 2 → 1".
    function changeText(r) {
        return [r[2], r[3]].filter(Boolean).join(' ') + (r[5] ? ', ' + r[5] : ' – ' + r[1]) +
            ': ' + (r[6] || 'leer') + ' → ' + (r[7] || 'leer');
    }

    /*
     * Keeps own changes that gave way to a changed file: in the working folder as
     * <collection>-konflikt-<time>, otherwise the notice offers to save them. files: list of
     * { ending, text }; fileName: the file that was loaded; changes: what was discarded, as
     * text.
     */
    function keepAside(files, fileName, changes) {
        var name = fileSync.asideName(state.file.name, util.timestamp());
        var names = files.map(function (f) { return name + f.ending; });
        var intro = fileName + ' wurde außerhalb der Anwendung geändert. Es gilt die Datei; ' +
            'deine noch nicht gespeicherten Änderungen wurden nicht übernommen' +
            (changes.length ? ' (' + changes.slice(0, 5).join('; ') + (changes.length > 5
                ? ' und ' + (changes.length - 5) + ' weitere' : '') + ')' : '') + '. ';
        FCT.log.warn('file', 'Konflikt: Datei geladen, eigener Stand daneben', { file: fileName,
            aside: names, changes: changes.length });

        function offer() {
            FCT.notices.show('conflict-' + fileName, 'warn', intro, { closable: true,
                buttons: files.map(function (f, i) {
                    return { label: 'Meinen Stand speichern …', primary: true,
                        onClick: guarded(function () {
                            return FCT.storage.saveAs(names[i], f.text);
                        }) };
                }) });
        }
        if (!hasFolder()) { offer(); return Promise.resolve(); }
        return Promise.all(files.map(function (f, i) {
            return FCT.storage.writeFolderFile(state.folder, names[i], f.text);
        })).then(function () {
            FCT.notices.show('conflict-' + fileName, 'warn', intro + 'Dein Stand liegt als ' +
                names.join(', ') + ' im Arbeitsordner.', { closable: true });
        }, function (error) {
            FCT.log.error('file', 'Eigener Stand nicht geschrieben', error);
            offer();
        });
    }

    /*
     * Checked before every write: may the file be written? Resolves with true if it is
     * unchanged, with 'new' if there is no file (any more), otherwise with false: then the
     * changed file was loaded instead, or the browser did not allow the access. Fails if the
     * file cannot be read.
     */
    function readyToWrite() {
        if (!state.file || !state.file.handle) return Promise.resolve('new');
        var writable = state.writable;
        var checked = state.fromCopy ? Promise.resolve(askFileAccess('readwrite'))
            : compareFile().then(function (found) {
                if (found.action === 'load' || found.action === 'conflict') {
                    return takeFile(found, writable);
                }
                if (found.action === 'unreadable') throw new Error(fileProblem(found));
                return found.action;
            });
        return checked.then(function (action) {
            return action === 'keep' || (action === 'missing' ? 'new' : false);
        });
    }

    /*
     * Back in the window: files changed meanwhile (by another program, another device or
     * another tab) are loaded at once. While a dialog is open, a cell is edited or a save is
     * running, nothing is replaced; then the check before the next write does it.
     */
    var checkingFiles = false;

    function mayReload() {
        return !document.hidden && !state.fromCopy && !!(state.file && state.file.handle) &&
            !$('dialog').open && !document.querySelector('.cell-editor') && !state.saving &&
            !state.autosave.running && !state.autosave.timer;
    }

    function checkFiles() {
        if (checkingFiles || !viewReady || !mayReload()) return Promise.resolve();
        checkingFiles = true;
        var writable = state.writable;
        return compareFile().then(function (found) {
            if (!mayReload()) return null;
            if (found.action === 'load' || found.action === 'conflict') {
                return takeFile(found, writable);
            }
            if (found.action !== 'keep' || !fileInFolder()) return null;
            return loadLog().then(refreshConfig);
        }).catch(function (error) {
            FCT.log.warn('file', 'Dateien nicht geprüft', error);
        }).then(function () { checkingFiles = false; });
    }

    // Loads the configuration file if it was changed outside the app.
    function refreshConfig() {
        return FCT.storage.readFolderFile(state.folder, configName()).then(function (file) {
            if (!file.text.trim() || file.text === state.configText) return null;
            return loadConfig(openConfig(), true).then(function (changed) {
                if (changed) {
                    showMessage('Datei neu geladen', configName() + ' wurde außerhalb der ' +
                        'Anwendung geändert und neu geladen.');
                }
            });
        });
    }

    /*
     * Permission for automatic saving (Chrome/Edge). The browser asks with its own question
     * "Save changes?" / "Änderungen speichern?", which is confusing without context. So the
     * app explains it first. The decision belongs to the file: reopening the same file keeps
     * it, opening another collection asks again. With 'on' the browser still has to ask after
     * every opening - a security rule of the browser; a banner then explains its question.
     */
    function askAutosave(handle, choice) {
        if (!FCT.storage.canWriteBack || !handle) return null;
        state.autosaveChoice = choice;
        if (choice === 'off') { rememberCurrent(); return null; }

        // In the working folder the permission is there already: only the decision counts.
        if (fileInFolder()) {
            state.writable = true;
            var asked = choice === 'on' ? Promise.resolve('on') : openDialog({
                title: 'Automatisch speichern?',
                body: el('p', { text: 'Die Anwendung kann jede Änderung sofort in die Datei im ' +
                    'Arbeitsordner speichern – du musst dann nie mehr an Strg+S denken. Die ' +
                    'Entscheidung gilt für diesen Bestand und lässt sich jederzeit über ' +
                    '„Automatisch speichern“ in der Statuszeile ändern.' }),
                buttons: [
                    { label: 'Nein, ich speichere selbst', value: 'off' },
                    { label: 'Ja, automatisch speichern', value: 'on', primary: true }
                ]
            });
            return asked.then(function (value) {
                if (value === 'on' || value === 'off') state.autosaveChoice = value;
                rememberCurrent();
                updateStatus();
            });
        }
        var decided = choice === 'on' ? Promise.resolve('on') : openDialog({
            title: 'Automatisch speichern?',
            body: el('div', {}, [
                el('p', { text: 'Die Anwendung kann jede Änderung sofort in die geöffnete ' +
                    'Datei speichern – du musst dann nie mehr an Strg+S denken.' }),
                el('p', { text: 'Dafür braucht sie die Erlaubnis des Browsers. Der Browser ' +
                    'fragt gleich selbst „Änderungen speichern?“ (englisch „Save changes?“). ' +
                    'Diese Frage bedeutet: Darf die Anwendung diese Datei automatisch ' +
                    'speichern? Es wird dabei noch nichts gespeichert.' }),
                el('p', { text: 'Die Entscheidung gilt für diesen Bestand und wird gemerkt; ' +
                    'sie lässt sich jederzeit über „Automatisch speichern“ in der Statuszeile ' +
                    'ändern. Bei einem anderen Bestand fragt die Anwendung erneut. Die Frage ' +
                    'des Browsers kommt nach jedem Öffnen wieder; das schreibt der Browser ' +
                    'aus Sicherheitsgründen vor.' })
            ]),
            buttons: [
                { label: 'Nein, ich speichere selbst', value: 'off' },
                { label: 'Ja, automatisch speichern', value: 'on', primary: true }
            ]
        });
        return decided.then(function (value) {
            if (value === 'on' || value === 'off') state.autosaveChoice = value;
            rememberCurrent();
            return value === 'on' ? requestAutosave(handle) : null;
        });
    }

    // Asks the browser for write permission; a banner explains its question meanwhile.
    function requestAutosave(handle) {
        showPermissionNotice(false);
        return FCT.storage.requestWrite(handle).then(function (granted) {
            FCT.notices.clear('permission');
            FCT.log.info('file', 'Erlaubnis für automatisches Speichern ' +
                (granted ? 'erteilt' : 'verweigert'));
            state.writable = granted;
            state.autosave.denied = !granted;
            if (granted) ensureLogAccess(true);
            if (!granted) {
                showMessage('Automatisches Speichern', 'Der Browser hat die Erlaubnis nicht ' +
                    'erteilt. Strg+S speichert wie bisher; „Automatisch speichern“ in der ' +
                    'Statuszeile fragt erneut.', 'error');
            }
            updateStatus();
        });
    }

    // Button in the status line: switches automatic saving on or off (remembered per file).
    function toggleAutosave() {
        if (state.autosaveChoice !== 'off' && canAutosave()) {
            state.autosaveChoice = 'off';
            rememberCurrent();
            clearTimeout(state.autosave.timer);
            state.autosave.timer = null;
            updateStatus();
            return null;
        }
        state.autosaveChoice = 'on';
        state.autosave.denied = false;
        rememberCurrent();
        var handle = state.file && state.file.handle;
        if (handle && !state.writable) return askFileAccess('readwrite');
        updateStatus();
        if (state.dirty) scheduleAutosave();
        return null;
    }

    /*
     * Saves the collection and then the new change log entries. A collection without a file
     * goes into the working folder (the name is asked for), or - without a folder - wherever
     * the user chooses in the file dialog.
     */
    function save() {
        clearTimeout(state.autosave.timer);
        state.autosave.timer = null;
        return readyToWrite().then(function (ready) {
            if (!ready) return null;
            state.saving = true;
            return writeCollection(ready === 'new').then(function (result) {
                state.saving = false;
                return result;
            }, function (error) {
                state.saving = false;
                throw error;
            });
        });
    }

    // Writes the collection, its configuration and its log. newFile: there is no file yet
    // (or it is gone), so the name or place is asked for.
    function writeCollection(newFile) {
        var text = '﻿' + model.toCsv(state.collection);
        var started = Date.now();
        var target = !newFile ? Promise.resolve(null)
            : ensureFolder().then(function () { return hasFolder() ? askFileName() : null; });
        return target.then(function (name) {
            if (name === false) return null;
            if (name) {
                return FCT.storage.writeFolderFile(state.folder, name, text)
                    .then(function (handle) {
                        return { name: name, handle: handle, method: 'file', inFolder: true };
                    });
            }
            var current = newFile && state.file ? { name: state.file.name } : state.file;
            return FCT.storage.saveCollection(text, current).then(function (result) {
                return result && result.handle ? placeFile(result) : result;
            });
        }).then(function (result) {
            if (!result) return null;
            state.file = { name: result.name, handle: result.handle,
                inFolder: !!result.inFolder };
            state.writable = result.method === 'file';
            state.autosave.saved = new Date();
            state.autosave.error = '';
            FCT.notices.clear('autosave');
            FCT.log.info('file', 'Gespeichert', { name: result.name, method: result.method,
                inFolder: !!result.inFolder, chars: text.length, ms: Date.now() - started });
            if (result.method === 'file') {
                state.fileText = withoutBom(text);
                state.fromCopy = false;
                FCT.notices.clear('restore');
            }
            setDirty(false);
            rememberCurrent();
            showMessage('Gespeichert', result.method === 'file'
                ? result.name + ' wurde gespeichert.' + (canAutosave()
                    ? ' Weitere Änderungen werden automatisch gespeichert (abschaltbar in ' +
                        'der Statuszeile).' : '')
                : result.name + ' wurde als Download gespeichert (Download-Ordner des ' +
                    'Browsers).');
            return saveConfig(newFile).then(function () { return saveLog(true); });
        });
    }

    /*
     * Supported browser (feedback on 2.0.7.0): Chrome, and Edge on the same basis. Browsers
     * without file access (e.g. Firefox, Safari) are not supported any more; they can only
     * save as a download (kept as it is, no longer maintained). A notice says so at the start.
     */
    function showBrowserNotice() {
        if (FCT.storage.canWriteBack) return;
        FCT.notices.show('browser', 'warn', 'Dieser Browser wird nicht unterstützt: Er kann ' +
            'nicht direkt in Dateien schreiben, Speichern geht hier nur als Download. ' +
            'Empfohlen: Google Chrome (oder Microsoft Edge).', { closable: true });
        FCT.log.info('app', 'Browser ohne Dateizugriff (nicht unterstützt)');
    }

    /*
     * Automatic saving (Chrome/Edge only): after each change and 1.5 s without further
     * changes, the collection is written into its file - unless the file was changed outside
     * the app (see readyToWrite) - and new change log entries are appended to the log file.
     * The browser allows this only for a file the user opened or saved with write permission;
     * otherwise saving stays manual.
     */
    var AUTOSAVE_DELAY = 1500;

    function canAutosave() {
        return FCT.storage.canWriteBack && state.autosaveChoice !== 'off' &&
            state.writable && !!(state.file && state.file.handle);
    }

    function scheduleAutosave() {
        if (!canAutosave()) return;
        clearTimeout(state.autosave.timer);
        state.autosave.timer = setTimeout(autosave, AUTOSAVE_DELAY);
        updateSaveStatus();
    }

    function autosave() {
        var auto = state.autosave;
        auto.timer = null;
        if (!canAutosave() || !state.dirty) return;
        if (auto.running) { scheduleAutosave(); return; }
        auto.running = true;
        readyToWrite().then(function (ready) {
            // A changed file was loaded instead; a missing one is not created silently.
            if (ready === 'new') throw new Error(fileProblem({ action: 'missing' }));
            return ready ? writeAutomatically(auto) : null;
        }).catch(function (error) {
            auto.error = error && error.message ? error.message : String(error);
            FCT.log.error('file', 'Automatisches Speichern fehlgeschlagen', error);
            FCT.notices.show('autosave', 'error', 'Automatisches Speichern fehlgeschlagen: ' +
                auto.error, { buttons: [{ label: 'Jetzt speichern', primary: true,
                    onClick: guarded(save) }], closable: true });
        }).then(function () {
            auto.running = false;
            updateStatus();
        });
    }

    // The write itself, after the check. Changes made meanwhile stay to be saved.
    function writeAutomatically(auto) {
        var edits = state.edits;
        var text = '﻿' + model.toCsv(state.collection);
        var started = Date.now();
        return FCT.storage.writeFile(state.file.handle, text).then(function () {
            auto.saved = new Date();
            auto.error = '';
            state.dirty = state.edits !== edits;
            state.fileText = withoutBom(text);
            FCT.notices.clear('autosave');
            FCT.log.debug('file', 'Automatisch gespeichert', { name: state.file.name,
                chars: text.length, ms: Date.now() - started });
            rememberCurrent();
            offerOpenedBackup();
            return saveConfig().then(function () {
                return fileInFolder() || state.logHandle || state.logCandidate
                    ? saveLog(false) : null;
            });
        });
    }

    // Save state in the status line: pending, saved, or failed (in red).
    function updateSaveStatus() {
        var auto = state.autosave;
        var box = $('status-save');
        var text = '';
        var cls = '';
        if (!FCT.storage.canWriteBack) {
            text = 'Dieser Browser wird nicht unterstützt – Strg+S speichert nur als Download. ' +
                'Empfohlen: Chrome.';
        } else if (auto.error) {
            text = 'Automatisches Speichern fehlgeschlagen: ' + auto.error + ' – Strg+S';
            cls = 'dirty';
        } else if (canAutosave()) {
            text = auto.timer || auto.running ? 'wird gespeichert …'
                : auto.saved ? 'automatisch gespeichert ' + auto.saved.toLocaleTimeString('de-DE')
                    : 'automatisches Speichern aktiv';
        } else if (state.autosaveChoice === 'off') {
            text = 'Automatisches Speichern ist aus – Strg+S speichert.';
        } else if (state.file && state.file.handle && auto.denied) {
            text = 'Keine Erlaubnis zum automatischen Speichern – Strg+S speichert; der Knopf ' +
                'daneben fragt erneut.';
        } else if (state.file && state.file.handle) {
            text = 'Automatisches Speichern: Der Browser fragt bei der ersten Änderung nach der ' +
                'Erlaubnis („Änderungen speichern?“).';
        } else if (state.collection.rows.length) {
            text = 'Automatisches Speichern startet nach dem ersten Speichern (Strg+S).';
        }
        box.textContent = text;
        box.className = cls;

        // Switch for automatic saving (only where the browser supports it).
        var toggle = $('btn-autosave');
        toggle.hidden = !FCT.storage.canWriteBack;
        var on = state.autosaveChoice !== 'off';
        toggle.textContent = 'Automatisch speichern: ' + (!on ? 'aus'
            : state.file && state.file.handle && !state.writable ? 'jetzt erlauben' : 'an');
        toggle.setAttribute('aria-pressed', String(on));
        $('btn-log-file').hidden = !(canAutosave() && !fileInFolder() && !state.logHandle &&
            !state.logCandidate && changelog.pending().length);
    }

    // After the first automatic save, the state as opened can be kept as a backup.
    function offerOpenedBackup() {
        if (state.backupOffered || state.openedText == null) return;
        state.backupOffered = true;
        var text = state.openedText;
        var name = state.file.name;
        var button = el('button', { type: 'button', text: 'Stand beim Öffnen als Backup sichern',
            onclick: guarded(function () {
                var what = 'Gesichert wird der Stand von ' + name + ' beim Öffnen, also vor ' +
                    'den Änderungen dieser Sitzung.';
                return writeBackup(text, name, what).then(function (result) {
                    if (result) showMessage('Backup erstellt', result.name);
                });
            }) });
        addMessage(el('div', { className: 'report' }, [
            el('h3', { text: 'Automatisch gespeichert – ' +
                new Date().toLocaleTimeString('de-DE') }),
            el('p', { text: name + ' wird ab jetzt nach jeder Änderung gespeichert. Der Stand ' +
                'beim Öffnen lässt sich vorher noch als Backup sichern:' }),
            button
        ]), false);
    }

    /*
     * Log file: <collection>-log.csv, with the latest changelog.LIMIT entries. In the working
     * folder it is written without any question. Otherwise (Chrome/Edge) the user chooses it
     * once; it is remembered with the collection and used again as soon as the browser
     * allows it. interactive = false (autosave) writes only into a known log file, silently.
     */
    function saveLog(interactive) {
        if (fileInFolder()) return writeFolderLog(interactive);
        if (!state.logHandle && state.logCandidate) {
            return ensureLogAccess(interactive).then(function () {
                return state.logHandle || interactive ? writeLog(interactive) : null;
            });
        }
        return writeLog(interactive);
    }

    function writeLog(interactive) {
        var pending = changelog.pending();
        if (!pending.length) return null;
        var base = String(state.file ? state.file.name : 'collection.csv').replace(/\.csv$/i, '');
        var header = changelog.HEADER;
        var records = changelog.toRecords(pending);

        // Complete file content: existing lines plus the new ones, the latest ones only.
        function makeText(existing) {
            return logText(existing, records, 'Die gewählte Datei');
        }
        // Browsers that can only download get the complete log (from the copy in the
        // browser), so that one file under one name always holds everything.
        var full = '﻿' + FCT.csv.stringify([header].concat(
            changelog.fileRecords([], changelog.toRecords(changelog.entries()))));

        var ask = Promise.resolve('choose');
        if (!interactive && !state.logHandle) return null;
        if (interactive && FCT.storage.canWriteBack && !state.logHandle) {
            ask = openDialog({
                title: 'Änderungsprotokoll speichern',
                body: el('p', { text: pending.length + ' neue Einträge. Das Protokoll liegt ' +
                    'in einer eigenen Datei neben dem Bestand. Bitte die bisherige ' +
                    'Protokolldatei wählen (die neuen Einträge werden angehängt, auch wenn ' +
                    'der Browser „Ersetzen“ anbietet) oder einen neuen Namen vergeben.' }),
                hint: 'Die Datei wird für diese Sitzung gemerkt.',
                buttons: [
                    { label: 'Diesmal nicht', value: 'cancel' },
                    { label: 'Protokolldatei wählen …', value: 'choose', primary: true }
                ]
            });
        }
        return ask.then(function (choice) {
            if (choice !== 'choose') return null;
            return FCT.storage.appendLog(base + '-log.csv', state.logHandle, makeText, full);
        }).then(function (result) {
            if (!result) {
                showMessage('Protokoll', 'Das Änderungsprotokoll wurde nicht gespeichert; ' +
                    'die Einträge bleiben erhalten und werden beim nächsten Speichern ' +
                    'geschrieben.', 'error');
                return;
            }
            state.logHandle = result.handle;
            state.logCandidate = null;
            rememberCurrent();
            changelog.markWritten(pending[pending.length - 1]);
            renderLog();
            updateSaveStatus();
            if (interactive) {
                showMessage('Protokoll gespeichert', records.length + ' Einträge → ' +
                    result.name);
            }
        });
    }

    // Text of a log file: the existing records (checked to be a log of this app) plus the
    // new ones, limited to the latest changelog.LIMIT entries.
    function logText(existing, records, what) {
        var header = changelog.HEADER;
        var old = existing.trim() ? FCT.csv.parse(withoutBom(existing)) : [header];
        if (old[0].join('|') !== header.join('|')) {
            throw new Error(what + ' ist kein Änderungsprotokoll dieser Anwendung und wurde ' +
                'nicht verändert.');
        }
        var kept = old.slice(1).filter(function (r) { return r.length >= header.length; });
        return '﻿' + FCT.csv.stringify([header].concat(
            changelog.fileRecords(kept, records)));
    }

    // Writes the new change log entries into the log file in the working folder.
    function writeFolderLog(interactive) {
        var pending = changelog.pending();
        if (!pending.length) return Promise.resolve();
        var name = logName();
        return FCT.storage.readFolderFile(state.folder, name).then(function (file) {
            var text = logText(file.text, changelog.toRecords(pending), name);
            return FCT.storage.writeFolderFile(state.folder, name, text);
        }).then(function () {
            changelog.markWritten(pending[pending.length - 1]);
            rememberCurrent();
            renderLog();
            updateSaveStatus();
            if (interactive) {
                showMessage('Protokoll gespeichert', pending.length + ' Einträge → ' + name);
            }
        });
    }

    // Button in the status line: choose the log file once, then autosave writes it too.
    function chooseLogFile() {
        return saveLog(true);
    }

    // Writes a backup: into the working folder without a dialog, otherwise as before.
    /*
     * Backup (feedback on 2.0.6.3): a dialog of its own asks for the file name (proposed:
     * <collection>-backup-<time>.csv) and can be cancelled. The backup goes into the working
     * folder without a further dialog (an existing file is never overwritten), otherwise into
     * the "Speichern unter" dialog of the browser, or - without file access - as a download.
     * what: text above the name, e.g. that the state as opened is saved. Resolves with
     * { name } of the backup, or null if cancelled.
     */
    function writeBackup(text, name, what) {
        var base = String(name || DEFAULT_NAME).replace(/\.csv$/i, '');
        var input = el('input', { type: 'text', size: '40' });
        input.value = base + '-backup-' + util.timestamp() + '.csv';
        var done = null;
        input.addEventListener('keydown', function (event) {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            done('save');
        });
        var place = hasFolder() ? 'Arbeitsordner „' + state.folder.name + '“'
            : FCT.storage.canWriteBack ? 'wählst du danach im Dialog „Speichern unter“'
            : 'Download (Download-Ordner bzw. Nachfrage des Browsers)';
        return openDialog({
            title: 'Backup anlegen',
            body: el('div', {}, [
                el('p', { text: what || 'Eine Kopie des aktuellen Bestands wird als eigene ' +
                    'Datei gesichert; der Bestand selbst bleibt unverändert.' }),
                el('table', { className: 'info' }, [
                    el('tr', {}, [el('th', { text: 'Dateiname' }), el('td', {}, [input])]),
                    el('tr', {}, [el('th', { text: 'Ort' }), el('td', { text: place })])
                ])
            ]),
            setup: function (finish) {
                done = finish;
                setTimeout(function () { input.focus(); input.select(); }, 0);
            },
            buttons: [
                { label: 'Abbrechen', value: 'cancel' },
                { label: 'Backup anlegen', value: 'save', primary: true }
            ]
        }).then(function (value) {
            var file = input.value.trim();
            if (value !== 'save' || !file) return null;
            if (!/\.csv$/i.test(file)) file += '.csv';
            if (!hasFolder()) return FCT.storage.saveAs(file, text);
            return FCT.storage.folderFile(state.folder, file, false).then(function () {
                showMessage('Backup', file + ' gibt es im Arbeitsordner schon. Bitte einen ' +
                    'anderen Namen wählen – eine vorhandene Datei wird nie überschrieben.');
                return writeBackup(text, name, what);
            }, function () {
                return FCT.storage.writeFolderFile(state.folder, file, text).then(function () {
                    FCT.log.info('file', 'Backup im Arbeitsordner', file);
                    return { name: file + ' (im Arbeitsordner ' + state.folder.name + ')' };
                });
            });
        });
    }

    function backup() {
        var text = '﻿' + model.toCsv(state.collection);
        return writeBackup(text, state.file && state.file.name).then(function (result) {
            if (result) showMessage('Backup erstellt', result.name);
        });
    }

    // Common flow of both imports: pick file, convert, preview, accept. confirmed: the user
    // already agreed to leave unsaved changes (e.g. in "Öffnen"). options.assistant: the setup
    // assistant saves right afterwards, so the hint to save is left out (issue #3).
    function runImport(accept, convert, confirmed, options) {
        if (!confirmed && !confirmDiscard()) return Promise.resolve(null);
        return FCT.storage.pickFile(accept).then(function (file) {
            if (!file) return null;
            $('busy').hidden = false;
            return Promise.resolve(convert(file)).then(function (result) {
                $('busy').hidden = true;
                if (result.collection) {
                    model.reportPlaysets(result.report,
                        model.keepPlaysets(result.collection.rows));
                    model.reportFirstIn(result.report,
                        model.keepFirstIn(result.collection.rows));
                    var check = model.validate(result.collection);
                    check.groups.forEach(function (g) { result.report.groups.push(g); });
                }
                FCT.log.info('import', 'Import gelesen', { file: file.name,
                    rows: result.collection ? result.collection.rows.length : 0,
                    errors: result.report.count('error') });
                return preview(result.report, !!result.collection).then(function (ok) {
                    showReport(result.report);
                    FCT.log.info('import', ok ? 'Import übernommen' : 'Import verworfen');
                    if (!ok) return;
                    // The own Fabrary mapping belongs to the user, not to the imported data.
                    result.collection.fabraryOverrides = state.collection.fabraryOverrides;
                    setCollection(result.collection, null, true);
                    changelog.add('Import', null, '', '', file.name + ' – ' +
                        result.collection.rows.length + ' Zeilen');
                    if (options && options.assistant) return;
                    showMessage('Import übernommen', 'Der Bestand ist noch nicht gespeichert. ' +
                        'Bitte „Speichern“ wählen, um ihn als CSV-Datei abzulegen.');
                });
            }, function (error) {
                $('busy').hidden = true;
                FCT.log.error('import', 'Import fehlgeschlagen', error);
                throw error;
            });
        });
    }

    function importOds(confirmed, options) {
        return runImport('.ods', function (file) {
            return file.arrayBuffer().then(FCT.importOds.importOds);
        }, confirmed === true, options);
    }

    function importFabrary(confirmed, options) {
        return runImport('.csv,text/csv', function (file) {
            return file.text().then(FCT.importFabrary.importFabrary);
        }, confirmed === true, options);
    }

    function exportFabrary() {
        var result = FCT.exportFabrary.exportFabrary(state.collection);
        FCT.storage.download('fabrary-' + util.timestamp() + '.csv', result.text);
        FCT.log.info('export', 'Fabrary-Export', { chars: result.text.length });
        showReport(result.report);
    }

    /*
     * "Fabrary-Zuordnung" (issue #17, addendum): the collection's own Fabrary mapping on top
     * of the shipped one (fabrary-map.js). Sets and variants with a shipped or own entry are
     * listed. A value typed into a field becomes an own entry, an empty field takes the value
     * without it (shown grey), "-" stands for an explicitly empty value. From here the user
     * can compare the mapping with an export of Fabrary (compareFabraryMap).
     */
    function fabraryMap() {
        var map = FCT.fabraryMap;
        var shipped = FCT.DATA.fabraryMap || map.empty();
        var own = state.collection.fabraryOverrides || map.empty();
        var rowsByKey = new Map();
        FCT.exportFabrary.baseRows().forEach(function (row) { rowsByKey.set(row.key, row); });

        // Sets: one line per set code with a shipped or own name.
        var setLines = [];
        var setBody = el('tbody');
        function addSetLine(code) {
            var input = el('input', { type: 'text', placeholder: shippedSet(code) });
            if (Object.prototype.hasOwnProperty.call(own.sets, code)) {
                input.value = own.sets[code] === '' ? map.EMPTY_MARK : own.sets[code];
            }
            markOwn(input);
            setLines.push({ code: code, input: input });
            setBody.appendChild(el('tr', {}, [
                el('th', { text: code }),
                el('td', { className: 'reference', text: FCT.reference.setName(code) }),
                el('td', {}, [input]),
                el('td', {}, [resetButton([input])])
            ]));
        }
        function shippedSet(code) {
            return Object.prototype.hasOwnProperty.call(shipped.sets, code)
                ? shipped.sets[code] || '(leer)' : FCT.reference.setName(code);
        }
        union(shipped.sets, own.sets).forEach(addSetLine);

        // Variants: one line per export row with a shipped or own entry. Own entries of rows
        // the reference data no longer has are kept as they are.
        var variantLines = [];
        var variantBody = el('tbody');
        function addVariantLine(key) {
            var row = rowsByKey.get(key);
            if (!row) return;
            var entry = own.variants[key] || {};
            var inputs = {};
            var cells = map.FIELDS.map(function (field) {
                var base = map.value(row, field, own, shipped, true).value;
                var input = el('input', { type: 'text', placeholder: base || '(leer)' });
                if (Object.prototype.hasOwnProperty.call(entry, field)) {
                    input.value = entry[field] === '' ? map.EMPTY_MARK : entry[field];
                }
                markOwn(input);
                inputs[field] = input;
                return el('td', {}, [input]);
            });
            var line = el('tr', {}, [el('th', {}, [
                el('div', { text: row.identity[4] + ' ' + row.identity[1] }),
                el('div', { className: 'what', text: variantText(row) })
            ])].concat(cells, [el('td', {}, [resetButton(Object.keys(inputs).map(function (f) {
                return inputs[f];
            }))])]));
            variantLines.push({ row: row, inputs: inputs, line: line });
            variantBody.appendChild(line);
        }
        var unknown = Object.keys(own.variants).filter(function (key) {
            return !rowsByKey.has(key);
        });
        union(shipped.variants, own.variants).forEach(addVariantLine);

        // An input with a value of its own is marked like a local change in the row dialog.
        function markOwn(input) {
            input.classList.toggle('override', input.value.trim() !== '');
            input.addEventListener('input', function () {
                input.classList.toggle('override', input.value.trim() !== '');
            });
        }
        function resetButton(inputs) {
            return el('button', { type: 'button', className: 'reset', text: '↺',
                title: 'Eigene Zuordnung entfernen', onclick: function () {
                    inputs.forEach(function (input) {
                        input.value = '';
                        input.classList.remove('override');
                    });
                } });
        }

        // Adding a set or all variants of a card number.
        var setChoice = el('select', {}, [el('option', { value: '', text: 'Set wählen …' })]
            .concat(FCT.reference.data().sets.map(function (set) {
                return set[0];
            }).filter(function (code, i, all) {
                return all.indexOf(code) === i;
            }).sort().map(function (code) {
                return el('option', { value: code,
                    text: code + ' – ' + FCT.reference.setName(code) });
            })));
        var addSet = el('button', { type: 'button', text: 'Set hinzufügen', onclick: function () {
            var code = setChoice.value;
            var listed = setLines.some(function (l) { return l.code === code; });
            if (code && !listed) addSetLine(code);
        } });
        var cardNumber = el('input', { type: 'text', placeholder: 'Kartennummer, z. B. ANQ006' });
        var addVariant = el('button', { type: 'button', text: 'Varianten hinzufügen',
            onclick: function () {
                var id = cardNumber.value.trim().toUpperCase();
                rowsByKey.forEach(function (row, key) {
                    var listed = variantLines.some(function (l) { return l.row.key === key; });
                    if (row.identity[4] === id && !listed) addVariantLine(key);
                });
            } });

        // The search narrows the variants (also with wildcards).
        var search = el('input', { type: 'search', placeholder: 'Varianten suchen (* ?)' });
        search.addEventListener('input', function () {
            var text = util.fold(search.value);
            var test = util.wildcard(search.value);
            variantLines.forEach(function (l) {
                var what = util.fold(l.line.textContent + ' ' + Object.keys(l.inputs)
                    .map(function (f) { return l.inputs[f].value; }).join(' '));
                l.line.hidden = !!text && !(test ? test(what) : what.indexOf(text) >= 0);
            });
        });

        var head = function (labels) {
            return el('thead', {}, [el('tr', {}, labels.map(function (label) {
                return el('th', { text: label });
            }))]);
        };
        var body = el('div', { className: 'report take-over fabrary-map' }, [
            el('p', { className: 'what', text: 'Wo Fabrary Sets, Identifier oder Treatments ' +
                'anders nennt als die Stammdaten, schreibt der Export Fabrarys Namen. ' +
                'Mitgeliefert sind ' + Object.keys(shipped.sets).length + ' Sets und ' +
                Object.keys(shipped.variants).length + ' Varianten; eigene Einträge gehen vor.' }),
            el('h3', { text: 'Sets' }),
            el('table', { className: 'row-form' }, [
                head(['Code', 'Stammdaten', 'Name bei Fabrary', '']), setBody]),
            el('div', { className: 'add-line' }, [setChoice, addSet]),
            el('h3', { text: 'Varianten' }),
            search,
            el('table', { className: 'row-form' }, [
                head(['Variante', 'Identifier', 'Set', 'Treatment', '']), variantBody]),
            el('div', { className: 'add-line' }, [cardNumber, addVariant]),
            unknown.length ? el('p', { className: 'what', text: unknown.length + ' eigene ' +
                'Einträge gehören zu Varianten, die die Stammdaten nicht mehr kennen; sie ' +
                'bleiben erhalten.' }) : null
        ]);

        // Reads the fields back into a new own mapping.
        function read() {
            var result = map.empty();
            unknown.forEach(function (key) { result.variants[key] = own.variants[key]; });
            function valueOf(input) {
                var v = input.value.trim();
                return v === map.EMPTY_MARK ? '' : v;
            }
            setLines.forEach(function (l) {
                if (l.input.value.trim()) map.setSet(result, l.code, valueOf(l.input), shipped);
            });
            variantLines.forEach(function (l) {
                var wanted = {};
                map.FIELDS.forEach(function (field) {
                    if (l.inputs[field].value.trim()) wanted[field] = valueOf(l.inputs[field]);
                });
                map.setVariant(result, l.row, wanted, shipped);
            });
            return result;
        }

        return openDialog({
            title: 'Fabrary-Zuordnung',
            body: body,
            hint: 'Leeres Feld = mitgelieferter Wert bzw. Regel des Exports (grau), „-“ = ' +
                'ausdrücklich leer. Die eigene Zuordnung steht in der Konfigurationsdatei ' +
                'neben dem Bestand.',
            wide: true,
            buttons: [
                { label: 'Mit Fabrary-Export abgleichen …', value: 'compare', left: true },
                { label: 'Abbrechen', value: 'cancel' },
                { label: 'Übernehmen', value: 'accept', primary: true }
            ]
        }).then(function (value) {
            if (value === 'cancel') return null;
            takeFabraryMap(read(), 'von Hand geändert');
            return value === 'compare' ? compareFabraryMap() : null;
        });
    }

    // Keys of two objects together, sorted.
    function union(a, b) {
        return Object.keys(Object.assign({}, a, b)).sort();
    }

    // Edition, foiling and treatments of an export row, for the dialogs.
    function variantText(row) {
        return [row.identity[5], row.identity[6] || 'Standard', row.art].filter(Boolean)
            .join(' · ');
    }

    // Takes a new own Fabrary mapping, if it differs from the current one.
    function takeFabraryMap(next, what) {
        var before = state.collection.fabraryOverrides || FCT.fabraryMap.empty();
        var count = function (m) {
            return Object.keys(m.sets).length + Object.keys(m.variants).length;
        };
        if (JSON.stringify(sortedMap(next)) === JSON.stringify(sortedMap(before))) return false;
        state.collection.fabraryOverrides = next;
        changelog.add('Fabrary-Zuordnung', null, '', count(before) + ' Einträge',
            count(next) + ' Einträge, ' + what);
        FCT.log.info('fabrary-map', 'Fabrary-Zuordnung geändert', { what: what,
            sets: Object.keys(next.sets).length, variants: Object.keys(next.variants).length });
        setDirty(true);
        return true;
    }

    /*
     * "Mit Fabrary-Export abgleichen": reads a collection export of Fabrary and shows where
     * Fabrary's names differ from the mapping in effect. Clear findings are ticked; for
     * unclear ones the user picks the Fabrary row or leaves them out. Afterwards the dialog
     * "Fabrary-Zuordnung" opens again.
     */
    function compareFabraryMap() {
        var map = FCT.fabraryMap;
        var shipped = FCT.DATA.fabraryMap || map.empty();
        return FCT.storage.pickFile('.csv,text/csv').then(function (file) {
            if (!file) return fabraryMap();
            $('busy').hidden = false;
            return file.text().then(function (text) {
                $('busy').hidden = true;
                var own = state.collection.fabraryOverrides || map.empty();
                var result = map.compare(FCT.exportFabrary.baseRows(), text, own);
                FCT.log.info('fabrary-map', 'Fabrary-Export abgeglichen', { file: file.name,
                    matched: result.matched, sets: result.sets.length,
                    variants: result.variants.length, unclear: result.unclear.length,
                    notInFabrary: result.notInFabrary.length, error: result.error });
                if (result.error) {
                    showMessage('Fabrary-Abgleich', result.error, 'error');
                    return null;
                }
                return showFabraryFindings(result, file.name, own, shipped);
            }, function (error) {
                $('busy').hidden = true;
                throw error;
            });
        });
    }

    function showFabraryFindings(result, name, own, shipped) {
        var map = FCT.fabraryMap;
        var summary = result.matched.toLocaleString('de-DE') + ' Varianten bei Fabrary ' +
            'gefunden, ' + result.notInFabrary.length + ' gibt es dort nicht.';
        if (!result.sets.length && !result.variants.length && !result.unclear.length) {
            showMessage('Fabrary-Abgleich', name + ': keine Abweichungen zur geltenden ' +
                'Zuordnung. ' + summary);
            return fabraryMap();
        }

        var boxes = [];
        var choices = [];
        function quoted(text) { return '„' + text + '“'; }
        function changes(current, found) {
            return map.FIELDS.filter(function (field) {
                return Object.prototype.hasOwnProperty.call(found, field) &&
                    found[field] !== current[field];
            }).map(function (field) {
                return field + ': ' + quoted(current[field]) + ' → ' + quoted(found[field]);
            }).join(' · ');
        }
        function card(row) {
            return el('strong', { text: row.identity[4] + ' ' + row.identity[1] });
        }
        function group(title, items) {
            return items.length ? el('details', { className: 'group', open: true }, [
                el('summary', { text: title + ' (' + items.length + ')' }),
                el('ul', { className: 'cards' }, items)
            ]) : null;
        }

        var setItems = result.sets.map(function (s) {
            var box = el('input', { type: 'checkbox' });
            box.checked = true;
            box._apply = function (next) { map.setSet(next, s.code, s.fabrary, shipped); };
            boxes.push(box);
            return el('li', {}, [el('label', {}, [box, ' ',
                el('strong', { text: s.code + ' ' + FCT.reference.setName(s.code) }),
                el('div', { className: 'what', text: 'Set: ' + quoted(s.current) + ' → ' +
                    quoted(s.fabrary) })])]);
        });
        var variantItems = result.variants.map(function (v) {
            var box = el('input', { type: 'checkbox' });
            box.checked = true;
            box._apply = function (next) { takeVariant(next, v.row, v.fabrary); };
            boxes.push(box);
            return el('li', {}, [el('label', {}, [box, ' ', card(v.row),
                ' (' + variantText(v.row) + ')',
                el('div', { className: 'what', text: changes(v.current, v.fabrary) })])]);
        });
        var unclearItems = result.unclear.map(function (u) {
            var select = el('select', {}, [el('option', { value: '',
                text: 'nicht übernehmen' })].concat(u.candidates.map(function (c, i) {
                return el('option', { value: String(i), text: [c.identifier, c.set,
                    c.treatment || '(ohne Treatment)'].filter(function (t) {
                    return t != null;
                }).join(' · ') });
            })));
            choices.push({ select: select, unclear: u });
            return el('li', {}, [card(u.row), ' (' + variantText(u.row) + ')',
                el('div', { className: 'what' }, ['Bei Fabrary mehrdeutig: ', select])]);
        });
        var absentItems = result.notInFabrary.slice(0, 50).map(function (row) {
            return el('li', {}, [card(row), ' (' + variantText(row) + ')']);
        });

        // Keeps the fields of an own entry that the finding does not name.
        function takeVariant(next, row, found) {
            map.setVariant(next, row, Object.assign({}, next.variants[row.key] || {}, found),
                shipped);
        }

        function tick(on) { boxes.forEach(function (b) { b.checked = on; }); }
        return openDialog({
            title: 'Fabrary-Abgleich – ' + name,
            body: el('div', { className: 'report take-over' }, [
                el('p', { className: 'what', text: summary + ' Angezeigt sind nur ' +
                    'Abweichungen zur geltenden Zuordnung.' }),
                group('Set-Namen', setItems),
                group('Varianten', variantItems),
                group('Unklar', unclearItems),
                absentItems.length ? el('details', { className: 'group' }, [
                    el('summary', { text: 'Bei Fabrary nicht vorhanden (' +
                        result.notInFabrary.length + ')' }),
                    el('ul', { className: 'cards' }, absentItems)
                ]) : null
            ]),
            hint: 'Angehakte Abweichungen kommen in die eigene Zuordnung dieses Bestands.',
            wide: true,
            buttons: [
                { label: 'Alle', left: true, onClick: function () { tick(true); } },
                { label: 'Keine', left: true, onClick: function () { tick(false); } },
                { label: 'Abbrechen', value: 'cancel' },
                { label: 'Übernehmen', value: 'accept', primary: true }
            ]
        }).then(function (value) {
            if (value !== 'accept') return fabraryMap();
            var next = JSON.parse(JSON.stringify(own));
            boxes.forEach(function (b) { if (b.checked) b._apply(next); });
            choices.forEach(function (c) {
                if (c.select.value === '') return;
                takeVariant(next, c.unclear.row, c.unclear.candidates[Number(c.select.value)]);
            });
            var taken = takeFabraryMap(next, 'Abgleich mit ' + name);
            showMessage('Fabrary-Abgleich', taken ? 'Die Zuordnung ist übernommen und wird ' +
                'mit dem Bestand gespeichert.' : 'Nichts übernommen.');
            return fabraryMap();
        });
    }

    /*
     * Wants list for Cardmarket (issue #7): one set or several ticked sets together, as in the
     * first tool; further options are the rarities, the basis of the quantity, the set name at
     * the end of a line and "only the current view". Everything but the sets is remembered.
     */
    var CARDMARKET_DEFAULTS = { rarities: [], basis: 'total', suffix: 'none', viewOnly: false };

    function exportCardmarket() {
        var collection = state.collection;
        var saved = Object.assign({}, CARDMARKET_DEFAULTS,
            FCT.settings.get('cardmarketExport', {}));

        // Sets of the collection as the table groups them (column Set), newest first.
        var rowsBySet = new Map();
        collection.rows.forEach(function (row) {
            if (row._reference || !row.Id.trim()) return;
            if (!rowsBySet.has(row.Set)) rowsBySet.set(row.Set, []);
            rowsBySet.get(row.Set).push(row);
        });
        if (!rowsBySet.size) {
            showMessage('Export nach Cardmarket', 'Der Bestand enthält noch keine Karten.');
            return null;
        }
        var sets = Array.from(rowsBySet.keys()).map(function (name) {
            var info = setInfo(name, rowsBySet.get(name));
            return { name: name, label: info.label || '(ohne Set)', date: info.date || '' };
        }).sort(function (a, b) {
            if (a.date !== b.date) return !a.date ? 1 : !b.date ? -1 : a.date < b.date ? 1 : -1;
            return a.label.localeCompare(b.label);
        });

        // Set list with search, as in "Sets anzeigen".
        var setBoxes = [];
        var setList = el('ul', { className: 'cards set-list' });
        sets.forEach(function (set) {
            var box = el('input', { type: 'checkbox' });
            box._set = set;
            box._count = el('span', { className: 'what' });
            setBoxes.push(box);
            var date = set.date ? new Date(set.date + 'T00:00:00').toLocaleDateString('de-DE')
                : 'ohne Datum';
            box._item = el('li', {}, [el('label', {}, [box, ' ',
                el('strong', { text: set.label }), el('span', { className: 'what',
                    text: ' ' + date + ' · ' }), box._count])]);
            setList.appendChild(box._item);
        });
        var search = el('input', { type: 'search', placeholder: 'Set suchen (* ?)',
            title: 'Enthält den Text; * = beliebiger Text, ? = ein Zeichen' });
        search.addEventListener('input', function () {
            var text = util.fold(search.value);
            var test = util.wildcard(search.value);
            setBoxes.forEach(function (box) {
                var name = util.fold(box._set.label);
                box._item.hidden = !(!text || (test ? test(name) : name.indexOf(text) >= 0));
            });
        });
        function tickShown(on) {
            setBoxes.forEach(function (box) { if (!box._item.hidden) box.checked = on; });
            update();
        }

        // Rarities that occur in the collection, in the order of the vocabulary.
        var present = new Set(collection.rows.map(function (row) { return row.Rarity; }));
        var rarityBoxes = model.choices('Rarity', collection.rows).filter(function (r) {
            return present.has(r);
        }).map(function (rarity) {
            var box = el('input', { type: 'checkbox' });
            box._value = rarity;
            box.checked = saved.rarities.indexOf(rarity) >= 0;
            return box;
        });

        function radios(name, choices, current) {
            return choices.map(function (c) {
                var input = el('input', { type: 'radio', name: name, value: c[0] });
                input.checked = c[0] === current;
                return input;
            });
        }
        function labelled(inputs, texts) {
            return inputs.map(function (input, i) {
                return el('label', { className: 'cm-option' }, [input, ' ' + texts[i]]);
            });
        }
        var basisInputs = radios('cm-basis', [['total'], ['set']], saved.basis);
        var suffixInputs = radios('cm-suffix', [['none'], ['set'], ['setEdition']],
            saved.suffix);
        var viewRows = grid.visibleRows();
        var viewBox = el('input', { type: 'checkbox' });
        viewBox.checked = saved.viewOnly;
        var preview = el('p', { className: 'cm-preview' });

        function checkedValue(inputs) {
            return inputs.filter(function (i) { return i.checked; })[0].value;
        }
        function current() {
            return {
                sets: setBoxes.filter(function (b) { return b.checked; }).map(function (b) {
                    return b._set.name;
                }),
                rarities: rarityBoxes.filter(function (b) { return b.checked; })
                    .map(function (b) { return b._value; }),
                basis: checkedValue(basisInputs),
                suffix: checkedValue(suffixInputs),
                viewOnly: viewBox.checked,
                rows: viewBox.checked ? viewRows : null
            };
        }

        // Counts per set and the preview follow every change.
        function update() {
            var options = current();
            setBoxes.forEach(function (box) {
                var count = FCT.exportCardmarket.wants(collection, Object.assign({}, options,
                    { sets: [box._set.name] })).reduce(function (sum, w) {
                    return sum + w.quantity;
                }, 0);
                box._count.textContent = count ? count.toLocaleString('de-DE') + ' fehlend'
                    : 'nichts fehlt';
            });
            var button = $('dialog-buttons').querySelector('button.primary');
            if (!options.sets.length) {
                preview.textContent = 'Bitte mindestens ein Set anhaken.';
                if (button) button.disabled = true;
                return;
            }
            var result = FCT.exportCardmarket.exportCardmarket(collection, options);
            preview.textContent = 'Vorschau: ' +
                FCT.exportCardmarket.describe(result.lines, result.cards);
            if (button) button.disabled = !result.lines;
        }

        var body = el('div', { className: 'report take-over cardmarket-export' }, [
            el('h3', { text: 'Sets' }),
            el('div', { className: 'cm-row' }, [search,
                el('button', { type: 'button', text: 'Alle',
                    onclick: function () { tickShown(true); } }),
                el('button', { type: 'button', text: 'Keine',
                    onclick: function () { tickShown(false); } })]),
            setList,
            el('h3', { text: 'Seltenheit (keine angehakt = alle)' }),
            el('div', { className: 'cm-row' }, labelled(rarityBoxes, rarityBoxes.map(
                function (b) { return b._value; }))),
            el('h3', { text: 'Menge' }),
            el('div', { className: 'cm-row' }, labelled(basisInputs, [
                'fehlend gesamt – Playset minus alle Exemplare der Karte über alle Sets',
                'fehlend je Set – jedes Set für sich vollständig'])),
            el('h3', { text: 'Set am Zeilenende' }),
            el('div', { className: 'cm-row' }, labelled(suffixInputs, [
                'nicht anhängen', 'Setname', 'Setname und Edition'])),
            el('div', { className: 'cm-row' }, labelled([viewBox], [
                'Nur Zeilen der aktuellen Ansicht (Suche und Filter, ' +
                viewRows.length.toLocaleString('de-DE') + ' Zeilen)'])),
            preview
        ]);
        body.addEventListener('change', update);

        return openDialog({
            title: 'Export nach Cardmarket – Wants-Liste',
            body: body,
            hint: 'Die Datei lässt sich bei Cardmarket unter Wants → „Add Deck List“ einfügen. ' +
                'Es stehen nur Karten darin, die für ein Playset noch fehlen. Zeilen mit ' +
                'gleichem Namen und Pitch zählen zusammen (auch CC Label), wie im ersten Tool.',
            wide: true,
            buttons: [
                { label: 'Abbrechen', value: 'cancel' },
                { label: 'Exportieren', value: 'accept', primary: true }
            ],
            setup: function () { update(); }
        }).then(function (value) {
            if (value !== 'accept') return;
            var options = current();
            FCT.settings.set('cardmarketExport', { rarities: options.rarities,
                basis: options.basis, suffix: options.suffix, viewOnly: options.viewOnly });
            var result = FCT.exportCardmarket.exportCardmarket(collection, options);
            if (result.lines) {
                FCT.storage.download('cardmarket-wants-' + util.timestamp() + '.txt',
                    result.text, 'text/plain;charset=utf-8');
            }
            FCT.log.info('export', 'Cardmarket-Export', { sets: options.sets.length,
                lines: result.lines, cards: result.cards, basis: options.basis });
            showReport(result.report);
        });
    }

    /*
     * Cardmarket prices (issue #94). The prices lie in cardmarket-prices.json: in the working
     * folder, otherwise in a file the user chose once (its handle is remembered in the
     * browser). They never go into collection.csv; the column "Wert" and the total in the
     * status line are calculated from them. No reminders: the toolbar and the status line
     * only show the date of the prices.
     */
    var PRICES_HANDLE = 'cardmarketPricesFile';
    var prices = FCT.cardmarketPrices;

    // Value of a row ({ total, estimated, missing, parts }), or null without prices.
    function rowValue(row) {
        return state.prices.file
            ? prices.value(state.prices.file, FCT.cardmarketMap.shipped(), row) : null;
    }

    // State of the mapping of a product (entry of cardmarketPrices), as shown everywhere.
    function mappingText(product) {
        if (!product) return 'nicht zugeordnet';
        if (product.status === 'confirmed') {
            return 'sicher (geprüft' + (product.corrected ? ', eigene Korrektur' : '') + ')';
        }
        if (product.status === 'manual') return 'eigene ID, ungeprüft';
        return FCT.cardmarketMap.isSure(product.status) ? 'sicher' : 'geschätzt';
    }

    // Value of a row as sortable text ("12.48"); empty without a priced quantity.
    function valueText(row) {
        var v = rowValue(row);
        if (!v || !v.parts.some(function (p) { return p.quantity && p.price; })) return '';
        return v.total.toFixed(2);
    }

    // Cell text: "12,48 €", "≈" for an estimated mapping, "?" for a quantity without price.
    function valueDisplay(text, row) {
        var v = rowValue(row);
        if (!v) return '';
        var missing = v.missing ? '?' : '';
        if (!text) return missing;
        return (v.estimated ? '≈ ' : '') + prices.money(v.total) + (missing ? ' ?' : '');
    }

    // Tooltip: quantity × price per foiling, with the state of the mapping.
    function valueTip(text, row) {
        var v = rowValue(row);
        if (!v) return 'Keine Cardmarket-Preise – laden über „Aktualisieren …“ (Gruppe Preise)';
        var lines = v.parts.map(function (p) {
            if (!p.product) return p.label + ': kein Cardmarket-Produkt zugeordnet';
            if (!p.price) return p.label + ': kein Preis bei Cardmarket';
            var how = mappingText(p.product) +
                (p.price.basis === 'trend' ? ', Trend' : '');
            return p.label + ': ' + (p.quantity ? p.quantity + ' × ' + prices.money(p.price.value) +
                ' = ' + prices.money(p.amount) : prices.money(p.price.value) + ' je Karte') +
                ' (' + how + ')';
        });
        if (!lines.length) lines.push('Keine Variante mit Cardmarket-Produkt');
        lines.push('30-Tage-Durchschnitt (ersatzweise Trend) · Cardmarket, Stand ' +
            (prices.guideDate(state.prices.file) || 'unbekannt'));
        lines.push('Klicken für Detailansicht der Cardmarket-Zuordnung (auch Leertaste)');
        return lines.join('\n');
    }

    // Lowest or highest price per card among the foilings of a row ({ low, high }), or null.
    function rowRange(row) {
        return state.prices.file
            ? prices.range(state.prices.file, FCT.cardmarketMap.shipped(), row) : null;
    }

    // "↓ Preis" / "↑ Preis" (end 'low' or 'high') as sortable text, cell text and tooltip.
    function rangeText(row, end) {
        var r = rowRange(row);
        return r ? r[end].price.value.toFixed(2) : '';
    }

    function rangeDisplay(text, row, end) {
        var r = text ? rowRange(row) : null;
        return r ? (r[end].sure ? '' : '≈ ') + prices.money(r[end].price.value) : '';
    }

    function rangeTip(row, end) {
        var r = rowRange(row);
        if (!r) return state.prices.file ? 'Kein Cardmarket-Preis zu dieser Variante'
            : 'Keine Cardmarket-Preise – laden über „Aktualisieren …“ (Gruppe Preise)';
        var p = r[end];
        return (end === 'low' ? 'Niedrigster' : 'Höchster') + ' Preis je Karte: ' + p.label +
            ', ' + prices.money(p.price.value) + ' (' + mappingText(p.product) +
            (p.price.basis === 'trend' ? ', Trend' : '') + ')\nCardmarket, Stand ' +
            (prices.guideDate(state.prices.file) || 'unbekannt') +
            '\nKlicken für Detailansicht der Cardmarket-Zuordnung (auch Leertaste)';
    }

    /*
     * Preview window of a price cell (feedback on #96), like the card picture preview: a
     * heading with the amount of the column (what 'value', 'low' or 'high'), per foiling
     * quantity, price per card, amount and state of the mapping (the foiling the column
     * shows in bold), the date of the prices, and in the colour of the clickable things what
     * a click does.
     */
    function priceHover(action, row, td, what) {
        if (action !== 'hover') { FCT.cardImage.leave(); return; }
        FCT.cardImage.show(td, td, 'price-preview', function (box) {
            box.appendChild(el('div', { className: 'price-title',
                text: [row.Id, row.Name].filter(Boolean).join(' · ') }));
            var v = rowValue(row);
            if (!v) {
                box.appendChild(el('p', { text: 'Keine Cardmarket-Preise – laden über ' +
                    '„Aktualisieren …“ in der Gruppe Preise.' }));
                return;
            }
            var r = rowRange(row);
            var marked = what === 'value' || !r ? null : r[what];
            var heads = { value: 'Wert ' + (v.estimated ? '≈ ' : '') + prices.money(v.total) +
                (v.missing ? ' (ohne Preis für einen Teil)' : '') };
            if (r) {
                heads.low = 'Niedrigster Preis je Karte: ' + prices.money(r.low.price.value) +
                    ' (' + r.low.label + ')';
                heads.high = 'Höchster Preis je Karte: ' + prices.money(r.high.price.value) +
                    ' (' + r.high.label + ')';
            }
            box.appendChild(el('div', { className: 'price-head',
                text: heads[what] || 'Kein Cardmarket-Preis zu dieser Variante' }));
            if (v.parts.length) {
                box.appendChild(el('table', { className: 'price-table' }, [
                    el('thead', {}, [el('tr', {}, ['Foiling', 'Menge', 'je Karte', 'Summe',
                        'Zuordnung'].map(function (t) { return el('th', { text: t }); }))]),
                    el('tbody', {}, v.parts.map(function (p) {
                        var mapping = !p.product ? 'nicht zugeordnet' : !p.price ? 'kein Preis'
                            : mappingText(p.product) +
                                (p.price.basis === 'trend' ? ', Trend' : '');
                        return el('tr', { className: p === marked ? 'marked' : null }, [
                            el('td', { text: p.label }),
                            el('td', { className: 'num', text: String(p.quantity) }),
                            el('td', { className: 'num',
                                text: p.price ? prices.money(p.price.value) : '–' }),
                            el('td', { className: 'num',
                                text: p.price && p.quantity ? prices.money(p.amount) : '–' }),
                            el('td', { text: mapping })
                        ]);
                    }))
                ]));
            }
            box.appendChild(el('div', { className: 'card-caption', text: 'Cardmarket, ' +
                '30-Tage-Durchschnitt (ersatzweise Trend), Stand ' +
                (prices.guideDate(state.prices.file) || 'unbekannt') }));
            box.appendChild(el('div', { className: 'card-hint',
                text: 'Klicken für Detailansicht der Cardmarket-Zuordnung (auch Leertaste)' }));
        });
    }

    // Total value in the status line: the collection, and the shown rows if filtered.
    function valueStatus() {
        var box = $('status-value');
        if (!box) return;
        if (!state.prices.file) {
            box.textContent = 'Keine Cardmarket-Preise';
            box.title = 'Preise laden über „Aktualisieren …“ in der Gruppe Preise';
            return;
        }
        function sum(rows) {
            var result = { total: 0, estimated: 0, missing: 0 };
            rows.forEach(function (row) {
                var v = rowValue(row);
                result.total += v.total;
                if (v.estimated) result.estimated++;
                if (v.missing) result.missing++;
            });
            return result;
        }
        var all = sum(state.collection.rows);
        var text = 'Wert ' + (all.estimated ? '≈ ' : '') + prices.money(all.total);
        if (grid.viewCount() < state.shownRows.length) {
            text += ' (angezeigt ' + prices.money(sum(grid.visibleRows()).total) + ')';
        }
        box.textContent = text + ' · Preise vom ' + prices.guideDate(state.prices.file);
        box.title = 'Cardmarket, 30-Tage-Durchschnitt (ersatzweise Trend). Zeilen mit ' +
            'geschätzter Zuordnung: ' + all.estimated + ', mit Menge ohne Preis: ' +
            all.missing + '. Geladen am ' + germanDate(state.prices.file.imported) + '.';
    }

    // yyyy-mm-dd as dd.mm.yyyy.
    function germanDate(date) {
        return String(date || '').split('-').reverse().join('.');
    }

    // Toolbar: date of the prices and where they are kept.
    function pricesStatus() {
        var date = prices.guideDate(state.prices.file);
        $('prices-status').textContent = date ? 'Cardmarket ' + date : 'keine';
        $('prices-status').title = date ? 'Cardmarket-Preise vom ' + date + ', ' +
            pricesPlace() : 'Noch keine Cardmarket-Preise geladen';
    }

    // Where the price file lies, as text.
    function pricesPlace() {
        if (hasFolder()) return 'gespeichert im Arbeitsordner „' + state.folder.name + '“';
        if (state.prices.handle) return 'gespeichert in „' + state.prices.handle.name + '“';
        return 'Speicherort noch nicht festgelegt';
    }

    // Shows read prices; corrections the shipped mapping already holds are dropped.
    function usePrices(file) {
        var removed = prices.tidy(file, FCT.cardmarketMap.shipped());
        if (removed.length) {
            FCT.log.info('prices', 'Korrekturen stehen schon in der Zuordnung',
                { count: removed.length });
        }
        state.prices.file = file;
        pricesStatus();
        // The active row stays in view through the rebuild (feedback on #96).
        var active = grid ? grid.selected() : null;
        rebuild();
        if (active) selectRow(active);
    }

    /*
     * Reads the price file: from the working folder, otherwise from the remembered file if
     * the browser still allows reading it (if not, the next "Aktualisieren …" asks).
     */
    function loadPrices() {
        function read(text) {
            if (!text.trim()) return;
            try {
                usePrices(prices.parse(text));
            } catch (error) {
                FCT.log.warn('prices', 'Preisdatei nicht lesbar', error);
                showMessage('Cardmarket-Preise', prices.FILE_NAME + ' ließ sich nicht lesen (' +
                    error.message + '). Neu laden über „Aktualisieren …“ (Gruppe Preise).',
                    'error');
            }
        }
        if (hasFolder()) {
            return FCT.storage.readFolderFile(state.folder, prices.FILE_NAME).then(function (f) {
                read(f.text);
            });
        }
        return FCT.storage.recallValue(PRICES_HANDLE).then(function (handle) {
            if (!handle || hasFolder()) return null;
            state.prices.handle = handle;
            pricesStatus();
            return FCT.storage.queryAccess(handle, 'read').then(function (access) {
                if (access !== 'granted') return null;
                return FCT.storage.readHandle(handle).then(function (r) { read(r.text); });
            });
        }).catch(function (error) {
            FCT.log.warn('prices', 'Preisdatei nicht gelesen', error);
        });
    }

    /*
     * Makes sure there is a place for the price file: the working folder, or a file chosen
     * once. Without either the user chooses the file: an existing cardmarket-prices.json
     * (its corrections are kept) or a new one. Resolves with the content found there (or
     * null), or false if cancelled.
     */
    function ensurePricesPlace() {
        if (hasFolder()) return Promise.resolve(null);
        if (state.folder && !state.folderAccess) {
            return requestFolderAccess().then(function () {
                return hasFolder() ? null : ensurePricesPlace();
            });
        }
        if (state.prices.handle) {
            return FCT.storage.requestAccess(state.prices.handle, 'readwrite').then(function (ok) {
                if (ok) return null;
                state.prices.handle = null;
                return ensurePricesPlace();
            });
        }
        if (!FCT.storage.canWriteBack) {
            showMessage('Cardmarket-Preise', 'Die Preise lassen sich nur in Chrome oder Edge ' +
                'speichern.');
            return Promise.resolve(false);
        }
        return FCT.storage.chooseJson('save', prices.FILE_NAME).then(function (handle) {
            if (!handle) return false;
            state.prices.handle = handle;
            FCT.storage.rememberValue(PRICES_HANDLE, handle);
            return handle.getFile().then(function (file) { return file.text(); })
                .then(function (text) {
                    return text.trim() ? prices.parse(text) : null;
                }, function () { return null; });
        });
    }

    // Writes the price file into its place (see ensurePricesPlace).
    function writePrices() {
        var text = prices.stringify(state.prices.file);
        if (hasFolder()) return FCT.storage.writeFolderFile(state.folder, prices.FILE_NAME, text);
        return FCT.storage.writeFile(state.prices.handle, text);
    }

    // Keeps a file in its place: asks for the place if needed, takes over the corrections of
    // a file found there, writes and shows it. Resolves false if cancelled. Used for
    // corrections; a file found there also brings its prices if there are none yet.
    function storePrices(file) {
        return ensurePricesPlace().then(function (found) {
            if (found === false) return false;
            if (found) {
                file.corrections = Object.assign({}, found.corrections, file.corrections);
                if (!Object.keys(file.prices).length) {
                    file.prices = found.prices;
                    file.priceGuide = found.priceGuide;
                    file.imported = found.imported;
                }
            }
            state.prices.file = file;
            return writePrices().then(function () {
                usePrices(file);
                return true;
            });
        });
    }

    /*
     * "Aktualisieren …" (group Preise): Cardmarket's price guide is downloaded in the browser
     * (link) and then chosen here; the app does not look into the download folder itself.
     */
    function updatePrices() {
        var result = el('p', { className: 'prices-result' });
        var stand = el('p');
        function showStand() {
            var date = prices.guideDate(state.prices.file);
            stand.textContent = (date ? 'Stand: Cardmarket-Preise vom ' + date + ' (geladen am ' +
                germanDate(state.prices.file.imported) + ')'
                : 'Stand: noch keine Preise geladen') + ' · ' + pricesPlace() + '.';
        }
        showStand();

        // Reads the chosen price guide and keeps it as price file. The place of the price
        // file is settled first, while the click still allows the browser to ask.
        function choose() {
            result.textContent = '';
            result.className = 'prices-result';
            return ensurePricesPlace().then(function (found) {
                if (found === false) return null;
                return FCT.storage.openJson('fct-price-guide').then(function (picked) {
                    if (!picked) return null;
                    var file;
                    try {
                        file = prices.fromPriceGuide(JSON.parse(picked.text.replace(/^﻿/,
                            '')), state.prices.file || found);
                    } catch (error) {
                        result.textContent = error instanceof SyntaxError
                            ? picked.name + ' ist keine JSON-Datei. Gebraucht wird ' +
                                'price_guide_16.json von Cardmarket.' : error.message;
                        result.className = 'prices-result error';
                        return null;
                    }
                    state.prices.file = file;
                    return writePrices().then(function () {
                        usePrices(file);
                        var count = Object.keys(file.prices).length;
                        FCT.log.info('prices', 'Cardmarket-Preise geladen', { prices: count,
                            guide: file.priceGuide });
                        result.textContent = count.toLocaleString('de-DE') + ' Preise vom ' +
                            prices.guideDate(file) + ' übernommen.';
                        showStand();
                    });
                });
            }).catch(function (error) {
                FCT.log.error('prices', 'Preise nicht übernommen', error);
                var again = error && (error.name === 'SecurityError' ||
                    error.name === 'NotAllowedError');
                result.textContent = again ? 'Der Browser hat nicht gefragt. Bitte noch ' +
                    'einmal auf „Datei auswählen …“ klicken.'
                    : 'Die Preise ließen sich nicht speichern: ' + (error && error.message);
                result.className = 'prices-result error';
            });
        }

        var body = el('div', { className: 'prices-dialog' }, [
            stand,
            el('ol', {}, [
                el('li', {}, [
                    'Preisliste bei Cardmarket herunterladen: ',
                    el('a', { href: prices.DOWNLOAD_URL, target: '_blank', rel: 'noopener',
                        text: 'price_guide_16.json' }),
                    '. Der Browser speichert die Datei, meist im Ordner „Downloads“ ' +
                    '(in Chrome: Download-Liste, „Im Ordner anzeigen“).'
                ]),
                el('li', {}, [
                    'Die heruntergeladene Datei hier auswählen: ',
                    el('button', { type: 'button', className: 'primary', text: 'Datei auswählen …',
                        onclick: function () { choose(); } })
                ])
            ]),
            result
        ]);
        return openDialog({
            title: 'Cardmarket-Preise aktualisieren',
            body: body,
            hint: 'Die Preise bleiben auf deinem Rechner (' + prices.FILE_NAME + '); ' +
                'collection.csv ändert sich nicht. Wiederholen, so oft du möchtest.',
            buttons: [{ label: 'Schließen', value: 'close', primary: true }]
        });
    }

    /*
     * Cardmarket products of a row: per foiling the product with a link to Cardmarket, its
     * state and price. "geprüft" confirms the product, another product id replaces it; both
     * are kept as corrections in the price file (not in collection.csv). For comparison the
     * products of the other foilings of the card number and edition are listed.
     */
    function showCardmarket(row) {
        var map = FCT.cardmarketMap.shipped();
        var file = state.prices.file || prices.empty();
        var v = prices.value(file, map, row);
        function link(id) {
            return el('a', { href: FCT.cardmarketMap.productUrl(id), target: '_blank',
                rel: 'noopener', text: String(id) });
        }
        // "geprüft" only ever means "product and price checked on Cardmarket"; entering
        // another id is no check (feedback on #96). The tick refers to the product shown, or
        // to the id just entered.
        var controls = [];
        var lines = v.parts.map(function (p) {
            var checked = !!p.product && p.product.status === 'confirmed';
            // A check of the shipped mapping is not undone here, only replaced by another id.
            var locked = checked && !p.product.corrected;
            var check = el('input', { type: 'checkbox', checked: checked,
                disabled: !p.product || locked,
                title: 'Produkt und Preis auf Cardmarket nachgesehen: das Produkt passt' });
            var other = el('input', { type: 'text', className: 'cm-id', inputmode: 'numeric',
                placeholder: 'ID', title: 'Andere Produkt-ID von Cardmarket (aus der Adresse ' +
                    'der Produktseite: …?idProduct=…). Erst nach dem Nachsehen „geprüft“ ' +
                    'anhaken.' });
            // A new id starts unchecked; without one the tick is as before.
            other.addEventListener('input', function () {
                var typed = other.value.trim() !== '';
                check.checked = typed ? false : checked;
                check.disabled = typed ? false : !p.product || locked;
            });
            var control = { part: p, check: check, other: other, reset: false };
            controls.push(control);
            var productCell = el('td', {}, [p.product ? link(p.product.id) : '–']);
            var stateCell = el('td', { text: mappingText(p.product) });
            var priceCell = el('td', { className: 'num',
                text: p.price ? prices.money(p.price.value) : '–' });

            // ↺ as in the row dialog (feedback on #96): drops the own correction, so that the
            // shipped mapping applies again; the line shows it, "Übernehmen" saves it. Here
            // the button names the id it goes back to ("<id> ↺"), as the step is unusual.
            var shipped = map.printings[p.key];
            var reset = p.product && p.product.corrected ? el('button', {
                type: 'button', className: 'reset', text: (shipped ? shipped[0] + ' ' : '') + '↺',
                title: shipped ? 'Eigene Korrektur zurücksetzen auf die mitgelieferte ID ' +
                    shipped[0] + ' (wirkt mit „Übernehmen“)' : 'Eigene Korrektur ' +
                    'zurücksetzen: wieder ohne Cardmarket-Produkt (wirkt mit „Übernehmen“)',
                onclick: function () {
                    var shippedPrice = shipped ? prices.price(file, shipped[0]) : null;
                    control.reset = true;
                    other.value = '';
                    other.disabled = true;
                    check.checked = !!shipped && shipped[1] === 'confirmed';
                    check.disabled = true;
                    reset.disabled = true;
                    productCell.textContent = '';
                    productCell.appendChild(shipped ? link(shipped[0])
                        : document.createTextNode('–'));
                    stateCell.textContent = (shipped ? mappingText({ status: shipped[1] })
                        : 'nicht zugeordnet') + ' – zurückgesetzt';
                    priceCell.textContent = shippedPrice ? prices.money(shippedPrice.value)
                        : '–';
                }
            }) : null;
            return el('tr', {}, [
                el('th', { text: p.label }),
                el('td', { className: 'num', text: String(p.quantity) }),
                productCell,
                stateCell,
                priceCell,
                el('td', {}, [el('label', {}, [check, ' geprüft'])]),
                el('td', { className: 'cm-other' }, [other, reset])
            ]);
        });
        var keys = v.parts.map(function (p) { return p.key; });
        var related = v.parts.length ? prices.relatives(file, map, v.parts[0].key)
            .filter(function (r) { return keys.indexOf(r.key) < 0; }) : [];
        var body = el('div', { className: 'cardmarket-row' }, [
            lines.length ? el('table', { className: 'row-form' }, [
                el('thead', {}, [el('tr', {}, ['Foiling', 'Menge', 'Produkt', 'Zuordnung',
                    'Preis', '', 'andere ID'].map(function (t) {
                    return el('th', { text: t });
                }))]),
                el('tbody', {}, lines)
            ]) : el('p', { text: 'Zu dieser Zeile kennen die Stammdaten keine Variante.' }),
            related.length ? el('p', {}, ['Zum Vergleich, gleiche Kartennummer und Edition: ']
                .concat(related.map(function (r, i) {
                    var parts = r.key.split('|');
                    var what = [parts[2] || 'Standard', parts[3]].filter(Boolean).join(', ');
                    return el('span', {}, [i ? ' · ' : '', what + ' ', link(r.id)]);
                }))) : null,
            state.prices.file ? null : el('p', { text: 'Noch keine Cardmarket-Preise geladen ' +
                '(„Aktualisieren …“ in der Gruppe Preise); die Zuordnung lässt sich trotzdem ' +
                'prüfen.' })
        ]);
        return openDialog({
            title: [row.Id, row.Name, 'Cardmarket'].filter(Boolean).join(' – '),
            body: body,
            hint: 'Die Links öffnen die Produktseite bei Cardmarket; ihr Titel nennt Edition ' +
                'und Foiling. Korrekturen gelten für diese Variante in allen Beständen des ' +
                'Ordners und stehen in ' + prices.FILE_NAME + ', nicht in collection.csv.',
            wide: true,
            buttons: [
                { label: 'Abbrechen', value: 'cancel' },
                { label: 'Übernehmen', value: 'accept', primary: true,
                    disabled: !controls.length }
            ]
        }).then(function (value) {
            if (value !== 'accept') return null;
            var next = prices.parse(prices.stringify(file));
            var changed = [];
            controls.forEach(function (c) {
                var p = c.part;
                if (c.reset) {
                    prices.setCorrection(next, p.key, null);
                    changed.push(p.key);
                    return;
                }
                var typed = c.other.value.trim();
                var id = /^\d+$/.test(typed) ? parseInt(typed, 10) : null;
                var current = p.product;
                if (!id && current) id = current.id;
                if (!id) return;
                var status = c.check.checked ? 'confirmed' : 'manual';
                if (current && id === current.id && status === current.status) return;
                // Back to the shipped mapping: no correction is needed any more.
                var shipped = map.printings[p.key];
                if (shipped && shipped[0] === id && (status === 'manual' ||
                    shipped[1] === status)) {
                    if (!current || !current.corrected) return;
                    prices.setCorrection(next, p.key, null);
                } else if (!c.check.checked && current && !current.corrected && id === current.id) {
                    return;
                } else {
                    prices.setCorrection(next, p.key, id, status);
                }
                changed.push(p.key);
            });
            if (!changed.length) return null;
            return storePrices(next).then(function (stored) {
                if (!stored) return;
                FCT.log.info('prices', 'Cardmarket-Zuordnung korrigiert', { keys: changed });
                // The table was rebuilt; like after the row dialog the row stays in view,
                // also a ○ row that a filter would hide (feedback on #96).
                selectRow(row);
            });
        });
    }

    /*
     * Changing cells. Every change goes through changeCell, so that overrides and the
     * change log are always kept up to date.
     */

    // Sets one cell. A reference column that now differs from the reference data is marked
    // as changed on purpose; one that matches again loses the mark.
    function changeCell(row, key, value, action) {
        var old = row[key] == null ? '' : String(row[key]);
        if (old === value) return false;
        if (row._reference) adoptReferenceRow(row);
        row[key] = value;
        if (model.columnKind(key) === 'reference') {
            var expected = FCT.reference.expected(row);
            model.setOverride(row, key, model.deviates(row, key, expected));
        }
        changelog.add(action || 'Geändert', row, key, old, value);
        // A quantity that goes away may leave the row empty; releaseEmptied decides after
        // all changes of the action (a row dialog changes several cells one after another).
        if (model.QUANTITIES.indexOf(key) >= 0 && util.toInt(old) > 0) row._emptied = true;
        return true;
    }

    /*
     * Rows whose last quantity was just removed and that carry nothing else of their own go
     * back to being gaps (○): they leave the CSV (issue #18). Rows taken in on purpose with
     * empty quantities stay until they once had a quantity. Returns the number of rows.
     */
    function releaseEmptied() {
        var released = state.collection.rows.filter(function (row) {
            var emptied = row._emptied;
            delete row._emptied;
            return emptied && model.isEmptyRow(row, state.collection);
        });
        released.forEach(function (row) {
            state.collection.rows.splice(state.collection.rows.indexOf(row), 1);
            keepCollected(row);
            changelog.add('Zurück zu ○', row, '', '', 'keine Menge mehr – steht nicht mehr ' +
                'in der Bestandsdatei');
        });
        return released.length;
    }

    // The set of a row that leaves the collection stays shown, also when it was its last
    // row: its printings then show up grey (○) instead of the set disappearing (issue #18).
    function keepCollected(row) {
        var code = model.setCode(row.Id);
        var codes = state.collection.collectedSets;
        if (code && codes.indexOf(code) < 0) codes.push(code);
    }

    // Selects a row after a rebuild; a row that went back to a gap is found by its variant.
    // A row of a hidden set cannot be shown: a notice offers to show the set (issue #67).
    // Returns true if a row was selected.
    function selectRow(row) {
        if (state.hiddenRows.indexOf(row) >= 0) {
            offerHiddenSet(row);
            return false;
        }
        if (state.shownRows.indexOf(row) < 0) {
            row = state.shownRows.filter(function (r) {
                return r.Id === row.Id && r.Edition === row.Edition &&
                    r['Art Treatment'] === row['Art Treatment'] && r.Name === row.Name;
            })[0] || null;
        }
        if (row) grid.select(row);
        return !!row;
    }

    // Notice for a row that is not in the table because its set is hidden, with a button that
    // shows the set and goes to the row.
    function offerHiddenSet(row) {
        var code = model.setCode(row.Id);
        var name = shownSetLabel(code);
        FCT.notices.show('hidden-set', 'info', row.Id + ' ' + row.Name + ' steht nicht in der ' +
            'Tabelle: Das Set ' + name + ' ist ausgeblendet.', {
                closable: true,
                buttons: [{ label: 'Set anzeigen', onClick: function () {
                    FCT.notices.clear('hidden-set');
                    changeShownSets([code], []);
                    setDirty(true);
                    rebuild();
                    selectRow(row);
                } }]
            });
    }

    // Called by the grid after a cell was edited or a quantity button was pressed.
    function onEdit(row, key, value) {
        if (!changeCell(row, key, value)) return;
        if (releaseEmptied()) {
            setDirty(true);
            rebuild();
            selectRow(row);
            return;
        }
        rebuildCalculationOnly();
        setDirty(true);
    }

    // Which cells can be edited: the user's input always, everything else only in edit mode
    // (see model).
    function isEditable(column, row) {
        if (column.kind === 'calc') return false;
        // A combined cell can be edited as soon as one of its fields can.
        if (column.parts) {
            return column.parts.some(function (part) {
                return model.isEditable(row, part, state.editMode);
            });
        }
        return model.isEditable(row, column.key, state.editMode);
    }


    /*
     * What sets a row not yet in the collection apart from the rows of the same card number
     * that are (since 2.0.6.3; e.g. edition "Alpha" where the collection has "Unlimited"):
     * [{ column, value, own: [values in the collection] }]; a column counts if no row of the
     * collection has the same value. null if the card is not in the collection at all.
     */
    var DIFF_COLUMNS = ['Edition', 'Art Treatment', 'Rarity', 'Name', 'Backside Name', 'Pitch'];

    function variantDiff(row) {
        var own = state.rowsById.get(row.Id);
        if (!own || !own.length) return null;
        return DIFF_COLUMNS.map(function (column) {
            var values = own.map(function (r) { return r[column] || ''; })
                .filter(function (v, i, all) { return all.indexOf(v) === i; });
            return { column: column, value: row[column] || '', own: values };
        }).filter(function (d) { return d.own.indexOf(d.value) < 0; });
    }

    // "Edition „Alpha“ (bei dir „Unlimited“)" for the tooltips.
    function diffText(d) {
        return d.column + ' „' + (d.value || '–') + '“ (bei dir ' + d.own.map(function (v) {
            return '„' + (v || '–') + '“';
        }).join(', ') + ')';
    }

    var FOIL_NAMES = { ST: 'Standard', RF: 'Rainbow Foil', CF: 'Cold Foil',
        GF: 'Gold Cold Foil' };

    // Value of the reference data for a cell, offered first in its drop-down (or null).
    function referenceValue(column, row) {
        if (column.parts || model.columnKind(column.key) !== 'reference') return null;
        var expected = FCT.reference.expected(row);
        return expected ? expected[column.key] : null;
    }

    // Marks of a row: locally changed reference values, deviations from the reference data
    // and unknown card numbers. A combined cell carries the marks of its fields.
    function rowMarks(row) {
        var marks = fieldMarks(row);
        model.COMBINED_COLUMNS.forEach(function (combined) {
            var own = combined.parts.filter(function (part) { return marks[part]; });
            if (!own.length) return;
            // A deviation counts more than a local change.
            var classes = own.map(function (part) { return marks[part].className; });
            var className = ['stale', 'override'].filter(function (name) {
                return classes.indexOf(name) >= 0;
            })[0] || '';
            marks[combined.key] = { className: className, title: own.map(function (part) {
                return part + ': ' + marks[part].title;
            }).join('\n') };
        });
        return marks;
    }

    // How a marked value is changed (issue #79): never by a click outside edit mode.
    var HOW_TO_CHANGE = 'Ändern: im Editiermodus oder über den Stift (Zeile bearbeiten)';

    // Marks of the single fields of a row (see rowMarks).
    function fieldMarks(row) {
        var marks = {};
        if (row._unknownId) {
            marks.Id = { className: 'unknown', title: 'Kartennummer nicht in den Stammdaten' };
        }

        // Foilings that do not exist for this variant.
        model.QUANTITIES.forEach(function (q) {
            if (!model.noPrinting(row, q)) return;
            var filled = util.toInt(row[q]) > 0;
            marks[q] = { className: 'no-printing' + (filled ? ' filled' : ''),
                title: 'Diese Variante gibt es laut Stammdaten nicht als ' + FOIL_NAMES[q] +
                    (filled ? ' – trotzdem eingetragen, bitte im Editiermodus prüfen'
                        : ' (nur im Editiermodus bearbeitbar)') };
        });

        // A row not yet in the collection: where it differs from the rows that are - only as
        // a tooltip; the variant columns are always shown, so no highlighting is needed.
        if (row._reference) {
            (variantDiff(row) || []).forEach(function (d) {
                marks[d.column] = { className: '', title: 'Unterschied zu deinen ' +
                    'Zeilen ' + row.Id + ': bei dir ' + d.own.map(function (v) {
                        return '„' + (v || '–') + '“';
                    }).join(', ') };
            });
            return marks;
        }
        var expected = FCT.reference.expected(row);
        var overridden = model.overrides(row);
        model.REFERENCE_COLUMNS.forEach(function (column) {
            var want = expected ? '„' + expected[column] + '“' : 'unbekannt';
            if (overridden.indexOf(column) >= 0) {
                marks[column] = { className: 'override',
                    title: 'Lokal geändert – Stammdaten: ' + want + '\n' + HOW_TO_CHANGE };
            } else if (model.deviates(row, column, expected)) {
                marks[column] = { className: 'stale',
                    title: 'Weicht von den Stammdaten ab: ' + want + '\n' +
                        HOW_TO_CHANGE };
            }
        });
        return marks;
    }

    // Status symbol at the row start: what is special about this row, in one character.
    function rowStatus(row) {
        if (row._reference) {
            var diffs = variantDiff(row);
            var existing = FCT.reference.foilings(row);
            return { symbol: '○', className: 'gap', title: ['Noch nicht im Bestand.',
                diffs === null ? 'Diese Karte hast du noch in keiner Variante.'
                    : diffs.length ? 'Unterschied zu deinen Zeilen dieser Karte: ' +
                        diffs.map(diffText).join(', ') + '.' : '',
                existing ? 'Printings laut Stammdaten: ' + (existing.join(', ') || '–') + '.'
                    : '',
                'Eine Menge eintragen, − / + oder ＋ nimmt die Variante in den Bestand auf.']
                .filter(Boolean).join('\n') };
        }
        if (row._unknownId) {
            return { symbol: '?', className: 'unknown',
                title: 'Kartennummer nicht in den Stammdaten' };
        }
        var diffs = model.differences(row);
        var overridden = model.overrides(row);
        if (!diffs.length && !overridden.length) return null;
        var lines = [];
        if (diffs.length) {
            lines.push('Weicht von den Stammdaten ab (Stift: ansehen und übernehmen):');
            diffs.forEach(function (d) {
                lines.push('  ' + d.column + ': „' + d.value + '“ → „' + d.want + '“');
            });
        }
        if (overridden.length) lines.push('Lokal geändert: ' + overridden.join(', '));
        return {
            symbol: diffs.length ? '≠' : '✱',
            className: diffs.length ? 'differs' : 'override',
            title: lines.join('\n')
        };
    }

    // Quick filters of the application (in addition to those of the grid).
    function matchesMode(row, mode) {
        if (mode === 'differs') return !row._reference && model.differences(row).length > 0;
        if (mode === 'gaps') return !!row._reference;
        if (mode === 'collection') return !row._reference;
        if (mode === 'exclusive') return FCT.reference.isExclusive(row);
        return true;
    }

    // Values for the drop-downs of the edit mode. A combined column of words has the values
    // of its first part (they order its check box filter).
    function choices(column) {
        var key = column.parts ? (column.filterValues ? column.parts[0] : null) : column.key;
        return key ? model.choices(key, state.collection.rows) : null;
    }

    // Title and release date of a set group, e.g. "Monarch (MON)". The code is the most
    // frequent set code of the group's rows.
    function setInfo(name, rows) {
        var counts = new Map();
        rows.forEach(function (row) {
            var code = model.setCode(row.Id);
            if (code) counts.set(code, (counts.get(code) || 0) + 1);
        });
        var code = '';
        var most = 0;
        counts.forEach(function (count, c) { if (count > most) { code = c; most = count; } });
        return { label: code ? name + ' (' + code + ')' : name,
            date: code ? FCT.reference.setDate(code) : '' };
    }

    // Recalculates all shown rows without filtering again.
    function rebuildCalculationOnly() {
        model.calculate(state.shownRows.concat(state.hiddenRows));
        state.shownRows.forEach(markProblems);
        grid.refresh();
        updateStatus();
    }

    // Index in the collection where a row with this card number belongs: after the last row
    // of the same set with a number up to it (or at the end), so that the file keeps its order.
    function placeInSet(id) {
        var rows = state.collection.rows;
        for (var i = rows.length - 1; i >= 0; i--) {
            if (rows[i].Id.slice(0, 3) === id.slice(0, 3) && rows[i].Id <= id) return i + 1;
        }
        return rows.length;
    }

    // A reference row becomes a real row as soon as it is edited.
    function adoptReferenceRow(row) {
        delete row._reference;
        state.collection.rows.splice(placeInSet(row.Id), 0, row);
        changelog.add('Übernommen', row, '', '', 'aus den Stammdaten in den Bestand');
    }

    /*
     * Row actions at the end of each row
     */
    function rowActions(row) {
        var copied = state.clipboard;
        var paste = { action: 'paste', icon: 'paste', disabled: !copied,
            title: copied ? 'Kopie von ' + copied.Id + ' ' + copied.Name +
                ' darunter einfügen (ohne Mengen)' : 'Erst eine Zeile kopieren' };

        // A row not yet in the collection can be taken over and also get a new row below
        // (feedback on 2.0.5.0: both at the same time, with clearly different symbols).
        if (row._reference) {
            return [
                { action: 'edit', icon: 'edit', title: 'Bearbeiten und in den Bestand aufnehmen' },
                { action: 'adopt', icon: 'adopt', title: 'In den Bestand aufnehmen' },
                { action: 'insert', icon: 'insert', title: 'Neue Zeile darunter einfügen' },
                paste
            ];
        }
        return [
            { action: 'edit', icon: 'edit', title: 'Zeile bearbeiten (alle Felder)' },
            { action: 'insert', icon: 'insert', title: 'Neue Zeile darunter einfügen' },
            { action: 'copy', icon: 'copy', title: 'Zeile kopieren' },
            paste,
            { action: 'remove', icon: 'remove', title: 'Zeile löschen' }
        ];
    }

    // Inserts a row directly below another one and shows it. Below a row that is not in the
    // collection yet, the new row goes where that row would belong.
    function insertBelow(row, newRow, action) {
        var rows = state.collection.rows;
        var at = row._reference ? placeInSet(row.Id) : rows.indexOf(row) + 1;
        rows.splice(at, 0, newRow);
        changelog.add(action, newRow, '', '', 'unter ' + [row.Id, row.Name].join(' '));
        setDirty(true);
        rebuild();
        grid.select(newRow);
    }

    /*
     * Dialog "Neue Zeile einfügen" (issue #82): nothing is taken from the row above without
     * asking. The user enters the card number (or lets the one of the row above count up),
     * chooses the variant if the reference data know several, and ticks the columns to take
     * from the row above. The choice (counting up, ticks) is remembered as a view setting.
     * The values follow model.newRowValues. Resolves after the row was inserted or the
     * dialog was cancelled.
     */
    function insertRow(row) {
        var remembered = settings.get('newRow', { increment: false, copy: [] });
        var next = model.nextId(row.Id);
        var insertButton = null;

        // Card number, with the option to count up the one of the row above.
        var idInput = el('input', { type: 'text', className: 'new-row-id' });
        var increment = el('input', { type: 'checkbox', disabled: !next });
        increment.checked = !!remembered.increment && !!next;
        idInput.value = increment.checked ? next : '';
        var idInfo = el('p', { className: 'hint' });

        // Variant of the reference data (only asked if the card number has several).
        var variantSelect = el('select', {});
        var variantLine = el('label', { className: 'new-row-line' },
            [el('span', { text: 'Variante' }), variantSelect]);
        var variants = [];

        // One tick per column of the table, without card number, quantities and calculated
        // columns; a combined column stands for its single fields.
        var ticks = grid.columns().filter(function (c) {
            return c.kind !== 'calc' && !c.single && c.key !== 'Id' &&
                model.QUANTITIES.indexOf(c.key) < 0;
        }).map(function (c) {
            var parts = c.parts || [c.key];
            var value = c.value ? c.value(row) : row[c.key];
            var box = el('input', { type: 'checkbox' });
            box.checked = (remembered.copy || []).indexOf(c.key) >= 0;
            // Reference values and the variant come from the reference data if the card
            // number is known.
            var fromReference = c.key === 'Edition' || c.key === 'Art Treatment' ||
                parts.every(function (p) { return model.columnKind(p) === 'reference'; });
            var note = el('span', { className: 'what' });
            var label = el('label', {}, [box, ' ' + c.label + ' ', note]);
            return { key: c.key, parts: parts, box: box, label: label, note: note,
                value: value == null ? '' : String(value), fromReference: fromReference };
        });
        function tickAll(on) {
            ticks.forEach(function (t) { if (!t.box.disabled) t.box.checked = on; });
        }

        // The variant chosen in the list, or null.
        function chosenVariant() {
            return variants.length > 1 ? variants[Number(variantSelect.value)] || null : null;
        }

        // True if a row of the collection already has this variant of the card number.
        function inCollection(id, variant) {
            var key = model.variantKey(id, variant.edition, variant.art);
            return (state.rowsById.get(id) || []).some(function (r) {
                return model.variantKey(r.Id, r.Edition, r['Art Treatment']) === key;
            });
        }

        // Follows the card number: what the reference data know, the list of variants, and
        // which ticks still count.
        function update(idChanged) {
            var id = idInput.value.trim();
            if (idChanged) {
                variants = id ? model.variants(id) : [];
                variantSelect.textContent = '';
                variantSelect.appendChild(el('option', { value: '', text: '– bitte wählen –' }));
                var missing = [];
                variants.forEach(function (v, i) {
                    var owned = inCollection(id, v);
                    if (!owned) missing.push(i);
                    variantSelect.appendChild(el('option', { value: String(i),
                        text: (v.edition || 'ohne Edition') + ' · ' +
                            (v.art || 'Standard-Artwork') +
                            (owned ? ' – schon im Bestand' : '') }));
                });
                // The only variant still missing is the obvious choice.
                variantSelect.value = missing.length === 1 ? String(missing[0]) : '';
                variantLine.hidden = variants.length < 2;
                var names = FCT.reference.printings(id).map(function (p) {
                    return p.card.name;
                }).filter(function (name, i, all) { return all.indexOf(name) === i; });
                idInfo.textContent = !id ? 'Die Kartennummer ist Pflicht.'
                    : variants.length ? 'Stammdaten: ' + names.join(' // ') +
                        ' – ihre Werte (Set, Name, Typen, Pitch, Playset …) werden ausgefüllt.'
                        : 'Kartennummer nicht in den Stammdaten – die Zeile bekommt nur die ' +
                            'angehakten Werte.';
            }
            var known = variants.length > 0;
            ticks.forEach(function (t) {
                t.box.disabled = known && t.fromReference;
                t.label.classList.toggle('disabled', t.box.disabled);
                t.label.title = t.box.disabled ? 'Kommt aus den Stammdaten' : '';
                t.note.textContent = t.box.disabled ? 'kommt aus den Stammdaten'
                    : t.value || '(leer)';
            });
            if (insertButton) {
                insertButton.disabled = !id || (variants.length > 1 && !chosenVariant());
            }
        }
        idInput.addEventListener('input', function () { update(true); });
        variantSelect.addEventListener('change', function () { update(false); });
        increment.addEventListener('change', function () {
            idInput.value = increment.checked ? next : '';
            update(true);
        });

        var body = el('div', { className: 'new-row' }, [
            el('label', { className: 'new-row-line' },
                [el('span', { text: 'Kartennummer' }), idInput]),
            el('label', { title: next ? '' : 'Die Kartennummer der Zeile darüber endet ' +
                'nicht auf eine Zahl' }, [increment, ' Nummer der Zeile darüber hochzählen' +
                (next ? ' (' + row.Id + ' → ' + next + ')' : '')]),
            idInfo,
            variantLine,
            el('h3', { text: 'Aus der Zeile darüber übernehmen' }),
            el('div', { className: 'new-row-buttons' }, [
                el('button', { type: 'button', text: 'Alle',
                    onclick: function () { tickAll(true); } }),
                el('button', { type: 'button', text: 'Keine',
                    onclick: function () { tickAll(false); } })
            ]),
            el('div', { className: 'new-row-ticks' },
                ticks.map(function (t) { return t.label; }))
        ]);

        return openDialog({
            title: 'Neue Zeile einfügen – unter ' +
                ([row.Id, row.Name].filter(Boolean).join(' ') || '(leere Zeile)'),
            body: body,
            hint: 'Mengen werden nie übernommen. Die Auswahl merkt sich der Browser für das ' +
                'nächste Mal.',
            buttons: [
                { label: 'Abbrechen', value: 'cancel' },
                { label: 'Einfügen', value: 'accept', primary: true }
            ],
            setup: function (finish) {
                insertButton = $('dialog-buttons').querySelector('button.primary');
                update(true);
                // Enter in the card number inserts, as soon as everything needed is there.
                idInput.addEventListener('keydown', function (event) {
                    if (event.key !== 'Enter') return;
                    event.preventDefault();
                    if (!insertButton.disabled) finish('accept');
                });
                window.setTimeout(function () { idInput.focus(); }, 0);
            }
        }).then(function (value) {
            if (value !== 'accept') return;
            var chosen = ticks.filter(function (t) { return t.box.checked; });
            settings.set('newRow', { increment: increment.checked,
                copy: chosen.map(function (t) { return t.key; }) });
            var copy = [];
            chosen.forEach(function (t) { copy = copy.concat(t.parts); });
            var values = model.newRowValues(row, { id: idInput.value, copy: copy,
                variant: chosenVariant() });
            insertBelow(row, model.newRow(values), 'Eingefügt');
        });
    }

    // A full copy of a row, including extra columns of the file.
    function copyRow(row) {
        var copy = model.newRow(row);
        state.collection.extraColumns.forEach(function (c) { copy[c] = row[c]; });
        return copy;
    }

    function onAction(action, row) {
        if (action === 'edit') {
            editRow(row);
        } else if (action === 'adopt') {
            adoptReferenceRow(row);
            setDirty(true);
            rebuild();
            grid.select(row);
        } else if (action === 'insert') {
            return insertRow(row);
        } else if (action === 'copy') {
            state.clipboard = copyRow(row);
            updateStatus();
            grid.refresh();
        } else if (action === 'paste' && state.clipboard) {
            // Typical use: the same card in another language or treatment, so no quantities.
            var copy = copyRow(state.clipboard);
            model.QUANTITIES.forEach(function (q) { copy[q] = ''; });
            insertBelow(row, copy, 'Kopie eingefügt');
        } else if (action === 'remove') {
            removeRow(row);
        }
    }

    /*
     * Deleting a row (feedback on 2.0.5.0): a set always stays complete. If the variant of
     * the row (card number, edition, art treatment) is in the reference data and no other row
     * covers it, the row leaves the collection and shows up again at its place as ○ - empty
     * and greyed, as a variant not yet in the collection. Only rows whose variant is not in
     * the reference data, or is covered by another row, disappear completely.
     */
    function removeRow(row) {
        var label = [row.Id, row.Name].filter(Boolean).join(' ') || '(leere Zeile)';
        var key = model.variantKey(row.Id, row.Edition, row['Art Treatment']);
        var known = !!row.Id && FCT.reference.printings(row.Id).some(function (p) {
            return model.variantKey(p.id, p.edition, p.art) === key;
        });
        var rows = state.collection.rows;
        var other = rows.filter(function (r) {
            return r !== row && model.variantKey(r.Id, r.Edition, r['Art Treatment']) === key;
        })[0];
        var toGap = known && !other;
        if (!window.confirm(toGap
            ? 'Zeile „' + label + '“ leeren? Mengen und Notiz werden entfernt; die Variante ' +
                'bleibt als ○ (noch nicht im Bestand) in der Liste des Sets.'
            : 'Zeile „' + label + '“ vollständig löschen?')) return;
        rows.splice(rows.indexOf(row), 1);
        if (toGap) keepCollected(row);
        var quantities = model.QUANTITIES.map(function (q) {
            return q + '=' + (row[q] || 0);
        }).join(' ');
        changelog.add(toGap ? 'Geleert' : 'Gelöscht', row, '', quantities, '');
        setDirty(true);
        rebuild();
        if (toGap) {
            var gap = state.shownRows.filter(function (r) {
                return r._reference &&
                    model.variantKey(r.Id, r.Edition, r['Art Treatment']) === key;
            })[0];
            if (gap) grid.select(gap);
        } else if (other) {
            showMessage('Zeile gelöscht', label + ' ist weiter im Bestand: ' + [other.Id,
                other.Name, other.Edition, other['Art Treatment']].filter(Boolean).join(' · '));
        }
    }

    // Input element of the row dialog: a drop-down for columns with a value list (the
    // current value is kept even if it is not in the list), a text field otherwise.
    function fieldInput(key, value, kind) {
        var list = model.choices(key, state.collection.rows);
        if (!list) {
            var text = el('input', { type: 'text', className: 'k-' + kind });
            text.value = value;
            return text;
        }
        var select = el('select', { className: 'k-' + kind });
        [''].concat(list).forEach(function (v) {
            select.appendChild(el('option', { value: v, text: v || '–' }));
        });
        setField(select, value);
        return select;
    }

    // Sets the value of a dialog field; a drop-down gets the value as option if missing.
    function setField(input, value) {
        if (input.tagName === 'SELECT' && !Array.prototype.some.call(input.options,
            function (o) { return o.value === value; })) {
            input.appendChild(el('option', { value: value, text: value }));
        }
        input.value = value;
    }

    /*
     * Row dialog: all fields of a row; for reference columns the value of the reference data
     * is shown next to it and can be restored per field or for all fields at once.
     * With a combined column (issue #69) the same dialog shows only the fields of that cell,
     * one below the other; fields that may not be edited now (see model.isEditable) are
     * locked.
     */
    function editRow(row, column) {
        var expected = FCT.reference.expected(row);
        var overridden = model.overrides(row);
        var inputs = {};

        var lines = (column ? column.parts : model.COLUMNS.filter(function (key) {
            return model.columnKind(key) !== 'internal';
        })).map(function (key) {
            var kind = model.columnKind(key);
            var input = fieldInput(key, row[key] || '', kind);
            input.disabled = !!column && !model.isEditable(row, key, state.editMode);
            inputs[key] = input;

            var reference = '';
            var reset = null;
            if (kind === 'reference' && expected) {
                reference = expected[key];
                reset = el('button', {
                    type: 'button', className: 'reset', text: '↺', hidden: input.disabled,
                    title: 'Auf den Stammdatenwert zurücksetzen',
                    onclick: function () {
                        setField(input, expected[key]);
                        input.setAttribute('data-reset', '1');
                        mark();
                    }
                });
            }

            var referenceCell = el('td', { className: 'reference', text: reference });

            // Marks fields whose value differs from the reference data. An empty value on
            // either side shows "[leer]" (issue #25): in the column of the reference data by
            // CSS, in a text field as placeholder.
            function mark() {
                var probe = {};
                probe[key] = input.value;
                var differs = kind === 'reference' && model.deviates(probe, key, expected);
                input.classList.toggle('override', differs);
                if (reset) reset.disabled = !differs;
                referenceCell.classList.toggle('empty-mark', differs && reference === '');
                if (input.tagName === 'INPUT') {
                    var empty = differs && input.value === '';
                    input.placeholder = empty ? '[leer]' : '';
                    input.classList.toggle('empty-mark', empty);
                }
            }
            input.addEventListener('input', mark);
            input.addEventListener('change', mark);
            mark();

            var label = key + (overridden.indexOf(key) >= 0 ? ' *' : '');
            return el('tr', {}, [
                el('th', { text: label }),
                el('td', {}, [input]),
                referenceCell,
                el('td', {}, [reset])
            ]);
        });

        var table = el('table', { className: 'row-form' }, [
            el('thead', {}, [el('tr', {}, [el('th', { text: 'Feld' }),
                el('th', { text: 'Wert' }), el('th', { text: 'Stammdaten' }), el('th')])]),
            el('tbody', {}, lines)
        ]);
        var hint = expected
            ? '* = lokal geändert. Geänderte Stammdatenfelder bleiben beim Übernehmen von ' +
                'Stammdaten erhalten, bis sie zurückgesetzt werden.'
            : 'Zu dieser Kartennummer gibt es keine Stammdaten.';

        // Puts the reference values into the fields: only the deviating ones (keeping local
        // changes), or all of them (also undoing local changes).
        function takeReference(all) {
            if (!expected) return;
            model.REFERENCE_COLUMNS.forEach(function (key) {
                if (!inputs[key] || inputs[key].disabled) return;
                if (key === 'Backside Name' && !expected[key]) return;
                if (!all && overridden.indexOf(key) >= 0) return;
                if (inputs[key].value === expected[key]) return;
                setField(inputs[key], expected[key]);
                inputs[key].setAttribute('data-reset', '1');
                inputs[key].dispatchEvent(new Event('input'));
            });
        }

        var title = [row.Id, row.Name].filter(Boolean).join(' – ') || 'Neue Zeile';
        return openDialog({
            title: column ? title + ' – ' + column.label : title,
            body: table,
            hint: hint,
            wide: true,
            buttons: [
                { label: 'Abweichungen übernehmen', disabled: !expected, left: true,
                    onClick: function () { takeReference(false); } },
                { label: 'Alles zurücksetzen', disabled: !expected, left: true,
                    onClick: function () { takeReference(true); } },
                // The Cardmarket products of the row (issue #94); changes here are dropped.
                { label: 'Cardmarket …', value: 'cardmarket', left: true, disabled: !!column },
                { label: 'Abbrechen', value: 'cancel' },
                { label: 'Übernehmen', value: 'accept', primary: true }
            ]
        }).then(function (value) {
            if (value === 'cardmarket') return showCardmarket(row);
            if (value !== 'accept') return;
            var changed = false;
            Object.keys(inputs).forEach(function (key) {
                var input = inputs[key];
                if (input.disabled) return;
                var action = input.getAttribute('data-reset') ? 'Zurückgesetzt' : 'Geändert';
                if (changeCell(row, key, input.value, action)) changed = true;
            });
            if (!changed) return;
            releaseEmptied();
            setDirty(true);
            rebuild();
            selectRow(row);
        });
    }

    /*
     * "Sets anzeigen" (issue #67, before that "Sets aufnehmen", feedback on 2.0.2.0 and issue
     * #18): which sets the table shows is a matter of the view only. One list holds all sets
     * of the reference data, newest first; a tick means "shown". A shown set without rows has
     * its printings as gaps (○), which enter the CSV once they get a quantity. A set with rows
     * can be hidden: its rows stay in the CSV, count in the calculations and go into the
     * exports. The choice is kept in the configuration file.
     */
    function addSets() {
        var sets = model.setList(state.collection);
        var boxes = [];
        var list = el('ul', { className: 'cards set-list' });
        var search = el('input', { type: 'search', placeholder: 'Set suchen (* ?)',
            title: 'Enthält den Text; * = beliebiger Text, ? = ein Zeichen' });
        var onlyShown = el('input', { type: 'checkbox' });
        sets.forEach(function (set) {
            var box = el('input', { type: 'checkbox' });
            box.checked = set.shown;
            box._set = set;
            boxes.push(box);
            var date = set.date ? new Date(set.date + 'T00:00:00').toLocaleDateString('de-DE')
                : 'ohne Datum';
            var own = set.rows ? set.rows.toLocaleString('de-DE') +
                (set.rows === 1 ? ' Zeile' : ' Zeilen') + ' im Bestand' : 'keine Zeilen';
            box._item = el('li', {}, [el('label', {}, [box, ' ',
                el('strong', { text: set.name + ' (' + set.code + ')' }),
                el('span', { className: 'what', text: ' ' + date + ' · ' +
                    set.printings.toLocaleString('de-DE') + ' Varianten · ' + own })])]);
            list.appendChild(box._item);
        });

        // The search (also with wildcards) and "nur angezeigte" narrow the list; ticks stay.
        function narrow() {
            var text = util.fold(search.value);
            var test = util.wildcard(search.value);
            boxes.forEach(function (box) {
                var name = util.fold(box._set.name + ' (' + box._set.code + ')');
                var match = !text || (test ? test(name) : name.indexOf(text) >= 0);
                box._item.hidden = !match || (onlyShown.checked && !box.checked);
            });
        }
        search.addEventListener('input', narrow);
        onlyShown.addEventListener('change', narrow);

        var body = el('div', { className: 'report take-over' }, [
            el('p', { className: 'what', text: 'Haken = das Set steht in der Tabelle. Ohne ' +
                'Haken ist es ausgeblendet; seine Zeilen bleiben unverändert in der ' +
                'Bestandsdatei, zählen weiter in Have / Need / Left (total) und gehen weiter ' +
                'in die Exporte.' }),
            el('div', { className: 'set-filter' }, [search,
                el('label', {}, [onlyShown, ' nur angezeigte'])]),
            list
        ]);
        var shownCount = sets.filter(function (set) { return set.shown; }).length;
        return openDialog({
            title: 'Sets in der Liste anzeigen – ' + shownCount + ' von ' + sets.length,
            body: body,
            hint: 'Ein angezeigtes Set ohne Zeilen steht grau (○) in der Tabelle; erst eine ' +
                'Menge schreibt eine Karte in die Bestandsdatei. Später erscheinende ' +
                'Varianten tauchen automatisch als ○ auf.',
            wide: true,
            buttons: [
                { label: 'Abbrechen', value: 'cancel' },
                { label: 'Übernehmen', value: 'accept', primary: true }
            ]
        }).then(function (value) {
            if (value !== 'accept') return;
            function codes(shown) {
                return boxes.filter(function (box) {
                    return box.checked === shown && box._set.shown !== shown;
                }).map(function (box) { return box._set.code; });
            }
            var show = codes(true);
            var hide = codes(false);
            if (!show.length && !hide.length) return;
            changeShownSets(show, hide);
            setDirty(true);
            rebuild();
            FCT.notices.clear('hidden-set');
            reportShownSets(show, hide);
            var first = show.length ? state.shownRows.filter(function (row) {
                return model.setCode(row.Id) === show[0];
            })[0] : null;
            if (first) selectRow(first);
        });
    }

    // "Welcome to Rathe (WTR)" for a set code, as "Sets anzeigen" names a set.
    function shownSetLabel(code) {
        return FCT.reference.setName(code) + ' (' + code + ')';
    }

    // Shows and hides sets (see model.setShown) and notes it in the change log.
    function changeShownSets(show, hide) {
        var rows = new Map();
        state.collection.rows.forEach(function (row) {
            var code = model.setCode(row.Id);
            rows.set(code, (rows.get(code) || 0) + 1);
        });
        function change(code, shown) {
            if (!model.setShown(state.collection, code, shown)) return;
            var count = rows.get(code) || 0;
            changelog.add(shown ? 'Set angezeigt' : 'Set ausgeblendet', null, '', '',
                shownSetLabel(code) + ' – ' + (count ? count + ' Zeilen im Bestand' +
                    (shown ? '' : ', unverändert') : 'keine Zeilen'));
        }
        show.forEach(function (code) { change(code, true); });
        hide.forEach(function (code) { change(code, false); });
        FCT.log.info('sets', 'Angezeigte Sets geändert', { shown: show, hidden: hide });
    }

    // Says what changed after "Sets anzeigen".
    function reportShownSets(show, hide) {
        var withRows = new Set(state.collection.rows.map(function (row) {
            return model.setCode(row.Id);
        }));
        var lines = [];
        var grey = show.filter(function (code) { return !withRows.has(code); });
        var back = show.filter(function (code) { return withRows.has(code); });
        var kept = hide.filter(function (code) { return withRows.has(code); });
        var gone = hide.filter(function (code) { return !withRows.has(code); });
        if (grey.length) {
            lines.push('Angezeigt: ' + grey.map(shownSetLabel).join(', ') + '. Die ' +
                'Varianten stehen grau (○) in der Tabelle. Sobald du eine Menge einträgst, ' +
                'kommt die Karte in die Bestandsdatei.');
        }
        if (back.length) {
            lines.push('Wieder angezeigt: ' + back.map(shownSetLabel).join(', ') +
                ' – mit allen Zeilen und Mengen.');
        }
        if (kept.length) {
            lines.push('Ausgeblendet: ' + kept.map(shownSetLabel).join(', ') + '. Die ' +
                'Zeilen bleiben in der Bestandsdatei, zählen weiter mit und gehen weiter in die ' +
                'Exporte.');
        }
        if (gone.length) {
            lines.push('Nicht mehr angezeigt: ' + gone.map(shownSetLabel).join(', ') + '.');
        }
        showMessage(show.length ? 'Sets werden angezeigt' : 'Sets ausgeblendet',
            lines.join(' '));
    }

    /*
     * "Leere Zeilen entfernen" (issue #18): rows that carry nothing of their own (see
     * model.isEmptyRow) are taken out of the CSV after a question. Their sets stay collected,
     * so the printings show up grey (○). The change log keeps one entry per set.
     */
    function removeEmptyRows() {
        var empty = state.collection.rows.filter(function (row) {
            return model.isEmptyRow(row, state.collection);
        });
        if (!empty.length) {
            showMessage('Leere Zeilen entfernen', 'Der Bestand hat keine leeren Zeilen.');
            return null;
        }
        var bySet = new Map();
        empty.forEach(function (row) {
            var code = model.setCode(row.Id);
            bySet.set(code, (bySet.get(code) || 0) + 1);
        });
        var list = el('ul', { className: 'cards set-list' }, Array.from(bySet.keys()).sort()
            .map(function (code) {
                return el('li', {}, [el('strong', { text: FCT.reference.setName(code) +
                    ' (' + code + ')' }), el('span', { className: 'what', text: ' ' +
                    bySet.get(code).toLocaleString('de-DE') + ' Zeilen' })]);
            }));
        return openDialog({
            title: 'Leere Zeilen entfernen – ' + empty.length.toLocaleString('de-DE') + ' Zeilen',
            body: el('div', { className: 'report take-over' }, [
                el('p', { text: 'Diese Zeilen haben keine Menge, keine Notiz und keine lokale ' +
                    'Änderung. Sie werden aus der Bestandsdatei genommen und stehen danach ' +
                    'grau (○) in der Tabelle; ihre Sets bleiben angezeigt.' }),
                list
            ]),
            wide: true,
            buttons: [
                { label: 'Abbrechen', value: 'cancel' },
                { label: 'Entfernen', value: 'remove', primary: true }
            ]
        }).then(function (value) {
            if (value !== 'remove') return;
            var before = { rows: state.collection.rows.slice(),
                sets: state.collection.collectedSets.slice() };
            var codes = state.collection.collectedSets;
            state.collection.rows = state.collection.rows.filter(function (row) {
                return empty.indexOf(row) < 0;
            });
            bySet.forEach(function (count, code) {
                if (codes.indexOf(code) < 0) codes.push(code);
                changelog.add('Leere Zeilen entfernt', null, '', '',
                    FCT.reference.setName(code) + ' (' + code + ') – ' + count + ' Zeilen');
            });
            FCT.log.info('sets', 'Leere Zeilen entfernt', { rows: empty.length,
                sets: Array.from(bySet.keys()) });
            setDirty(true);
            rebuild();
            FCT.notices.show('empty-rows', 'info', empty.length.toLocaleString('de-DE') +
                ' leere Zeilen entfernt; sie stehen jetzt grau (○) in der Tabelle.', {
                    closable: true,
                    buttons: [{ label: '↶ Rückgängig', onClick: function () {
                        FCT.notices.clear('empty-rows');
                        restoreEmptyRows(before, empty.length);
                    } }]
                });
        });
    }

    // Undoes "Leere Zeilen entfernen": the rows and collected sets as they were before.
    function restoreEmptyRows(before, count) {
        state.collection.rows = before.rows;
        state.collection.collectedSets = before.sets;
        changelog.add('Rückgängig', null, '', '', count + ' leere Zeilen wieder im Bestand');
        FCT.log.info('sets', 'Leere Zeilen wiederhergestellt', { rows: count });
        setDirty(true);
        rebuild();
    }

    /*
     * "Verkauf austragen ..." (issue #116): takes the cards of a sale on Cardmarket out of the
     * collection. First the copied page is pasted, then a preview shows every change before
     * anything happens. The text stays in this dialog; it holds the address of the buyer.
     */
    var sales = FCT.cardmarketSale;

    function takeOutSale() {
        return askSaleText('');
    }

    // Step 1: the copied text. Goes on only with a sale number and at least one card.
    function askSaleText(text) {
        var input = el('textarea', { rows: '12', spellcheck: 'false',
            'aria-label': 'Kopierter Text der Verkaufsseite' });
        input.value = text;
        var problem = el('p', { className: 'warn', role: 'alert' });
        var sale = null;
        var done = null;
        function next() {
            sale = sales.parse(input.value);
            if (sale.number && (sale.items.length || sale.problems.length)) {
                done('next');
                return;
            }
            problem.textContent = !input.value.trim()
                ? 'Bitte zuerst den kopierten Text einfügen.'
                : !sale.number
                    ? 'Die Bestellnummer fehlt. Bitte ab der Überschrift „Sale #…“ kopieren.'
                    : 'Keine Karten gefunden. Bitte bis zur letzten Karte kopieren.';
            input.focus();
        }
        return openDialog({
            title: 'Verkauf austragen',
            body: el('div', { className: 'sale-dialog' }, [
                el('p', { text: 'Auf der Verkaufsseite bei Cardmarket von „Sale #…“ bis zur ' +
                    'letzten Karte markieren, kopieren und hier einfügen:' }),
                input,
                problem,
                el('p', { className: 'hint' }, ['Optional: ', el('a', { href: sales.SCRIPT_URL,
                    target: '_blank', rel: 'noopener', text: 'Userscript zum Kopieren mit ' +
                    'einem Klick' }), ' (liefert auch die Sprache der Karten).'])
            ]),
            hint: 'Der Text wird nicht gespeichert. Vor dem Austragen kommt eine Vorschau.',
            wide: true,
            buttons: [
                { label: 'Abbrechen', value: 'cancel' },
                { label: 'Weiter', primary: true, onClick: next }
            ],
            setup: function (finish) {
                done = finish;
                window.setTimeout(function () { input.focus(); }, 0);
            }
        }).then(function (value) {
            return value === 'next' ? previewSale(sale, input.value) : null;
        });
    }

    // Variant of a cell for the preview, e.g. "Unlimited, EN" or "EN, Extended Art".
    function saleVariant(cell) {
        return changelog.variant(cell.row) || '–';
    }

    // A cell as choice, e.g. "DE · RF · 2 im Bestand"; the back side and the rarity help if
    // the variants are alike.
    function saleChoice(cell) {
        return [saleVariant(cell), cell.row['Backside Name'], cell.row.Rarity === 'Marvel' ?
            'Marvel' : '', cell.column, cell.have + ' im Bestand'].filter(Boolean).join(' · ');
    }

    // Warning for a sale that the change log already knows, with day and cards.
    function earlierSale(sale) {
        var entries = sales.earlier(sale.number, changelog.entries());
        if (!entries.length) return null;
        var days = entries.map(function (e) { return dayLabel(e.time.slice(0, 10)); })
            .filter(function (day, i, list) { return list.indexOf(day) === i; });
        return el('div', { className: 'sale-earlier' }, [
            el('p', { className: 'warn', text: 'Dieser Verkauf wurde schon ausgetragen (' +
                days.join(', ') + '):' }),
            el('ul', {}, entries.map(function (e) {
                return el('li', { text: [e.id, e.name, e.variant].filter(Boolean).join(' · ') +
                    ' · ' + e.column + ': ' + (e.old || '0') + ' → ' + (e.new || '0') });
            }))
        ]);
    }

    // Step 2: every card with its quantity before and after; unclear cards are chosen here.
    function previewSale(sale, text) {
        var lines = sale.items.map(function (item) {
            var found = sales.match(item, state.collection.rows);
            var line = { item: item, found: found, cell: null, open: false,
                column: el('td'), quantity: el('td', { className: 'num' }),
                note: el('div', { className: 'what' }) };
            if (found.status === 'sure') line.cell = found.cells[0];
            if (found.status === 'choice') {
                line.open = true;
                line.select = el('select', { 'aria-label': 'Zeile für ' + item.name }, [
                    el('option', { value: '', text: 'bitte wählen …' })
                ].concat(found.cells.map(function (cell, i) {
                    return el('option', { value: String(i), text: saleChoice(cell) });
                }), [el('option', { value: 'none', text: 'nicht austragen' })]));
                line.select.addEventListener('change', function () {
                    line.open = line.select.value === '';
                    line.cell = found.cells[line.select.value] || null;
                    update();
                });
            }
            return line;
        });
        var known = earlierSale(sale);
        var status = el('p', { className: 'sale-status', role: 'status' });

        // Quantities, notes, the line below the table and the button follow every choice.
        function update() {
            var results = sales.plan(lines.map(function (line) {
                return { amount: line.item.amount, cell: line.cell };
            }));
            lines.forEach(function (line, i) {
                var result = results[i];
                line.result = result;
                line.column.textContent = line.cell ? line.cell.column : '';
                line.quantity.textContent = result ? result.before + ' → ' + result.after : '–';
                var note = line.found.status === 'missing'
                    ? 'nicht im Bestand, wird ausgelassen'
                    : line.open ? line.found.reason
                        : result && result.missing
                            ? 'nur ' + result.taken + ' von ' + line.item.amount + ' im Bestand'
                            : line.found.hint;
                line.note.textContent = note;
                line.note.classList.toggle('warn', !!note);
            });
            var open = lines.filter(function (line) { return line.open; }).length;
            var taken = results.reduce(function (sum, r) { return sum + (r ? r.taken : 0); }, 0);
            status.textContent = taken + ' von ' + sale.count + ' Karten werden ausgetragen.' +
                (open ? ' Noch zu wählen: ' + open + '.' : '');
            var button = $('dialog-buttons').querySelector('button.primary');
            if (button) button.disabled = open > 0 || taken === 0;
        }

        // One line per card; cards without a number stand at the end.
        var head = el('tr', {}, ['Anzahl', 'Karte', 'Variante', 'Spalte', 'Bestand']
            .map(function (label) {
                var number = label === 'Anzahl' || label === 'Bestand';
                return el('th', { text: label, className: number ? 'num' : null });
            }));
        function cardCell(item, note) {
            var label = [item.name, item.pitch && '(' + item.pitch + ')',
                item.label && '(' + item.label + ')'].filter(Boolean).join(' ');
            return el('td', {}, [item.id ? el('strong', { text: item.id + ' ' }) : null, label,
                item.language ? ' · ' + item.language : null, note]);
        }
        var table = el('table', { className: 'row-form' }, [el('thead', {}, [head]),
            el('tbody', {}, lines.map(function (line) {
                return el('tr', {}, [
                    el('td', { className: 'num', text: String(line.item.amount) }),
                    cardCell(line.item, line.note),
                    el('td', {}, [line.select || (line.cell ? saleVariant(line.cell) : '–')]),
                    line.column, line.quantity
                ]);
            }).concat(sale.problems.map(function (item) {
                return el('tr', {}, [
                    el('td', { className: 'num', text: String(item.amount) }),
                    cardCell(item, el('div', { className: 'what warn',
                        text: 'ohne Nummer, bitte von Hand austragen' })),
                    el('td', { text: '–' }), el('td'), el('td', { className: 'num', text: '–' })
                ]);
            })))]);

        return openDialog({
            title: 'Verkauf #' + sale.number + ' austragen',
            body: el('div', { className: 'sale-dialog' }, [
                known,
                sales.isComplete(sale) ? null : el('p', { className: 'warn',
                    text: 'Cardmarket nennt ' + sale.stated + ' Karten, gelesen wurden ' +
                    sale.count + '. Bitte prüfen, ob der Text vollständig ist.' }),
                table,
                status
            ]),
            hint: 'Jede Änderung steht danach im Protokoll als „' + sales.ACTION + sale.number +
                '“ und lässt sich dort rückgängig machen.',
            wide: true,
            buttons: [
                { label: 'Zurück', value: 'back', left: true },
                { label: 'Abbrechen', value: 'cancel' },
                { label: known ? 'Trotzdem austragen' : 'Austragen', value: 'accept',
                    primary: true }
            ],
            setup: function () { update(); }
        }).then(function (value) {
            if (value === 'back') return askSaleText(text);
            if (value === 'accept') applySale(sale, lines);
            return null;
        });
    }

    // Takes the cards out and reports what was done and what was left out.
    function applySale(sale, lines) {
        var report = FCT.createReport('Verkauf #' + sale.number);
        var taken = 0;
        lines.forEach(function (line) {
            var card = line.item.id + ' ' + line.item.name;
            var result = line.result;
            if (result && result.taken) {
                changeCell(line.cell.row, line.cell.column, String(result.after),
                    sales.ACTION + sale.number);
                taken += result.taken;
            }
            if (line.found.status === 'missing') {
                report.add('warn', 'Nicht im Bestand', line.item.amount + '× ' + card);
            } else if (!result) {
                report.add('info', 'Nicht ausgetragen (so gewählt)',
                    line.item.amount + '× ' + card);
            } else if (result.missing) {
                report.add('warn', 'Zu wenig im Bestand', card + ': ' + result.taken + ' von ' +
                    line.item.amount + ' ausgetragen');
            }
        });
        sale.problems.forEach(function (item) {
            report.add('warn', 'Ohne Kartennummer, bitte von Hand austragen',
                item.amount + '× ' + item.name);
        });
        report.summary.push(taken + ' von ' + sale.count + ' Karten ausgetragen.');
        releaseEmptied();
        // Only counts: the sale number and the cards belong to the change log.
        FCT.log.info('sale', 'Verkauf ausgetragen', { lines: lines.length, cards: sale.count,
            taken: taken });
        setDirty(true);
        rebuild();
        showReport(report);
    }

    /*
     * Reference data: status, online update, and applying it to the collection
     */
    function referenceStatus() {
        var r = state.reference;
        var info = r.info || {};
        var date = info.commitDate ? 'Stand ' + info.commitDate : 'Stand unbekannt';
        var text;
        if (r.loading) text = 'wird online geladen …';
        else if (r.online) {
            text = 'online, ' + date + ', geladen ' + info.loadedAt.toLocaleTimeString('de-DE',
                { hour: '2-digit', minute: '2-digit' });
        } else {
            text = 'mitgeliefert, ' + date + (r.error ? ' (online nicht verfügbar)' : '');
        }
        // The branch is named unless it is the default one; new sets in branches of their own
        // are a preview and marked as such.
        var other = r.online && info.branch && info.branch !== DEFAULT_BRANCH;
        var preview = other && isPreview(info.branch);
        if (other) text = info.branch + (preview ? ' (Vorschau), ' : ', ') + text;
        $('reference-status').textContent = text;
        $('reference-status').className = 'badge' + (preview ? ' warn' : r.online ? ' ok'
            : r.error ? ' warn' : '');
        $('reference-status').title = [preview ? 'Vorschau: Daten dieses Branches können sich ' +
            'noch ändern.' : '', r.error ? 'Letzter Fehler: ' + r.error : '', BADGE_LEGEND]
            .filter(Boolean).join('\n\n');
        $('btn-reference-update').disabled = r.loading;
        $('reference-branch').disabled = r.loading;
    }

    // Meaning of the colours of the reference data status (feedback on 2.0.5.0).
    var BADGE_LEGEND = 'Farben: grün = online geladen (aktuell) · orange = ' +
        'Vorschau-Branch, oder online nicht erreichbar (es gelten die mitgelieferten Daten) · ' +
        'grau = mitgelieferte Daten oder wird gerade geladen.';

    // Name of a set in reference tables that are not installed yet (falls back to the code).
    function setLabel(data, code) {
        var set = data.sets.filter(function (s) { return s[0] === code; })[0];
        return set ? set[1] + ' (' + code + ')' : code;
    }

    /*
     * Branch of the card data set (feedback on 2.0.3.0): new sets appear in branches of their
     * own first (e.g. "usurp-the-shadow-throne"). The default is the branch the shipped data
     * come from. The choice is remembered together with the default of that time, so that the
     * default stays the default when a new version ships another branch.
     */
    var DEFAULT_BRANCH = FCT.referenceTransform.defaultBranch();

    function referenceBranch() {
        return FCT.referenceUpdate.branchFor(settings.get('referenceBranch', ''),
            settings.get('referenceDefault', ''));
    }

    // True for a branch with sets that are not merged yet, other than the default one.
    function isPreview(branch) {
        return [DEFAULT_BRANCH, FCT.referenceTransform.BASE_BRANCH, 'main'].indexOf(branch) < 0;
    }

    // Fills the branch list from GitHub; without internet the known ones are offered.
    function loadBranches() {
        var select = $('reference-branch');
        function fill(names) {
            var current = referenceBranch();
            var list = [DEFAULT_BRANCH, 'main'].concat(names).filter(function (n, i, all) {
                return all.indexOf(n) === i;
            });
            if (list.indexOf(current) < 0) list.push(current);
            select.textContent = '';
            list.forEach(function (name) {
                select.appendChild(el('option', { value: name, text: name +
                    (name === DEFAULT_BRANCH ? ' (Standard)' : '') }));
            });
            select.value = current;
        }
        fill([]);
        return FCT.referenceUpdate.branches().then(fill, function (error) {
            FCT.log.info('reference', 'Branches nicht abrufbar', error.message);
        });
    }

    function chooseBranch(branch) {
        settings.set('referenceBranch', branch);
        settings.set('referenceDefault', DEFAULT_BRANCH);
        FCT.log.info('reference', 'Branch gewählt', branch);
        FCT.notices.clear('branch');
        return updateReference(true);
    }

    function installBundledReference() {
        FCT.reference.install(FCT.DATA, FCT.DATA.info);
        state.reference.info = FCT.DATA.info;
        state.reference.online = false;
    }

    // Loads the reference data online. On failure the data in use stays in place.
    function updateReference(manual) {
        state.reference.loading = true;
        referenceStatus();
        var started = Date.now();
        var branch = referenceBranch();
        // Sets with printings before the update, to name the new ones afterwards. (A set can
        // be known before its printings are, so the sets list alone does not tell.)
        function setsWithPrintings(printings) {
            var codes = new Set();
            printings.forEach(function (p) { codes.add(model.setCode(p[0])); });
            return codes;
        }
        var before = setsWithPrintings(FCT.reference.allPrintings());
        var printingsBefore = FCT.reference.allPrintings().length;
        return FCT.referenceUpdate.run(branch).then(function (result) {
            FCT.log.info('reference', 'Stammdaten online geladen', { branch: branch,
                commit: result.info.commit, date: result.info.commitDate,
                cards: result.data.cards.length, ms: Date.now() - started });
            var after = setsWithPrintings(result.data.printings);
            var added = Array.from(after).filter(function (code) {
                return !before.has(code);
            }).map(function (code) { return [code, setLabel(result.data, code)]; });
            FCT.reference.install(result.data, result.info);
            state.reference = { info: result.info, online: true, loading: false, error: '' };
            referenceStatus();
            rebuild();
            if (manual) {
                var count = differingRows().length;
                var more = result.data.printings.length - printingsBefore;
                showMessage('Stammdaten aktualisiert', 'Branch ' + result.info.branch + ': ' +
                    (added.length ? added.length + ' neue Sets (' + added.map(function (s) {
                        return s[1];
                    }).join(', ') + '), ' : '') + (more ? (more > 0 ? '+' : '') + more +
                    ' Varianten gegenüber vorher, ' : '') + result.data.sets.length + ' Sets, ' +
                    result.data.cards.length + ' Karten, ' + result.data.printings.length +
                    ' Varianten. ' + (count
                        ? count + ' Zeilen weichen ab (≠) – „Übernehmen …“ zeigt sie.'
                        : 'Der Bestand stimmt mit den Stammdaten überein.'));
            }
        }, function (error) {
            FCT.log.warn('reference', 'Stammdaten online nicht verfügbar', error);
            state.reference.loading = false;
            state.reference.error = error.message;
            referenceStatus();
            showMessage('Stammdaten', 'Online-Aktualisierung nicht möglich: ' + error.message +
                '. Es werden weiter die bisherigen Stammdaten verwendet.', 'error');
            // A chosen branch that fails (e.g. deleted meanwhile) can be left at once.
            if (branch !== DEFAULT_BRANCH) {
                FCT.notices.show('branch', 'error', 'Die Stammdaten aus dem Branch „' + branch +
                    '“ ließen sich nicht laden (' + error.message + '). Es gelten die ' +
                    'bisherigen Stammdaten.', { buttons: [{ label: 'Zurück zu ' +
                        DEFAULT_BRANCH, primary: true, onClick: function () {
                        $('reference-branch').value = DEFAULT_BRANCH;
                        guarded(function () { return chooseBranch(DEFAULT_BRANCH); })();
                    } }], closable: true });
            }
        });
    }

    // Rows of the collection that differ from the reference data: [{ row, diffs }].
    // Locally changed values (overrides) are left out; they stay as the user set them.
    function differingRows() {
        return state.collection.rows.map(function (row) {
            return { row: row, diffs: model.differences(row) };
        }).filter(function (item) { return item.diffs.length > 0; });
    }

    // Takes over reference values for the given rows (see model.takeOver for the guarantee
    // that the collection itself stays unchanged).
    function takeOverReference(items) {
        try {
            return model.takeOver(state.collection, items, function (row, column, value) {
                return changeCell(row, column, value, 'Stammdaten übernommen');
            });
        } catch (error) {
            changelog.add('Zurückgerollt', null, '', '', error.message);
            throw error;
        }
    }

    // Lists every differing row with its differences; the ticked rows take over the
    // reference values. Grouped by set; nothing is ticked beforehand.
    function applyReference() {
        // An empty collection has nothing to take reference data over to.
        if (!state.collection.rows.length) {
            return openDialog({
                title: 'Stammdaten übernehmen',
                body: el('p', { text: 'Der Bestand ist gerade leer. Übernehmen gleicht die ' +
                    'Zeilen des Bestands mit den Stammdaten ab – ohne Zeilen gibt es nichts, ' +
                    'worauf Stammdaten übernommen werden können.' }),
                hint: 'Zuerst Sets wählen: „Sets anzeigen …“ (Gruppe Bestand) oder die ' +
                    '1.0-Tabelle bzw. einen Fabrary-Export importieren.',
                buttons: [
                    { label: 'Schließen', value: 'cancel' },
                    { label: 'Sets anzeigen …', value: 'sets', primary: true }
                ]
            }).then(function (value) {
                return value === 'sets' ? addSets() : null;
            });
        }
        var items = differingRows();
        if (!items.length) {
            showMessage('Stammdaten übernehmen', 'Keine Abweichungen – der Bestand stimmt ' +
                'mit den Stammdaten überein (lokal geänderte Werte ausgenommen).');
            return null;
        }

        var boxes = [];
        var bySet = new Map();
        items.forEach(function (item) {
            var set = item.row.Set || '(ohne Set)';
            if (!bySet.has(set)) bySet.set(set, []);
            bySet.get(set).push(item);
        });
        var groups = Array.from(bySet.keys()).map(function (set) {
            var members = bySet.get(set);
            var setBox = el('input', { type: 'checkbox', title: 'Alle Karten dieses Sets' });
            var memberBoxes = [];
            var lines = members.map(function (item) {
                var box = el('input', { type: 'checkbox' });
                box._item = item;
                boxes.push(box);
                memberBoxes.push(box);
                var what = item.diffs.map(function (d) {
                    return d.column + ': „' + d.value + '“ → „' + d.want + '“';
                }).join(' · ');
                var variant = [item.row.Edition, item.row['Art Treatment']].filter(Boolean);
                return el('li', {}, [el('label', {}, [box, ' ',
                    el('strong', { text: item.row.Id + ' ' + item.row.Name }),
                    variant.length ? ' (' + variant.join(', ') + ')' : '',
                    el('div', { className: 'what', text: what })])]);
            });
            setBox.addEventListener('change', function () {
                memberBoxes.forEach(function (b) { b.checked = setBox.checked; });
            });
            // All sets start collapsed (feedback on 2.0.5.0).
            return el('details', { className: 'group' }, [
                el('summary', {}, [el('label', {}, [setBox, ' ' + set + ' (' +
                    members.length + ')'])]),
                el('ul', { className: 'cards' }, lines)
            ]);
        });

        function tick(on) { boxes.forEach(function (b) { b.checked = on; }); }
        return openDialog({
            title: 'Stammdaten übernehmen – ' + items.length + ' Karten weichen ab',
            body: el('div', { className: 'report take-over' }, groups),
            hint: 'Bei angehakten Karten werden alle abweichenden Werte aus den Stammdaten ' +
                'übernommen. Lokal geänderte Werte (✱) bleiben unberührt. Mengen, Notiz, ' +
                'Kartennummer, Edition und Art Treatment werden nie verändert – das wird vor ' +
                'und nach dem Übernehmen geprüft.',
            wide: true,
            buttons: [
                { label: 'Alle', left: true, onClick: function () { tick(true); } },
                { label: 'Keine', left: true, onClick: function () { tick(false); } },
                { label: 'Abbrechen', value: 'cancel' },
                { label: 'Übernehmen', value: 'accept', primary: true }
            ]
        }).then(function (value) {
            if (value !== 'accept') return;
            var chosen = boxes.filter(function (b) { return b.checked; }).map(function (b) {
                return b._item;
            });
            var count = takeOverReference(chosen);
            if (!count) return;
            setDirty(true);
            rebuild();
            showMessage('Stammdaten übernommen', count + ' Werte bei ' + chosen.length +
                ' Karten übernommen; der Bestand selbst ist unverändert. Jede Änderung steht ' +
                'im Protokoll.');
        });
    }

    function showReferenceInfo() {
        var r = state.reference;
        var info = r.info || {};
        var data = FCT.reference.data() || { sets: [], cards: [], printings: [] };
        var lines = [
            ['Herkunft', r.online ? 'online geladen' : 'mitgeliefert (im Repository)'],
            ['Quelle', (info.source || '') + ', Branch ' + (info.branch || DEFAULT_BRANCH) +
                (info.branch && isPreview(info.branch) ? ' (Vorschau)' : '')],
            ['Stand (Commit)', (info.commitDate || 'unbekannt') + ' ' +
                String(info.commit || '').slice(0, 10)],
            ['Geladen', info.loadedAt ? info.loadedAt.toLocaleString('de-DE')
                : 'Erstellt ' + (info.built || 'unbekannt')],
            ['Umfang', data.sets.length + ' Sets, ' + data.cards.length + ' Karten, ' +
                data.printings.length + ' Varianten'],
            ['Letzter Fehler', r.error || '–'],
            ['Farben', BADGE_LEGEND.replace(/^Farben: /, '')]
        ];
        return openDialog({
            title: 'Stammdaten',
            body: el('table', { className: 'info' }, lines.map(function (l) {
                return el('tr', {}, [el('th', { text: l[0] }), el('td', { text: l[1] })]);
            })),
            hint: 'Beim Start werden die Stammdaten automatisch online geladen. Sie werden ' +
                'nicht gespeichert; ohne Internet gelten die mitgelieferten.',
            buttons: [
                { label: 'Schließen', value: 'cancel' },
                { label: 'Jetzt aktualisieren', value: 'update', primary: true,
                    disabled: r.loading }
            ]
        }).then(function (value) {
            if (value === 'update') return updateReference(true);
            return null;
        });
    }

    /*
     * View settings: font size, edit mode, columns
     */
    var FONT_SIZES = { S: 12, M: 14, L: 16 };

    function setFontSize(size) {
        var px = FONT_SIZES[size] || FONT_SIZES.M;
        var rowHeight = Math.round(px * 1.75);
        var root = document.documentElement.style;
        root.setProperty('--font-size', px + 'px');
        root.setProperty('--row-height', rowHeight + 'px');
        $('font-size').value = size;
        settings.set('fontSize', size);
        if (grid) grid.setRowHeight(rowHeight);
    }

    // Card pictures at the card number: preview while hovering, large window on click.
    function showCardImage(action, row, cell) {
        if (action === 'leave') { FCT.cardImage.leave(); return; }
        if (action === 'hover') {
            FCT.cardImage.hover(FCT.reference.image(row, 'normal'), cell, cardCaption(row));
        } else if (action === 'open') {
            openCardView(row);
        }
    }

    // "WTR001 · Name · Edition, Art Treatment" below a card picture.
    function cardCaption(row) {
        return [row.Id, row.Name, [row.Edition, row['Art Treatment']].filter(Boolean)
            .join(', ')].filter(Boolean).join(' · ');
    }

    /*
     * Large card picture with details (issue #26): the card, this printing with the
     * quantities of the collection, and all printings of the card (reprints and variants).
     * A click on another printing shows its picture and details in the same window.
     */
    var FOILING_COLUMNS = { S: 'ST', R: 'RF', C: 'CF', G: 'GF' };

    function openCardView(row) {
        FCT.cardImage.open(FCT.reference.image(row, 'large'), cardCaption(row),
            cardDetails(row));
    }

    // Collection rows of a printing variant (card number, edition, art treatment).
    function ownRows(id, edition, art) {
        var key = model.variantKey(id, edition, art);
        return (state.rowsById.get(id) || []).filter(function (r) {
            return !r._reference && model.variantKey(r.Id, r.Edition, r['Art Treatment']) === key;
        });
    }

    // Copies owned in these rows, all foilings together.
    function owned(rows) {
        return rows.reduce(function (sum, r) {
            return sum + ['ST', 'RF', 'CF', 'GF'].reduce(function (s, c) {
                return s + (util.toInt(r[c]) || 0);
            }, 0);
        }, 0);
    }

    function cardDetails(row) {
        var front = FCT.reference.printingFor(row);
        if (!front) {
            return el('div', { className: 'card-details' }, [el('p', { className: 'what',
                text: 'Die Stammdaten kennen diese Kartennummer nicht.' })]);
        }
        var card = front.card;
        var shownKey = model.variantKey(row.Id, row.Edition, row['Art Treatment']);

        // Small helpers: a list of label/value pairs (empty values left out), a set date,
        // foiling letters as the quantity columns.
        function facts(pairs) {
            return el('dl', {}, pairs.filter(function (p) { return p[1] !== ''; })
                .reduce(function (list, p) {
                    return list.concat([el('dt', { text: p[0] }), el('dd', { text: p[1] })]);
                }, []));
        }
        function date(code) {
            var value = FCT.reference.setDate(code);
            return value ? new Date(value + 'T00:00:00').toLocaleDateString('de-DE') : '';
        }
        function foilings(letters) {
            return String(letters || '').split('').map(function (l) {
                return FOILING_COLUMNS[l] || l;
            }).join(' ');
        }

        // The card itself, the same on every printing.
        var stats = [['Cost', card.cost], ['Power', card.power], ['Defense', card.defense]]
            .filter(function (s) { return s[1] !== ''; })
            .map(function (s) { return s[0] + ' ' + s[1]; }).join(' · ');
        var cardPart = [
            el('h3', { text: card.name + (card.pitch ? ' (' + card.pitch + ')' : '') }),
            facts([['Typ', card.typeText || card.types], ['Werte', stats],
                ['Keywords', card.keywords], ['Nicht legal in', card.notLegal]])
        ];

        // This printing: quantities from the collection row, if the variant is in it.
        var printings = FCT.reference.reprints(row);
        var shown = printings.filter(function (p) {
            return model.variantKey(p.id, p.edition, p.art) === shownKey;
        })[0] || front;
        var own = ownRows(row.Id, row.Edition, row['Art Treatment']);
        var source = own[0] || row;
        var quantities = ['ST', 'RF', 'CF', 'GF'].filter(function (c) {
            return (util.toInt(source[c]) || 0) > 0;
        }).map(function (c) { return c + ' ' + source[c]; }).join(' · ');
        var inCollection = own.length ? (quantities || '0') +
            (source.Playset ? ' (Playset ' + source.Playset + ')' : '') : 'nicht im Bestand';
        var setText = FCT.reference.setName(shown.setCode) + ' (' + shown.setCode + ')' +
            (date(shown.setCode) ? ', ' + date(shown.setCode) : '');
        var printingPart = [el('h3', { text: 'Diese Variante' }), facts([
            ['Nummer', row.Id], ['Set', setText], ['Edition', row.Edition || shown.edition],
            ['Sprache', row.Language || ''],
            ['Art Treatment', row['Art Treatment'] || ''], ['Seltenheit', shown.rarity],
            ['Artist', shown.artists], ['Foilings', foilings(shown.foilings)],
            ['Im Bestand', inCollection]
        ])];

        // All printings of the card; the one shown is marked, the others can be chosen.
        var total = 0;
        var items = printings.map(function (p) {
            var have = owned(ownRows(p.id, p.edition, p.art));
            total += have;
            var current = model.variantKey(p.id, p.edition, p.art) === shownKey;
            var number = current ? el('strong', { text: p.id }) : el('button', {
                type: 'button', className: 'link', text: p.id,
                title: 'Bild und Details dieser Variante zeigen',
                onclick: function () {
                    openCardView(ownRows(p.id, p.edition, p.art)[0] || { Id: p.id,
                        Edition: p.edition, 'Art Treatment': p.art, Name: row.Name });
                } });
            return el('tr', { className: current ? 'current' : null }, [
                el('td', {}, [number]),
                el('td', { text: FCT.reference.setName(p.setCode), title: date(p.setCode) }),
                el('td', { text: [p.edition, p.art].filter(Boolean).join(', ') }),
                el('td', { text: p.rarity }),
                el('td', { text: foilings(p.foilings) }),
                el('td', { className: 'num', text: have ? String(have) : '–' })
            ]);
        });
        var heads = ['Nummer', 'Set', 'Variante', 'Seltenheit', 'Foilings', 'Bestand'];
        var exclusiveNote = FCT.reference.isExclusive(row)
            ? [el('p', { className: 'what', text: 'Exklusiv: Diese Karte gibt es nur in ' +
                'diesem Set – kein Reprint in einem anderen.' })]
            : [];
        var listPart = [
            el('h3', { text: 'Alle Varianten und Reprints (' + printings.length + ')' })
        ].concat(exclusiveNote, [
            el('table', { className: 'card-printings' }, [
                el('thead', {}, [el('tr', {}, heads.map(function (t) {
                    return el('th', { text: t });
                }))]),
                el('tbody', {}, items)
            ]),
            el('p', { className: 'what', text: 'Zusammen im Bestand: ' + total +
                ' von Playset ' + (source.Playset || FCT.reference.playset(card)) })
        ]);

        return el('div', { className: 'card-details' },
            cardPart.concat(printingPart, listPart));
    }

    // Design: 'system' follows the operating system, 'light' and 'dark' are fixed.
    function setTheme(theme) {
        var value = theme === 'light' || theme === 'dark' ? theme : 'system';
        if (value === 'system') document.documentElement.removeAttribute('data-theme');
        else document.documentElement.setAttribute('data-theme', value);
        $('theme').value = value;
        settings.set('theme', value);
    }

    function setEditMode(on) {
        state.editMode = on;
        document.body.classList.toggle('edit-mode', on);
        if (on) {
            FCT.notices.show('edit', 'info', 'Editiermodus: alle Spalten sind bearbeitbar ' +
                '(erster Klick wählt die Zelle, zweiter Klick oder F2 bearbeitet sie; oder ' +
                'einfach tippen), feste Werte per Auswahlliste; zusammengelegte Zellen ' +
                '(Talent, Class, Type, Subtype, Name) ' +
                'öffnen ein Fenster mit ihren Einzelfeldern. Werte, die von den Stammdaten ' +
                'abweichen, sind erlaubt und werden mit einer violetten Ecke (✱) markiert. ' +
                'Mengen: Tasten + / − oder Shift+↑ / Shift+↓ bzw. Shift+→ / Shift+← (kein ' +
                'Tabellen-Standard).',
                { buttons: [{ label: 'Beenden',
                    onClick: function () { setEditMode(false); } }] });
        } else {
            FCT.notices.clear('edit');
        }
        FCT.log.debug('view', 'Editiermodus ' + (on ? 'an' : 'aus'));
        $('btn-edit-mode').setAttribute('aria-pressed', String(on));
        grid.refresh();
    }

    // Checkbox list to show and hide columns; the choice is remembered.
    function buildColumnChooser() {
        var list = $('columns-list');
        list.textContent = '';
        // The parts of the combined columns (issue #69) follow under a heading of their own.
        var combined = grid.columns().filter(function (c) { return !c.single; });
        var single = grid.columns().filter(function (c) { return c.single; });
        combined.concat([null], single).forEach(function (column) {
            if (!column) {
                list.appendChild(el('div', { className: 'columns-heading',
                    text: 'Einzelspalten', title: 'Die einzelnen Felder der ' +
                        'zusammengelegten Spalten, wie sie in der Bestandsdatei stehen' }));
                return;
            }
            var box = el('input', { type: 'checkbox', disabled: !!column.fixed });
            box.checked = !column.hidden;
            box.addEventListener('change', function () {
                grid.setColumnHidden(column.key, !box.checked);
                rememberColumns();
            });
            list.appendChild(el('label', { title: column.fixed
                ? 'Immer sichtbar – diese Spalte unterscheidet die Varianten'
                : column.hint || '' }, [box, ' ' + column.label]));
        });
    }

    function rememberColumns() {
        settings.set('columns', grid.columns().filter(function (c) {
            return !c.hidden;
        }).map(function (c) { return c.key; }));
    }

    function restoreDefaultColumns() {
        grid.columns().forEach(function (c) {
            grid.setColumnHidden(c.key, DEFAULT_COLUMNS.indexOf(c.key) < 0 && !c.fixed);
        });
        settings.remove('columns');
        buildColumnChooser();
    }

    // Drop-down panels close on a click outside and with Escape.
    function closeDropdowns(except) {
        Array.prototype.forEach.call(document.querySelectorAll('details.dropdown[open]'),
            function (d) { if (!d.contains(except)) d.open = false; });
    }

    /*
     * Start-up
     */
    function init() {
        document.title = 'FabCollectionTool ' + FCT.VERSION;
        $('version').textContent = FCT.VERSION;
        FCT.log.info('app', 'Start FabCollectionTool ' + FCT.VERSION, {
            browser: navigator.userAgent, page: location.protocol,
            writeBack: FCT.storage.canWriteBack, folder: FCT.storage.canUseFolder });
        FCT.diagnosis.start(function () { return hasFolder() ? state.folder : null; });
        installBundledReference();
        FCT.onboarding.init(onboardingActions());
        setFontSize(settings.get('fontSize', 'M'));

        grid = FCT.grid.create($('grid'), {
            columns: buildColumns(),
            searchKeys: ['Id', 'Name', 'Art Treatment', 'Translated Name', 'Backside Name',
                'Translated Backside Name', 'Set', 'Note', cardText],
            isEditable: isEditable,

            choices: choices,
            referenceValue: referenceValue,
            rowMarks: rowMarks,
            status: rowStatus,
            statusValues: [
                { value: 'differs', label: '≠ weicht von den Stammdaten ab' },
                { value: 'override', label: '✱ lokal geändert' },
                { value: 'gap', label: '○ noch nicht im Bestand' },
                { value: 'unknown', label: '? Kartennummer unbekannt' },
                { value: 'none', label: 'ohne Auffälligkeit' }
            ],
            actions: rowActions,
            groupNames: model.groupNames,
            sections: model.sections,
            setInfo: setInfo,
            matchesMode: matchesMode,
            onEdit: onEdit,
            onEditParts: function (row, column) {
                guarded(function () { return editRow(row, column); })();
            },
            onAction: function (action, row) {
                guarded(function () { return onAction(action, row); })();
            },
            onView: function () { if ($('status-rows')) updateStatus(); },
            rowKey: function (row) {
                return model.variantKey(row.Id, row.Edition, row['Art Treatment']) + '|' +
                    (row.Name || '') + (row._reference ? '|○' : '');
            },
            onViewChange: scheduleViewSave,
            imageColumn: '_image',
            hasImage: function (row) { return !!FCT.reference.image(row, 'normal'); },
            onImage: showCardImage,
            collapsed: { calc: settings.get('calcCollapsed', false) },
            onCollapse: function (group, value) {
                if (group === 'calc') settings.set('calcCollapsed', value);
            }
        });
        grid.setRowHeight(Math.round((FONT_SIZES[$('font-size').value] || 14) * 1.75));

        // Toolbar.
        var actions = {
            'btn-new': newCollection, 'btn-open': open, 'btn-save': save,
            'btn-backup': backup, 'btn-add-sets': addSets, 'btn-remove-empty': removeEmptyRows,
            'btn-sale': takeOutSale,
            'btn-import-ods': importOds,
            'btn-import-fabrary': importFabrary, 'btn-export-fabrary': exportFabrary,
            'btn-fabrary-map': fabraryMap,
            'btn-export-cardmarket': exportCardmarket,
            'btn-prices': updatePrices,
            'btn-reference-update': function () { return updateReference(true); },
            'btn-reference-apply': applyReference, 'btn-reference-info': showReferenceInfo,
            'btn-log-file': chooseLogFile, 'btn-autosave': toggleAutosave,
            'btn-folder': chooseFolder, 'btn-diagnose': FCT.diagnosis.download,
            'btn-tour': function () { FCT.tour.start(); },
            'btn-onboarding': function () { return runOnboarding(false); },
            'btn-docs': function () { window.open('doku.html', '_blank'); }
        };
        Object.keys(actions).forEach(function (id) {
            $(id).addEventListener('click', guarded(actions[id]));
        });
        $('search').addEventListener('input', function (e) {
            grid.setSearch(e.target.value);
            $('search-clear').hidden = !e.target.value;
        });
        $('search-clear').addEventListener('click', function () {
            $('search').value = '';
            $('search-clear').hidden = true;
            grid.setSearch('');
            $('search').focus();
        });
        $('mode').addEventListener('change', function (e) { grid.setMode(e.target.value); });

        $('btn-reset').addEventListener('click', function () {
            $('search').value = '';
            $('search-clear').hidden = true;
            $('mode').value = 'all';
            grid.clearFilters();
        });
        $('btn-edit-mode').addEventListener('click', function () {
            setEditMode(!state.editMode);
        });

        // Grouping (accordion).
        var grouping = settings.get('grouping', 'setClass');
        $('grouping').value = grouping;
        grid.setGrouping(grouping);
        $('grouping').addEventListener('change', function (e) {
            settings.set('grouping', e.target.value);
            grid.setGrouping(e.target.value);
        });
        [1, 2, 3].forEach(function (level) {
            $('btn-outline-' + level).addEventListener('click', function () {
                grid.setOutline(level);
                grid.focus();
            });
        });
        var setOrder = settings.get('setOrder', 'date');
        $('set-order').value = setOrder;
        grid.setSetOrder(setOrder);
        $('set-order').addEventListener('change', function (e) {
            settings.set('setOrder', e.target.value);
            grid.setSetOrder(e.target.value);
        });

        // View settings.
        setTheme(settings.get('theme', 'system'));
        $('theme').addEventListener('change', function (e) {
            setTheme(e.target.value);
            FCT.log.debug('view', 'Design ' + e.target.value);
        });
        $('font-size').addEventListener('change', function (e) { setFontSize(e.target.value); });
        $('messages-position').addEventListener('change', function (e) {
            setMessagesPosition(e.target.value);
        });
        setMessagesPosition(settings.get('messagesPosition', 'bottom'));
        buildColumnChooser();
        $('btn-columns-default').addEventListener('click', restoreDefaultColumns);
        document.addEventListener('click', function (e) { closeDropdowns(e.target); });

        // Messages and change log.
        $('tab-messages').addEventListener('click', function () { showPane('messages'); });
        $('tab-log').addEventListener('click', function () { showPane('log'); });
        $('messages-toggle').addEventListener('click', function () {
            setMessagesCollapsed(!$('messages').classList.contains('collapsed'));
        });
        // New log entries count as unseen while the log is not visible; entries loaded from
        // the log file (or a cleared log) count as seen.
        changelog.onChange(function (entry) {
            if (!entry) unseen.log = 0;
            else if (!paneVisible('log')) unseen.log++;
            scheduleLog();
        });
        renderLog();

        // Keyboard shortcuts and protection against closing with unsaved changes.
        document.addEventListener('keydown', function (e) {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                e.preventDefault();
                guarded(save)();
            } else if (e.key === 'Escape') {
                closeDropdowns(null);
            }
        });
        // Files changed outside the app are loaded when the user comes back.
        window.addEventListener('focus', checkFiles);
        document.addEventListener('visibilitychange', checkFiles);
        window.addEventListener('beforeunload', function (e) {
            if (!state.dirty && !state.autosave.running) return;
            e.preventDefault();
            e.returnValue = '';
        });

        rebuild();
        referenceStatus();
        updateReference(false);
        loadBranches();
        $('reference-branch').addEventListener('change', function (e) {
            guarded(function () { return chooseBranch(e.target.value); })();
        });
        grid.focus();

        // The working folder of earlier sessions, then the copy of the last collection. The
        // tutorial starts by itself at the first visit.
        updateFolderStatus();
        FCT.storage.recallFolder().then(function (folder) {
            if (!folder) return null;
            return FCT.storage.queryAccess(folder, 'readwrite').then(function (access) {
                FCT.log.info('folder', 'Arbeitsordner beim Start', { name: folder.name,
                    access: access });
                setFolder(folder, access === 'granted');
            });
        }).then(function () {
            // Cardmarket prices (issue #94): with working folder setFolder reads them.
            pricesStatus();
            if (!hasFolder()) return loadPrices();
            return null;
        }).then(restoreLast).then(function () {
            restoreView();
            showBrowserNotice();
            return firstVisit();
        });
    }

    /*
     * First visit (feedback on 2.0.6.3): without a collection, the setup assistant starts
     * first and offers the tutorial at its end; the tutorial also starts by itself afterwards
     * if it was never seen. Someone who already has a collection does not get the assistant.
     */
    function firstVisit() {
        var fresh = !state.file && !state.collection.rows.length;
        if (settings.get('onboardingDone', false) || !fresh) {
            settings.set('onboardingDone', true);
            if (!settings.get('tourDone', false)) FCT.tour.start();
            return null;
        }
        return runOnboarding(true);
    }

    // Runs the setup assistant; the tutorial follows if asked for (or at the first visit).
    function runOnboarding(first) {
        return FCT.onboarding.start().then(function (result) {
            if (result.tour || (first && !settings.get('tourDone', false))) FCT.tour.start();
        });
    }

    // Actions the setup assistant uses (see onboarding.js).
    function onboardingActions() {
        return {
            openDialog: openDialog,
            ensureFolder: ensureFolder,
            canUseFolder: function () { return FCT.storage.canUseFolder; },
            hasFolder: function () { return !!state.folder; },
            folderName: function () { return state.folder ? state.folder.name : ''; },
            canWriteBack: function () { return FCT.storage.canWriteBack; },
            newCollection: newCollection,
            importOds: function (options) { return importOds(false, options); },
            importFabrary: function (options) { return importFabrary(false, options); },
            open: open,
            save: save,
            rowCount: function () { return state.collection.rows.length; },
            fileName: function () { return state.file ? state.file.name : ''; },
            dirty: function () { return state.dirty; }
        };
    }

    return { init: init };
})();

document.addEventListener('DOMContentLoaded', FCT.app.init);
