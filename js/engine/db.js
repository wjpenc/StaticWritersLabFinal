/* ============================================================
   engine/db.js - where the site's data lives.

   The whole site is one JavaScript object, saved in this
   browser's localStorage after every change, so work survives a
   reload. The first visit (or "Reset the site") fills it with
   the sample data. Every read and write goes through this file.
   ============================================================ */
window.WL = window.WL || {};

(function (WL) {
  'use strict';

  var KEY = 'writers-lab';
  var VERSION = 1;          // bump when the data's shape changes; old saves are replaced
  var state = null;

  function endOfSchoolYear() {
    // Roles expire June 5 of the school year that is running now
    var d = new Date();
    var y = d.getMonth() >= 6 ? d.getFullYear() + 1 : d.getFullYear();
    return new Date(y, 5, 5, 23, 59).toISOString();
  }

  function defaultSettings() {
    return {
      officersCanSeeAuthors: false,
      probationaryComments: true, probationCommentCount: 3,
      minCommentLength: 140, showFeedbackScaffold: true, commentEditWindowMinutes: 30,
      maxFileSizeMB: 25, uploadsPerDay: 5, requireConsent: true,
      autoScreening: true,
      roleExpiryEnabled: true, roleExpiresOn: endOfSchoolYear(),
      notifyAdminNewSubmission: true, notifyAdminNewApplication: true,
      notifyAdminHighSeverity: true, notifyAdminCommentReported: true
    };
  }

  // A fresh copy of the sample site
  function sampleState() {
    var D = WL.sampleData(endOfSchoolYear());
    // Sample papers have no stored file, so they are always shown as plain text
    var works = D.WORKS.map(function (w) { return Object.assign({}, w, { format: 'text', strippedMetadata: [] }); });
    return {
      sampleId: sampleId(), seq: 1000, currentUserId: null,
      users: D.USERS,
      works: works,
      versions: works.map(function (w, i) {
        return { id: 'v_d' + i, workId: w.id, versionNumber: 1, fileName: w.originalFileName, createdAt: w.createdAt, note: 'Original submission', format: 'text' };
      }),
      flags: [], comments: [], commentReports: [], applications: [], audit: [], notifications: [],
      claims: [], rubrics: [], keywords: [],
      tags: WL.rules.COURSE_TAGS.concat(['Common App', 'Scholastic Entry', 'Rough Draft', 'Final Draft',
        'Needs Structure Help', 'Grammar Focus', 'Narrative Voice', 'Timed Write']),
      settings: defaultSettings(),
      notifPrefs: {}, reviewDrafts: {}, helpful: {},
      consentGiven: { u_reviewer: true, u_officer: true, u_teacher: true },
      pendingTransfer: null,
      files: {}             // cleaned and original copies of uploaded files, as data: URLs
    };
  }

  // A short fingerprint of sample-data.js, so editing the samples replaces old saves.
  function sampleId() {
    var text = String(WL.sampleData), hash = 0;
    for (var i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
    return VERSION + '-' + hash;
  }

  function load() {
    try { state = JSON.parse(localStorage.getItem(KEY)); } catch (e) { state = null; }
    if (!state || state.sampleId !== sampleId()) { state = sampleState(); save(); }
    return state;
  }

  // Saves everything. Uploaded files are the first thing dropped if the browser runs out of room.
  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch (e) {
      state.files = {};
      localStorage.setItem(KEY, JSON.stringify(state));
    }
  }

  // Runs a change and saves it
  function mutate(fn) {
    var result = fn(state);
    save();
    return result;
  }

  function nextId(prefix) {
    state.seq += 1;
    return prefix + '_' + state.seq.toString(36) + Math.random().toString(36).slice(2, 6);
  }

  // Puts back a whole copy (used to undo a change that failed halfway)
  function replace(copy) { state = copy; save(); }

  function reset() { state = sampleState(); save(); }

  WL.db = {
    load: load, save: save, mutate: mutate, nextId: nextId, replace: replace, reset: reset,
    get state() { return state; }
  };
})(window.WL);
