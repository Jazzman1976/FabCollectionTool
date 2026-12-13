/*
 * selftest.mjs - maintenance tool: automated acceptance checks without a browser.
 *
 * Usage (from the tool folder):
 *   node tools/selftest.mjs <example.ods> <fabrary-export.csv> [folder with source csv files]
 *       [--fabrary-current <current fabrary-export.csv>]
 * The shipped Fabrary mapping is checked against a current export of Fabrary (before a
 * release): the file at .ignore/ressources/fabrary-export.csv (issue #31), or another file given
 * with --fabrary-current. Without either, these checks are skipped, e.g. in the GitHub Action.
 *
 * The inputs are the user's own files; they are only read, never copied into the repository.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { loadApp, appRoot, fabraryExportFile } from './load-app.mjs';

// Read the command line: positional arguments and the optional current Fabrary export.
const args = process.argv.slice(2);
const currentAt = args.indexOf('--fabrary-current');
const givenFile = currentAt >= 0 ? args[currentAt + 1] : '';
if (currentAt >= 0) args.splice(currentAt, 2);
const [odsFile, fabraryFile, sourceDir] = args;
if (!odsFile || !fabraryFile || (currentAt >= 0 && !givenFile)) {
    console.error('Usage: node tools/selftest.mjs <example.ods> <fabrary-export.csv> ' +
        '[source folder] [--fabrary-current <current fabrary-export.csv>]');
    process.exit(1);
}

// The current Fabrary export: the file given, otherwise the one at the fixed local place.
const currentFile = givenFile || (fs.existsSync(fabraryExportFile) ? fabraryExportFile : '');
if (currentFile) console.log(`INFO current Fabrary export: ${currentFile}`);

// Load all logic scripts. Node.js 18 cannot inflate raw deflate data via
// DecompressionStream, so the ODS reader gets a zlib based replacement here.
let fetchAnswer = null; // stands in for the internet where a check needs it
const FCT = loadApp({
    withReference: true,
    globals: { AbortController, fetch: (url) => fetchAnswer(url) },
    extra: ['app/model.js', 'app/file-sync.js', 'app/changelog.js', 'app/import-ods.js',
        'app/import-fabrary.js', 'app/fabrary-map.js', 'app/export-fabrary.js',
        'app/export-cardmarket.js',
        'reference/cardmarket-map.js', 'app/cardmarket-map.js', 'app/cardmarket-prices.js',
        'app/cardmarket-sale.js', 'app/reference-update.js']
});
FCT.importOds.inflateRaw = async (bytes) => new Uint8Array(zlib.inflateRawSync(bytes));
FCT.reference.install(FCT.DATA, FCT.DATA.info);

let failures = 0;
function check(name, ok, detail) {
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ' - ' + detail : ''}`);
    if (!ok) failures++;
}

// CSV robustness: commas, quotes, line breaks and special characters survive a round trip.
{
    const collection = FCT.model.create();
    collection.rows.push(FCT.model.newRow({ Id: 'WTR001', Name: 'Rhinar, Reckless Rampage',
        ST: '1', Note: 'Zeile 1\nZeile 2 mit "Anführungszeichen"' }));
    collection.rows.push(FCT.model.newRow({ Id: 'MON254', Name: 'Tremor of íArathael',
        Note: 'Ünïcödé ✓' }));
    // Playset and first set as the reference data expects them (empty ones would be filled
    // in on load).
    collection.rows.forEach((row) => {
        const expected = FCT.reference.expected(row);
        row.Playset = expected.Playset;
        row['First In'] = expected['First In'];
    });
    const text = FCT.model.toCsv(collection);
    const back = FCT.model.fromCsv('﻿' + text).collection;
    check('CSV round trip', FCT.model.toCsv(back) === text &&
        back.rows[0].Name === 'Rhinar, Reckless Rampage' &&
        back.rows[0].Note === collection.rows[0].Note && back.rows[1].Note === 'Ünïcödé ✓');
}

// ODS import.
const odsBuffer = fs.readFileSync(odsFile);
const ods = await FCT.importOds.importOds(odsBuffer.buffer.slice(odsBuffer.byteOffset,
    odsBuffer.byteOffset + odsBuffer.byteLength));
check('ODS import', ods.collection && ods.collection.rows.length > 0,
    ods.report.summary.join('; '));

// Fabrary import.
const example = fs.readFileSync(fabraryFile, 'utf8');
const imported = FCT.importFabrary.importFabrary(example);
const exampleRecords = FCT.csv.parse(example);
check('Fabrary import', imported.collection && imported.collection.rows.length > 0,
    imported.report.summary.join('; '));

/*
 * Fabrary export after ODS import (issue #17): the rows come from the reference data - every
 * printing in each of its foilings, nothing else -, Have and Extra for trade are never empty,
 * the quantities of the collection arrive, and identifier and treatment follow the rules of
 * the first tool and of Fabrary.
 */
{
    const fab = FCT.exportFabrary;
    const exported = fab.exportFabrary(ods.collection);
    const records = FCT.csv.parse(exported.text);
    const header = records.shift();
    check('Fabrary export header', header.join() === exampleRecords[0].join());

    // Every printing variant and foiling of the reference data, and only those.
    const letters = { '': 'S', Rainbow: 'R', Cold: 'C', Gold: 'G' };
    const expected = new Set();
    FCT.reference.allPrintings().forEach((p) => {
        String(p[5]).split('').forEach((f) => expected.add([p[0], p[2], f].join('|')));
    });
    const written = new Set(records.map((r) => [r[4], r[5], letters[r[6]]].join('|')));
    const missing = [...expected].filter((k) => !written.has(k));
    const extra = [...written].filter((k) => !expected.has(k));
    check('Fabrary export: all variants from the reference data, no others',
        missing.length === 0 && extra.length === 0,
        `${records.length} rows, ${missing.length} missing, ${extra.length} unknown`);
    const empty = records.filter((r) => !/^\d+$/.test(r[8]) || !/^\d+$/.test(r[11]));
    check('Fabrary export: Have and Extra for trade never empty', empty.length === 0,
        `${empty.length} rows with an empty value`);

    // The quantities of the collection arrive (except rows the report names as skipped).
    const have = records.reduce((sum, r) => sum + Number(r[8]), 0);
    const owned = ods.collection.rows.reduce((sum, row) => sum + ['ST', 'RF', 'CF', 'GF']
        .reduce((s, c) => s + (FCT.util.toInt(row[c]) || 0), 0), 0);
    check('Fabrary export: quantities arrive', have + exported.skipped === owned,
        `${have} exported + ${exported.skipped} skipped = ${owned} owned`);

    check('Fabrary identifier as in the first tool',
        fab.identifier('Arcane Seeds // Life', 'Red') === 'arcane-seeds--life-red' &&
        fab.identifier('10,000 Year Reunion', 'Red') === '10000-year-reunion-red' &&
        fab.identifier('Twelve Petal Kāṣāya', '') === 'twelve-petal-kasaya' &&
        fab.identifier('Squizzy & Floof', '') === 'squizzy--floof');
    check('Fabrary treatment order',
        fab.treatment('Alternate Art, Extended Art', '', 'X') === 'Alternate Art' &&
        fab.treatment('Alternate Border, Extended Art', '', 'X') === 'Alternate Border' &&
        fab.treatment('Alternate Art, Full Art', '', 'X') === 'Alternate Art' &&
        fab.treatment('Micro Text Box', '', 'X') === 'Extended Art' &&
        fab.treatment('Extended Art', '', 'ROS002') === '' &&
        fab.treatment('Extended Art', 'Rainbow', 'ROS002') === 'Extended Art');

    // Information only: how close the rows are to Fabrary's own export.
    const own = new Set(exampleRecords.slice(1).map((r) => r.slice(0, 8).join('|')));
    const same = records.filter((r) => own.has(r.slice(0, 8).join('|'))).length;
    console.log(`INFO Fabrary export: ${same} of ${own.size} rows of Fabrary's own export ` +
        'written identically');
}

// Round trip: Fabrary import -> export -> import gives the same collection. Only set names
// and treatments are written as the Fabrary mapping says, and cards the reference data does
// not know (e.g. sets of other branches) are skipped by the export. A second export is
// identical.
{
    const first = FCT.exportFabrary.exportFabrary(imported.collection).text;
    const again = FCT.importFabrary.importFabrary(first);
    // The Fabrary mapping writes Fabrary's set names and full treatments, which the import
    // takes over; the variants stay the same.
    const withoutSet = (collection) => {
        const copy = FCT.model.create();
        collection.rows.filter((row) => FCT.reference.printings(row.Id).length)
            .forEach((row) => copy.rows.push(Object.assign({}, row, { Set: '',
                'Art Treatment': FCT.exportFabrary.treatment(row['Art Treatment'], '',
                    row.Id) })));
        return FCT.model.toCsv(copy);
    };
    check('Fabrary round trip',
        withoutSet(again.collection) === withoutSet(imported.collection) &&
        FCT.exportFabrary.exportFabrary(again.collection).text === first);
}

// Import of renamed treatments: Fabrary's name is read backwards through the mapping, so the row
// gets the variant the reference data know and reaches the export again (2.11.0).
{
    const fab = FCT.exportFabrary;
    const row = fab.baseRows().find((r) => r.identity[4] === 'EVO250' && !r.identity[6]);
    const named = FCT.fabraryMap.apply(row).identity;
    const text = [fab.HEADER.join(','), [...named, '4', '', '', '0', ''].map((v) => `"${v}"`)
        .join(',')].join('\n');
    const collection = FCT.importFabrary.importFabrary(text).collection;
    const back = fab.exportFabrary(collection);
    check('Fabrary import reads renamed treatments backwards',
        named[7] === 'Alternate Art' && collection.rows[0]['Art Treatment'] === row.art &&
        collection.rows[0].ST === '4' && back.skipped === 0, JSON.stringify(named));
}

/*
 * Fabrary mapping against a current Fabrary export (issue #17, addendum; only with a current
 * export, see the head of this file): with the shipped mapping every row of the export is
 * written exactly as in that export, except the printings Fabrary does not know; its
 * quantities arrive, and the comparison finds nothing left to map. Name and pitch are not
 * compared: the mapping leaves them as the reference data have them, and for a few cards
 * Fabrary sees them differently (e.g. GEM207 and GEM208 the other way round).
 */
if (!currentFile) {
    console.log('SKIP Fabrary mapping against a current Fabrary export ' +
        '(none at .ignore/ressources/fabrary-export.csv, no --fabrary-current)');
} else {
    const map = FCT.fabraryMap;
    const fab = FCT.exportFabrary;
    const fabraryText = fs.readFileSync(currentFile, 'utf8');
    const fabraryRecords = FCT.csv.parse(fabraryText).slice(1);
    const rowId = (r) => [r[0], ...r.slice(3, 8)].join('|');
    const known = new Set(fabraryRecords.map(rowId));
    // Card numbers where Fabrary has one row for two variants; nothing can be mapped there.
    const shared = ['MST158', 'XXX012'];
    const rows = fab.baseRows();
    const result = map.compare(rows, fabraryText);
    const absent = new Set(result.notInFabrary.map((row) => row.identity.slice(4, 7).join('|')));

    const collection = FCT.importFabrary.importFabrary(fabraryText).collection;
    const records = FCT.csv.parse(fab.exportFabrary(collection).text).slice(1);
    const other = records.filter((r) => !known.has(rowId(r)) && !shared.includes(r[4]) &&
        !absent.has(r.slice(4, 7).join('|')));
    const exported = new Map(records.map((r) => [rowId(r), r[8]]));
    // Printings the reference data does not know (e.g. sets of other branches) are skipped.
    const numbers = new Set(records.map((r) => r[4]));
    const lost = fabraryRecords.filter((r) => Number(r[8]) > 0 && numbers.has(r[4]) &&
        exported.get(rowId(r)) !== r[8]);
    const cards = ['ANQ006', 'FAB375', 'LGS427', 'CRU009', 'SUP208', 'PEN165'];
    const reached = cards.every((id) => records.filter((r) => r[4] === id)
        .every((r) => known.has(rowId(r))));
    check("Fabrary mapping meets Fabrary's export", !other.length && !lost.length && reached,
        `${records.length} rows, ${other.length} unlike Fabrary, ${absent.size} not in ` +
            `Fabrary, ${lost.length} quantities lost, ${cards.join(' ')}: ${reached}`);
    check('Fabrary comparison with the shipped mapping',
        !result.sets.length && !result.variants.length &&
            result.unclear.every((u) => shared.includes(u.row.identity[4])),
        `${result.matched} found, ${result.sets.length} sets, ${result.variants.length} ` +
            `variants, ${result.unclear.length} unclear`);
}

