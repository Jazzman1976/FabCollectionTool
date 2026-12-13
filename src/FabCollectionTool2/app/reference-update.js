/*
 * reference-update.js - refreshes the reference data online at start-up, from the branch of
 * the data set the user chose (default: the branch of the shipped data).
 *
 * The app starts immediately with the shipped reference data. In parallel, the current
 * source files are loaded from GitHub (raw.githubusercontent.com allows this even for pages
 * opened via file://). Only if all files arrive in time and have the expected columns, the
 * new data replaces the shipped data. Nothing is stored; the next start loads again.
 */
FCT.referenceUpdate = (function () {
    var TIMEOUT_MS = 20000;

    // Loads one URL as text, aborting after the timeout.
    function fetchText(url, signal) {
        return fetch(url, { cache: 'no-store', signal: signal }).then(function (response) {
            if (!response.ok) {
                var error = new Error(url + ': HTTP ' + response.status);
                error.status = response.status;
                throw error;
            }
            return response.text();
        });
    }

    // Reads the latest commit of a branch (only for display; failures are ignored).
    function fetchCommit(branch, signal) {
        var transform = FCT.referenceTransform;
        var url = 'https://api.github.com/repos/' + transform.SOURCE_REPO + '/commits/' +
            encodeURIComponent(branch);
        return fetch(url, { signal: signal })
            .then(function (response) { return response.ok ? response.json() : null; })
            .then(function (json) {
                return json ? { commit: json.sha, commitDate: json.commit.committer.date } : {};
            })
            .catch(function () { return {}; });
    }

    /*
     * Names of the branches of the data set, e.g. ["develop", "main", "usurp-the-shadow-
     * throne"]. Uses the GitHub API (60 requests per hour without login); rejects on failure.
     */
    function branches() {
        var url = 'https://api.github.com/repos/' + FCT.referenceTransform.SOURCE_REPO +
            '/branches?per_page=100';
        return fetch(url).then(function (response) {
            if (!response.ok) throw new Error('Branches: HTTP ' + response.status);
            return response.json();
        }).then(function (list) {
            return list.map(function (b) { return b.name; });
        });
    }

    /*
     * Branch to load from the remembered choice. chosen: the branch the user picked, or ''.
     * chosenDefault: the default branch at that time ('' = a version before 2.11.0, when it
     * was always "develop"). Who picked the default keeps the default, also when a new version
     * ships the data of another branch.
     */
    function branchFor(chosen, chosenDefault) {
        var transform = FCT.referenceTransform;
        if (!chosen || chosen === (chosenDefault || transform.BASE_BRANCH)) {
            return transform.defaultBranch();
        }
        return chosen;
    }

    /*
     * Main entry. Resolves with { data, info } or rejects with an error explaining why not.
     * The default branch may be gone one day, because the data set has merged it; its content
     * is in the base branch then.
     */
    function run(branch) {
        var transform = FCT.referenceTransform;
        var name = branch || transform.defaultBranch();
        return load(name).catch(function (error) {
            if (error.status !== 404 || name !== transform.defaultBranch() ||
                name === transform.BASE_BRANCH) {
                throw error;
            }
            FCT.log.info('reference', 'Standard-Branch nicht mehr vorhanden', name);
            return load(transform.BASE_BRANCH);
        });
    }

    // Loads one branch.
    function load(name) {
        var transform = FCT.referenceTransform;
        var controller = new AbortController();
        var timer = setTimeout(function () { controller.abort(); }, TIMEOUT_MS);
        var files = transform.FILES;
        var base = transform.sourceBase(name);

        return Promise.all([
            fetchText(base + files.set, controller.signal),
            fetchText(base + files.setPrinting, controller.signal),
            fetchText(base + files.card, controller.signal),
            fetchText(base + files.printing, controller.signal),
            fetchCommit(name, controller.signal)
        ]).then(function (results) {
            var data = transform.transform({
                set: results[0], setPrinting: results[1], card: results[2],
                printing: results[3]
            });

            // Plausibility check: a broken download must not replace good data.
            var shipped = FCT.DATA.printings.length;
            if (data.printings.length < shipped * 0.9) {
                throw new Error('Online-Daten unvollständig (' + data.printings.length +
                    ' statt mindestens ' + Math.round(shipped * 0.9) + ' Varianten)');
            }
            var info = {
                source: transform.SOURCE_REPO,
                branch: name,
                commit: results[4].commit || '',
                commitDate: (results[4].commitDate || '').slice(0, 10),
                online: true,
                loadedAt: new Date()
            };
            return { data: data, info: info };
        }, function (error) {
            if (error && error.name === 'AbortError') {
                throw new Error('Zeitüberschreitung nach ' + TIMEOUT_MS / 1000 + ' s');
            }
            throw error;
        }).finally(function () {
            clearTimeout(timer);
        });
    }

    return { run: run, branches: branches, branchFor: branchFor };
})();
