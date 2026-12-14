// Loads the site's engine into Node so the tests can use it without a browser.
// The scripts are run exactly as the browser runs them, with a stand-in for localStorage.
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const saved = new Map();

globalThis.window = globalThis;
globalThis.localStorage = {
  getItem: (k) => (saved.has(k) ? saved.get(k) : null),
  setItem: (k, v) => saved.set(k, String(v)),
  removeItem: (k) => saved.delete(k)
};

[
  'vendor/jszip.min.js', 'vendor/pdf-lib.min.js',
  'js/rules.js', 'js/screening.js', 'js/data/sample-data.js',
  'js/engine/db.js', 'js/engine/events.js', 'js/engine/files.js', 'js/engine/actions.js', 'js/engine/snapshot.js'
].forEach((file) => vm.runInThisContext(fs.readFileSync(path.join(root, file), 'utf8'), { filename: file }));

const WL = globalThis.WL;
WL.db.load();

// Acts as one account, the way the pages do through store.js
function as(userId) {
  const me = () => WL.db.state.users.find((u) => u.id === userId);
  return {
    act(name, ...args) {
      try {
        return { ok: true, result: WL.engine.run(name, me(), args) };
      } catch (e) {
        if (!(e instanceof WL.engine.ActionError)) throw e;
        return { ok: false, error: e.message, status: e.status };
      }
    },
    state: () => WL.snapshot.forUser(WL.db.state, me()),
    upload: async (bytes, name) => WL.uploads.check(new File([bytes], name), me(), 25 * 1024 * 1024)
  };
}

module.exports = { WL, as, root };