/*
 * Own Fabrary mapping entries (issue #17, addendum), without any file of Fabrary: the export
 * of an empty collection stands in for Fabrary's export. Compared with it, the shipped mapping
 * leaves nothing to map; own entries win over shipped ones, a wrong own entry is found, and
 * values equal to the shipped ones are not kept.
 */
{
    const map = FCT.fabraryMap;
    const fab = FCT.exportFabrary;
    const rows = fab.baseRows();
    const fabraryText = fab.exportFabrary(FCT.model.create()).text;
    const none = map.compare(rows, fabraryText);
    const clean = !none.error && !none.sets.length && !none.variants.length &&
        !none.unclear.length && !none.notInFabrary.length;

    const anq = rows.find((row) => row.identity[4] === 'ANQ006' && row.identity[6] === 'Rainbow');
    const own = map.empty();
    map.setSet(own, 'ANQ', 'Test Set');
    map.setVariant(own, anq, { treatment: 'Alternate Art' });
    const mapped = map.apply(anq, own);
    const ownWins = mapped.own && mapped.identity[3] === 'Test Set' &&
        mapped.identity[7] === 'Alternate Art';
    const wrong = map.compare(rows, fabraryText, own);
    const found = wrong.sets.length === 1 && wrong.variants.length === 1 &&
        wrong.variants[0].fabrary.treatment === 'Alternate Art, Alternate Border, Extended Art';
    map.setSet(own, 'ANQ', 'Promos');
    map.setVariant(own, anq, { treatment: 'Alternate Art, Alternate Border, Extended Art' });
    const normal = map.normalize({ sets: { ANQ: 'X', BAD: 1 }, variants: { k: { set: 'Y',
        other: 'Z' }, empty: {} } });
    check('Fabrary mapping: own entries', clean && ownWins && found && map.isEmpty(own) &&
        JSON.stringify(normal) === '{"sets":{"ANQ":"X"},"variants":{"k":{"set":"Y"}}}',
        `nothing left to map ${clean}, own wins ${ownWins}, wrong entry found ${found}, ` +
            `reset ${map.isEmpty(own)}`);
}

// Cardmarket wants list (issue #7) from the ODS example: line format, sorting, pitch only for
// cards with several pitches, one line per card, filters and name exceptions.
{
    const fold = FCT.util.fold;
    const cm = FCT.exportCardmarket;
    const all = cm.exportCardmarket(ods.collection, { basis: 'total' });
    const lines = all.text.split('\n').filter(Boolean);
    const entries = cm.wants(ods.collection, { basis: 'total' });
    const badFormat = lines.filter((line) => !/^[1-9]\d* \S/.test(line) || /\s{2}|\s$/.test(line));
    const sorted = entries.every((e, i) => !i ||
        fold(entries[i - 1].row.Name).localeCompare(fold(e.row.Name)) <= 0);
    check('Cardmarket format and order', lines.length > 0 && lines.length === all.lines &&
        !badFormat.length && sorted, `${lines.length} lines, ${all.cards} cards, ` +
        `bad ${badFormat.slice(0, 3).join(' / ') || '-'}`);

    // Pitch: written exactly for names with several pitches.
    const pitches = new Map();
    FCT.reference.data().cards.forEach((card) => {
        if (!card[2]) return;
        if (!pitches.has(fold(card[1]))) pitches.set(fold(card[1]), new Set());
        pitches.get(fold(card[1])).add(card[2]);
    });
    const wrongPitch = entries.filter((e) => {
        const several = (pitches.get(fold(e.row.Name)) || new Set()).size > 1;
        return several ? e.pitch !== e.row.Pitch : e.pitch !== '';
    });
    check('Cardmarket pitch only when needed', !wrongPitch.length,
        wrongPitch.slice(0, 3).map((e) => e.row.Name).join(', '));

    // "Missing in total": one line per name, back side and pitch; quantity = largest playset
    // of these rows minus all copies owned (also across peculiarities such as the CC label).
    const cardOf = (r) => [fold(r.Name), fold(r['Backside Name']), r.Pitch].join('|');
    const keys = entries.map((e) => cardOf(e.row));
    const wrongNeed = entries.filter((e) => {
        const rows = ods.collection.rows.filter((r) => r.Id.trim() && cardOf(r) === cardOf(e.row));
        const playset = Math.max(...rows.map((r) => FCT.util.toInt(r.Playset) || 0));
        const have = rows.reduce((sum, r) => sum + r._have, 0);
        return e.quantity !== playset - have;
    });
    check('Cardmarket one line per card', new Set(keys).size === keys.length && !wrongNeed.length,
        `${keys.length - new Set(keys).size} duplicates, ${wrongNeed.length} wrong quantities`);

    // Filters: one set, one rarity; "per set" with the set name writes it at the line end.
    const someSet = entries[0].row.Set;
    const oneSet = cm.wants(ods.collection, { basis: 'total', sets: [someSet] });
    const rares = cm.wants(ods.collection, { basis: 'total', rarities: ['Rare'] });
    const perSet = cm.exportCardmarket(ods.collection, { basis: 'set', suffix: 'set',
        sets: [someSet] });
    const perSetLines = perSet.text.split('\n').filter(Boolean);
    check('Cardmarket set and rarity filter', oneSet.length > 0 &&
        oneSet.every((e) => e.set === someSet) && rares.length > 0 &&
        rares.every((e) => e.row.Rarity === 'Rare') &&
        perSetLines.every((line) => line.endsWith(' (' + someSet + ')')),
        `${someSet}: ${oneSet.length}, Rare: ${rares.length}, per set: ${perSetLines.length}`);

    // "Per set" without the set name (#35): one line per card with the sum of its lines per
    // set, no set name at the line end, no card twice, no card lost.
    // Expected: the lines with set name, the set name taken off, summed per remaining text.
    const perSetAll = cm.wants(ods.collection, { basis: 'set' });
    const named = cm.exportCardmarket(ods.collection, { basis: 'set', suffix: 'set' });
    const plain = cm.exportCardmarket(ods.collection, { basis: 'set', suffix: 'none' });
    const plainLines = plain.text.split('\n').filter(Boolean);
    const sums = new Map();
    named.text.split('\n').filter(Boolean).forEach((line, i) => {
        const card = line.slice(0, -(' (' + perSetAll[i].set + ')').length)
            .replace(/^\d+ /, '');
        sums.set(card, (sums.get(card) || 0) + perSetAll[i].quantity);
    });
    const setNames = new Set(perSetAll.map((e) => ' (' + e.set + ')'));
    const withSet = plainLines.filter((line) => [...setNames].some((s) => line.endsWith(s)));
    const wrongSum = plainLines.filter((line) => {
        const match = /^(\d+) (.*)$/.exec(line);
        return sums.get(match[2]) !== Number(match[1]);
    });
    const cardsPerSet = perSetAll.reduce((sum, e) => sum + e.quantity, 0);
    check('Cardmarket per set without set name', plainLines.length === sums.size &&
        sums.size < perSetAll.length && !wrongSum.length && !withSet.length &&
        plain.cards === cardsPerSet,
        `${perSetAll.length} lines per set -> ${plainLines.length} lines, ` +
        `${plain.cards} of ${cardsPerSet} cards, wrong sums ${wrongSum.length}, ` +
        `with set name ${withSet.length}`);

    // Name exceptions of the first tool.
    const collection = FCT.model.create();
    collection.rows.push(FCT.model.newRow({ Id: 'XXX001', Name: 'Twelve Petal Kāṣāya',
        Playset: '1' }));
    collection.rows.push(FCT.model.newRow({ Id: 'XXX002', Name: 'Lyath Goldmane, Vile Savant',
        'Backside Name': 'Lyath Goldmane', Playset: '1' }));
    collection.rows.push(FCT.model.newRow({ Id: 'XXX003', Name: 'A Card',
        'Backside Name': 'Its Back', Playset: '2', ST: '1' }));
    const names = cm.exportCardmarket(collection, { basis: 'total' }).text;
    check('Cardmarket name exceptions', names === '1 A Card // Its Back\n' +
        '1 Lyath Goldmane, Vile Savant\n1 Twelve Petal Kasaya\n', JSON.stringify(names));
}


// Type line split into the columns Metatype to Sub3 by the rules 2.14.1 (2.0.5.0): words
// are placed by their position; the dash of the printed type line marks the subtypes.
{
    const split = FCT.reference.splitTypes;
    const empty = Object.fromEntries(FCT.model.TYPE_COLUMNS.map((c) => [c, '']));
    const same = (a, b) => JSON.stringify(a) === JSON.stringify({ ...empty, ...b });
    const cases = [
        ['Light, Illusionist, Action, Attack', 'Light Illusionist Action - Attack',
            { Talent1: 'Light', Class1: 'Illusionist', Type1: 'Action', Sub1: 'Attack' }],
        ['Generic, Equipment, Chest', 'Generic Equipment - Chest',
            { Class1: 'Generic', Type1: 'Equipment', Sub1: 'Chest' }],
        ['Ice, Earth, Guardian, Weapon, Hammer, 2H', 'Ice Earth Guardian Weapon - Hammer (2H)',
            { Talent1: 'Ice', Talent2: 'Earth', Class1: 'Guardian', Type1: 'Weapon',
                Sub1: 'Hammer', Sub2: '(2H)' }],
        ['Guardian, Hero, Pit-Fighter', 'Guardian Hero - Pit-Fighter',
            { Class1: 'Guardian', Type1: 'Hero', Sub1: 'Pit-Fighter' }],
        ['Rosetta, Macro', 'Rosetta Macro', { Metatype: 'Rosetta', Type1: 'Macro' }],
        ['Puffin, Companion, Off-Hand, Ally', 'Puffin Companion - Off-Hand Ally',
            { Metatype: 'Puffin', Type1: 'Companion', Sub1: 'Off-Hand', Sub2: 'Ally' }],
        ['Event, Equipment, Head', 'Event Equipment - Head',
            { Metatype: 'Event', Type1: 'Equipment', Sub1: 'Head' }],
        ['Light, Angel, Ally', 'Light - Angel Ally',
            { Talent1: 'Light', Sub1: 'Angel', Sub2: 'Ally' }],
        ['Brute, Attack, Action', 'Brute Action - Attack',
            { Class1: 'Brute', Type1: 'Action', Sub1: 'Attack' }],
        ['Hero, Merchant', 'Hero - Merchant', { Type1: 'Hero', Sub1: 'Merchant' }],
        ['Wizard, Instant, Earth, Instant', 'Wizard Instant // Earth Instant',
            { Talent1: 'Earth', Class1: 'Wizard', Type1: 'Instant' }]
    ];
    const wrong = cases.filter(([types, text, want]) => !same(split(types, text), want));

    // Every word of every type line of the reference data is placed in exactly one column.
    const lost = FCT.DATA.cards.filter((card) => {
        const placed = Object.values(split(card[3], card[10])).filter(Boolean).join(' ');
        const words = ` ${placed.replace(/[()]/g, '')} `;
        return card[3].split(',').map((w) => w.trim()).filter(Boolean)
            .some((w) => !words.includes(` ${w} `));
    });
    const unknown = FCT.log.entries().filter((e) => /Unbekanntes Wort/.test(e.message));
    check('Type line split', !wrong.length && !lost.length && !unknown.length,
        `${cases.length - wrong.length} of ${cases.length} cases, ${lost.length} cards with ` +
        `unplaced words, unknown words: ${unknown.map((e) => e.data).join(', ') || 'none'}` +
        (wrong.length ? `; wrong: ${wrong.map((c) => c[0]).join(' / ')}` : ''));
}

