/* ============================================================
   engine/snapshot.js - what each account is shown.

   Builds the copy of the data that the pages draw from, for one
   account, leaving out everything that account may not see. This
   is where anonymity is kept: for anyone who may not see an
   author, the author's account ID on that work is replaced by a
   stand-in ("anon:<work id>"), and so is their ID on replies,
   reports and audit entries about the work. The pages still know
   "this reply is from the author" but never learn which student.

   On a static site all the data sits in the browser, so this
   protects what the pages show. A hosted version would run this
   same code on a server, where it also protects the data.
   ============================================================ */
window.WL = window.WL || {};

(function (WL) {
  'use strict';

  var rules = WL.rules;

  const clone = (o) => JSON.parse(JSON.stringify(o));

  function publicUser(u) {
    // What anyone may know about another account: name and role badge
    return { id: u.id, displayName: u.displayName, role: u.role };
  }

  function build(s, me) {
    const settings = s.settings;
    const can = (cap, ctx) => rules.can(me, cap, ctx, settings);
    const isMod = can('moderate');
    const anon = (w) => 'anon:' + w.id;

    // Works this person may see, and whose authors they may see
    const visible = s.works.filter((w) => rules.canViewWork(me, w, settings));
    const visibleIds = new Set(visible.map((w) => w.id));
    const hiddenAuthor = new Map(); // workId -> real author id, for works whose author is hidden
    visible.forEach((w) => { if (!rules.canSeeAuthorOf(me, w, settings)) hiddenAuthor.set(w.id, w.authorUserId); });
    const workById = new Map(s.works.map((w) => [w.id, w]));

    const works = visible.map((w) => {
      const o = clone(w);
      delete o.originalFileKey; delete o.publishedFileKey;
      o.hasFile = !!w.publishedFileKey;
      o.hasOriginal = !!w.originalFileKey;
      if (hiddenAuthor.has(w.id)) {
        o.authorUserId = anon(w);
        o.originalFileName = null; // a file name like "Nguyen_Rough_Draft.docx" gives the author away
        delete o.deletionReason;
      }
      if (!isMod && w.authorUserId !== me.id) { delete o.moderatedBy; delete o.denialReason; delete o.needsAttention; }
      return o;
    });

    // Comments: on visible works; held ones only for moderators and their writer
    const comments = s.comments.filter((c) => visibleIds.has(c.workId) &&
      (!c.heldForApproval || isMod || c.authorUserId === me.id)).map((c) => {
      const o = clone(c);
      const hidden = hiddenAuthor.get(c.workId);
      if (hidden && c.authorUserId === hidden) o.authorUserId = 'anon:' + c.workId;
      if (!isMod) { delete o.originalBody; delete o.editHistory; delete o.deleteReason; delete o.holdReason; }
      if (o.deletedAt && !isMod) { o.notes = []; o.summary = null; o.rubricScores = null; }
      return o;
    });
    const commentById = new Map(s.comments.map((c) => [c.id, c]));

    // Accounts: the full list for administrators, just names for everyone else
    let users;
    if (can('manageAccounts')) {
      users = s.users.map(clone);
    } else {
      const ids = new Set([me.id]);
      comments.forEach((c) => ids.add(c.authorUserId));
      s.claims.forEach((c) => ids.add(c.userId));
      s.rubrics.forEach((r) => ids.add(r.createdBy));
      users = s.users.filter((u) => ids.has(u.id)).map((u) => (u.id === me.id ? clone(u) : publicUser(u)));
    }

    // Replace a person's ID with the stand-in when they are the hidden author of that work
    function maskActor(id, workId) {
      const hidden = workId && hiddenAuthor.get(workId);
      return hidden && id === hidden ? 'anon:' + workId : id;
    }
    function workIdForTarget(type, id) {
      if (type === 'work') return id;
      if (type === 'comment') { const c = commentById.get(id); return c && c.workId; }
      return null;
    }

    const out = {
      signedIn: true,
      currentUserId: me.id,
      users,
      works,
      comments,
      versions: s.versions.filter((v) => visibleIds.has(v.workId)).map((v) => ({
        id: v.id, workId: v.workId, versionNumber: v.versionNumber, createdAt: v.createdAt, note: v.note, format: v.format,
        fileName: hiddenAuthor.has(v.workId) ? null : v.fileName
      })),
      flags: s.flags.filter((f) => visibleIds.has(f.workId) && (isMod || (workById.get(f.workId) || {}).authorUserId === me.id)),
      commentReports: (isMod ? s.commentReports : s.commentReports.filter((r) => r.reporterUserId === me.id)).map((r) => {
        const c = commentById.get(r.commentId);
        return Object.assign({}, r, { reporterUserId: maskActor(r.reporterUserId, c && c.workId) });
      }),
      applications: can('reviewApplications') ? s.applications : s.applications.filter((a) => a.userId === me.id),
      audit: can('viewAudit') ? s.audit.slice(0, 2000).map((a) => {
        const wid = workIdForTarget(a.targetType, a.targetId);
        return Object.assign({}, a, { actorUserId: maskActor(a.actorUserId, wid) });
      }) : [],
      notifications: s.notifications.filter((n) => n.userId === me.id).slice(0, 200),
      claims: s.claims.filter((c) => visibleIds.has(c.workId) && new Date(c.expiresAt).getTime() > Date.now()),
      rubrics: s.rubrics,
      tags: s.tags,
      keywords: can('limitedSettings') ? s.keywords : [],
      settings,
      notifPrefs: { [me.id]: s.notifPrefs[me.id] || {} },
      reviewDrafts: { [me.id]: s.reviewDrafts[me.id] || {} },
      helpful: s.helpful,
      consentGiven: { [me.id]: !!s.consentGiven[me.id] },
      pendingTransfer: s.pendingTransfer && (can('transferAdvisor') || s.pendingTransfer.toUserId === me.id) ? s.pendingTransfer : null
    };
    return out;
  }

  WL.snapshot = { forUser: build };
})(window.WL);
