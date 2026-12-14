/* ============================================================
   store.js - the copy of the data the pages draw from, and the
   bridge to the engine (js/engine/).

   The pages never touch the saved data directly. They read a
   copy filtered for the current account (engine/snapshot.js),
   and every change goes through an action (engine/actions.js),
   which checks permissions and hands back a fresh copy. Helpers
   like WL.can() only decide which buttons to draw; the actions
   check again before changing anything.
   ============================================================ */
window.WL = window.WL || {};

(function (WL) {
  'use strict';

  var R = WL.rules;
  WL.ROLES = R.ROLES; WL.STATUS = R.STATUS; WL.GENRES = R.GENRES; WL.COURSE_TAGS = R.COURSE_TAGS; WL.FEEDBACK_FOCUS = R.FEEDBACK_FOCUS;

  var listeners = [];
  var EMPTY = {
    signedIn: false, currentUserId: null, users: [], works: [], comments: [], versions: [],
    flags: [], commentReports: [], applications: [], audit: [], notifications: [], claims: [],
    rubrics: [], tags: [], keywords: [], settings: {}, notifPrefs: {}, reviewDrafts: {}, helpful: {},
    consentGiven: {}, pendingTransfer: null
  };
  var state = JSON.parse(JSON.stringify(EMPTY));
  var choices = [];      // the accounts listed on the account picker

  /* ---------------- Talking to the engine ---------------- */

  // The current account, or null on the account picker
  function account() {
    var db = WL.db.state;
    return db.users.find(function (u) { return u.id === db.currentUserId; }) || null;
  }

  function setState(next) {
    state = next;
    emit();
  }

  // Rebuilds the pages' copy of the data for the current account.
  // Returns a promise, like every store call, so the pages don't depend on where the data lives.
  function refresh() {
    var me = account();
    if (me) setState(WL.snapshot.forUser(WL.db.state, me));
    else {
      choices = WL.db.state.users.filter(function (u) { return u.onPicker; })
        .map(function (u) { return { id: u.id, displayName: u.displayName, role: u.role, blurb: u.pickerBlurb }; });
      setState(JSON.parse(JSON.stringify(EMPTY)));
    }
    return Promise.resolve();
  }

  // Run an action. Returns a promise of { ok, result } or { ok:false, error }.
  // Errors are shown as a toast automatically unless opts.quiet is set.
  function act(name, args, opts) {
    var me = account();
    try {
      if (!me) throw new WL.engine.ActionError('Choose an account first.', 401);
      var result = WL.engine.run(name, me, args);
      refresh();
      return Promise.resolve({ ok: true, result: result, state: state });
    } catch (e) {
      if (!(e instanceof WL.engine.ActionError)) console.error('Action failed:', name, e);
      var error = e instanceof WL.engine.ActionError ? e.message : 'Something went wrong. Nothing was changed.';
      if (!(opts && opts.quiet) && WL.ui) WL.ui.toast(error, 'error');
      return Promise.resolve({ ok: false, error: error, status: e.status || 500 });
    }
  }

  /* ---------------- Pub/sub ---------------- */

  function subscribe(fn) { listeners.push(fn); return function () { listeners = listeners.filter(function (f) { return f !== fn; }); }; }
  function emit() { listeners.forEach(function (f) { f(state); }); }

  /* ---------------- Lookups ---------------- */

  function byId(list, id) {
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function me() { return byId(state.users, state.currentUserId); }
  function user(id) { return byId(state.users, id); }
  function work(id) { return byId(state.works, id); }
  function comment(id) { return byId(state.comments, id); }
  function userName(id) {
    if (String(id).indexOf('anon:') === 0) return 'The author';
    var u = user(id); return u ? u.displayName : 'Unknown user';
  }

  function effectiveRole(u) { return R.effectiveRole(u, state.settings); }

  function workComments(workId) { return state.comments.filter(function (c) { return c.workId === workId; }); }
  function workFlags(workId) { return state.flags.filter(function (f) { return f.workId === workId; }); }
  function openFlags(workId) { return workFlags(workId).filter(function (f) { return !f.resolved; }); }

  // Only for drawing the page. The actions check again before changing anything.
  function can(capability, ctx) { return R.can(me(), capability, ctx, state.settings); }
  function canSeeAuthorOf(w) { return R.canSeeAuthorOf(me(), w, state.settings) && String(w.authorUserId).indexOf('anon:') !== 0; }

  function authorLabel(w) {
    if (!w) return '—';
    if (canSeeAuthorOf(w)) {
      var u = user(w.authorUserId);
      var self = me() && w.authorUserId === me().id ? ' (you)' : '';
      return (u ? u.displayName : 'Unknown') + self;
    }
    return 'Anonymous author';
  }

  function wantsNotif(userId, type) {
    var p = state.notifPrefs && state.notifPrefs[userId];
    return !(p && p[String(type).split('.')[0]] === false);
  }
  function unreadCount(userId) {
    return state.notifications.filter(function (n) { return n.userId === userId && !n.readAt; }).length;
  }
  function queueCount() {
    if (!can('moderate')) return 0;
    var mine = state.currentUserId;
    return state.works.filter(function (w) { return (w.status === 'pending' || w.status === 'flagged') && w.authorUserId !== mine; }).length;
  }
  function applicationCount() { return can('reviewApplications') ? state.applications.filter(function (a) { return a.status === 'pending'; }).length : 0; }
  function reportCount() {
    if (!can('moderate')) return 0;
    return state.commentReports.filter(function (r) { return r.status === 'open'; }).length +
      state.comments.filter(function (c) { return c.heldForApproval && !c.deletedAt; }).length;
  }
  function activeClaim(workId) {
    var list = state.claims.filter(function (c) { return c.workId === workId && new Date(c.expiresAt).getTime() > Date.now(); });
    return list.length ? list[list.length - 1] : null;
  }

  /* ---------------- Actions ----------------
     One function per engine action, called the same way from every
     page. Each returns a promise. */

  var A = {};
  [
    'giveConsent', 'setNotifPref', 'markRead', 'markAllRead',
    'createWork', 'approveWork', 'denyWork', 'requestChanges', 'clearFlag', 'markNeedsAttention',
    'withdrawWork', 'restoreWork', 'requestDeletion', 'addVersion',
    'addComment', 'editComment', 'editReview', 'approveHeldComment', 'deleteComment', 'reportComment', 'resolveReport',
    'addDraftNote', 'updateDraftNote', 'removeDraftNote', 'sendReview', 'replyToNote', 'toggleHelpful',
    'claimWork', 'releaseClaim',
    'submitApplication', 'decideApplication',
    'setReviewerStatus', 'setAdminStatus', 'setTeacherStatus', 'setSuspended', 'renewRole', 'expireRole', 'requestRenewal',
    'proposeTransfer', 'cancelTransfer', 'acceptTransfer',
    'setSetting', 'addTag', 'removeTag', 'addKeyword', 'removeKeyword', 'addRubric', 'removeRubric'
  ].forEach(function (name) {
    A[name] = function () { return act(name, Array.prototype.slice.call(arguments)); };
  });

  /* ---------------- Choosing an account ---------------- */

  function switchTo(userId) {
    WL.db.mutate(function (s) { s.currentUserId = userId; });
    return refresh();
  }

  var accounts = {
    choices: function () { return choices; },
    use: function (userId) {
      return switchTo(userId).then(function () {
        location.hash = WL.can('commentAnywhere') ? '#/needs-review' : '#/browse';
      });
    },
    leave: function () { return switchTo(null); },
    // Puts the whole site back to the sample data
    reset: function () { WL.db.reset(); return refresh(); }
  };

  // Checks and cleans a file the current account picked (engine/files.js)
  function upload(file) {
    var me = account();
    if (!me || !R.can(me, 'upload', null, WL.db.state.settings)) return Promise.resolve({ ok: false, error: 'You can’t upload right now.' });
    return WL.uploads.check(file, me, (WL.db.state.settings.maxFileSizeMB || 25) * 1024 * 1024).catch(function (e) {
      console.error('Upload check failed:', e);
      return { ok: false, errors: ['The file could not be read. It may be damaged.'], checks: [] };
    });
  }

  // A download for a piece, if the current account may have it (engine/files.js decides)
  function download(workId, original) {
    var me = account();
    return me ? WL.uploads.download(me, workId, original) : null;
  }

  WL.draftNotes = function (workId) {
    var d = state.reviewDrafts && state.reviewDrafts[state.currentUserId];
    return (d && d[workId]) || [];
  };

  /* ---------------- Exports ---------------- */

  WL.store = {
    get state() { return state; },
    subscribe: subscribe, emit: emit, refresh: refresh, act: act, upload: upload, download: download
  };
  WL.account = accounts;
  WL.actions = A;
  WL.me = me;
  WL.user = user;
  WL.work = work;
  WL.comment = comment;
  WL.userName = userName;
  WL.can = can;
  WL.canSeeAuthorOf = canSeeAuthorOf;
  WL.authorLabel = authorLabel;
  WL.roleLabel = R.roleLabel;
  WL.roleRank = R.roleRank;
  WL.effectiveRole = effectiveRole;
  WL.workComments = workComments;
  WL.workFlags = workFlags;
  WL.openFlags = openFlags;
  WL.unreadCount = unreadCount;
  WL.queueCount = queueCount;
  WL.applicationCount = applicationCount;
  WL.reportCount = reportCount;
  WL.activeClaim = activeClaim;
  WL.wantsNotif = wantsNotif;
})(window.WL);