// Files up to 2.0.4.0 (collection.csv and spreadsheet) with one column "Talent" are split into
// Talent1 and Talent2 in the order of the file; a deliberate change moves along (2.0.5.0).
{
    const header = ['Set', 'Id', 'Talent', 'Class1', 'Name', 'ST', 'Overrides'];
    const old = FCT.model.fromCsv(FCT.csv.stringify([header,
        ['Kyloria', 'WTR001', 'Ice Earth', 'Guardian', 'X', '1', 'Rarity;Talent'],
        ['Kyloria', 'WTR002', 'Light', '', 'Y', '1', '']]));
    const [a, b] = old.collection.rows;
    const split = a.Talent1 === 'Ice' && a.Talent2 === 'Earth' && b.Talent1 === 'Light' &&
        b.Talent2 === '' && !('Talent' in a) && !old.collection.extraColumns.length;
    const moved = a.Overrides === 'Rarity;Talent1;Talent2';
    const noted = old.report.groups.some((g) => /Talent1 und Talent2/.test(g.category));
    const quiet = !old.report.groups.some((g) => g.examples.some((e) =>
        FCT.model.NEW_IN_2050.includes(e)));
    const written = FCT.csv.parse(FCT.model.toCsv(old.collection))[0].join('|') ===
        FCT.model.COLUMNS.join('|');
    const fromOds = ods.collection.rows.some((r) => r.Talent2) &&
        !ods.collection.extraColumns.includes('Talent') &&
        ods.report.groups.some((g) => /Talent1 und Talent2/.test(g.category));
    check('Talent split of old files', split && moved && noted && quiet && written && fromOds,
        `split ${split}, override moved ${moved}, noted ${noted}, no missing column ` +
        `${quiet}, written in new format ${written}, spreadsheet ${fromOds}`);
}

// Overrides: kept in collection.csv; files of 2.0.0.0 without the column still load.
{
    const collection = FCT.model.create();
    const row = FCT.model.newRow({ Id: 'WTR001', Name: 'Rhinar, Reckless Rampage' });
    FCT.model.setOverride(row, 'Rarity', true);
    FCT.model.setOverride(row, 'Name', true);
    FCT.model.setOverride(row, 'Rarity', false);
    collection.rows.push(row);
    const back = FCT.model.fromCsv(FCT.model.toCsv(collection));
    check('Overrides round trip', back.collection.rows[0].Overrides === 'Name');

    const old = FCT.model.fromCsv('"Id","Name","ST"\r\n"WTR001","Rhinar","1"\r\n');
    const warned = old.report.groups.some((g) => g.examples.includes('Overrides'));
    check('2.0.0.0 file without Overrides', old.collection.rows[0].Overrides === '' && !warned);
}

// Purple pitch: code 4 of the reference data is "Purple"; rows saved as "4" are converted.
{
    const code = FCT.DATA.vocab.pitchCodes[4] === 'Purple';
    const loaded = FCT.model.fromCsv('"Id","Name","Pitch"\r\n"X001","A","4"\r\n' +
        '"X002","B","Red"\r\n');
    const rows = loaded.collection.rows;
    const converted = rows[0].Pitch === 'Purple' && rows[1].Pitch === 'Red';
    const noted = JSON.stringify(loaded.report).includes('Purple');
    check('Purple pitch', code && converted && noted,
        `code ${code}, converted ${converted}, noted ${noted}`);
}

// Expected reference values against the ODS rows: most rows must match. The deviations per
// column are printed for information.
{
    let known = 0;
    let cells = 0;
    const byColumn = {};
    ods.collection.rows.forEach((row) => {
        const expected = FCT.reference.expected(row);
        if (!expected) return;
        known++;
        FCT.model.REFERENCE_COLUMNS.forEach((c) => {
            cells++;
            if (FCT.model.deviates(row, c, expected)) byColumn[c] = (byColumn[c] || 0) + 1;
        });
    });
    const deviations = Object.values(byColumn).reduce((a, b) => a + b, 0);
    check('Reference values match ODS', known > 0 && deviations / cells < 0.01,
        `${known} rows, ${deviations} of ${cells} cells differ: ` +
        Object.entries(byColumn).map(([c, n]) => `${c} ${n}`).join(', '));
}

// Accordion groups: every row belongs to exactly one set and one talent/class group.
{
    const sets = new Set();
    const groups = new Set();
    let complete = true;
    ods.collection.rows.forEach((row) => {
        const names = FCT.model.groupNames(row);
        if (names.length !== 2 || !names[0] || !names[1]) complete = false;
        sets.add(names[0]);
        groups.add(names.join('|'));
    });
    check('Accordion groups', complete && sets.size > 1 && groups.size > sets.size,
        `${sets.size} sets, ${groups.size} talent/class groups`);
}

// Change log: entries survive the way into the log file and back.
{
    const log = FCT.changelog;
    const row = FCT.model.newRow({ Id: 'WTR001', Name: 'Rhinar, Reckless Rampage',
        Edition: 'Alpha' });
    log.add('Geändert', row, 'ST', '1', '2');
    log.add('Gelöscht', row, '', 'ST=2 "x"', '');
    const text = FCT.csv.stringify([log.HEADER].concat(log.toRecords(log.pending())));
    const records = FCT.csv.parse(text);
    log.markWritten();
    check('Change log round trip', records.length === 3 && records[1][4] === 'Alpha, EN' &&
        records[2][6] === 'ST=2 "x"' && log.pending().length === 0);
}

// Release dates: every set of the ODS import should have one (sets without are listed).
{
    const codes = new Set(ods.collection.rows.map((row) => FCT.model.setCode(row.Id)));
    const without = [...codes].filter((code) => code && !FCT.reference.setDate(code));
    const known = [...codes].filter((code) => FCT.reference.setDate(code));
    check('Set release dates', known.length > 0 && FCT.reference.setDate('WTR') === '2019-10-11',
        `${known.length} sets with date, without: ${without.join(' ')}`);
}

// Gap filling: no gap for a variant the collection has, "Micro Text Box" counts as
// "Extended Art", only sets of the collection, gaps stand in card number order.
{
    const collection = FCT.model.create();
    collection.rows.push(FCT.model.newRow({ Id: 'WTR001', Edition: 'Unlimited', Set: 'Mein WTR' }));
    collection.rows.push(FCT.model.newRow({ Id: 'WTR010', Edition: 'Unlimited', Set: 'Mein WTR' }));
    const mtb = ods.collection.rows.find((row) => row['Art Treatment'] === 'Micro Text Box');
    if (mtb) collection.rows.push(FCT.model.newRow(mtb));
    const all = FCT.model.withGaps(collection);
    const gaps = all.filter((row) => row._reference);
    const codes = new Set(collection.rows.map((row) => FCT.model.setCode(row.Id)));
    const foreign = gaps.filter((row) => !codes.has(FCT.model.setCode(row.Id)));
    const duplicate = gaps.filter((row) => row.Id === 'WTR001' && row.Edition === 'Unlimited');
    const mtbGap = mtb ? gaps.filter((row) => row.Id === mtb.Id &&
        row['Art Treatment'] === 'Extended Art' && !row.Edition) : [];
    const wtr = all.filter((row) => FCT.model.setCode(row.Id) === 'WTR').map((row) => row.Id);
    const sorted = wtr.every((id, i) => i === 0 || wtr[i - 1] <= id);
    const named = gaps.filter((row) => row.Id.startsWith('WTR')).every((row) =>
        row.Set === 'Mein WTR');
    check('Gap filling', gaps.length > 0 && !foreign.length && !duplicate.length &&
        !mtbGap.length && sorted && named,
        `${gaps.length} gaps, foreign ${foreign.length}, duplicate ${duplicate.length}, ` +
        `micro text box ${mtbGap.length}, sorted ${sorted}, set name kept ${named}`);
}

// Taking over reference data never changes the collection itself; the Fabrary export stays
// identical. A change of a protected column is rolled back.
{
    const collection = FCT.model.fromCsv(FCT.model.toCsv(ods.collection)).collection;
    const exportBefore = FCT.exportFabrary.exportFabrary(collection).text;
    const fingerprint = FCT.model.fingerprint(collection);
    const items = collection.rows.map((row) => ({ row, diffs: FCT.model.differences(row) }))
        .filter((item) => item.diffs.length);
    const count = FCT.model.takeOver(collection, items, (row, column, value) => {
        row[column] = value;
        return true;
    });
    const unchanged = FCT.model.fingerprint(collection) === fingerprint &&
        FCT.exportFabrary.exportFabrary(collection).text === exportBefore;

    // A faulty change that also touches a quantity is detected: an error is thrown and the
    // reference values are rolled back.
    const row = collection.rows.find((r) => FCT.model.differences(r).length === 0 &&
        FCT.reference.expected(r));
    const quantity = row.ST;
    row.Rarity = 'Test';
    let rolledBack = false;
    try {
        FCT.model.takeOver(collection, [{ row, diffs: FCT.model.differences(row) }],
            (r, column, value) => { r[column] = value; r.ST = '99'; return true; });
    } catch (error) {
        rolledBack = row.Rarity === 'Test';
    }
    row.ST = quantity;
    check('Take over keeps the collection', count > 0 && unchanged && rolledBack,
        `${count} values taken over, collection and export unchanged: ${unchanged}, ` +
        `faulty change detected and rolled back: ${rolledBack}`);
}

// Value lists of the edit mode contain every value found in the ODS import.
{
    const columns = ['Set', 'Edition', 'Rarity', 'Pitch', 'Art Treatment', 'Metatype',
        'Talent1', 'Talent2', 'Class1', 'Type1', 'Sub1'];
    const missing = [];
    columns.forEach((column) => {
        const list = FCT.model.choices(column, ods.collection.rows);
        ods.collection.rows.forEach((row) => {
            if (row[column] && !list.includes(row[column])) {
                missing.push(`${column}:${row[column]}`);
            }
        });
    });
    check('Value lists complete', missing.length === 0, [...new Set(missing)].join(', '));
}

// Wildcards in filters and search (2.0.3.0): * any text, ? one character, whole value; special
// characters of regular expressions are plain text.
{
    const match = (pattern, value) => FCT.util.wildcard(pattern)(FCT.util.fold(value));
    const ok = FCT.util.wildcard('Gravy') === null &&
        match('*Gravy*', 'Armory Deck - Gravy Bones') &&
        !match('Gravy*', 'Armory Deck - Gravy Bones') &&
        match('armory*', 'Armory Deck - Gravy Bones') &&
        match('W?R*', 'WTR001') && !match('W?R', 'WTR001') &&
        match('*(2H)*', 'Hammer (2H)') && !match('a.b*', 'axb') && match('a.b*', 'a.bc') &&
        match('*[x]*', 'a[x]b');
    check('Wildcard filters', ok);
}

// Taking whole sets (2.0.3.0): every printing variant once, empty quantities, real rows; sets
// of the collection are not offered.
{
    const collection = FCT.model.fromCsv(FCT.model.toCsv(ods.collection)).collection;
    const present = new Set(collection.rows.map((row) => FCT.model.setCode(row.Id)));
    const offered = FCT.model.missingSets(collection);
    const set = offered.find((s) => s.printings > 10);
    const rows = FCT.model.setRows(collection, [set.code]);
    const keys = new Set(rows.map((row) => FCT.model.variantKey(row.Id, row.Edition,
        row['Art Treatment'])));
    const ok = !offered.some((s) => present.has(s.code)) && rows.length === set.printings &&
        keys.size === rows.length &&
        rows.every((row) => FCT.model.setCode(row.Id) === set.code && !row._reference &&
            FCT.model.QUANTITIES.every((q) => row[q] === '') && row.Playset !== '');
    check('Take whole sets', ok, `${offered.length} sets offered, ${set.code}: ` +
        `${rows.length} rows`);
}

/*
 * Sets collected without rows (issue #18): all their printings show up as gaps at the end,
 * the CSV stays unchanged, the set is no longer offered. "Empty" rows are only exact
 * printing variants without quantity, note, local change or other own values.
 */
{
    const m = FCT.model;
    const collection = m.fromCsv(m.toCsv(ods.collection)).collection;
    const set = m.missingSets(collection).find((s) => s.printings > 10);
    const csvBefore = m.toCsv(collection);
    collection.collectedSets.push(set.code);
    const shown = m.withGaps(collection);
    const gaps = shown.filter((row) => row._reference && m.setCode(row.Id) === set.code);
    const atEnd = shown.slice(-gaps.length).every((row) => m.setCode(row.Id) === set.code);
    check('Sets collected without rows', gaps.length === set.printings && atEnd &&
        m.toCsv(collection) === csvBefore &&
        !m.missingSets(collection).some((s) => s.code === set.code) &&
        m.collectedCodes(collection).has(set.code),
        `${set.code}: ${gaps.length} gaps`);

    const empty = m.setRows(m.create(), [set.code])[0];
    const withQuantity = Object.assign({}, empty, { ST: '1' });
    const withZero = Object.assign({}, empty, { ST: '0' });
    const withNote = Object.assign({}, empty, { Note: 'x' });
    const withOverride = Object.assign({}, empty, { Overrides: 'Playset' });
    const language = Object.assign({}, empty, { Language: 'DE' });
    const unknown = Object.assign({}, empty, { Id: 'ZZZ999' });
    check('Empty rows', m.isEmptyRow(empty, collection) && m.isEmptyRow(withZero, collection) &&
        !m.isEmptyRow(withQuantity, collection) && !m.isEmptyRow(withNote, collection) &&
        !m.isEmptyRow(withOverride, collection) && !m.isEmptyRow(language, collection) &&
        !m.isEmptyRow(unknown, collection));
}

