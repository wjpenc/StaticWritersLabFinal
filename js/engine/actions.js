/* ============================================================
   engine/actions.js - every change anyone can make to the site.

   The pages ask for an action by name (WL.store.act('approveWork',
   ...)). Each action below checks that the current account is
   allowed to do it and that what was sent makes sense, before
   changing anything. Every administrative action writes an
   audit entry. If an action fails partway, nothing is changed.
   ============================================================ */
window.WL = window.WL || {};

(function (WL) {
  'use strict';

  const db = WL.db;
  const rules = WL.rules;
  const screening = WL.screening;
  const uploads = WL.uploads;
  const { audit, notify, notifyAdmins, now } = WL.events;

  class ActionError extends Error {
    constructor(message, status) { super(message); this.status = status || 400; }
  }
  const fail = (msg, status) => { throw new ActionError(msg, status); };
  const denied = () => fail('You don’t have permission to do that.', 403);

  /* ---------------- Input helpers ---------------- */

  function text(v, { name, min = 0, max = 2000, required = false } = {}) {
    const s = String(v == null ? '' : v).replace(/\r\n/g, '\n').trim();
    if ((required || min > 0) && s.length < Math.max(min, 1)) fail((name || 'This field') + (min > 1 ? ' needs at least ' + min + ' characters.' : ' is required.'));
    if (s.length > max) fail((name || 'This field') + ' can be at most ' + max + ' characters.');
    return s;
  }
  const bool = (v) => v === true || v === 'true' || v === 1;

  /* ---------------- Lookups ---------------- */

  const find = (list, id) => list.find((x) => x.id === id) || null;
  const userById = (s, id) => find(s.users, id);
  function mustWork(s, id) { return find(s.works, id) || fail('That piece of writing no longer exists.', 404); }
  function mustComment(s, id) { return find(s.comments, id) || fail('That comment no longer exists.', 404); }
  function mustUser(s, id) { return userById(s, id) || fail('That account no longer exists.', 404); }

  function paragraphs(body) {
    return String(body || '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  }

  /* ---------------- The action table ---------------- */

  const A = {};

  /* ----- Consent and notifications (any account) ----- */

  A.giveConsent = ({ s, me }) => {
    s.consentGiven[me.id] = true;
    audit(s, me.id, 'consent.given', 'user', me.id, 'Accepted the submission terms.');
  };

  A.setNotifPref = ({ s, me }, group, on) => {
    const g = text(group, { max: 30, required: true });
    if (!['comment', 'work', 'application', 'report', 'role', 'flag', 'account'].includes(g)) fail('Unknown notification type.');
    s.notifPrefs[me.id] = s.notifPrefs[me.id] || {};
    s.notifPrefs[me.id][g] = bool(on);
  };

  A.markRead = ({ s, me }, id) => {
    const n = s.notifications.find((x) => x.id === id && x.userId === me.id);
    if (n && !n.readAt) n.readAt = now();
  };

  A.markAllRead = ({ s, me }) => {
    s.notifications.forEach((n) => { if (n.userId === me.id && !n.readAt) n.readAt = now(); });
  };

  /* ----- Submissions ----- */

  function screen(s, parts) {
    if (!s.settings.autoScreening) return [];
    return screening.screenText(parts.filter(Boolean).join('\n\n'), s.keywords);
  }

  function addFlags(s, workId, findings) {
    findings.forEach((f) => s.flags.unshift({
      id: db.nextId('f'), workId, category: f.category, severity: f.severity, source: f.source,
      matchedExcerpt: f.matchedExcerpt, matchedTerms: f.matchedTerms || [], createdAt: now(), resolved: false
    }));
  }

  A.createWork = ({ s, me, can }, data) => {
    if (!can('upload')) denied();
    data = data || {};
    if (s.settings.requireConsent && !s.consentGiven[me.id]) fail('Accept the submission terms first.');
    const title = text(data.title, { name: 'Title', required: true, max: 150 });
    const description = text(data.description, { name: 'Context for reviewers', max: 1500 });
    if (!rules.GENRES.includes(data.genre)) fail('Choose a genre.');
    const feedbackFocus = rules.FEEDBACK_FOCUS.includes(data.feedbackFocus) ? data.feedbackFocus : 'General impressions';
    const tags = (Array.isArray(data.tags) ? data.tags : []).filter((t) => s.tags.includes(t)).slice(0, 6);

    const up = data.uploadId ? uploads.get(data.uploadId, me.id) : null;
    if (data.uploadId && !up) fail('Your uploaded file expired. Choose it again.');
    let body = text(data.body, { name: 'The text', max: 200000 });
    if (up && !body) body = up.text;
    if (!up && body.length < 40) fail('Upload a file or paste at least a paragraph of text.');

    const today = s.works.filter((w) => w.authorUserId === me.id && Date.now() - new Date(w.createdAt).getTime() < 24 * 3600 * 1000).length;
    if (today >= (s.settings.uploadsPerDay || 5)) fail('You can submit ' + s.settings.uploadsPerDay + ' pieces a day. Try again tomorrow.', 429);

    const findings = screen(s, [title, description, body, up && up.hiddenText])
      .concat(up ? screening.screenStructure({ embeddedImageCount: up.embeddedImageCount, likelyScan: up.likelyScan }) : []);
    const holds = findings.some((f) => f.severity === 'high' || f.severity === 'medium');

    const id = db.nextId('w');
    const files = up ? uploads.commit(up, id, 1) : { originalFileKey: null, publishedFileKey: null };
    const w = {
      id, authorUserId: me.id, title, description, genre: data.genre, tags, feedbackFocus,
      status: holds ? 'flagged' : 'pending',
      createdAt: now(), moderatedAt: null, moderatedBy: null, withdrawnAt: null, denialReason: null,
      originalFileName: up ? up.originalName : null,
      format: up ? up.ext : 'text', fileSize: up ? up.size : body.length,
      body, hasEmbeddedImages: !!(up && up.embeddedImageCount),
      strippedMetadata: up ? up.strippedMetadata : [],
      originalFileKey: files.originalFileKey, publishedFileKey: files.publishedFileKey,
      needsAttention: false
    };
    s.works.unshift(w);
    addFlags(s, id, findings);
    s.versions.push({
      id: db.nextId('v'), workId: id, versionNumber: 1, fileName: w.originalFileName,
      originalFileKey: w.originalFileKey, publishedFileKey: w.publishedFileKey, format: w.format,
      createdAt: now(), note: 'Original submission'
    });
    audit(s, me.id, 'work.submit', 'work', id, null);
    notifyAdmins(s, 'work.new', 'New submission awaiting review', '"' + title + '" entered the queue.', '#/queue', 'notifyAdminNewSubmission', me.id);
    if (findings.some((f) => f.severity === 'high')) {
      notifyAdmins(s, 'flag.high', 'High-severity flag raised', '"' + title + '" was held from publication pending review.', '#/queue', 'notifyAdminHighSeverity', me.id);
    }
    return { workId: id, status: w.status, findings };
  };

  function moderatable(ctx, workId) {
    const { s, me, can } = ctx;
    if (!can('moderate')) denied();
    const w = mustWork(s, workId);
    if (w.authorUserId === me.id) fail('You can’t moderate your own writing. Another officer or the advisor has to.', 403);
    return w;
  }

  A.approveWork = (ctx, workId, note) => {
    const { s, me } = ctx;
    const w = moderatable(ctx, workId);
    if (!['pending', 'flagged', 'changes_requested', 'denied'].includes(w.status)) fail('This piece is not waiting for a decision.');
    const reason = text(note, { name: 'Note', max: 1000 });
    const open = s.flags.filter((f) => f.workId === w.id && !f.resolved);
    if (open.some((f) => f.severity !== 'low') && reason.length < 5) fail('This piece has open flags. Say why it is fine to publish.');
    w.status = 'approved'; w.moderatedAt = now(); w.moderatedBy = me.id; w.denialReason = null;
    if (!w.publishedAt) w.publishedAt = now();
    open.forEach((f) => { f.resolved = true; f.resolvedBy = me.id; f.resolvedAt = now(); f.resolveNote = reason || 'Cleared on approval.'; });
    audit(s, me.id, 'work.approve', 'work', w.id, reason || null);
    notify(s, w.authorUserId, 'work.approved', 'Your submission was approved', '"' + w.title + '" is now visible to other users.', '#/work/' + w.id);
  };

  A.denyWork = (ctx, workId, reason) => {
    const { s, me } = ctx;
    const w = moderatable(ctx, workId);
    const r = text(reason, { name: 'The reason', min: 5, max: 1000 });
    w.status = 'denied'; w.moderatedAt = now(); w.moderatedBy = me.id; w.denialReason = r;
    audit(s, me.id, 'work.deny', 'work', w.id, r);
    notify(s, w.authorUserId, 'work.denied', 'Your submission was not approved', '"' + w.title + '" — reason: ' + r, '#/mywork');
  };

  A.requestChanges = (ctx, workId, reason) => {
    const { s, me } = ctx;
    const w = moderatable(ctx, workId);
    const r = text(reason, { name: 'What should change', min: 5, max: 1000 });
    w.status = 'changes_requested'; w.moderatedAt = now(); w.moderatedBy = me.id; w.denialReason = r;
    audit(s, me.id, 'work.request_changes', 'work', w.id, r);
    notify(s, w.authorUserId, 'work.changes', 'Changes requested on your submission', '"' + w.title + '" — ' + r, '#/mywork');
  };

  A.clearFlag = (ctx, flagId, note) => {
    const { s, me } = ctx;
    const f = find(s.flags, flagId) || fail('That flag no longer exists.', 404);
    moderatable(ctx, f.workId);
    const r = text(note, { name: 'The reason', min: 3, max: 1000 });
    f.resolved = true; f.resolvedBy = me.id; f.resolvedAt = now(); f.resolveNote = r;
    audit(s, me.id, 'flag.clear', 'work', f.workId, r);
  };

  A.markNeedsAttention = ({ s, me, can }, workId, on) => {
    if (!can('moderate')) denied();
    const w = mustWork(s, workId);
    w.needsAttention = bool(on);
    audit(s, me.id, w.needsAttention ? 'work.prioritise' : 'work.unprioritise', 'work', w.id, null);
  };

  function ownWork(s, me, workId) {
    const w = mustWork(s, workId);
    if (w.authorUserId !== me.id) denied();
    return w;
  }

  A.withdrawWork = ({ s, me }, workId) => {
    const w = ownWork(s, me, workId);
    if (w.status === 'withdrawn') return;
    w.status = 'withdrawn'; w.withdrawnAt = now();
    audit(s, me.id, 'work.withdraw', 'work', w.id, null);
  };

  A.restoreWork = ({ s, me, can }, workId) => {
    if (!can('upload')) denied();
    const w = ownWork(s, me, workId);
    if (w.status !== 'withdrawn') fail('Only withdrawn work can be restored.');
    if (w.deletionRequestedAt) fail('You asked for this piece to be deleted, so it can’t be restored.');
    w.status = 'pending'; w.withdrawnAt = null; w.moderatedAt = null; w.moderatedBy = null;
    audit(s, me.id, 'work.resubmit', 'work', w.id, 'Author restored a withdrawn submission to the queue.');
    notifyAdmins(s, 'work.new', 'Resubmitted work awaiting review', '"' + w.title + '" was returned to the queue.', '#/queue', 'notifyAdminNewSubmission', me.id);
  };

  A.requestDeletion = ({ s, me }, workId, reason) => {
    const w = ownWork(s, me, workId);
    const r = text(reason, { name: 'Reason', max: 1000 });
    w.status = 'withdrawn'; w.withdrawnAt = w.withdrawnAt || now();
    w.deletionRequestedAt = now(); w.deletionReason = r || null;
    audit(s, me.id, 'work.deletion_requested', 'work', w.id, r || null);
    notifyAdmins(s, 'work.deletion', 'Deletion request received',
      'An author asked for a submission to be permanently deleted. The retention policy applies.', '#/queue', 'notifyAdminNewSubmission', me.id);
  };

  A.addVersion = ({ s, me, can }, workId, data) => {
    if (!can('upload')) denied();
    const w = ownWork(s, me, workId);
    if (w.deletionRequestedAt) fail('You asked for this piece to be deleted.');
    data = data || {};
    const up = data.uploadId ? uploads.get(data.uploadId, me.id) : null;
    if (data.uploadId && !up) fail('Your uploaded file expired. Choose it again.');
    let body = text(data.body, { name: 'The text', max: 200000 });
    if (up && !body) body = up.text;
    if (!up && body.length < 40) fail('Upload the revised file or paste the revised text.');
    const keep = bool(data.keepFeedback);
    const n = s.versions.filter((v) => v.workId === w.id).length + 1;
    const files = up ? uploads.commit(up, w.id, n) : { originalFileKey: null, publishedFileKey: null };

    s.versions.push({
      id: db.nextId('v'), workId: w.id, versionNumber: n, fileName: up ? up.originalName : null,
      originalFileKey: files.originalFileKey, publishedFileKey: files.publishedFileKey, format: up ? up.ext : 'text',
      createdAt: now(), note: keep ? 'Revision — feedback on the earlier version kept.' : 'Revision — earlier feedback set aside by the author.'
    });
    w.body = body;
    w.originalFileName = up ? up.originalName : null;
    w.originalFileKey = files.originalFileKey; w.publishedFileKey = files.publishedFileKey;
    w.format = up ? up.ext : 'text'; w.fileSize = up ? up.size : body.length;
    w.strippedMetadata = up ? up.strippedMetadata : [];
    w.hasEmbeddedImages = !!(up && up.embeddedImageCount);
    if (!keep) s.comments.forEach((c) => { if (c.workId === w.id && !c.deletedAt) c.archivedVersion = true; });
    // Old flags were about old text; screen the new version afresh
    s.flags.forEach((f) => { if (f.workId === w.id && !f.resolved) { f.resolved = true; f.resolveNote = 'Superseded by a new version.'; f.resolvedAt = now(); } });
    const findings = screen(s, [w.title, w.description, body, up && up.hiddenText])
      .concat(up ? screening.screenStructure({ embeddedImageCount: up.embeddedImageCount, likelyScan: up.likelyScan }) : []);
    addFlags(s, w.id, findings);
    w.status = findings.some((f) => f.severity !== 'low') ? 'flagged' : 'pending';
    w.moderatedAt = null; w.moderatedBy = null; w.denialReason = null; w.withdrawnAt = null;
    audit(s, me.id, 'work.new_version', 'work', w.id, keep ? 'Feedback retained.' : 'Feedback set aside.');
    notifyAdmins(s, 'work.new', 'Revised submission awaiting review', '"' + w.title + '" has a new version in the queue.', '#/queue', 'notifyAdminNewSubmission', me.id);
  };

  /* ----- Comments ----- */

  function visibleWork(ctx, workId) {
    const w = mustWork(ctx.s, workId);
    if (!rules.canViewWork(ctx.me, w, ctx.s.settings)) fail('That piece of writing no longer exists.', 404);
    return w;
  }

  function onProbation(s, me, role) {
    if (!s.settings.probationaryComments || role !== 'reviewer' || !me.reviewerSince) return false;
    const prior = s.comments.filter((c) => c.authorUserId === me.id && !c.deletedAt && !c.parentCommentId && !c.heldForApproval).length;
    return prior < (s.settings.probationCommentCount || 3);
  }

  function postComment(ctx, w, body, parentCommentId, extra) {
    const { s, me, can } = ctx;
    if (!can('comment', { work: w })) denied();
    if (w.status !== 'approved') fail('Comments open once a piece is approved.');
    if (parentCommentId) {
      const parent = mustComment(s, parentCommentId);
      if (parent.workId !== w.id) fail('That reply doesn’t belong to this piece.');
    } else if (w.authorUserId === me.id) {
      // Authors reply to feedback; they don't review their own work
      fail('You can reply to feedback on your own work, but not review it.');
    }
    const role = rules.effectiveRole(me, s.settings);
    const probation = !parentCommentId && onProbation(s, me, role);
    const findings = screen(s, [body]);
    const screenHold = findings.some((f) => f.severity === 'high');
    const c = Object.assign({
      id: db.nextId('c'), workId: w.id, authorUserId: me.id, authorRoleAtTime: role,
      parentCommentId: parentCommentId || null, body,
      createdAt: now(), editedAt: null, deletedAt: null,
      heldForApproval: probation || screenHold,
      holdReason: screenHold ? 'Automated screening: ' + findings.filter((f) => f.severity === 'high').map((f) => f.category).join(', ') : (probation ? 'New reviewer probation' : null)
    }, extra || {});
    s.comments.push(c);
    audit(s, me.id, 'comment.create', 'comment', c.id, null);
    if (c.heldForApproval) {
      notifyAdmins(s, 'comment.probation', screenHold ? 'A comment was held by screening' : 'Probationary comment awaiting approval',
        screenHold ? 'Automated screening held a comment for a person to read.' : 'A newly approved reviewer left a comment that is held for review.',
        '#/reports', 'notifyAdminCommentReported', me.id);
    } else if (w.authorUserId !== me.id) {
      notify(s, w.authorUserId, 'comment.new', 'New feedback on "' + w.title + '"',
        rules.roleLabel(role) + ' left ' + (parentCommentId ? 'a reply' : 'feedback') + ' on your submission.', '#/work/' + w.id);
    } else if (parentCommentId) {
      const parent = find(s.comments, parentCommentId);
      if (parent && parent.authorUserId !== me.id) {
        notify(s, parent.authorUserId, 'comment.new', 'The author replied to your feedback', 'On "' + w.title + '".', '#/work/' + w.id);
      }
    }
    return c;
  }

  A.addComment = (ctx, workId, body, parentCommentId) => {
    const w = visibleWork(ctx, workId);
    const min = parentCommentId ? 2 : 25;
    const b = text(body, { name: 'Your comment', min, max: 5000 });
    return { commentId: postComment(ctx, w, b, parentCommentId || null).id };
  };

  function ownEditableComment(ctx, commentId) {
    const { s, me } = ctx;
    const c = mustComment(s, commentId);
    if (c.authorUserId !== me.id || c.deletedAt) denied();
    const windowMs = (s.settings.commentEditWindowMinutes || 30) * 60 * 1000;
    if (Date.now() - new Date(c.createdAt).getTime() > windowMs) {
      fail('Comments can only be edited for ' + (s.settings.commentEditWindowMinutes || 30) + ' minutes after posting.');
    }
    return c;
  }

  function recordEdit(c, newBody) {
    c.editHistory = c.editHistory || [];
    c.editHistory.push({ body: c.body, summary: c.summary || undefined, at: now() });
    c.body = newBody; c.editedAt = now();
  }

  A.editComment = (ctx, commentId, body) => {
    const c = ownEditableComment(ctx, commentId);
    recordEdit(c, text(body, { name: 'Your comment', min: c.parentCommentId ? 2 : 25, max: 5000 }));
    audit(ctx.s, ctx.me.id, 'comment.edit', 'comment', c.id, null);
  };

  function reviewSummary(summary) {
    summary = summary || {};
    return {
      working: text(summary.working, { name: 'What’s working', max: 3000 }),
      unclear: text(summary.unclear, { name: 'What’s unclear', max: 3000 }),
      suggestion: text(summary.suggestion, { name: 'One concrete suggestion', min: 10, max: 3000 })
    };
  }
  const composeReviewBody = (m) => 'What is working: ' + m.working + '\n\nWhat is unclear: ' + m.unclear + '\n\nOne concrete suggestion: ' + m.suggestion;

  A.editReview = (ctx, commentId, summary) => {
    const c = ownEditableComment(ctx, commentId);
    const m = reviewSummary(summary);
    recordEdit(c, composeReviewBody(m));
    c.summary = m;
    audit(ctx.s, ctx.me.id, 'comment.edit', 'comment', c.id, null);
  };

  A.approveHeldComment = ({ s, me, can }, commentId) => {
    if (!can('deleteComment')) denied();
    const c = mustComment(s, commentId);
    if (!c.heldForApproval) return;
    c.heldForApproval = false; c.releasedBy = me.id; c.releasedAt = now();
    audit(s, me.id, 'comment.approve', 'comment', c.id, 'Held comment released.');
    const w = find(s.works, c.workId);
    if (w && w.authorUserId !== c.authorUserId) {
      notify(s, w.authorUserId, 'comment.new', 'New feedback on "' + w.title + '"', 'A reviewer left feedback on your submission.', '#/work/' + c.workId);
    }
  };

  A.deleteComment = ({ s, me, can }, commentId, reason) => {
    if (!can('deleteComment')) denied();
    const c = mustComment(s, commentId);
    if (c.deletedAt) return;
    const r = text(reason, { name: 'The reason', min: 3, max: 1000 });
    c.deletedAt = now(); c.deletedBy = me.id; c.deleteReason = r;
    c.originalBody = c.body; c.body = '[removed]';
    c.heldForApproval = false;
    audit(s, me.id, 'comment.delete', 'comment', c.id, r);
    notify(s, c.authorUserId, 'comment.deleted', 'A comment you wrote was removed', 'Reason given: ' + r, '#/notifications');
  };

  A.reportComment = (ctx, commentId, reason) => {
    const { s, me, can } = ctx;
    if (!can('reportComment')) denied();
    const c = mustComment(s, commentId);
    visibleWork(ctx, c.workId);
    if (c.authorUserId === me.id) fail('You can’t report your own comment.');
    const r = text(reason, { name: 'The reason', min: 5, max: 1500 });
    if (s.commentReports.some((x) => x.commentId === c.id && x.reporterUserId === me.id && x.status === 'open')) fail('You already reported this comment. An officer will look at it.');
    s.commentReports.unshift({
      id: db.nextId('cr'), commentId: c.id, reporterUserId: me.id, reason: r,
      status: 'open', createdAt: now(), resolvedBy: null, resolvedAt: null
    });
    audit(s, me.id, 'comment.report', 'comment', c.id, r);
    notifyAdmins(s, 'comment.reported', 'A comment was reported', 'Reason given: ' + (r.length > 90 ? r.slice(0, 89) + '…' : r), '#/reports', 'notifyAdminCommentReported', me.id);
    notify(s, me.id, 'report.received', 'Your report was received', 'An officer or the advisor will review the comment you reported.', '#/notifications');
  };

  A.resolveReport = ({ s, me, can }, reportId, resolution) => {
    if (!can('deleteComment')) denied();
    const r = find(s.commentReports, reportId) || fail('That report no longer exists.', 404);
    const res = text(resolution, { name: 'The outcome', min: 3, max: 1000 });
    r.status = 'resolved'; r.resolvedBy = me.id; r.resolvedAt = now(); r.resolution = res;
    audit(s, me.id, 'report.resolve', 'comment', r.commentId, res);
    notify(s, r.reporterUserId, 'report.resolved', 'Your report was resolved', res, '#/notifications');
  };

  /* ----- Margin reviews ----- */

  function reviewable(ctx, workId) {
    const { me, can } = ctx;
    if (!can('commentAnywhere')) denied();
    const w = visibleWork(ctx, workId);
    if (w.status !== 'approved') fail('Only approved pieces can be reviewed.');
    if (w.authorUserId === me.id) fail('You can’t review your own writing.');
    return w;
  }

  function drafts(s, me, workId) {
    s.reviewDrafts[me.id] = s.reviewDrafts[me.id] || {};
    s.reviewDrafts[me.id][workId] = s.reviewDrafts[me.id][workId] || [];
    return s.reviewDrafts[me.id][workId];
  }

  const NOTE_TAGS = ['working', 'unclear', 'suggest'];

  A.addDraftNote = (ctx, workId, note) => {
    const w = reviewable(ctx, workId);
    note = note || {};
    const paras = paragraphs(w.body);
    const para = parseInt(note.para, 10);
    if (!(para >= 0 && para < paras.length)) fail('That highlight doesn’t match the text. Try selecting it again.');
    const quote = text(note.quote, { name: 'The highlight', required: true, max: 600 });
    const squash = (x) => x.replace(/\s+/g, ' ');
    if (!squash(paras[para]).includes(squash(quote))) fail('That highlight doesn’t match the text. Try selecting it again.');
    if (!NOTE_TAGS.includes(note.tag)) fail('Tag the note as working, unclear or suggest.');
    const list = drafts(ctx.s, ctx.me, w.id);
    if (list.length >= 60) fail('That’s a lot of notes. Finish this review first.');
    const n = { id: db.nextId('nt'), para, quote, tag: note.tag, text: text(note.text, { name: 'The note', required: true, max: 1500 }) };
    list.push(n);
    return { noteId: n.id };
  };

  A.updateDraftNote = (ctx, workId, noteId, value) => {
    reviewable(ctx, workId);
    const n = drafts(ctx.s, ctx.me, workId).find((x) => x.id === noteId) || fail('That note no longer exists.', 404);
    n.text = text(value, { name: 'The note', required: true, max: 1500 });
  };

  A.removeDraftNote = (ctx, workId, noteId) => {
    const list = drafts(ctx.s, ctx.me, workId);
    ctx.s.reviewDrafts[ctx.me.id][workId] = list.filter((x) => x.id !== noteId);
  };

  A.sendReview = (ctx, workId, summary, rubricScores) => {
    const { s, me } = ctx;
    const w = reviewable(ctx, workId);
    const m = reviewSummary(summary);
    let scores = null;
    const rubric = s.rubrics.find((r) => r.genre === w.genre);
    if (rubric && Array.isArray(rubricScores)) {
      scores = rubric.criteria.map((crit, i) => {
        const v = parseInt(rubricScores[i] && rubricScores[i].score, 10);
        return { criterion: crit, score: v >= 0 && v <= 4 ? v : 0 };
      });
    }
    const notes = drafts(s, me, w.id).slice();
    const c = postComment(ctx, w, composeReviewBody(m), null, { kind: 'review', notes, summary: m, rubricScores: scores });
    s.reviewDrafts[me.id][w.id] = [];
    // Finishing a review releases your claim on the piece
    s.claims = s.claims.filter((cl) => !(cl.workId === w.id && cl.userId === me.id));
    return { commentId: c.id, held: c.heldForApproval };
  };

  A.replyToNote = (ctx, workId, reviewId, noteId, body) => {
    const w = visibleWork(ctx, workId);
    const review = mustComment(ctx.s, reviewId);
    if (review.workId !== w.id) fail('That reply doesn’t belong to this piece.');
    if (noteId && !(review.notes || []).some((n) => n.id === noteId)) fail('That note no longer exists.', 404);
    const b = text(body, { name: 'Your reply', min: 2, max: 3000 });
    const c = postComment(ctx, w, b, review.id, { noteId: noteId || null });
    return { commentId: c.id };
  };

  A.toggleHelpful = ({ s, me }, noteId) => {
    const review = s.comments.find((c) => (c.notes || []).some((n) => n.id === noteId));
    if (!review) fail('That note no longer exists.', 404);
    const w = mustWork(s, review.workId);
    if (w.authorUserId !== me.id) fail('Only the writer can mark a note helpful.', 403);
    if (s.helpful[noteId]) delete s.helpful[noteId]; else s.helpful[noteId] = true;
  };

  /* ----- Claims ----- */

  A.claimWork = (ctx, workId) => {
    const { s, me } = ctx;
    const w = reviewable(ctx, workId);
    const live = s.claims.filter((c) => c.workId === w.id && new Date(c.expiresAt).getTime() > Date.now());
    if (live.some((c) => c.userId !== me.id)) fail('Another reviewer already claimed this piece.');
    if (live.length) return;
    if (s.claims.filter((c) => c.userId === me.id && new Date(c.expiresAt).getTime() > Date.now()).length >= 5) {
      fail('You already have 5 pieces claimed. Finish or release one first.');
    }
    s.claims = s.claims.filter((c) => new Date(c.expiresAt).getTime() > Date.now());
    s.claims.push({ id: db.nextId('cl'), workId: w.id, userId: me.id, createdAt: now(), expiresAt: new Date(Date.now() + 48 * 3600000).toISOString() });
  };

  A.releaseClaim = ({ s, me }, workId) => {
    s.claims = s.claims.filter((c) => !(c.workId === workId && c.userId === me.id));
  };

  /* ----- Reviewer applications ----- */

  A.submitApplication = ({ s, me, can }, data) => {
    if (!can('applyReviewer')) denied();
    if (rules.roleRank(rules.effectiveRole(me, s.settings)) >= 2) fail('You are already a reviewer.');
    if (s.applications.some((a) => a.userId === me.id && a.status === 'pending')) fail('Your application is already waiting for a decision.');
    data = data || {};
    s.applications.unshift({
      id: db.nextId('ra'), userId: me.id, status: 'pending', createdAt: now(),
      gradeLevel: me.gradeLevel,
      englishCourse: text(data.englishCourse, { name: 'English course', required: true, max: 120 }),
      teacherReference: text(data.teacherReference, { name: 'Teacher reference', max: 120 }) || null,
      statement: text(data.statement, { name: 'Your statement', min: 50, max: 3000 })
    });
    me.reviewerStatus = 'pending';
    audit(s, me.id, 'application.submit', 'user', me.id, null);
    notifyAdmins(s, 'application.new', 'New reviewer application',
      me.gradeLevel ? 'A grade ' + me.gradeLevel + ' student applied to be a reviewer.' : 'A new reviewer application arrived.',
      '#/applications', 'notifyAdminNewApplication', me.id);
  };

  A.decideApplication = ({ s, me, can }, appId, decision, reason) => {
    if (!can('reviewApplications')) denied();
    const a = find(s.applications, appId) || fail('That application no longer exists.', 404);
    if (a.userId === me.id) fail('You can’t decide your own application.', 403);
    if (a.status !== 'pending') fail('That application was already decided.');
    if (!['approved', 'rejected'].includes(decision)) fail('Choose approve or reject.');
    const r = decision === 'rejected' ? text(reason, { name: 'The reason', min: 5, max: 1500 }) : text(reason, { max: 1500 });
    a.status = decision; a.decidedAt = now(); a.decidedBy = me.id; a.decisionReason = r || 'Approved.';
    const u = userById(s, a.userId);
    if (u) {
      if (decision === 'approved') {
        if (rules.roleRank(u.role) < 2) u.role = 'reviewer';
        u.reviewerStatus = 'approved'; u.reviewerSince = now(); u.roleExpiresAt = s.settings.roleExpiresOn;
      } else {
        u.reviewerStatus = 'rejected'; a.mayReapply = true;
      }
    }
    audit(s, me.id, 'application.' + (decision === 'approved' ? 'approve' : 'reject'), 'user', a.userId, r || null);
    notify(s, a.userId, 'application.decided',
      decision === 'approved' ? 'Your reviewer application was approved' : 'Your reviewer application was not approved',
      decision === 'approved' ? 'You can now leave feedback on any approved submission.' : r + ' You may reapply next semester.',
      '#/notifications');
  };

  /* ----- Accounts ----- */

  const rankOf = (s, u) => rules.roleRank(rules.effectiveRole(u, s.settings));

  // Officers may act on students and reviewers; the advisor on anyone but themselves
  function manageable(ctx, userId) {
    const { s, me, can } = ctx;
    if (!can('manageAccounts')) denied();
    const u = mustUser(s, userId);
    if (u.id === me.id) fail('You can’t do that to your own account.', 403);
    if (!(rankOf(s, me) >= 4 || rankOf(s, u) < rankOf(s, me))) fail('Only the advisor can change another officer’s or teacher’s account.', 403);
    if (u.isPrimaryAdvisor && !me.isPrimaryAdvisor) fail('Only the primary advisor can change that account.', 403);
    return u;
  }

  A.setReviewerStatus = (ctx, userId, grant, reason) => {
    const { s, me } = ctx;
    if (!ctx.can('revokeReviewer')) denied();
    const u = manageable(ctx, userId);
    const r = text(reason, { name: 'The reason', min: 3, max: 1000 });
    if (bool(grant)) {
      u.reviewerStatus = 'approved';
      if (rules.roleRank(u.role) < 2) u.role = 'reviewer';
      u.reviewerSince = now(); u.roleExpiresAt = s.settings.roleExpiresOn;
      audit(s, me.id, 'reviewer.grant', 'user', u.id, r);
      notify(s, u.id, 'role.changed', 'You are now a reviewer', r, '#/notifications');
    } else {
      u.reviewerStatus = 'revoked';
      if (u.role === 'reviewer') u.role = 'student';
      s.claims = s.claims.filter((c) => c.userId !== u.id);
      audit(s, me.id, 'reviewer.revoke', 'user', u.id, r);
      notify(s, u.id, 'role.changed', 'Your reviewer status was revoked', r, '#/notifications');
    }
  };

  A.setAdminStatus = (ctx, userId, grant, reason) => {
    const { s, me, can } = ctx;
    if (!can('grantAdmin')) denied();
    const u = manageable(ctx, userId);
    if (u.role === 'advisor') fail('Teacher accounts are already administrators.');
    const r = text(reason, { name: 'The reason', min: 3, max: 1000 });
    if (bool(grant)) {
      u.role = 'officer'; u.reviewerStatus = 'approved'; u.reviewerSince = u.reviewerSince || now();
      u.roleExpiresAt = s.settings.roleExpiresOn;
      audit(s, me.id, 'admin.grant', 'user', u.id, r);
      notify(s, u.id, 'role.changed', 'You are now an officer', r, '#/notifications');
    } else {
      u.role = u.reviewerStatus === 'approved' ? 'reviewer' : 'student';
      audit(s, me.id, 'admin.revoke', 'user', u.id, r);
      notify(s, u.id, 'role.changed', 'Officer status removed', r, '#/notifications');
    }
  };

  // Give another account full permissions (co-advisor), or take them away.
  // Only an advisor can do this. Any approved account can be made one.
  A.setTeacherStatus = (ctx, userId, grant, reason) => {
    const { s, me, can } = ctx;
    if (!can('grantAdmin')) denied();
    const u = manageable(ctx, userId);
    const r = text(reason, { name: 'The reason', min: 3, max: 1000 });
    if (bool(grant)) {
      u.role = 'advisor'; u.reviewerStatus = 'approved'; u.roleExpiresAt = null;
      audit(s, me.id, 'teacher.grant', 'user', u.id, r);
      notify(s, u.id, 'role.changed', 'You are now a Writers Lab advisor', r, '#/notifications');
    } else {
      if (u.isPrimaryAdvisor) fail('Transfer the primary advisor role first.');
      u.role = 'student'; u.reviewerStatus = 'none';
      audit(s, me.id, 'teacher.revoke', 'user', u.id, r);
      notify(s, u.id, 'role.changed', 'Advisor access removed', r, '#/notifications');
    }
  };

  A.setSuspended = (ctx, userId, suspend, reason) => {
    const { s, me } = ctx;
    const u = manageable(ctx, userId);
    const r = text(reason, { name: 'The reason', min: 3, max: 1000 });
    if (u.isPrimaryAdvisor && bool(suspend)) fail('The primary advisor can’t be suspended.');
    u.suspendedAt = bool(suspend) ? now() : null;
    u.suspendReason = bool(suspend) ? r : null;
    if (bool(suspend)) s.claims = s.claims.filter((c) => c.userId !== u.id);
    audit(s, me.id, bool(suspend) ? 'account.suspend' : 'account.reinstate', 'user', u.id, r);
    notify(s, u.id, 'account.status', bool(suspend) ? 'Your account was suspended' : 'Your account was reinstated', r, '#/notifications');
  };

  A.renewRole = (ctx, userId) => {
    const { s, me } = ctx;
    const u = manageable(ctx, userId);
    if (u.role === 'officer' && !ctx.can('grantAdmin')) fail('Only the advisor can renew an officer.', 403);
    u.roleExpiresAt = s.settings.roleExpiresOn; u.renewalRequestedAt = null;
    audit(s, me.id, 'role.renew', 'user', u.id, 'Elevated role re-confirmed for the current school year.');
    notify(s, u.id, 'role.changed', 'Your role was renewed', 'Re-confirmed through ' + new Date(u.roleExpiresAt).toDateString() + '.', '#/notifications');
  };

  A.expireRole = (ctx, userId) => {
    const { s, me } = ctx;
    const u = manageable(ctx, userId);
    if (u.role === 'officer' && !ctx.can('grantAdmin')) fail('Only the advisor can end an officer role.', 403);
    if (u.role === 'advisor') fail('Teacher roles don’t expire.');
    u.role = 'student'; u.reviewerStatus = 'none'; u.roleExpiresAt = null;
    audit(s, me.id, 'role.expire', 'user', u.id, 'Elevated role allowed to lapse at annual review.');
    notify(s, u.id, 'role.changed', 'Your elevated role has ended', 'Roles lapse at the end of each school year. You can reapply.', '#/notifications');
  };

  A.requestRenewal = ({ s, me }) => {
    const role = rules.effectiveRole(me, s.settings);
    if (!['reviewer', 'officer'].includes(me.role)) fail('Only reviewers and officers renew their roles.');
    me.renewalRequestedAt = now();
    audit(s, me.id, 'role.renewal_request', 'user', me.id, 'Asked for their ' + rules.roleLabel(me.role).toLowerCase() + ' role to be renewed.');
    notifyAdmins(s, 'role.renewal', me.displayName + ' asked to renew their ' + rules.roleLabel(me.role).toLowerCase() + ' role',
      'Re-confirm it in the annual role review.' + (role !== me.role ? ' (It has already lapsed.)' : ''), '#/accounts', null, me.id);
  };

  /* ----- Primary advisor transfer (two-step) ----- */

  A.proposeTransfer = ({ s, me, can }, toUserId, reason) => {
    if (!can('transferAdvisor') || !me.isPrimaryAdvisor) fail('Only the primary advisor can hand over the role.', 403);
    const to = mustUser(s, toUserId);
    if (to.id === me.id) fail('Choose another teacher.');
    if (to.role !== 'advisor' || !rules.isActive(to)) fail('The primary advisor role can only go to another active teacher account.');
    const r = text(reason, { name: 'The reason', min: 3, max: 1000 });
    s.pendingTransfer = { fromUserId: me.id, toUserId: to.id, reason: r, createdAt: now() };
    audit(s, me.id, 'advisor.transfer_proposed', 'user', to.id, r);
    notify(s, to.id, 'advisor.transfer', 'You have been offered the primary advisor role',
      me.displayName + ' proposed handing the primary advisor role to you. Nothing changes until you accept.', '#/accounts');
  };

  A.cancelTransfer = ({ s, me }) => {
    const t = s.pendingTransfer;
    if (!t) return;
    if (t.fromUserId !== me.id && t.toUserId !== me.id) denied();
    audit(s, me.id, t.toUserId === me.id ? 'advisor.transfer_declined' : 'advisor.transfer_cancelled', 'user', t.toUserId, null);
    s.pendingTransfer = null;
  };

  A.acceptTransfer = ({ s, me }) => {
    const t = s.pendingTransfer;
    if (!t || t.toUserId !== me.id) fail('There is no transfer waiting for you.');
    const from = userById(s, t.fromUserId);
    if (from) from.isPrimaryAdvisor = false;
    me.isPrimaryAdvisor = true; me.role = 'advisor';
    // Never allow zero primary advisors
    if (!s.users.some((u) => u.isPrimaryAdvisor)) fail('Transfer would leave the site without a primary advisor.');
    audit(s, me.id, 'advisor.transfer_accepted', 'user', me.id, 'Primary advisor role transferred and accepted.');
    if (from) notify(s, from.id, 'advisor.transfer', 'Primary advisor transfer completed', me.displayName + ' accepted the primary advisor role.', '#/accounts');
    s.pendingTransfer = null;
  };

  /* ----- Settings, tags, keywords, rubrics ----- */

  const SETTING_TYPES = {
    officersCanSeeAuthors: 'bool', probationaryComments: 'bool', showFeedbackScaffold: 'bool',
    requireConsent: 'bool', autoScreening: 'bool', roleExpiryEnabled: 'bool',
    notifyAdminNewSubmission: 'bool', notifyAdminNewApplication: 'bool', notifyAdminHighSeverity: 'bool',
    notifyAdminCommentReported: 'bool',
    probationCommentCount: [1, 20], minCommentLength: [0, 1000], maxFileSizeMB: [1, 50],
    uploadsPerDay: [1, 50], commentEditWindowMinutes: [0, 1440],
    roleExpiresOn: 'date'
  };

  A.setSetting = ({ s, me, can }, key, value, reason) => {
    const type = SETTING_TYPES[key];
    if (!type) fail('Unknown setting.');
    if (!(can('fullSettings') || (can('limitedSettings') && rules.OFFICER_SETTINGS.includes(key)))) denied();
    let v;
    if (type === 'bool') v = bool(value);
    else if (Array.isArray(type)) {
      v = parseInt(value, 10);
      if (!(v >= type[0] && v <= type[1])) fail('Choose a value from ' + type[0] + ' to ' + type[1] + '.');
    } else if (type === 'date') {
      const d = new Date(value);
      if (isNaN(d.getTime())) fail('That date isn’t valid.');
      v = d.toISOString();
    }
    s.settings[key] = v;
    audit(s, me.id, 'settings.change', 'setting', key, text(reason, { max: 300 }) || ('Set to ' + JSON.stringify(v) + '.'));
  };

  A.addTag = ({ s, me, can }, name) => {
    if (!can('limitedSettings')) denied();
    const t = text(name, { name: 'The tag', required: true, max: 40 });
    if (s.tags.includes(t)) return;
    if (s.tags.length >= 80) fail('The tag list is full. Remove an old tag first.');
    s.tags.push(t);
    audit(s, me.id, 'settings.tag_add', 'setting', 'tags', 'Added tag "' + t + '" to the controlled vocabulary.');
  };

  A.removeTag = ({ s, me, can }, name) => {
    if (!can('limitedSettings')) denied();
    s.tags = s.tags.filter((t) => t !== name);
    audit(s, me.id, 'settings.tag_remove', 'setting', 'tags', 'Removed tag "' + String(name).slice(0, 40) + '".');
  };

  A.addKeyword = ({ s, me, can }, word) => {
    if (!can('limitedSettings')) denied();
    const k = text(word, { name: 'The keyword', min: 2, max: 60 });
    if (s.keywords.includes(k)) return;
    if (s.keywords.length >= 300) fail('The keyword list is full.');
    s.keywords.push(k);
    audit(s, me.id, 'settings.keyword_add', 'setting', 'keywords', 'Added a word to the school keyword list.');
  };

  A.removeKeyword = ({ s, me, can }, word) => {
    if (!can('limitedSettings')) denied();
    s.keywords = s.keywords.filter((k) => k !== word);
    audit(s, me.id, 'settings.keyword_remove', 'setting', 'keywords', 'Removed a word from the school keyword list.');
  };

  A.addRubric = ({ s, me, can }, genre, criteria) => {
    if (!can('fullSettings')) denied();
    if (!rules.GENRES.includes(genre)) fail('Choose a genre.');
    const list = (Array.isArray(criteria) ? criteria : []).map((c) => text(c, { name: 'Each question', max: 200 })).filter(Boolean).slice(0, 10);
    if (!list.length) fail('Add at least one question.');
    s.rubrics = s.rubrics.filter((r) => r.genre !== genre);
    s.rubrics.push({ id: db.nextId('rb'), genre, criteria: list, createdBy: me.id, createdAt: now() });
    audit(s, me.id, 'rubric.save', 'setting', 'rubrics', 'Saved a ' + list.length + '-point rubric for ' + genre + '.');
  };

  A.removeRubric = ({ s, me, can }, id) => {
    if (!can('fullSettings')) denied();
    const r = find(s.rubrics, id);
    if (!r) return;
    s.rubrics = s.rubrics.filter((x) => x.id !== id);
    audit(s, me.id, 'rubric.remove', 'setting', 'rubrics', 'Removed the rubric for ' + r.genre + '.');
  };

  /* ---------------- Running an action ---------------- */

  // Actions a suspended account may still use
  const ALWAYS_ALLOWED = new Set(['markRead', 'markAllRead', 'setNotifPref']);

  function run(name, me, args) {
    const fn = Object.prototype.hasOwnProperty.call(A, name) ? A[name] : null;
    if (!fn) throw new ActionError('Unknown action.', 404);
    if (!rules.isActive(me) && !ALWAYS_ALLOWED.has(name)) {
      throw new ActionError('Your account is suspended. You can still read approved work.', 403);
    }
    // Work on a copy, so a failed check halfway through changes nothing
    const before = JSON.stringify(db.state);
    try {
      return db.mutate((s) => {
        const meNow = userById(s, me.id);
        meNow.lastActiveAt = now();
        const ctx = { s, me: meNow, can: (cap, c) => rules.can(meNow, cap, c, s.settings) };
        return fn(ctx, ...(Array.isArray(args) ? args : [])) || null;
      });
    } catch (e) {
      db.replace(JSON.parse(before));
      throw e;
    }
  }

  WL.engine = { run, ActionError };
})(window.WL);
