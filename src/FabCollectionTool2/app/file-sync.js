/*
 * file-sync.js - decides which state counts when a file was changed outside the app.
 *
 * Rule (2.11.1): the file always wins. The app keeps the text of a file as it last read or
 * wrote it (base). Before every write, at the start and whenever the user comes back to the
 * window, it compares the file (disk) with that text. Only an unchanged file may be written;
 * a changed one is loaded instead. The copy in the browser never replaces a newer file.
 */
FCT.fileSync = (function () {

    // File texts are compared without byte order mark: the app writes one, but the browser
    // drops it when reading.
    function withoutBom(text) {
        return text && text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
    }

    // A collection text as the app would write it now, or null if it is no collection. New
    // reference data fill in empty values while loading (e.g. First In). That happens to
    // both sides of a comparison and therefore never looks like a change of the user.
    function normalCollection(text) {
        if (text == null) return null;
        var loaded = FCT.model.fromCsv(withoutBom(text));
        return loaded.collection ? FCT.model.toCsv(loaded.collection) : null;
    }

    // True if the user changed something since base (own: the state in the app as text).
    function hasOwnChanges(base, own, normal) {
        normal = normal || normalCollection;
        return own !== base && normal(own) !== normal(base);
    }

    /*
     * What to do with a file. base: its text when last read or written; disk: its text now;
     * own: the state in the app. normal brings a text into a comparable form (default: a
     * collection) and returns null if it cannot be read.
     *   'keep'        the file is unchanged: the state in the app goes on and may be written
     *   'load'        the file was changed, the app has nothing of its own: load the file
     *   'conflict'    both were changed: load the file, keep the own state in a file aside
     *   'unreadable'  the file cannot be read: neither load nor write it
     */
    function decide(base, disk, own, normal) {
        normal = normal || normalCollection;
        if (base != null && withoutBom(disk) === withoutBom(base)) return 'keep';
        var now = normal(disk);
        if (now === null) return 'unreadable';

        // The same content, e.g. a copy from just before the last save, is no conflict.
        if (normal(own) === now) return 'load';
        return base != null && !hasOwnChanges(base, own, normal) ? 'load' : 'conflict';
    }

    // Name of the file that keeps the own state aside, without its ending.
    function asideName(fileName, timestamp) {
        return String(fileName || 'collection.csv').replace(/\.csv$/i, '') + '-konflikt-' +
            timestamp;
    }

    return {
        withoutBom: withoutBom,
        hasOwnChanges: hasOwnChanges,
        decide: decide,
        asideName: asideName
    };
})();