/*
 * Showing and hiding sets (issue #67) is a matter of the view only. A hidden set with rows
 * leaves the table with its rows and gaps; the CSV, the Fabrary export and the totals of the
 * other sets stay the same, and showing it again brings everything back. A set without rows
 * is shown as gaps and hidden again without a trace.
 */
{
    const m = FCT.model;
    const collection = m.fromCsv(m.toCsv(ods.collection)).collection;
    const ids = (rows) => rows.map((row) => row.Id + (row._reference ? '○' : '')).join('\n');
    const cardKey = (row) => [row.Name, row.Pitch, row.Peculiarity].join('|');
    const have = (row) => m.QUANTITIES.reduce((sum, q) => sum + (parseInt(row[q], 10) || 0), 0);

    // A set with a row whose card is also owned in another set.
    const owned = collection.rows.filter((row) => have(row) > 0);
    const shared = owned.find((row) => owned.some((other) => cardKey(other) === cardKey(row) &&
        m.setCode(other.Id) !== m.setCode(row.Id)));
    const code = m.setCode(shared.Id);
    const other = owned.find((row) => cardKey(row) === cardKey(shared) &&
        m.setCode(row.Id) !== code);
    const ownRows = collection.rows.filter((row) => m.setCode(row.Id) === code).length;

    const csvBefore = m.toCsv(collection);
    const fabraryBefore = FCT.exportFabrary.exportFabrary(collection).text;
    const shownBefore = m.withGaps(collection);
    m.calculate(shownBefore);
    const totalBefore = other._calc.haveTotal;

    const changed = m.setShown(collection, code, false);
    const shown = m.withGaps(collection);
    const hidden = m.hiddenRows(collection);
    m.calculate(shown.concat(hidden));
    const entry = m.setList(collection).find((set) => set.code === code);
    check('Hide a set with rows', changed && ownRows > 0 && hidden.length === ownRows &&
        !shown.some((row) => m.setCode(row.Id) === code) && shown.includes(other) &&
        m.toCsv(collection) === csvBefore && other._calc.haveTotal === totalBefore &&
        FCT.exportFabrary.exportFabrary(collection).text === fabraryBefore &&
        entry.rows === ownRows && !entry.shown &&
        !m.missingSets(collection).some((set) => set.code === code),
        `${code}: ${ownRows} rows hidden, Have (total) ${totalBefore}`);

    m.setShown(collection, code, true);
    check('Show a hidden set again', !collection.hiddenSets.length &&
        ids(m.withGaps(collection)) === ids(shownBefore) && m.toCsv(collection) === csvBefore);

    // A set without rows: shown as gaps, hidden without a trace; no change, no report.
    const empty = m.missingSets(collection).find((set) => set.printings > 10);
    const collectedBefore = collection.collectedSets.slice();
    const on = m.setShown(collection, empty.code, true);
    const gaps = m.withGaps(collection).filter((row) => m.setCode(row.Id) === empty.code);
    const listed = m.setList(collection).find((set) => set.code === empty.code);
    const off = m.setShown(collection, empty.code, false);
    check('Show and hide a set without rows', on && off && gaps.length === empty.printings &&
        gaps.every((row) => row._reference) && listed.shown && listed.rows === 0 &&
        !collection.hiddenSets.length && !m.setShown(collection, empty.code, false) &&
        collection.collectedSets.join() === collectedBefore.join() &&
        ids(m.withGaps(collection)) === ids(shownBefore) && m.toCsv(collection) === csvBefore,
        `${empty.code}: ${gaps.length} gaps`);
}

// Playset from the reference data (2.0.3.0): legendary cards 1, Evo equipment 3. A differing
// value of a file is kept as override; an empty one is filled in; nothing else changes.
{
    const legendary = FCT.DATA.cards.find((c) => c[4] === 'L');
    const playset = FCT.reference.playset;
    const rules = playset({ types: legendary[3], legendary: true }) === 1 &&
        playset('Mechanologist, Action, Equipment, Evo, Head') === 3 &&
        playset('Generic, Equipment, Chest') === 1 && playset('Warrior, Weapon, Sword, 1H') === 2 &&
        playset('Mystic, Resource, Chi') === 1 && playset('Generic, Action, Attack') === 3;

    const collection = FCT.model.create();
    const differs = FCT.model.newRow({ Id: 'WTR001', Name: 'Rhinar, Reckless Rampage',
        Playset: '3', ST: '1' });
    const empty = FCT.model.newRow({ Id: 'WTR001', Name: 'Rhinar, Reckless Rampage',
        Edition: 'Unlimited', Playset: '', ST: '2' });
    // All other reference values as expected, so that only the playset could differ.
    [differs, empty].forEach((row) => {
        const expected = FCT.reference.expected(row);
        Object.keys(expected).filter((key) => key !== 'Playset')
            .forEach((key) => { row[key] = expected[key]; });
    });
    collection.rows.push(differs, empty);
    const loaded = FCT.model.fromCsv(FCT.model.toCsv(collection)).collection;
    const [a, b] = loaded.rows;
    const transition = a.Playset === '3' && a.Overrides === 'Playset' && b.Playset === '1' &&
        b.Overrides === '' && a.ST === '1' && b.ST === '2' &&
        FCT.model.differences(a).length === 0;
    check('Playset from reference data', rules && transition,
        `rules ${rules}, kept as override / filled in ${transition}`);
}

// First In from the reference data (issue #51): the set with the earliest release date; on the
// same date the larger set; sets without a date last, and if no set has a date the own set.
// A differing value of a file is kept as override, an empty one is filled in, and a row that
// only carries the first set still counts as empty.
{
    const m = FCT.model;
    const first = (id) => FCT.reference.expected(m.newRow({ Id: id }))['First In'];
    const data = FCT.reference.data();
    const dateOf = (code) => FCT.reference.setDate(code);
    // Every printing: the first set is never younger than any dated set of the card.
    const earliest = data.printings.every((p) => {
        const codes = FCT.reference.cardSets(p[6]);
        const dated = codes.filter(dateOf);
        const head = codes[0];
        return !dated.length || dated.every((code) => dateOf(head) && dateOf(head) <= dateOf(code));
    });
    // Ghostly Visit: Monarch and the Chane deck share the date, the larger set wins; the
    // undated promo printing shows the same first set (a reprint).
    const rules = earliest && first('MON203') === 'MON' && first('CHN021') === 'MON' &&
        first('FAB038') === 'MON' && first('WTR001') === 'WTR';
    const undatedCard = data.printings.find((p) => !FCT.reference.cardSets(p[6]).some(dateOf));
    const undated = !undatedCard || first(undatedCard[0]) === undatedCard[1];

    const collection = m.create();
    const differs = m.newRow({ Id: 'CHN021', 'First In': 'CHN', ST: '1' });
    const empty = m.newRow({ Id: 'MON203', 'First In': '', ST: '2' });
    [differs, empty].forEach((row) => {
        const expected = FCT.reference.expected(row);
        Object.keys(expected).filter((key) => key !== 'First In')
            .forEach((key) => { row[key] = expected[key]; });
    });
    collection.rows.push(differs, empty);
    const loaded = m.fromCsv(m.toCsv(collection));
    const [a, b] = loaded.collection.rows;
    const transition = a['First In'] === 'CHN' && a.Overrides === 'First In' &&
        b['First In'] === 'MON' && b.Overrides === '' && m.differences(a).length === 0 &&
        m.columnKind('First In') === 'reference';

    const gaps = m.setRows(m.create(), ['CHN']);
    const filled = gaps.length > 0 && gaps.every((row) => row['First In'] !== '') &&
        gaps.find((row) => row.Id === 'CHN021')['First In'] === 'MON' &&
        m.isEmptyRow(gaps[0], collection);
    check('First In from reference data', rules && undated && transition && filled,
        `rules ${rules}, undated ${undated}, kept / filled in ${transition}, gaps ${filled}`);
}

// Exclusive cards (issue #54): a card whose printings all lie in one set; a reprint in
// another set ends it, the same card in another pitch is a card of its own.
{
    const m = FCT.model;
    const data = FCT.reference.data();
    const exclusive = (id) => FCT.reference.isExclusive(m.newRow({ Id: id }));
    const setsOf = new Map();
    data.printings.forEach((p) => {
        if (!setsOf.has(p[6])) setsOf.set(p[6], new Set());
        setsOf.get(p[6]).add(p[1]);
    });
    // Every printing variant, counted independently; the front face of a row decides.
    const all = data.printings.every((p) => {
        const row = m.newRow({ Id: p[0], Edition: p[2], 'Art Treatment': p[3] });
        const front = FCT.reference.printingFor(row);
        return FCT.reference.isExclusive(row) === (setsOf.get(front.cardId).size === 1);
    });
    // A card with exactly one printing; Ghostly Visit is in MON, CHN and FAB.
    const single = data.printings.find((p) => setsOf.get(p[6]).size === 1 &&
        FCT.reference.printings(p[0]).length === 1);
    const rules = exclusive(single[0]) && !exclusive('MON203') && !exclusive('CHN021') &&
        !exclusive('ZZZ999');
    const gaps = m.setRows(m.create(), [single[1]]);
    const shown = gaps.some((row) => row.Id === single[0] && FCT.reference.isExclusive(row));
    const saved = m.COLUMNS.every((c) => !/exclusiv/i.test(c));
    check('Exclusive cards', all && rules && shown && saved,
        `all printings ${all}, rules ${rules}, gap row ${shown}, not saved ${saved}`);
}

// Which cells can be edited: the user's input (quantities, note) always; everything else only
// in edit mode, also a value that differs from the reference data (issue #79).
{
    const row = FCT.model.newRow({ Id: 'WTR001', Name: 'Rhinar, Reckless Rampage',
        Rarity: 'Majestic' });
    const expected = FCT.reference.expected(row);
    Object.keys(expected).forEach((key) => { row[key] = expected[key]; });
    const same = !FCT.model.isEditable(row, 'Rarity', false);
    row.Rarity = 'Common';
    const differs = !FCT.model.isEditable(row, 'Rarity', false) &&
        FCT.model.isEditable(row, 'Rarity', true);
    FCT.model.setOverride(row, 'Rarity', true);
    const changed = !FCT.model.isEditable(row, 'Rarity', false);
    const ok = same && differs && changed && FCT.model.isEditable(row, 'ST', false) &&
        FCT.model.isEditable(row, 'Note', false) && !FCT.model.isEditable(row, 'Id', false) &&
        !FCT.model.isEditable(row, 'Playset', false) && FCT.model.isEditable(row, 'Id', true) &&
        !FCT.model.isEditable(row, 'Overrides', true);
    check('Editable cells', ok);
}

// Limits (2.0.3.0): the change log keeps the latest 1,000 entries (memory and file); the
// diagnosis log file is rotated at its size limit.
{
    const log = FCT.changelog;
    log.clear();
    const row = FCT.model.newRow({ Id: 'WTR001', Name: 'Rhinar' });
    for (let i = 0; i < 1100; i++) log.add('Geändert', row, 'ST', String(i), String(i + 1));
    const entries = log.entries();
    const file = log.fileRecords(Array.from({ length: 995 }, (_, i) => [String(i)]),
        Array.from({ length: 10 }, (_, i) => ['new' + i]));
    const back = log.fromRecords(log.toRecords(entries.slice(-2)));
    log.clear();
    const changeLog = entries.length === 1000 && entries[999].new === '1100' &&
        file.length === 1000 && file[999][0] === 'new9' && file[0][0] === '5' &&
        back.length === 2 && back[1].new === '1100';
    const limit = FCT.log.FILE_LIMIT;
    const rotation = !FCT.log.needsRotation(0, limit * 2) &&
        !FCT.log.needsRotation(limit - 100, 50) && FCT.log.needsRotation(limit - 100, 200);
    check('Log limits', changeLog && rotation, `change log ${changeLog}, rotation ${rotation}`);
}

