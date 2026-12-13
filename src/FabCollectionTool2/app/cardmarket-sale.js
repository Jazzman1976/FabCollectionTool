/*
 * cardmarket-sale.js - takes a sale on Cardmarket out of the collection (issue #116).
 *
 * The user copies the page of a sale by hand (from the heading "Sale #..." to the last card) or
 * with the optional userscript, which adds the language of each card. This file only holds the
 * logic, without the dialog: reading the text, finding the rows of the collection and
 * calculating the new quantities. One card of the page looks like this, with line breaks or
 * tabs in between:
 *   1x | Romping Club (Red) (Regular) | #006 | 1HP | NM | English | 0,40 EUR
 * Old sets show the whole card number and the edition: #WTR214 | WTR-U.
 *
 * The text also holds the name and address of the buyer. Only the sale number and the cards
 * are read; nothing else of the text is returned, kept or logged.
 */
FCT.cardmarketSale = (function () {
    // Action of the change log; the number in it tells which sales were already taken out.
    var ACTION = 'Verkauf #';
    // Optional userscript that copies a sale with one click, including the languages.
    var SCRIPT_URL = 'https://gist.github.com/Jazzman1976/ac5d60159deb757b82128cb986002c0d';
    var COLUMNS = ['ST', 'RF', 'CF', 'GF'];
    var EDITIONS = { U: 'Unlimited', F: 'First', A: 'Alpha' };
    var LANGUAGES = { english: 'EN', german: 'DE', french: 'FR', spanish: 'ES', italian: 'IT',
        japanese: 'JP' };
    var FOILS = [[/\bregular\b/i, 'ST'], [/\brainbow foil\b/i, 'RF'], [/\bcold foil\b/i, 'CF'],
        [/\bgold(?: foil)?\b/i, 'GF']];
    var ARTS = ['Alternate Art', 'Alternate Border', 'Alternate Text', 'Extended Art',
        'Full Art'];
    var PRICE = /^(?:[€$£]\s*\d|\d[\d.,]*\s*[€$£])/;
    // Between the set code and the price stand condition, language and comments at most.
    var MAX_FIELDS = 10;

    /*
     * Reading the text
     */

    // Name of a card on Cardmarket, split into name, back side, pitch and kind, e.g.
    // "Harmonized Kodachi // Bloodrot Pox (Regular)" or "Head Jab (Blue) (Rainbow Foil)".
    function readName(text) {
        var rest = text.trim();
        var last = rest.match(/\s*\(([^()]*)\)$/);
        var label = '';
        if (last && !FCT.cardmarketMap.parseName(rest).pitch) {
            label = last[1].trim();
            rest = rest.slice(0, last.index).trim();
        }
        var parsed = FCT.cardmarketMap.parseName(rest);
        var sides = parsed.name.split(/\s*\/\/\s*/);
        return { name: parsed.name, back: sides[1] || '', pitch: parsed.pitch, label: label };
    }

    // Card number and edition from the number and the set code as Cardmarket shows them.
    function readNumber(number, set) {
        var code = String(set || '').toUpperCase();
        var suffix = code.match(/-([UFA])$/);
        if (suffix) code = code.slice(0, -2);
        // Double-sided tokens have two numbers ("048/234"); the first one is the card's.
        var first = String(number || '').toUpperCase().split('/')[0];
        var id = !first ? '' : /[A-Z]/.test(first) ? first
            : code ? code + first.padStart(3, '0') : '';
        return { id: id, edition: suffix ? EDITIONS[suffix[1]] : '' };
    }

    // One card from its name and the fields after it (up to the price).
    function readItem(amount, text, fields) {
        var at = fields.findIndex(function (f) { return f.charAt(0) === '#'; });
        var set = at >= 0 && /^[A-Z0-9]{2,5}(-[UFA])?$/i.test(fields[at + 1] || '')
            ? fields[at + 1] : '';
        var language = fields.slice(at + 1).map(function (f) {
            return LANGUAGES[f.toLowerCase()];
        }).filter(Boolean)[0] || '';
        return Object.assign({ amount: amount, language: language }, readName(text),
            readNumber(at >= 0 ? fields[at].slice(1) : '', set));
    }

    // The same card in several lines (e.g. in two conditions) becomes one item.
    function combine(items) {
        var byKey = new Map();
        items.forEach(function (item) {
            var key = [item.id, item.edition, item.language, item.label, item.name,
                item.pitch].join('|');
            if (byKey.has(key)) byKey.get(key).amount += item.amount;
            else byKey.set(key, item);
        });
        return Array.from(byKey.values());
    }

    function countCards(items) {
        return items.reduce(function (sum, item) { return sum + item.amount; }, 0);
    }

    /*
     * Reads the copied text: { number, stated, count, items, problems }.
     * number: sale number, or ''. stated: number of cards the page names, or null.
     * count: number of cards read. items: the cards, with their card number as id.
     * problems: cards without a card number, which have to be taken out by hand.
     */
    function parse(text) {
        // Every field on its own; "#006 1HP" in one line are two fields.
        var source = String(text == null ? '' : text);
        var fields = source.replace(/^([ \t]*#\S+)[ ]+(?=\S+[ \t]*$)/gm, '$1\n')
            .split(/[\r\n\t]+/).map(function (f) { return f.trim(); }).filter(Boolean);
        var found = [];
        var open = null;
        fields.forEach(function (field) {
            var start = field.match(/^(\d+)x(?:\s+(.+))?$/);
            if (start) {
                open = { amount: Number(start[1]), name: start[2] || '', fields: [] };
                found.push(open);
            } else if (open && !open.name) {
                open.name = field;
            } else if (open) {
                // The price ends a card; what follows belongs to the page.
                if (PRICE.test(field) || open.fields.length >= MAX_FIELDS) open = null;
                else open.fields.push(field);
            }
        });
        var all = combine(found.filter(function (f) { return f.name && f.amount > 0; })
            .map(function (f) { return readItem(f.amount, f.name, f.fields); }));
        var number = source.match(/#(\d{6,})\b/);
        var stated = source.match(/Singles\s*\((\d+)\)/i);
        return {
            number: number ? number[1] : '',
            stated: stated ? Number(stated[1]) : null,
            count: countCards(all),
            items: all.filter(function (item) { return item.id; }),
            problems: all.filter(function (item) { return !item.id; })
        };
    }

    // True if all cards the page names were read. Products without a card number (e.g. a
    // booster) are not among the singles the page counts.
    function isComplete(sale) {
        return sale.stated === null || sale.stated === sale.count ||
            sale.stated === countCards(sale.items);
    }

    /*
     * Finding the rows of the collection
     */

    // Kind of a card in brackets, e.g. "Extended Art Cold Foil": quantity column (or '' if
    // the kind does not name it), treatments, Marvel; known is false for anything else.
    function readLabel(label) {
        var rest = label;
        var kind = { column: '', arts: [], marvel: false, known: false };
        function take(pattern) {
            var before = rest;
            rest = rest.replace(pattern, ' ');
            return rest !== before;
        }
        FOILS.forEach(function (f) { if (take(f[0])) kind.column = f[1]; });
        ARTS.forEach(function (art) {
            if (take(new RegExp('\\b' + art + '\\b', 'i'))) kind.arts.push(art);
        });
        kind.marvel = take(/\bmarvel\b/i);
        kind.known = !!(kind.column || kind.marvel) && !rest.replace(/[\s,]+/g, '');
        return kind;
    }

    function quantity(row, column) {
        return Math.max(0, FCT.util.toInt(row[column]) || 0);
    }

    function arts(row) {
        return String(row['Art Treatment'] || '').split(',').map(function (a) {
            return a.trim();
        }).filter(Boolean);
    }

    // Names are compared without case, accents and punctuation.
    function plain(name) {
        return FCT.util.fold(name).replace(/[^a-z0-9]+/g, ' ').trim();
    }

    // True if the name and the pitch of a card fit a row ("A // B" and "A||B" count as A).
    function fits(item, row) {
        var front = plain(String(row.Name || '').split(/\/\/|\|\|/)[0]);
        var named = FCT.cardmarketMap.nameKeys(item.name.replace(/\s*\([^()]*\)$/, ''))
            .some(function (key) { return plain(key) === front; });
        return named && (!item.pitch || !row.Pitch || item.pitch === row.Pitch);
    }

    /*
     * Finds a card among the rows of the collection: { status, cells, reason, hint }.
     * A cell is { row, column, have }. status:
     *   'sure'    exactly one cell fits (cells[0])
     *   'choice'  the user has to choose one of the cells, reason says why
     *   'missing' the collection has no copy of this card number
     * Only cells with a quantity are offered. Nothing is guessed: a card whose edition,
     * language or kind is not in the collection is always a choice.
     */
    function match(item, rows) {
        var kind = readLabel(item.label);
        var cells = [];
        rows.forEach(function (row) {
            if (row._reference || String(row.Id || '').trim().toUpperCase() !== item.id) return;
            COLUMNS.forEach(function (column) {
                cells.push({ row: row, column: column, have: quantity(row, column) });
            });
        });
        var owned = cells.filter(function (cell) { return cell.have > 0; });
        if (!owned.length) return { status: 'missing', cells: [], reason: '', hint: '' };

        // Narrows the cells down. What the page states has to fit (reason given); anything
        // else only decides between several rows (no reason).
        var left = cells;
        var reasons = [];
        function narrow(test, reason) {
            var next = left.filter(test);
            if (next.length) left = next;
            else if (reason) reasons.push(reason);
        }
        if (kind.column) narrow(function (c) { return c.column === kind.column; });
        if (item.edition) {
            narrow(function (c) { return c.row.Edition === item.edition; },
                item.edition + ' nicht im Bestand');
        }
        if (item.language) {
            narrow(function (c) { return (c.row.Language || 'EN') === item.language; },
                'Sprache ' + item.language + ' nicht im Bestand');
        }
        var hasBack = cells.some(function (c) { return c.row['Backside Name']; });
        if (item.back && hasBack) {
            narrow(function (c) { return plain(c.row['Backside Name']) === plain(item.back); },
                'Rückseite „' + item.back + '“ nicht im Bestand');
        } else {
            narrow(function (c) { return !c.row['Backside Name']; });
        }
        narrow(function (c) {
            var own = arts(c.row);
            return kind.arts.every(function (art) { return own.indexOf(art) >= 0; });
        }, kind.arts.join(', ') + ' nicht im Bestand');
        narrow(function (c) { return arts(c.row).length === kind.arts.length; });
        narrow(function (c) { return (c.row.Rarity === 'Marvel') === kind.marvel; },
            kind.marvel ? 'Marvel nicht im Bestand' : '');
        narrow(function (c) { return fits(item, c.row); });

        // One cell with a quantity is left and nothing contradicts it.
        var stocked = left.filter(function (cell) { return cell.have > 0; });
        if (!kind.known) {
            reasons.unshift(item.label ? 'Ausführung „' + item.label + '“ unbekannt'
                : 'Ausführung fehlt');
        }
        if (stocked.length === 1 && !reasons.length) {
            return { status: 'sure', cells: stocked, reason: '', hint: fits(item,
                stocked[0].row) ? '' : 'Im Bestand: ' + nameOf(stocked[0].row) };
        }
        if (!reasons.length) {
            reasons.push(stocked.length ? 'mehrere Zeilen passen'
                : 'diese Variante hat keine Menge');
        }
        return { status: 'choice', reason: reasons.join(', '), hint: '',
            cells: stocked.concat(owned.filter(function (c) { return stocked.indexOf(c) < 0; })) };
    }

    // Name and pitch of a row, e.g. "Head Jab (Blue)".
    function nameOf(row) {
        return row.Name + (row.Pitch ? ' (' + row.Pitch + ')' : '');
    }

    /*
     * Calculating the quantities. entries: [{ amount, cell }], cell null = not taken out.
     * Returns { before, after, taken, missing } per entry. Two cards from the same cell are
     * taken one after the other, and no quantity goes below 0.
     */
    function plan(entries) {
        var left = new Map();
        return entries.map(function (entry) {
            if (!entry.cell) return null;
            var row = entry.cell.row;
            var column = entry.cell.column;
            if (!left.has(row)) left.set(row, {});
            var known = left.get(row);
            var before = column in known ? known[column] : quantity(row, column);
            var taken = Math.min(before, entry.amount);
            known[column] = before - taken;
            return { before: before, after: before - taken, taken: taken,
                missing: entry.amount - taken };
        });
    }

    // True for log entries of a sale.
    function isSale(action) {
        return String(action || '').indexOf(ACTION) === 0;
    }

    // Entries of the change log that took this sale out earlier.
    function earlier(number, entries) {
        return entries.filter(function (e) { return e.action === ACTION + number; });
    }

    return {
        ACTION: ACTION,
        SCRIPT_URL: SCRIPT_URL,
        parse: parse,
        isComplete: isComplete,
        match: match,
        plan: plan,
        nameOf: nameOf,
        isSale: isSale,
        earlier: earlier
    };
})();