// Column order (2.0.4.0): table and collection.csv share one order (Pitch right before
// Playset, Backside Name before Translated Name); files in the old order are read by name.
// Edition, Language and First In stand behind the quantities and before the note (issue #62),
// Peculiarity between First In and the note (issue #77).
{
    const cols = FCT.model.COLUMNS;
    const typeLine = FCT.model.TYPE_COLUMNS;
    const details = cols.slice(0, 3).join(',') === 'Set,Id,Rarity' &&
        cols.slice(cols.indexOf('GF')).join(',') ===
            'GF,Edition,Language,First In,Peculiarity,Note,Overrides' &&
        cols.indexOf('Translated Backside Name') === cols.indexOf('Art Treatment') - 1;
    const order = details && cols.indexOf('Pitch') === cols.indexOf('Playset') - 1 &&
        cols.indexOf('Backside Name') === cols.indexOf('Translated Name') - 1 &&
        cols.indexOf('Art Treatment') < cols.indexOf('Pitch') &&
        cols.slice(cols.indexOf('Metatype'), cols.indexOf('Sub3') + 1).join('|') ===
            typeLine.join('|') && cols.indexOf('Rarity') === cols.indexOf('Metatype') - 1;
    const oldHeader = ['Set', 'Edition', 'Id', 'First In', 'Rarity', 'Talent', 'Class1',
        'Class2', 'Type1', 'Type2', 'Sub1', 'Sub2', 'Sub3', 'Name', 'Translated Name',
        'Backside Name', 'Translated Backside Name', 'Pitch', 'Peculiarity', 'Art Treatment',
        'Playset', 'ST', 'RF', 'CF', 'GF', 'Note', 'Overrides'];
    const values = oldHeader.map((c) => (c === 'Id' ? 'WTR001' : c === 'Playset' ? '1'
        : c === 'ST' ? '2' : 'v-' + c));
    const loaded = FCT.model.fromCsv(FCT.csv.stringify([oldHeader, values]));
    const row = loaded.collection.rows[0];
    const readByName = row.Pitch === 'v-Pitch' && row['Translated Name'] === 'v-Translated Name' &&
        row.ST === '2' && row.Note === 'v-Note';
    const written = FCT.csv.parse(FCT.model.toCsv(loaded.collection))[0].join('|') ===
        cols.join('|');
    const noted = loaded.report.groups.some((g) => /Reihenfolge/.test(g.category));
    const appSource = fs.readFileSync(path.join(appRoot, 'app/app.js'), 'utf8');
    const noHaveThis = !appSource.includes('_haveThis');
    check('Column order', order && readByName && written && noted && noHaveThis,
        `order ${order}, old file read by name ${readByName}, written in new order ${written}, ` +
        `noted ${noted}, "Have (this)" removed ${noHaveThis}`);
}

// Reference data shown only (2.0.5.0): cost, power, defense, keywords, text, printed type
// line, formats a card is not legal in, artists of a printing.
{
    const row = (id) => FCT.model.newRow({ Id: id });
    const p = FCT.reference.printingFor(row('WTR001'));
    const horns = FCT.DATA.cards.find((c) => c[1] === 'Horns of the Despised');
    const fields = p && p.card.typeText === 'Brute Hero' && p.artists &&
        horns[7] === '1' && horns[8].includes('The Crowd Boos') &&
        /crowd boos/.test(horns[9]) && typeof p.card.notLegal === 'string';
    const numbers = FCT.DATA.cards.filter((c) => c[5] && !/^(\d+|X+\d*|\*)$/.test(c[5]));
    const widths = FCT.DATA.cards.every((c) => c.length === 12) &&
        FCT.DATA.printings.every((x) => x.length === 9);
    const unknown = FCT.reference.printingFor(row('XXX999')) === null;
    const notSaved = FCT.model.COLUMNS.every((c) => !/Cost|Power|Defense|Artist/.test(c));
    check('Reference data shown only', fields && !numbers.length && widths && unknown &&
        notSaved, `fields ${!!fields}, odd costs ${numbers.map((c) => c[5]).join(' ')}, ` +
        `record widths ${widths}, unknown id ${unknown}, not in collection.csv ${notSaved}`);
}

// Accordion sections (2.0.5.0): cut by card number, so that no section has a gap; a group
// coming back later is a section of its own; Fabled only = "Fabled"; decks and promos flat.
{
    const rows = FCT.model.referenceRows(FCT.model.create());
    const sec = FCT.model.sections(rows);
    const setOf = (code) => [...sec.rowsOf.keys()].find((name) =>
        sec.rowsOf.get(name).some((row) => FCT.model.setCode(row.Id) === code));
    const labels = (name) => [...new Set(sec.rowsOf.get(name).map((r) => sec.of.get(r)))]
        .map((s) => s.label);

    // Walking a set in card number order, a section once left never comes back.
    let gaps = 0;
    sec.rowsOf.forEach((list) => {
        const left = new Set();
        let current = null;
        list.slice().sort((a, b) => (a.Id < b.Id ? -1 : a.Id > b.Id ? 1 : 0)).forEach((row) => {
            const section = sec.of.get(row);
            if (section === current) return;
            if (left.has(section)) gaps++;
            if (current) left.add(current);
            current = section;
        });
    });
    const omn = setOf('OMN');
    const omnLabels = labels(omn);
    const twice = omnLabels.some((l, i) => omnLabels.indexOf(l) !== i);
    const fabled = sec.of.get(sec.rowsOf.get(omn).find((r) => r.Id === 'OMN000')).label ===
        'Fabled' && labels(setOf('WTR'))[0] === 'Fabled';
    // Flat sets (2.0.6.2): one section "Gemischt" with all rows.
    const mixed = [...sec.flat].every((set) => {
        const names = labels(set);
        return names.length === 1 && names[0] === 'Gemischt';
    });
    const flat = sec.flat.has(setOf('AAZ')) && sec.flat.has(setOf('FAB')) && mixed &&
        !['WTR', 'MON', 'OMN', 'ROS'].some((code) => sec.flat.has(setOf(code)));
    check('Accordion sections', !gaps && twice && fabled && flat,
        `${sec.rowsOf.size} sets, ${sec.flat.size} flat, gaps ${gaps}, a group twice in OMN ` +
        `${twice}, Fabled ${fabled}, decks/promos flat and main sets not ${flat}`);
}

// Card pictures (2.0.4.0): every known row of the old spreadsheet has a picture; URLs in the
// three sizes; full URLs of other hosts are kept.
{
    const t = FCT.referenceTransform;
    const known = ods.collection.rows.filter((row) => FCT.reference.printings(row.Id).length);
    const without = known.filter((row) => !FCT.reference.image(row, 'normal'));
    const sample = known.find((row) => row.Id === 'MON062' && row.Edition === 'Unlimited');
    const urls = t.imageUrl('U-MON062', 'normal').endsWith('/media/cards/normal/U-MON062.webp') &&
        t.imageUrl('X', 'large').includes('/large/X.webp') &&
        t.imageUrl('https://example.org/a.png', 'large') === 'https://example.org/a.png' &&
        t.imageUrl('', 'large') === '';
    const variant = !sample || FCT.reference.image(sample, 'large').includes('MON062');
    check('Card pictures', without.length <= 10 && urls && variant,
        `${known.length - without.length} of ${known.length} rows with picture, ` +
        `urls ${urls}, variant ${variant}`);
}

// Reprints in the large picture (#26): all printings of the card of a row, one per card
// number, edition and art treatment, the newest set first, the row's own printing among them.
{
    const r = FCT.reference;
    const rhinar = r.reprints({ Id: '1HP001', Edition: '', 'Art Treatment': '', Name: '' });
    const sets = new Set(rhinar.map((p) => p.setCode));
    const keys = rhinar.map((p) => [p.id, p.edition, p.art].join('|'));
    const dates = rhinar.map((p) => r.setDate(p.setCode));
    const newestFirst = dates.every((d, i) => !i || dates[i - 1] >= d);
    const same = rhinar.every((p) => p.cardId === rhinar[0].cardId);
    const unknown = r.reprints({ Id: 'XXX999', Edition: '', 'Art Treatment': '', Name: '' });
    check('Card reprints', sets.has('1HP') && sets.has('CRU') && sets.size > 2 &&
        keys.includes('1HP001||') && new Set(keys).size === keys.length && newestFirst &&
        same && !unknown.length,
        `1HP001: ${rhinar.length} printings in ${sets.size} sets, newest first ${newestFirst}`);
}

// Branch of the reference data (2.0.4.0): the source URL follows the chosen branch. The default
// is the branch of the shipped data; who chose an earlier default moves on with it (2.11.0).
{
    const t = FCT.referenceTransform;
    const branch = FCT.DATA.info.branch;
    const ok = t.defaultBranch() === branch &&
        t.sourceBase().endsWith(`/flesh-and-blood-cards/${branch}/csvs/english/`) &&
        t.sourceBase('usurp-the-shadow-throne')
            .endsWith('/flesh-and-blood-cards/usurp-the-shadow-throne/csvs/english/');
    check('Reference branch URL', ok);
    const u = FCT.referenceUpdate;
    check('Reference branch: choice and default', u.branchFor('', '') === branch &&
        u.branchFor('develop', '') === branch && u.branchFor('old-set', 'old-set') === branch &&
        u.branchFor('develop', 'old-set') === 'develop' &&
        u.branchFor('new-set', '') === 'new-set');

    // A default branch that was merged and deleted gives way to develop; other errors and
    // branches chosen by the user do not.
    const loaded = [];
    const answer = (status, merged) => async (url) => {
        const name = /cards\/([^/]+)\/csvs/.exec(url);
        if (!name) return { ok: false };
        loaded.push(name[1]);
        if (name[1] !== merged) return { ok: false, status, text: async () => '' };
        throw new Error('reached');
    };
    const outcome = async (status, name) => {
        loaded.length = 0;
        fetchAnswer = answer(status, 'develop');
        const message = await u.run(name).then(() => '', (e) => e.message);
        return `${[...new Set(loaded)].join('>')} ${/reached/.test(message)}`;
    };
    const gone = [await outcome(404), await outcome(500), await outcome(404, 'old-set')];
    check('Reference branch: merged default gives way to develop', branch === 'develop' ||
        gone.join() === `${branch}>develop true,${branch} false,old-set false`, gone.join());
}

// New row below another (issue #82): the next card number keeps its digits; only the ticked
// columns come from the row above; a known card number gets the reference values of its
// variant, which win over the copied ones; quantities are never copied.
{
    const m = FCT.model;
    const ids = m.nextId('MON062') === 'MON063' && m.nextId('WTR009') === 'WTR010' &&
        m.nextId('DYN999') === 'DYN1000' && m.nextId('ABC') === '' && m.nextId('') === '';
    const byId = new Map();
    FCT.reference.allPrintings().forEach((p) => {
        if (!byId.has(p[0])) byId.set(p[0], new Set());
        byId.get(p[0]).add(p[2] + '|' + p[3]);
    });
    const arts = (id) => new Set([...byId.get(id)].map((v) => v.split('|')[1]));
    const multi = [...byId.keys()].find((id) => arts(id).size > 1);
    const single = [...byId.keys()].find((id) => byId.get(id).size === 1 &&
        FCT.reference.printings(id).length === 1);
    const above = m.newRow({ Id: 'XXX001', Set: 'Set above', Class1: 'Wizard', Name: 'Above',
        Language: 'DE', Note: 'my note', ST: '3', Rarity: 'Rare', Overrides: 'Rarity' });

    // Unknown card number: nothing without a tick, exactly the ticked columns with ticks.
    const bare = m.newRowValues(above, { id: ' XXX999 ', copy: [] });
    const bareOk = Object.keys(bare).join() === 'Id' && bare.Id === 'XXX999' &&
        m.variants('XXX999').length === 0 && m.newRow(bare).Language === 'EN';
    const ticked = m.newRowValues(above, { id: 'XXX999',
        copy: ['Set', 'Class1', 'Language', 'Note', 'ST', 'Id', 'Overrides'] });
    const tickedOk = ticked.Set === 'Set above' && ticked.Class1 === 'Wizard' &&
        ticked.Language === 'DE' && ticked.Note === 'my note' && ticked.Id === 'XXX999' &&
        !('ST' in ticked) && !('Overrides' in ticked) && !('Name' in ticked);

    // Known card number with one variant: the reference values, also against the ticks.
    const sVariant = m.variants(single);
    const sv = m.newRow(m.newRowValues(above, { id: single,
        copy: ['Set', 'Name', 'Rarity', 'Note'] }));
    const singleOk = sVariant.length === 1 && m.differences(sv).length === 0 &&
        sv.Set !== 'Set above' && sv.Name !== 'Above' && sv.Note === 'my note' &&
        sv.Edition === sVariant[0].edition && sv['Art Treatment'] === sVariant[0].art &&
        sv.ST === '' && sv.Overrides === '';

    // Several variants: the chosen one decides edition and art treatment.
    const mVariants = m.variants(multi);
    const pick = mVariants[mVariants.length - 1];
    const mv = m.newRow(m.newRowValues(above, { id: multi, copy: [], variant: pick }));
    const multiOk = mVariants.length > 1 && mv.Edition === pick.edition &&
        mv['Art Treatment'] === pick.art && m.differences(mv).length === 0 &&
        FCT.reference.foilings(mv) !== null;

    // Within the same set the set name of the row above stays (as for gap rows).
    const sameSet = m.newRowValues(m.newRow({ Id: m.setCode(single) + '999', Set: 'My name' }),
        { id: single, copy: [] });
    const setOk = sameSet.Set === 'My name' && sameSet.Name === sv.Name;
    check('New row values', ids && bareOk && tickedOk && singleOk && multiOk && setOk,
        `next id ${ids}, unknown ${bareOk}/${tickedOk}, set name ${setOk}, ` +
        `${single}: ${singleOk}, ` +
        `${multi} (${mVariants.length} variants): ${multiOk}`);
}

// Deleting a row (2.0.6.0): a variant of the reference data comes back as ○ at the same place
// (at its card number, in card number order as the accordion shows it; next to other rows of
// the same number it may change places), unless another row covers it. Checked on a sample of
// the rows of the old spreadsheet.
{
    const m = FCT.model;
    const key = (row) => m.variantKey(row.Id, row.Edition, row['Art Treatment']);
    const known = new Set(FCT.reference.allPrintings().map((p) => m.variantKey(p[0], p[2],
        p[3])));
    const rows = ods.collection.rows;
    const counts = new Map();
    rows.forEach((row) => counts.set(key(row), (counts.get(key(row)) || 0) + 1));
    const candidates = rows.filter((row) => row.Id && known.has(key(row)) &&
        counts.get(key(row)) === 1);
    const step = Math.max(1, Math.floor(candidates.length / 40));
    const lost = [];
    const moved = [];
    const collection = { rows: rows.slice(), extraColumns: ods.collection.extraColumns };
    const shown = (list) => list.map((r) => r.Id).sort().join('\n');
    const before = shown(m.withGaps(collection));
    for (let i = 0; i < candidates.length; i += step) {
        const row = candidates[i];
        const at = collection.rows.indexOf(row);
        collection.rows.splice(at, 1);
        const after = m.withGaps(collection);
        const gapAt = after.findIndex((r) => r._reference && key(r) === key(row));
        if (gapAt < 0) lost.push(row.Id);
        else if (shown(after) !== before) moved.push(row.Id);
        collection.rows.splice(at, 0, row);
    }
    check('Delete becomes a gap', !lost.length && !moved.length,
        `${Math.ceil(candidates.length / step)} rows, lost ${lost.join(' ') || '-'}, ` +
        `moved ${moved.join(' ') || '-'}`);
}

// Edition and language are two columns (issue #53). A file without the column "Language" is
// converted: a language in "Edition" moves over, every other row is English; quantities and
// the covered variants stay the same. Rows from the reference data are English, a row in
// another language never counts as empty, and the language is part of a row's identity.
{
    const m = FCT.model;
    const cols = m.COLUMNS;
    const order = cols.indexOf('Language') === cols.indexOf('Edition') + 1;
    const vocab = FCT.DATA.vocab;
    const lists = vocab.editions.join(',') === 'Alpha,First,Unlimited' &&
        vocab.languages[0] === 'EN' && vocab.languages.indexOf('DE') > 0;

    const oldHeader = cols.filter((c) => c !== 'Language');
    const record = (id, edition, st) => oldHeader.map((c) => (c === 'Id' ? id
        : c === 'Edition' ? edition : c === 'ST' ? st : ''));
    const oldText = FCT.csv.stringify([oldHeader, record('WTR001', 'Unlimited', '1'),
        record('MON203', 'EN', '2'), record('MON203', 'DE', '3'), record('MON204', '', '4')]);
    const loaded = m.fromCsv(oldText);
    const got = loaded.collection.rows.map((r) => [r.Edition, r.Language, r.ST].join('/'));
    const moved = got.join(' ') === 'Unlimited/EN/1 /EN/2 /DE/3 /EN/4';
    const reported = JSON.stringify(loaded.report.groups).includes('2 von 4');
    const noWarning = !JSON.stringify(loaded.report.groups).includes('Spalte fehlt');

    // Saved in the new format and read again: nothing changes, nothing is reported.
    const newText = m.toCsv(loaded.collection);
    const again = m.fromCsv(newText);
    const stable = FCT.csv.parse(newText)[0].join(',') === cols.join(',') &&
        m.toCsv(again.collection) === newText &&
        !JSON.stringify(again.report.groups).includes('Language');

    const [, en, de] = loaded.collection.rows;
    const identity = m.identityKey(en) !== m.identityKey(de) &&
        m.variantKey(en.Id, en.Edition, en['Art Treatment']) ===
            m.variantKey(de.Id, de.Edition, de['Art Treatment']);
    const gap = m.setRows(m.create(), ['MON'])[0];
    const german = Object.assign({}, gap, { Language: 'DE' });
    const rows = gap.Language === 'EN' && m.newRow({ Id: 'X' }).Language === 'EN' &&
        m.isEmptyRow(gap, loaded.collection) && !m.isEmptyRow(german, loaded.collection);
    const valid = m.validate(again.collection);
    const known = !JSON.stringify(valid.groups).includes('Unbekannter Wert');

    // The example spreadsheet keeps languages in "Edition": none may be left there.
    const odsClean = ods.collection.rows.every((r) => vocab.languages.indexOf(r.Edition) < 0 &&
        vocab.languages.indexOf(r.Language) >= 0);
    const odsLanguages = new Set(ods.collection.rows.map((r) => r.Language));
    check('Edition and language', order && lists && moved && reported && noWarning && stable &&
        identity && rows && known && odsClean,
        `order ${order}, old file ${moved}, reported ${reported}, stable ${stable}, ` +
        `identity ${identity}, rows ${rows}, ODS ${[...odsLanguages].join('/')}`);
}

// Variants not yet in the collection (2.0.6.3): foilings of exactly the variant; quantity cells
// of foilings that do not exist are locked outside edit mode; the columns of a variant.
{
    const m = FCT.model;
    const alpha = { Id: 'WTR000', Edition: 'Alpha', 'Art Treatment': '' };
    const foils = JSON.stringify(FCT.reference.foilings(alpha));
    const language = FCT.reference.foilings({ Id: 'WTR000', Edition: '', Language: 'DE',
        'Art Treatment': '' });
    const locked = !m.isEditable(alpha, 'ST', false) && m.isEditable(alpha, 'CF', false) &&
        m.isEditable(alpha, 'ST', true) && !m.noPrinting(alpha, 'Note');
    const columns = m.VARIANT_COLUMNS.join(',') === 'Id,Edition,Language,Art Treatment';
    check('Variants: foilings and columns', foils === '["CF"]' && language === null &&
        locked && columns, `WTR000 Alpha ${foils}, DE ${language}, locked ${locked}, ` +
        `variant columns ${m.VARIANT_COLUMNS.join(', ')}`);
}

/*
 * Combined columns (issue #69): the table shows the parts of a kind in one cell, the file
 * keeps one column per part. Words are joined by spaces and filtered one by one; the names
 * follow "Name (DE: Translated Name)" and "Backside Name (DE: ...)", the translation only if
 * it is filled. The art treatment is a column of its own (issue #72). No combined column is
 * part of collection.csv.
 */
{
    const m = FCT.model;
    const by = (key) => m.COMBINED_COLUMNS.find((c) => c.key === key);
    const text = (key, row) => m.combinedValue(row, by(key));
    const row = m.newRow({ Id: 'XXX001', Talent1: 'Light', Talent2: 'Shadow', Class2: 'Runeblade',
        Type1: 'Action', Sub1: 'Demon', Sub3: 'Ally', Name: 'Front' });
    const words = text('_talent', row) === 'Light Shadow' && text('_class', row) === 'Runeblade' &&
        text('_type', row) === 'Action' && text('_subtype', row) === 'Demon Ally' &&
        text('_talent', m.newRow({})) === '' &&
        m.combinedParts(row, by('_subtype')).join('|') === 'Demon|Ally' &&
        m.combinedParts(m.newRow({}), by('_class')).length === 0;

    const full = Object.assign({}, row, { 'Art Treatment': 'Full Art', Language: 'DE',
        'Translated Name': 'Vorne', 'Backside Name': 'Back',
        'Translated Backside Name': 'Hinten' });
    const names = text('_name', row) === 'Front' && text('_backside', row) === '' &&
        text('_name', Object.assign({}, row, { 'Art Treatment': 'Full Art' })) === 'Front' &&
        text('_name', full) === 'Front (DE: Vorne)' && by('_name').label === 'Name' &&
        !m.COMBINED_COLUMNS.some((c) => c.parts.includes('Art Treatment')) &&
        text('_backside', full) === 'Back (DE: Hinten)' &&
        text('_backside', Object.assign({}, full, { 'Translated Backside Name': '' })) === 'Back';

    // Every part is a column of the file, in the order of the file; the file knows no
    // combined column and is written exactly as before.
    const parts = m.COMBINED_COLUMNS.every((c) => c.parts.every((p) => m.COLUMNS.includes(p)) &&
        !m.COLUMNS.includes(c.key));
    const once = m.toCsv(m.fromCsv(m.toCsv(ods.collection)).collection);
    const header = FCT.csv.parse(once.replace(/^﻿/, ''))[0];
    const file = header.join() === m.COLUMNS.concat(ods.collection.extraColumns).join() &&
        m.toCsv(m.fromCsv(once).collection) === once;

    // The longest subtype cell of the example has more than one part.
    const most = ods.collection.rows.reduce((max, r) =>
        Math.max(max, m.combinedParts(r, by('_subtype')).length), 0);
    check('Combined columns', words && names && parts && file && most > 1,
        `words ${words}, names ${names}, parts ${parts}, file ${file}, ` +
        `up to ${most} subtypes in one cell`);
}

// Version 2.0.7.0: a new collection is called "collection.csv" (or "collection-2.csv" if the
// folder has one); the picture column is only shown, never part of collection.csv; the setup
// assistant is loaded by the page.
{
    const m = FCT.model;
    const names = m.freeName('collection.csv', []) === 'collection.csv' &&
        m.freeName('collection.csv', ['Collection.CSV']) === 'collection-2.csv' &&
        m.freeName('collection.csv', ['collection.csv', 'collection-2.csv']) ===
            'collection-3.csv';
    const csv = m.toCsv(m.create()).split(/\r?\n/)[0];
    const picture = m.COLUMNS.indexOf('_image') < 0 && !/_image|Kartenbild/.test(csv);
    const page = fs.readFileSync(path.join(appRoot, 'index.html'), 'utf8');
    const loaded = /app\/onboarding\.js/.test(page) && /id="btn-onboarding"/.test(page);
    check('Names, picture column, assistant', names && picture && loaded,
        `names ${names}, picture only shown ${picture}, assistant loaded ${loaded}`);
}

// Firefox and other browsers without file access (2.0.6.0): downloads of collection, change
// log and diagnosis log always keep the same name; the word "Druck" is gone from the texts.
{
    const read = (file) => fs.readFileSync(path.join(appRoot, file), 'utf8');
    const storage = read('app/storage.js');
    const appendLog = storage.slice(storage.indexOf('function appendLog'),
        storage.indexOf('/*', storage.indexOf('function appendLog')));
    const fixed = !/timestamp/.test(appendLog) && !/timestamp/.test(read('app/diagnosis.js'));
    const texts = ['index.html', 'doku.html', 'README.md', 'app/app.js', 'app/tour.js',
        'app/grid.js', 'app/reference-update.js'];
    const wording = texts.filter((file) => /druck(?!en\b|t\b)/i.test(read(file).replace(
        /Ausdruck|drucken|gedruckt/gi, '')));
    check('Download names and wording', fixed && !wording.length,
        `fixed names ${fixed}, "Druck" in ${wording.join(', ') || '-'}`);
}

// Cardmarket mapping (issue #93): the shipped file is well formed, its keys are printings of
// the reference data (only reported, the reference data may be newer), and the rules of the
// build tool work on a small made-up catalogue.
{
    const cm = FCT.cardmarketMap;
    const shipped = cm.shipped();
    const problems = cm.problems(shipped);
    check('Cardmarket mapping well formed', problems.length === 0 &&
        Object.keys(shipped.printings).length > 0, problems.slice(0, 5).join('; '));
    const known = new Set();
    FCT.DATA.printings.forEach((p) => String(p[5]).split('').forEach((letter) => {
        known.add(cm.key(p[0], p[2], letter, p[3]));
    }));
    const unknown = Object.keys(shipped.printings).filter((k) => !known.has(k));
    console.log(`INFO Cardmarket mapping: ${Object.keys(shipped.printings).length} printings, ` +
        `${unknown.length} not in the reference data${unknown.length ? ' (e.g. ' +
        unknown.slice(0, 3).join(', ') + ')' : ''}`);

    // Made-up set TST with the editions First and Unlimited; Cardmarket has one expansion
    // per edition (1 = Unlimited with the cheaper cards, 2 = First).
    const cards = new Map([['a', { name: 'Alpha Card', pitch: 'Red' }],
        ['b', { name: 'Beta Card', pitch: '' }], ['c', { name: 'Gamma Card', pitch: '' }],
        ['d', { name: 'Delta Card', pitch: '' }]]);
    const printing = (number, edition, art, foilings, card) =>
        [number, 'TST', edition, art, 'Common', foilings, card, '', ''];
    const printings = [];
    ['Unlimited', 'First'].forEach((edition) => {
        printings.push(printing('TST001', edition, '', edition === 'First' ? 'S' : 'SR', 'a'));
        if (edition === 'First') {
            printings.push(printing('TST001', edition, 'Extended Art', 'C', 'a'));
        }
        printings.push(printing('TST002', edition, '', 'S', 'b'));
        printings.push(printing('TST003', edition, '', 'S', 'c'));
        printings.push(printing('TST004', edition, '', 'S', 'c'));
        printings.push(printing('TST005', edition, '', 'SR', 'd'));
    });
    const product = (id, name, expansion) =>
        ({ idProduct: id, name: name, idExpansion: expansion });
    const products = [
        product(11, 'Alpha Card (Red)', 1), product(12, 'Alpha Card (Red)', 1),
        product(13, 'Beta Card', 1), product(14, 'Gamma Card', 1), product(15, 'Gamma Card', 1),
        product(16, 'Delta Card', 1), product(17, 'Delta Card', 1),
        product(21, 'Alpha Card (Red)', 2), product(22, 'Alpha Card (Red)', 2),
        product(23, 'Beta Card', 2), product(24, 'Gamma Card', 2), product(25, 'Gamma Card', 2)
    ];
    const prices = new Map([[11, { avg30: 0.1 }], [12, { avg30: 2 }], [13, { avg30: 1 }],
        [14, { avg30: 0.5 }], [15, { avg30: 0.6 }], [16, { avg30: 3 }], [17, { trend: null }],
        [21, { avg30: 50 }], [22, { avg30: 5, trend: 4 }], [23, { avg30: 9 }],
        [24, { avg30: 6 }], [25, { avg30: 7 }]]);
    const previous = { version: 1, expansions: {},
        printings: { 'TST002|Unlimited||': [13, 'manual'] } };
    // A checked correction is taken over, one that contradicts a kept entry is not, and an
    // unchecked one (only an id entered, feedback on #96) is not either.
    const corrections = { 'TST001|Unlimited|Rainbow|': [12, 'confirmed'],
        'TST002|Unlimited||': [99, 'confirmed'], 'TST002|First||': [98, 'manual'] };
    const { map, report } = cm.build({ products, prices, printings, cards, previous,
        corrections });
    const p = map.printings;
    const found = (category) => report.groups.some((g) => g.category.indexOf(category) >= 0);
    check('Cardmarket mapping: editions told apart by price',
        JSON.stringify(map.expansions) === JSON.stringify({ 1: ['TST', 'Unlimited', 'price'],
            2: ['TST', 'First', 'price'] }), JSON.stringify(map.expansions));
    check('Cardmarket mapping: foilings ordered by price, art treatment may differ',
        String(p['TST001|Unlimited||']) === '11,price' &&
        String(p['TST001|First||']) === '22,price' &&
        String(p['TST001|First|Cold|Extended Art']) === '21,price',
        JSON.stringify(p));
    check('Cardmarket mapping: one product of one variant is unique',
        String(p['TST002|First||']) === '23,unique');
    check('Cardmarket mapping: several card numbers and products without price stay open',
        !p['TST003|Unlimited||'] && !p['TST004|First||'] && !p['TST005|Unlimited||'] &&
        found('nicht nur im Foiling') && found('ohne Preis'));
    check('Cardmarket mapping: checked corrections taken over, kept entries and unchecked ids ' +
        'not replaced',
        String(p['TST001|Unlimited|Rainbow|']) === '12,confirmed' &&
        String(p['TST002|Unlimited||']) === '13,manual' && found('Widerspruch') &&
        String(p['TST002|First||']) === '23,unique' && found('Ungeprüfte Korrektur') &&
        cm.isSure('unique') && cm.isSure('confirmed') && !cm.isSure('manual') &&
        !cm.isSure('price') && cm.problems(map).length === 0, JSON.stringify(p));
    const row = { Id: 'TST001', Edition: 'First', 'Art Treatment': 'Extended Art' };
    check('Cardmarket mapping: key of a row per quantity column',
        cm.rowKey(row, 'CF') === 'TST001|First|Cold|Extended Art' &&
        cm.rowKey({ Id: 'X1', Edition: '', 'Art Treatment': '' }, 'ST') === 'X1|||' &&
        cm.parseName('Head Jab (Blue)').pitch === 'Blue' &&
        cm.parseName('Pummel (Yelllow)').name === 'Pummel');

    // Sets of branches of the card data set (issue #103): a set comes from the branch with
    // the most printings of it, if that is more than the shipped data have.
    const set = (code, count, card) => Array.from({ length: count },
        (_, i) => [`${code}00${i}`, code, '', '', 'Common', 'S', card, '', '']);
    const merged = cm.mergeReference(
        { printings: [...set('OLD', 2, 'a'), ...set('NEW', 1, 'a')], cards: [['a', 'A']] },
        [{ name: 'one', printings: [...set('OLD', 1, 'b'), ...set('NEW', 3, 'b')],
            cards: [['b', 'B']] },
        { name: 'two', printings: [...set('NEW', 2, 'c'), ...set('BRN', 1, 'c')],
            cards: [['c', 'C']] }]);
    const setsOf = merged.printings.map((p) => p[1] + p[6]).join(',');
    check('Cardmarket mapping: sets of branches with more printings replace shipped ones',
        JSON.stringify(merged.fromBranch) === JSON.stringify({ NEW: 'one', BRN: 'two' }) &&
        setsOf === 'OLDa,OLDa,NEWb,NEWb,NEWb,BRNc' && merged.cards.length === 3,
        JSON.stringify(merged.fromBranch) + ' ' + setsOf);
}

// Cardmarket prices (issue #94): the chosen price guide becomes the local price file (only
// Flesh and Blood singles, corrections kept), wrong files are refused, the file survives a
// round trip, and the value of a row adds up quantity x price per foiling, with corrections
// before the shipped mapping. collection.csv keeps its columns.
{
    const pr = FCT.cardmarketPrices;
    const guide = { version: 1, createdAt: '2026-10-28T02:45:41+0100', priceGuides: [
        { idProduct: 11, idCategory: 1601, avg30: 0.1, trend: 0.2 },
        { idProduct: 12, idCategory: 1601, avg30: null, trend: 3 },
        { idProduct: 13, idCategory: 1601, avg30: null, trend: null },
        { idProduct: 99, idCategory: 1, avg30: 1 }] };
    const previous = { version: 1, extra: 'kept', prices: { 5: [1, 1] },
        corrections: { 'TST001|Unlimited|Rainbow|': [12, 'confirmed'] } };
    const file = pr.fromPriceGuide(guide, previous, new Date(2026, 9, 28));
    check('Cardmarket prices: price guide taken over',
        JSON.stringify(file.prices) === '{"11":[0.1,0.2],"12":[null,3],"13":[null,null]}' &&
        file.extra === 'kept' && file.imported === '2026-10-28' &&
        pr.guideDate(file) === '28.10.2026' &&
        String(file.corrections['TST001|Unlimited|Rainbow|']) === '12,confirmed',
        JSON.stringify(file));
    const refused = (value) => {
        try { pr.fromPriceGuide(value, null); return false; } catch (e) { return !!e.message; }
    };
    check('Cardmarket prices: wrong files refused', refused({ products: [] }) &&
        refused({ priceGuides: [{ idProduct: 1, idCategory: 1, avg30: 1 }] }) &&
        refused(null));
    const back = pr.parse(pr.stringify(file));
    check('Cardmarket prices: file round trip',
        JSON.stringify(back) === JSON.stringify(file) && pr.stringify(back) === pr.stringify(file),
        pr.stringify(file).slice(0, 200));

    // Value of a row with a made-up mapping; the card number is unknown to the reference
    // data, so only the quantity columns with a quantity count.
    const map = { printings: { 'TST001|Unlimited||': [11, 'price'],
        'TST001|Unlimited|Rainbow|': [13, 'unique'], 'TST002|||': [11, 'confirmed'] } };
    const row = { Id: 'TST001', Edition: 'Unlimited', 'Art Treatment': '', ST: '3', RF: '1',
        CF: '2', GF: '' };
    const v = pr.value(file, map, row);
    const rf = v.parts.find((p) => p.column === 'RF');
    check('Cardmarket prices: value of a row',
        Math.abs(v.total - (0.3 + 3)) < 1e-9 && v.estimated && v.missing &&
        v.parts.map((p) => p.column).join() === 'ST,RF,CF' && rf.product.id === 12 &&
        rf.product.corrected && rf.sure && rf.price.basis === 'trend' &&
        !pr.value(file, map, { Id: 'TST001', Edition: 'Unlimited', 'Art Treatment': '',
            ST: '0' }).parts.length, JSON.stringify(v));
    const range = pr.range(file, map, row);
    check('Cardmarket prices: lowest and highest price among the foilings of a row',
        range.low.column === 'ST' && range.low.price.value === 0.1 &&
        range.high.column === 'RF' && range.high.price.value === 3 &&
        pr.range(file, map, { Id: 'TST009', ST: '1' }) === null);
    const tidied = pr.parse(pr.stringify(file));
    pr.setCorrection(tidied, 'TST002|||', 11, 'confirmed');
    pr.setCorrection(tidied, 'TST001|Unlimited||', 12, 'manual');
    const removed = pr.tidy(tidied, map);
    check('Cardmarket prices: corrections already in the mapping are tidied up',
        removed.join() === 'TST002|||' && !!tidied.corrections['TST001|Unlimited||'] &&
        pr.relatives(tidied, map, 'TST001|Unlimited||').map((r) => r.key).join() ===
            'TST001|Unlimited|Rainbow|');
    check('Cardmarket prices: not part of collection.csv',
        FCT.model.COLUMNS.every((c) => !/value|wert|price|preis/i.test(c)) &&
        FCT.util.toNumber('12,48') === 12.48 && isNaN(FCT.util.toNumber('12 €')));
}

// Sale on Cardmarket (issue #116): the copied page is read by hand or from the userscript, the
// cards are found in the collection, and nothing is guessed. All sales here are made up.
{
    const cs = FCT.cardmarketSale;
    const item = (...fields) => fields.join('\n') + '\n';
    const head = ['Sale #1234567890', 'Summary', 'Shipping address', 'Erika Mustermann',
        'Musterweg 6', '12345 Musterstadt', 'Letter (max. 50g)', '0,95 €', ''].join('\n');
    const byHand = head + 'Flesh And Blood Singles (9)\n\nName\tInfo.\tPrice\n\n' + [
        item('1x\tRomping Club (Regular)\t', '#006', '1HP', 'NM', '0,40 €'),
        item('2x\tUnmovable (Blue) (Rainbow Foil)\t', '#WTR214', 'WTR-U', 'NM', '0,10 €'),
        item('1x\tUnmovable (Blue) (Rainbow Foil)\t', '#WTR214', 'WTR-U', 'EX', '0,10 €'),
        item('2x\tHarmonized Kodachi // Bloodrot Pox (Regular)\t', '#048/234', 'OUT', 'NM',
            '0,10 €'),
        item('1x\tHead Jab (Red) (Extended Art Cold Foil)\t', '#WTR098', 'WTR-A', 'NM',
            '9,00 €'),
        item('2x\tClash of Might (Red)\t', '#137', 'HVY', 'NM', '0,35 €')
    ].join('\n') + '\nEnglish\nGerman\n';
    const sale = cs.parse(byHand);
    const short = (s) => s.items.map((i) => [i.amount, i.id, i.edition, i.pitch, i.label,
        i.back, i.language].join('|')).join('; ');
    const expected = '1|1HP006|||Regular||; 3|WTR214|Unlimited|Blue|Rainbow Foil||; ' +
        '2|OUT048|||Regular|Bloodrot Pox|; 1|WTR098|Alpha|Red|Extended Art Cold Foil||; ' +
        '2|HVY137||Red|||';
    check('Cardmarket sale: page copied by hand', sale.number === '1234567890' &&
        sale.stated === 9 && sale.count === 9 && cs.isComplete(sale) &&
        short(sale) === expected, short(sale));
    check('Cardmarket sale: line ends and fields in one line do not matter',
        short(cs.parse(byHand.replace(/\n/g, '\r\n'))) === expected &&
        short(cs.parse(byHand.replace(/(#\S+)\n/g, '$1 '))) === expected &&
        short(cs.parse(byHand.replace(/(\S)\n(?=\S)/g, '$1\t'))) === expected);
    check('Cardmarket sale: nothing about the buyer is kept',
        !/Muster|Erika|12345 /.test(JSON.stringify(sale)));

    // Text of the userscript: with languages; a promo without number has to be done by hand.
    const script = cs.parse(['Sale #1234567890', 'Singles (4)',
        item('1x\tRomping Club (Regular)', '#006', '1HP', 'NM', 'German', '0,40 €'),
        item('2x\tRomping Club (Regular)', '#006', '1HP', 'NM', 'Klingon', '0,40 €'),
        item('1x\tSome Promo (Cold Foil)', 'FAB', 'NM', 'English', '1,00 €')].join('\n\n'));
    check('Cardmarket sale: text of the userscript',
        short(script) === '1|1HP006|||Regular||DE; 2|1HP006|||Regular||' &&
        script.problems.length === 1 && script.problems[0].name === 'Some Promo' &&
        cs.isComplete(script), short(script));
    const cut = cs.parse('Flesh And Blood Singles (5)\n' + item('1x Romping Club (Regular)',
        '#006', '1HP', '0,40 €'));
    check('Cardmarket sale: missing number and missing cards are noticed',
        cut.number === '' && cut.items.length === 1 && !cs.isComplete(cut) &&
        cs.parse('').items.length === 0 && cs.parse('Hello').number === '');

    // Rows of the collection for the cards above.
    const row = (values) => Object.assign({ Edition: '', Language: 'EN', 'Art Treatment': '',
        'Backside Name': '', Rarity: 'Common', Pitch: '', ST: '', RF: '', CF: '', GF: '' },
        values);
    const club = row({ Id: '1HP006', Name: 'Romping Club', ST: '3' });
    const clubDe = row({ Id: '1HP006', Name: 'Romping Club', Language: 'DE', ST: '1' });
    const first = row({ Id: 'WTR214', Name: 'Unmovable', Pitch: 'Blue', Edition: 'Alpha',
        RF: '4' });
    const unlimited = row({ Id: 'WTR214', Name: 'Unmovable', Pitch: 'Blue',
        Edition: 'Unlimited', ST: '5', RF: '2' });
    const pox = row({ Id: 'OUT048', Name: 'Harmonized Kodachi',
        'Backside Name': 'Bloodrot Pox', ST: '2' });
    const frailty = row({ Id: 'OUT048', Name: 'Harmonized Kodachi',
        'Backside Name': 'Frailty', ST: '2' });
    const jab = row({ Id: 'WTR098', Name: 'Head Jab', Pitch: 'Red', Edition: 'Alpha',
        CF: '1' });
    const jabArt = row({ Id: 'WTR098', Name: 'Head Jab', Pitch: 'Red', Edition: 'Alpha',
        'Art Treatment': 'Extended Art', CF: '1' });
    const clash = row({ Id: 'HVY137', Name: 'Clash of Might', Pitch: 'Red', ST: '2' });
    const rows = [club, first, unlimited, frailty, pox, jab, jabArt, clash];
    const found = sale.items.map((i) => cs.match(i, rows));
    check('Cardmarket sale: edition, back side, treatment and foiling find the row',
        found.slice(0, 4).every((m) => m.status === 'sure' && !m.hint) &&
        [club, unlimited, pox, jabArt].every((r, i) => found[i].cells[0].row === r) &&
        found.slice(0, 4).map((m) => m.cells[0].column).join() === 'ST,RF,ST,CF',
        JSON.stringify(found.map((m) => [m.status, m.reason])));
    check('Cardmarket sale: an unknown kind is a choice', found[4].status === 'choice' &&
        found[4].cells.length === 1 && /Ausführung/.test(found[4].reason));

    // Languages: only with the userscript the page says which one was sold.
    const status = (i, list) => {
        const m = cs.match(i, list);
        return m.status + ':' + m.cells.map((c) => c.row.Language + c.column).join();
    };
    const [german, unknown] = script.items;
    const emptyDe = Object.assign({}, clubDe, { ST: '0' });
    check('Cardmarket sale: languages', status(german, [club, clubDe]) === 'sure:DEST' &&
        status(unknown, [club, clubDe]) === 'choice:ENST,DEST' &&
        status(unknown, [club, emptyDe]) === 'sure:ENST' &&
        status(german, [club]) === 'choice:ENST' &&
        status(german, [club, emptyDe]) === 'choice:ENST' &&
        status(german, [emptyDe]) === 'missing:' && status(german, [first]) === 'missing:');

    // Marvel does not say which foiling; a name that differs is only a hint.
    const marvel = row({ Id: '1HP006', Name: 'Romping Club', Rarity: 'Marvel', CF: '1' });
    const named = (name, label) => Object.assign({}, unknown, { name: name, label: label });
    check('Cardmarket sale: Marvel and differing names',
        cs.match(named('Romping Club', 'Marvel'), [club, marvel]).cells[0].row === marvel &&
        cs.match(named('Romping Club', 'Marvel'), [club]).status === 'choice' &&
        cs.match(named('Romping Club', 'Regular'), [club, marvel]).cells[0].row === club &&
        cs.match(named('Other Card', 'Regular'), [club]).hint === 'Im Bestand: Romping Club' &&
        !cs.match(Object.assign(named('Burn Up // Shock', 'Regular'), { back: 'Shock' }),
            [Object.assign({}, club, { Name: 'Burn Up||Shock' })]).hint);

    // Quantities: never below 0, two cards from one cell one after the other.
    const cell = { row: club, column: 'ST' };
    check('Cardmarket sale: quantities before and after', JSON.stringify(cs.plan([
        { amount: 2, cell: cell }, { amount: 2, cell: cell }, { amount: 1, cell: null }])) ===
        JSON.stringify([{ before: 3, after: 1, taken: 2, missing: 0 },
            { before: 1, after: 0, taken: 1, missing: 1 }, null]) && club.ST === '3');

    // The change log tells a sale that was taken out already, also after the log file.
    const log = [{ action: 'Verkauf #1234567890' }, { action: 'Verkauf #12345678901' },
        { action: 'Geändert' }];
    check('Cardmarket sale: sales in the change log', cs.earlier('1234567890', log).length === 1 &&
        cs.earlier('999999', log).length === 0 && cs.isSale('Verkauf #1') &&
        !cs.isSale('Geändert'));
}

// A file changed outside the app always wins (2.11.1): an old copy in the browser never counts
// as newer, not even if new reference data fill in values while it is loaded.
{
    const { model, fileSync } = FCT;
    const csv = (st, firstIn) => {
        const collection = model.create();
        const printing = FCT.reference.allPrintings().find((p) => {
            const row = model.newRow({ Id: p[0] });
            return FCT.reference.expected(row)?.['First In'];
        });
        const row = model.newRow({ Id: printing[0] });
        Object.assign(row, FCT.reference.expected(row), { ST: st });
        if (!firstIn) row['First In'] = '';
        collection.rows.push(row);
        return model.toCsv(collection);
    };
    const base = csv('3', true);
    const gap = csv('3', false);          // as written before the reference data knew First In
    const filled = model.toCsv(model.fromCsv(gap).collection);
    check('Filled in values are no changes of the user', gap !== filled &&
        !fileSync.hasOwnChanges(gap, filled) && fileSync.hasOwnChanges(gap, csv('2', true)));

    const cases = {
        'unchanged file': ['keep', base, '\uFEFF' + base, csv('2', true)],
        'old copy, newer file': ['load', gap, csv('1', false), filled],
        'both changed': ['conflict', base, csv('1', true), csv('2', true)],
        'both changed alike': ['load', base, csv('2', true), csv('2', true)],
        'unknown base': ['conflict', null, csv('1', true), csv('2', true)],
        'empty file': ['unreadable', base, '', csv('2', true)],
        'other file': ['unreadable', base, 'a,b\n1,2', csv('2', true)]
    };
    const wrong = Object.keys(cases).filter((name) => {
        const [expected, ...texts] = cases[name];
        return fileSync.decide(...texts) !== expected;
    });
    check('A changed file wins over the state in the app', wrong.length === 0, wrong.join(', '));

    // Entries the copy still holds as new are not added twice.
    const log = FCT.changelog;
    log.clear();
    const row = model.newRow({ Id: 'TST001', Name: 'Test' });
    log.add('Geändert', row, 'ST', '2', '1');
    const inFile = log.toRecords(log.entries());
    log.add('Geändert', row, 'ST', '1', '0');
    log.load(inFile);
    check('Change log: entries of the file are not added again',
        log.entries().length === 2 && log.pending().length === 1);
    log.clear();
}

// Line length of hand-written source files (generated data files are exempt). Only source
// files count; a collection the user saved into the app folder is not checked.
{
    const sources = ['index.html', 'doku.html', 'app', 'tools', 'reference/vocab.js'];
    const files = sources.flatMap((entry) => {
        const full = path.join(appRoot, entry);
        return fs.statSync(full).isDirectory()
            ? fs.readdirSync(full).map((f) => path.join(full, f))
            : [full];
    }).filter((file) => /\.(js|mjs|html|css)$/.test(file));
    const long = [];
    files.forEach((file) => {
        fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, i) => {
            if (line.length > 100) long.push(`${path.relative(appRoot, file)}:${i + 1}`);
        });
    });
    check('Line length <= 100', long.length === 0, long.join(', '));
}

// Optional: the shared transformation reproduces the shipped reference data.
if (sourceDir) {
    const t = FCT.referenceTransform;
    const read = (file) => fs.readFileSync(path.join(sourceDir, file), 'utf8');
    const data = t.transform({ set: read(t.FILES.set), setPrinting: read(t.FILES.setPrinting),
        card: read(t.FILES.card), printing: read(t.FILES.printing) });
    check('Reference transform = shipped data',
        JSON.stringify(data.printings) === JSON.stringify(FCT.DATA.printings) &&
        JSON.stringify(data.cards) === JSON.stringify(FCT.DATA.cards) &&
        JSON.stringify(data.sets) === JSON.stringify(FCT.DATA.sets));
}

console.log(failures ? `${failures} check(s) failed` : 'All checks passed');
process.exit(failures ? 1 : 0);
