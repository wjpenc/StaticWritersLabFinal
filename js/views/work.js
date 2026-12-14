/* ============================================================
   views/work.js - the Reading view.
   The piece is set as a page; reviewers highlight a passage,
   tag it working / unclear / suggest, and the note sits in the
   margin beside the line. "Finish review" turns the notes into
   a three-part summary that is sent to the author.
   ============================================================ */
window.WL = window.WL || {}; WL.views = WL.views || {};

(function (WL) {
  'use strict';
  var h = WL.h, ui = WL.ui, A = WL.actions;

  var TAGS = {
    working: { label: '✓ Working', plural: 'Working', title: 'What’s working' },
    unclear: { label: '? Unclear', plural: 'Unclear', title: 'What’s unclear' },
    suggest: { label: '→ Suggest', plural: 'Suggestions', title: 'One concrete suggestion' }
  };

  // View state that lives outside the store: it is about this screen, not the data
  var rd = { workId: null, bar: null, composer: null, focus: null, rubric: false, reply: null, editReview: null, progress: {} };

  function resetFor(id) {
    if (rd.workId === id) return;
    rd.workId = id; rd.bar = null; rd.composer = null; rd.focus = null; rd.rubric = false; rd.reply = null; rd.editReview = null;
  }

  function paragraphs(w) {
    return String(w.body || '').split(/\n\s*\n/).map(function (p) { return p.trim(); }).filter(Boolean);
  }

  function rubricFor(genre) {
    var list = WL.store.state.rubrics || [];
    for (var i = 0; i < list.length; i++) if (list[i].genre === genre) return list[i];
    return null;
  }

  function noteTag(tag, solid) {
    return h('span.note-tag.' + tag + (solid ? '.solid' : ''), null, TAGS[tag].label);
  }

  // Everyone gets the cleaned copy; the original (with metadata) is only for
  // people allowed to see who wrote it. WL.store.download checks which.
  function downloadPublished(w, original) {
    var file = WL.store.download(w.id, original);
    if (!file) { ui.toast('You can’t download that copy.', 'error'); return; }
    var a = h('a', { href: file.url, download: file.name });
    document.body.appendChild(a); a.click(); a.remove();
  }

  /* ---------------- Who wrote what ---------------- */

  function shownName(c, w) {
    var author = WL.user(c.authorUserId);
    if (c.authorUserId === w.authorUserId && !WL.canSeeAuthorOf(w)) return 'Author';
    if (c.authorUserId === w.authorUserId) return (author ? author.displayName : 'Author') + ' (author)';
    return author ? author.displayName : 'Unknown';
  }

  /* ---------------- Report dialog ---------------- */

  function reportDialog(commentId) {
    var REASONS = ['Unkind or about me, not my writing', 'Off-topic or spam', 'Could reveal who I am', 'Something else'];
    var picked = REASONS[0];
    var more = h('textarea.input', { rows: 3, placeholder: 'Tell us more (required)', id: 'report-more' });
    var err = h('div.hint', { style: 'color:var(--red);display:none' }, 'Add a sentence so the officer knows what happened.');
    ui.modal({
      title: 'Report this comment',
      body: h('div', null,
        h('div', { role: 'radiogroup', 'aria-label': 'Reason' }, REASONS.map(function (r, i) {
          return h('label.radio', null,
            h('input', { type: 'radio', name: 'report-reason', checked: i === 0, onchange: function () { picked = r; } }), r);
        })),
        h('div.mt8', null, more), err,
        h('div.hint', null, 'An officer will look at it, and you’ll be told when it’s handled.')),
      footer: [
        h('button.btn', { type: 'button', onclick: ui.closeModal }, 'Cancel'),
        h('button.btn.btn-primary', {
          type: 'button',
          onclick: function () {
            var v = more.value.trim();
            if (!v) { err.style.display = 'block'; more.focus(); return; }
            ui.closeModal();
            A.reportComment(commentId, picked + ' — ' + v).then(function (r) { if (r.ok) ui.toast('Report sent. You’ll be told when an officer has handled it.'); });
          }
        }, 'Send report')
      ]
    });
  }

  /* ---------------- Finish review ---------------- */

  function finishDialog(w) {
    var S = WL.store.state;
    var me = WL.me();
    var notes = WL.draftNotes(w.id);
    var rubric = rubricFor(w.genre);
    var scores = {};
    function pull(tag) { return notes.filter(function (n) { return n.tag === tag; }); }
    function joined(tag) { return pull(tag).map(function (n) { return n.text; }).join(' '); }

    var fWork = h('textarea.input', { rows: 2, id: 'fin-working', value: joined('working') });
    var fUnclear = h('textarea.input', { rows: 2, id: 'fin-unclear', value: joined('unclear') });
    var fSuggest = h('textarea.input', { rows: 2, id: 'fin-suggest', value: joined('suggest'), placeholder: 'One thing the writer could do in the next draft' });
    var err = h('div.hint', { style: 'color:var(--red);display:none' }, '');
    var checks = ['Points to specific lines', 'About the writing, not the writer', 'Answers what the author asked for'];
    var checked = {};

    var priorCount = S.comments.filter(function (c) { return c.authorUserId === me.id && !c.deletedAt; }).length;
    var onProbation = S.settings.probationaryComments && WL.effectiveRole(me) === 'reviewer' && me.reviewerSince &&
      WL.daysBetween(me.reviewerSince, new Date().toISOString()) < 400 && priorCount < S.settings.probationCommentCount;

    function field(label, el, tag, required) {
      var n = pull(tag).length;
      return h('div.field', null,
        h('label.lbl', { for: el.id }, label,
          n ? h('span.pulled', null, WL.plural(n, 'note') + ' pulled in') : null,
          required ? h('span.req-pill', null, 'required') : null),
        el);
    }

    function rateRow(crit, i) {
      var pick = h('span.pick', { role: 'radiogroup', 'aria-label': crit });
      function draw() {
        WL.clear(pick);
        [1, 2, 3, 4].forEach(function (v) {
          pick.appendChild(h('button' + ((scores[i] || 0) >= v ? '.on' : ''), {
            type: 'button', 'aria-label': crit + ': ' + v + ' of 4', 'aria-pressed': (scores[i] || 0) >= v ? 'true' : 'false',
            onclick: function () { scores[i] = v; draw(); }
          }));
        });
      }
      draw();
      return h('div.rate', null, h('span', null, crit.length > 34 ? crit.slice(0, 32) + '…' : crit), pick);
    }

    function send(force) {
      var summary = { working: fWork.value.trim(), unclear: fUnclear.value.trim(), suggestion: fSuggest.value.trim() };
      if (!summary.suggestion) {
        err.textContent = 'A review needs at least one concrete suggestion the writer can act on.';
        err.style.display = 'block'; fSuggest.focus(); return;
      }
      var total = (summary.working + summary.unclear + summary.suggestion).length;
      if (!force && total < S.settings.minCommentLength) {
        err.textContent = 'This review is only ' + total + ' characters. Very short feedback is rarely useful. Add something specific, or press Send again to send it anyway.';
        err.style.display = 'block'; sendBtn.onclick = function () { send(true); }; return;
      }
      var rs = rubric ? rubric.criteria.map(function (c, i) { return { criterion: c, score: scores[i] || 0 }; }) : null;
      ui.closeModal();
      A.sendReview(w.id, summary, rs).then(function (r) { if (r.ok) ui.toast(r.result && r.result.held ? 'Sent. An officer reads it before the author sees it.' : 'Review sent to the author.'); });
    }

    var sendBtn = h('button.btn.btn-primary', { type: 'button', onclick: function () { send(false); } }, 'Send to author');

    ui.modal({
      title: 'Finish your review',
      wide: true,
      body: h('div', null,
        h('div.steps.mb16', null, h('span', null, '✓ Notes'), h('span.on', null, '● Summary'), h('span', null, '○ Send')),
        h('div.finish', null,
          h('div', null,
            field('What’s working', fWork, 'working'),
            field('What’s unclear', fUnclear, 'unclear'),
            field('One concrete suggestion', fSuggest, 'suggest', true),
            err,
            onProbation ? h('div.margin-hint.mt16', null, h('span.dot', null, 'i'),
              'Your first ' + S.settings.probationCommentCount + ' reviews are read by an officer before the author sees them.') : null),
          h('div', null,
            rubric ? h('div.side-box', null,
              h('h4', null, w.genre + ' rubric'),
              h('div.small.muted', null, 'Attached by ' + WL.userName(rubric.createdBy)),
              rubric.criteria.map(rateRow)) : null,
            h('div.side-box', null,
              h('h4', null, 'Before you send'),
              checks.map(function (c, i) {
                return h('label.checkline', { style: 'margin:8px 0 0;font-size:13.5px' },
                  h('input', { type: 'checkbox', onchange: function (e) { checked[i] = e.target.checked; } }), c);
              }))))),
      footer: [
        h('button.btn', { type: 'button', onclick: ui.closeModal, style: 'margin-right:auto' }, 'Back to reading'),
        sendBtn
      ]
    });
  }

  /* ---------------- Margin notes ---------------- */

  function publishedNotes(reviews) {
    var out = [];
    reviews.forEach(function (rv) {
      (rv.notes || []).forEach(function (n) { out.push({ note: n, review: rv }); });
    });
    return out;
  }

  function noteCard(entry, w, comments) {
    var n = entry.note, rv = entry.review;
    var me = WL.me();
    var isOwner = me && w.authorUserId === me.id;
    var S = WL.store.state;
    var replies = comments.filter(function (c) { return c.parentCommentId === rv.id && c.noteId === n.id && !c.deletedAt; });
    var canReply = WL.can('comment', { work: w });
    var focus = rd.focus === n.id;
    var helpful = S.helpful && S.helpful[n.id];

    var replyBox = rd.reply === n.id ? (function () {
      var ta = h('textarea.input', { rows: 2, placeholder: isOwner ? 'Ask a follow-up as Author…' : 'Reply…', 'aria-label': 'Reply to note' });
      setTimeout(function () { ta.focus(); }, 0);
      return h('div.reply', null, ta, h('div.btn-row.mt8', null,
        h('button.btn.btn-primary.btn-sm', { type: 'button', onclick: function () {
          if (!ta.value.trim()) return;
          A.replyToNote(w.id, rv.id, n.id, ta.value.trim()).then(function (r) { if (r.ok) { rd.reply = null; ui.toast('Reply posted.'); WL.render(); } });
        } }, 'Post'),
        h('button.btn.btn-sm', { type: 'button', onclick: function () { rd.reply = null; WL.render(); } }, 'Cancel')));
    })() : null;

    return h('div.note' + (focus ? '.focus' : ''), {
      'data-note': n.id,
      onmouseenter: function () { var m = document.querySelector('mark[data-note="' + n.id + '"]'); if (m) m.classList.add('focus'); },
      onmouseleave: function () { var m = document.querySelector('mark[data-note="' + n.id + '"]'); if (m) m.classList.remove('focus'); }
    },
      h('div.who', null, noteTag(n.tag), ui.roleBadge(rv.authorRoleAtTime), h('span', null, shownName(rv, w))),
      h('div.tx', { style: 'margin-top:6px' }, n.text),
      replies.map(function (r) {
        return h('div.reply', null, h('div.who', null, h('b', { style: 'color:var(--ink)' }, shownName(r, w)), h('span', null, WL.fmtAgo(r.createdAt))),
          h('div.tx', null, r.body));
      }),
      replyBox,
      rd.reply !== n.id ? h('div.acts', null,
        canReply ? h('button', { type: 'button', onclick: function () { rd.reply = n.id; WL.render(); } }, isOwner ? 'Reply as Author' : 'Reply') : null,
        isOwner ? h('button' + (helpful ? '.on' : ''), { type: 'button', 'aria-pressed': helpful ? 'true' : 'false', onclick: function () { A.toggleHelpful(n.id); } }, helpful ? 'Helpful ✓' : 'Helpful') : null,
        rv.authorUserId !== (me && me.id) ? h('button', { type: 'button', onclick: function () { reportDialog(rv.id); } }, 'Report') : null) : null);
  }

  function draftCard(n, w) {
    var editing = rd.composer && rd.composer.editId === n.id;
    if (editing) return composerCard(w);
    return h('div.note' + (rd.focus === n.id ? '.focus' : ''), { 'data-note': n.id },
      h('div.who', null, noteTag(n.tag)),
      h('div.q', null, '“' + WL.truncate(n.quote, 90) + '”'),
      h('div.tx', null, n.text),
      h('div.acts', null,
        h('button', { type: 'button', onclick: function () { rd.composer = { editId: n.id, para: n.para, quote: n.quote, tag: n.tag, text: n.text }; WL.render(); } }, 'Edit'),
        h('button', { type: 'button', onclick: function () { A.removeDraftNote(w.id, n.id); } }, 'Remove')));
  }

  function composerCard(w) {
    var c = rd.composer;
    var ta = h('textarea.input', {
      rows: 3, id: 'note-text', value: c.text || '', 'aria-label': 'Note text',
      placeholder: c.tag === 'working' ? 'What works here, and why?' : c.tag === 'unclear' ? 'What lost you here?' : 'What could the writer try?'
    });
    setTimeout(function () { ta.focus(); }, 0);
    function save() {
      var v = ta.value.trim();
      if (!v) { ui.toast('Write the note first.', 'warn'); return; }
      if (c.editId) A.updateDraftNote(w.id, c.editId, v);
      else A.addDraftNote(w.id, { para: c.para, quote: c.quote, tag: c.tag, text: v });
      rd.composer = null; WL.render();
    }
    ta.addEventListener('keydown', function (e) { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save(); });
    return h('div.note.editing', null,
      h('div.who', null,
        Object.keys(TAGS).map(function (t) {
          return h('button.note-tag.' + t + (t === c.tag ? '.solid' : ''), {
            type: 'button', style: 'cursor:pointer', 'aria-pressed': t === c.tag ? 'true' : 'false',
            onclick: function () { c.text = ta.value; c.tag = t; WL.render(); }
          }, TAGS[t].label);
        })),
      h('div.q', null, '“' + WL.truncate(c.quote, 90) + '”'),
      ta,
      h('div.spread.mt8', null,
        h('span.small.muted', null, 'Tagged to your highlight'),
        h('div.btn-row', null,
          h('button.btn.btn-sm', { type: 'button', onclick: function () { rd.composer = null; WL.render(); } }, 'Cancel'),
          h('button.btn.btn-primary.btn-sm', { type: 'button', onclick: save }, 'Save note'))));
  }

  /* ---------------- Page text with highlights ---------------- */

  function paraEl(text, i, marks, selectable) {
    // marks: [{id, tag, quote, draft}] - render the first occurrence of each quote
    var spans = [];
    marks.forEach(function (m) {
      var at = text.indexOf(m.quote);
      if (at < 0 || !m.quote) return;
      var end = at + m.quote.length;
      for (var k = 0; k < spans.length; k++) if (at < spans[k].end && end > spans[k].start) return; // no overlaps
      spans.push({ start: at, end: end, m: m });
    });
    spans.sort(function (a, b) { return a.start - b.start; });
    var kids = [], pos = 0;
    spans.forEach(function (s) {
      if (s.start > pos) kids.push(text.slice(pos, s.start));
      kids.push(h('mark.hl.' + s.m.tag + (s.m.draft ? '.draft' : '') + (rd.focus === s.m.id ? '.focus' : ''), {
        'data-note': s.m.id, title: TAGS[s.m.tag].plural + ' note',
        onclick: function (e) {
          e.stopPropagation(); rd.focus = s.m.id; WL.render();
          setTimeout(function () { var el = document.querySelector('.note[data-note="' + s.m.id + '"]'); if (el && window.innerWidth <= 1100) el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 30);
        }
      }, text.slice(s.start, s.end)));
      pos = s.end;
    });
    if (pos < text.length) kids.push(text.slice(pos));
    return h('p.para' + (selectable ? '.selectable' : ''), { 'data-i': String(i) }, kids);
  }

  function onSelect() {
    var sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    var text = sel.toString().replace(/\s+/g, ' ').trim();
    if (text.length < 2) return;
    var a = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentNode);
    var b = sel.focusNode && (sel.focusNode.nodeType === 1 ? sel.focusNode : sel.focusNode.parentNode);
    var pa = a && a.closest && a.closest('.para'), pb = b && b.closest && b.closest('.para');
    if (!pa || pa !== pb) { ui.toast('Highlight within one paragraph at a time.', 'warn'); return; }
    var paraText = pa.textContent;
    if (paraText.indexOf(text) < 0) text = sel.toString().trim();
    if (text.length > 280) text = text.slice(0, 280);
    var r = sel.getRangeAt(0).getBoundingClientRect();
    rd.bar = { para: Number(pa.getAttribute('data-i')), quote: text,
      x: r.left + window.scrollX + r.width / 2, y: r.top + window.scrollY - 46 };
    rd.composer = null;
    WL.render();
  }

  /* ---------------- Margin alignment ---------------- */

  var marginObserver = null;
  var laying = false;

  function layoutMargin() {
    if (laying) return;
    laying = true;
    try { doLayout(); } finally { laying = false; }
  }

  function doLayout() {
    var margin = document.querySelector('.margin[data-align]');
    var page = document.querySelector('.page');
    if (!margin || !page) return;
    var groups = margin.querySelectorAll('[data-for]');
    if (window.innerWidth <= 1100) {
      margin.style.height = ''; groups.forEach(function (g) { g.style.position = ''; g.style.top = ''; });
      return;
    }
    var base = margin.getBoundingClientRect().top;
    var y = 0;
    groups.forEach(function (g) {
      var target = g.getAttribute('data-for') === 'top' ? 0
        : (function () { var p = page.querySelector('.para[data-i="' + g.getAttribute('data-for') + '"]'); return p ? p.getBoundingClientRect().top - base : y; })();
      var top = Math.max(target, y);
      g.style.position = 'absolute'; g.style.left = '0'; g.style.right = '0'; g.style.top = top + 'px';
      y = top + g.offsetHeight + 12;
    });
    margin.style.position = 'relative';
    margin.style.height = Math.max(y, page.offsetHeight) + 'px';
  }

  function updateProgress() {
    var page = document.querySelector('.page');
    var bar = document.querySelector('.progress .tr span');
    var lbl = document.querySelector('.progress .pl');
    if (!page || !bar || !rd.workId) return;
    var r = page.getBoundingClientRect();
    var seen = Math.min(r.height, Math.max(0, window.innerHeight - r.top));
    var pct = Math.round(100 * seen / Math.max(1, r.height));
    rd.progress[rd.workId] = Math.max(rd.progress[rd.workId] || 0, Math.min(100, pct));
    bar.style.width = rd.progress[rd.workId] + '%';
    if (lbl) lbl.textContent = 'Read ' + rd.progress[rd.workId] + '%';
  }

  window.addEventListener('scroll', updateProgress, { passive: true });
  window.addEventListener('resize', function () { layoutMargin(); updateProgress(); });

  /* ---------------- Review cards below the page ---------------- */

  function reviewCard(c, w, comments) {
    var me = WL.me();
    var isAdmin = WL.can('moderate');
    var isMine = me && c.authorUserId === me.id;
    var isOwner = me && w.authorUserId === me.id;
    var S = WL.store.state;
    var withinEdit = isMine && !c.deletedAt && WL.hoursBetween(c.createdAt, new Date().toISOString()) < 24;
    var replies = comments.filter(function (x) { return x.parentCommentId === c.id && !x.noteId; });
    var openReport = S.commentReports.some(function (r) { return r.commentId === c.id && r.status === 'open'; });
    var author = WL.user(c.authorUserId);

    var body;
    if (c.deletedAt) {
      body = h('div.comment-body.muted', null, 'This review was removed by an officer.',
        isAdmin ? h('div.mt8', null, ui.alert('warn', 'Reason recorded: ' + c.deleteReason)) : null);
    } else if (rd.editReview === c.id) {
      var sm = c.summary || { working: '', unclear: '', suggestion: c.body };
      var a = h('textarea.input', { rows: 2, value: sm.working }), b = h('textarea.input', { rows: 2, value: sm.unclear }), d = h('textarea.input', { rows: 2, value: sm.suggestion });
      body = h('div.stack', { style: 'gap:8px' },
        h('label.lbl', null, 'What’s working'), a, h('label.lbl', null, 'What’s unclear'), b, h('label.lbl', null, 'One concrete suggestion'), d,
        h('div.btn-row', null,
          h('button.btn.btn-primary.btn-sm', { type: 'button', onclick: function () {
            var p = c.summary ? A.editReview(c.id, { working: a.value.trim(), unclear: b.value.trim(), suggestion: d.value.trim() })
              : A.editComment(c.id, d.value.trim());
            p.then(function (r) { if (r.ok) { rd.editReview = null; ui.toast('Review updated.'); WL.render(); } });
          } }, 'Save'),
          h('button.btn.btn-sm', { type: 'button', onclick: function () { rd.editReview = null; WL.render(); } }, 'Cancel')));
    } else if (c.summary) {
      body = h('dl.sum', null,
        h('dt', null, 'What’s working'), h('dd', null, c.summary.working || '—'),
        h('dt', null, 'What’s unclear'), h('dd', null, c.summary.unclear || '—'),
        h('dt', null, 'Suggestion'), h('dd', null, c.summary.suggestion));
    } else {
      body = h('div.comment-body', null, c.body);
    }

    var acts = [];
    if (!c.deletedAt && rd.editReview !== c.id) {
      if (WL.can('comment', { work: w })) acts.push(h('button.btn-link', { type: 'button', onclick: function () { rd.reply = rd.reply === c.id ? null : c.id; WL.render(); } }, isOwner ? 'Reply as Author' : 'Reply'));
      if (withinEdit) acts.push(h('button.btn-link', { type: 'button', onclick: function () { rd.editReview = c.id; WL.render(); } }, 'Edit'));
      if (!isMine) acts.push(h('button.btn-link', { type: 'button', onclick: function () { reportDialog(c.id); } }, 'Report'));
      if (isAdmin) {
        acts.push(h('button.btn-link.danger', { type: 'button', onclick: function () {
          ui.reasonModal({ title: 'Delete this review', danger: true, confirmLabel: 'Delete review',
            intro: 'The review is hidden. The original text and this reason stay in the audit log.', label: 'Reason for deletion',
            onConfirm: function (r) { A.deleteComment(c.id, r).then(function (r) { if (r.ok) ui.toast('Review removed and logged.'); }); } });
        } }, 'Delete'));
        if (author && author.reviewerStatus === 'approved' && WL.roleRank(author.role) === 2) {
          acts.push(h('button.btn-link.danger', { type: 'button', onclick: function () {
            ui.reasonModal({ title: 'Revoke reviewer status', danger: true, confirmLabel: 'Revoke status',
              intro: 'Removes ' + author.displayName + '’s ability to review other students’ work.', label: 'Reason',
              onConfirm: function (r) { A.setReviewerStatus(author.id, false, r).then(function (r) { if (r.ok) ui.toast('Reviewer status revoked.'); }); } });
          } }, 'Revoke reviewer'));
        }
      }
    }

    var replyBox = rd.reply === c.id ? (function () {
      var ta = h('textarea.input', { rows: 3, placeholder: 'Write a reply…', 'aria-label': 'Reply' });
      return h('div.mt8', null, ta, h('div.btn-row.mt8', null,
        h('button.btn.btn-primary.btn-sm', { type: 'button', onclick: function () {
          if (!ta.value.trim()) return; A.addComment(w.id, ta.value.trim(), c.id).then(function (r) { if (r.ok) { rd.reply = null; ui.toast('Reply posted.'); WL.render(); } });
        } }, 'Post reply'),
        h('button.btn.btn-sm', { type: 'button', onclick: function () { rd.reply = null; WL.render(); } }, 'Cancel')));
    })() : null;

    return h('div.review', null,
      h('div.review-head', null,
        WL.avatar(shownName(c, w), c.authorUserId),
        h('span.nm', null, shownName(c, w)),
        ui.roleBadge(c.authorRoleAtTime),
        h('time', { datetime: c.createdAt }, WL.fmtAgo(c.createdAt)),
        c.editedAt ? h('span.small.muted', null, '(edited)') : null,
        c.heldForApproval ? ui.tag('Held for officer approval', 'gold') : null,
        openReport && isAdmin ? ui.tag('Reported', 'red') : null),
      body,
      c.rubricScores && c.rubricScores.length ? h('div.scores', null, c.rubricScores.map(function (s) {
        return h('span', null, WL.truncate(s.criterion, 30),
          h('span.dots', { 'aria-label': s.score + ' of 4' }, [1, 2, 3, 4].map(function (v) { return h('i' + (s.score >= v ? '.on' : '')); })));
      })) : null,
      acts.length ? h('div.comment-actions', null, acts) : null,
      replyBox,
      replies.map(function (r) {
        return h('div.comment.reply', null,
          h('div.comment-head', null, h('span.nm', null, shownName(r, w)), ui.roleBadge(r.authorRoleAtTime), h('time', null, WL.fmtAgo(r.createdAt))),
          h('div.comment-body', null, r.deletedAt ? 'Removed by an officer.' : r.body));
      }));
  }

  /* ---------------- Page ---------------- */

  WL.views.work = function (params) {
    var S = WL.store.state;
    var w = WL.work(params.id);
    if (!w) return h('div.container', null, ui.empty('That piece could not be found', 'It may have been withdrawn by the author.'));

    var isAdmin = WL.can('moderate');
    var me = WL.me();
    var isOwner = me && w.authorUserId === me.id;
    if (w.status !== 'approved' && !isAdmin && !isOwner) {
      return h('div.container', null, ui.empty('This piece is not published', 'Work is visible only after an officer approves it.'));
    }

    resetFor(w.id);
    WL.lastRead = w.id;

    var canNote = WL.can('commentAnywhere') && !isOwner && w.status === 'approved';
    var comments = WL.workComments(w.id).filter(function (c) { return !c.heldForApproval || isAdmin || c.authorUserId === me.id; });
    var reviews = comments.filter(function (c) { return !c.parentCommentId; });
    var live = reviews.filter(function (c) { return !c.deletedAt; });
    var pub = publishedNotes(live);
    var drafts = canNote ? WL.draftNotes(w.id) : [];
    var paras = paragraphs(w);
    var rubric = rubricFor(w.genre);
    var claim = WL.activeClaim(w.id);
    var flags = WL.workFlags(w.id);
    var versions = S.versions.filter(function (v) { return v.workId === w.id; });

    // ----- top bar -----
    var barBtns = [];
    if (rubric && S.settings.showFeedbackScaffold) barBtns.push(h('button.btn.btn-sm', { type: 'button', 'aria-expanded': rd.rubric ? 'true' : 'false', onclick: function () { rd.rubric = !rd.rubric; WL.render(); } }, 'Rubric: ' + w.genre.toLowerCase() + ' ▾'));
    if (canNote) {
      barBtns.push(h('div.progress', null, h('span.pl', null, 'Read ' + (rd.progress[w.id] || 0) + '%'), h('div.tr', null, h('span', { style: 'width:' + (rd.progress[w.id] || 0) + '%' }))));
      if (claim && claim.userId === me.id) barBtns.push(h('button.btn.btn-sm', { type: 'button', onclick: function () { A.releaseClaim(w.id).then(function (r) { if (r.ok) ui.toast('Claim released.'); }); } }, 'Release claim'));
      else barBtns.push(h('button.btn.btn-sm', { type: 'button', disabled: !!claim, onclick: function () { A.claimWork(w.id).then(function (r) { if (r.ok) ui.toast('Claimed for 48 hours.'); }); } }, claim ? 'Claimed by a reviewer' : 'Claim 48 h'));
      barBtns.push(h('button.btn.btn-primary.btn-sm', {
        type: 'button',
        onclick: function () {
          if (!drafts.length) { ui.toast('Highlight a passage and leave at least one note first.', 'warn'); return; }
          finishDialog(w);
        }
      }, 'Finish review' + (drafts.length ? ' (' + drafts.length + ')' : '')));
    }
    if (isAdmin && w.status === 'approved') barBtns.push(h('button.btn.btn-sm', { type: 'button', onclick: function () {
      A.markNeedsAttention(w.id, !w.needsAttention).then(function (r) { if (r.ok) ui.toast(w.needsAttention ? 'Raised on every reviewer’s shelf.' : 'Priority removed.'); });
    } }, w.needsAttention ? 'Remove attention flag' : 'Mark as needing attention'));
    if (isAdmin && (w.status === 'pending' || w.status === 'flagged')) {
      barBtns.push(
        h('button.btn.btn-primary.btn-sm', { type: 'button', onclick: function () { A.approveWork(w.id).then(function (r) { if (r.ok) ui.toast('Approved and published.'); }); } }, 'Approve'),
        h('button.btn.btn-sm', { type: 'button', onclick: function () { ui.reasonModal({ title: 'Request changes', label: 'What should the author change?', confirmLabel: 'Request changes', onConfirm: function (r) { A.requestChanges(w.id, r).then(function (r) { if (r.ok) ui.toast('Returned to the author.'); }); } }); } }, 'Request changes'),
        h('button.btn.btn-danger.btn-sm', { type: 'button', onclick: function () { ui.reasonModal({ title: 'Deny this submission', danger: true, label: 'Reason for denial', confirmLabel: 'Deny', onConfirm: function (r) { A.denyWork(w.id, r).then(function (r) { if (r.ok) ui.toast('Denied. The author was told why.'); }); } }); } }, 'Deny'));
    }
    if (isOwner) {
      barBtns.push(h('button.btn.btn-sm', { type: 'button', onclick: function () { location.hash = '#/mywork'; } }, 'Upload revision'));
      barBtns.push(w.status !== 'withdrawn'
        ? h('button.btn.btn-sm', { type: 'button', onclick: function () {
            ui.confirmModal({ title: 'Withdraw this piece', body: h('p', null, 'It leaves public view immediately. Feedback stays visible to you.'), confirmLabel: 'Withdraw now', danger: true,
              onConfirm: function () { A.withdrawWork(w.id).then(function (r) { if (r.ok) ui.toast('Withdrawn. Nobody else can see it now.'); }); } });
          } }, 'Withdraw')
        : h('button.btn.btn-sm', { type: 'button', onclick: function () { A.restoreWork(w.id).then(function (r) { if (r.ok) ui.toast('Back in the review queue.'); }); } }, 'Restore'));
    }

    var readBar = h('div.read-bar', null,
      h('button.back', { type: 'button', onclick: function () { location.hash = WL.can('commentAnywhere') ? '#/needs-review' : '#/browse'; } }, '← Shelf'),
      h('h1', null, w.title),
      ui.statusTag(w.status),
      h('span.wants', null, 'Wants: ' + (w.feedbackFocus || 'General impressions').toLowerCase()),
      h('span.grow'),
      barBtns);

    var about = h('div.about', null,
      h('span', null, h('b', null, w.genre)),
      h('span', null, 'By ', h('b', null, WL.canSeeAuthorOf(w) ? WL.authorLabel(w) : 'an anonymous author')),
      h('span', null, 'Published ' + WL.fmtDate(w.moderatedAt || w.createdAt)),
      (w.tags || []).length ? h('span.row.wrap', { style: 'gap:6px' }, w.tags.map(function (t) { return ui.writingTag(t); })) : null,
      h('button.btn-link', { type: 'button', onclick: function () { downloadPublished(w); } }, w.hasFile ? 'Download copy' : 'Download text'),
      w.hasOriginal && WL.canSeeAuthorOf(w) && WL.can('moderate') ? h('button.btn-link.small', { type: 'button', onclick: function () { downloadPublished(w, true); } }, 'Original file (admins)') : null);

    // ----- author summary first -----
    var totals = null;
    if (pub.length && (isOwner || isAdmin || !canNote)) {
      totals = h('div.totals', null, ['working', 'unclear', 'suggest'].map(function (t) {
        var list = pub.filter(function (e) { return e.note.tag === t; });
        return h('div.total.' + t, null,
          h('div.k', null, TAGS[t].label.split(' ')[0], ' ' + TAGS[t].plural + ' (' + list.length + ')'),
          h('div.x', null, list.length ? list[0].note.text : 'None yet.'));
      }));
    }

    // ----- page + margin -----
    var marksByPara = {};
    pub.forEach(function (e) { (marksByPara[e.note.para] = marksByPara[e.note.para] || []).push({ id: e.note.id, tag: e.note.tag, quote: e.note.quote }); });
    drafts.forEach(function (n) { (marksByPara[n.para] = marksByPara[n.para] || []).push({ id: n.id, tag: n.tag, quote: n.quote, draft: true }); });
    if (rd.composer && !rd.composer.editId) (marksByPara[rd.composer.para] = marksByPara[rd.composer.para] || []).push({ id: 'new', tag: rd.composer.tag, quote: rd.composer.quote, draft: true });

    var page = h('div.page', { onmouseup: canNote ? onSelect : null },
      paras.length ? paras.map(function (p, i) { return paraEl(p, i, marksByPara[i] || [], canNote); })
        : h('p.para.muted', null, 'No text preview for this file.'));

    var groups = [];
    var topItems = [];
    if (rd.rubric && rubric) topItems.push(h('div.rubric-panel', null,
      h('h4', null, w.genre + ' rubric'), h('div.small.muted', null, 'From ' + WL.userName(rubric.createdBy)),
      h('ul', null, rubric.criteria.map(function (c) { return h('li', null, c); }))));
    if (canNote && !drafts.length && !rd.composer) topItems.push(h('div.margin-hint', null, h('span.dot', null, 'i'),
      'Select any words in the piece, then tag them ✓ Working, ? Unclear or → Suggest. Your note sits here, beside the line.'));
    if (!canNote && !isOwner && !isAdmin && !pub.length) topItems.push(h('div.composer-gate', null,
      'No reviews on this piece yet. ', WL.can('commentAnywhere') ? null : h('span', null, 'Peer reviewers leave notes in this margin. ',
        h('button.btn-link', { type: 'button', onclick: function () { location.hash = '#/apply'; } }, 'Apply to be one'), '.')));
    if (!canNote && !isOwner && !pub.length && WL.can('commentAnywhere') === false && isAdmin) topItems.push(h('div.composer-gate', null, 'No reviews on this piece yet.'));
    if (topItems.length) groups.push(h('div', { 'data-for': 'top', style: 'display:flex;flex-direction:column;gap:12px' }, topItems));

    paras.forEach(function (_, i) {
      var items = [];
      pub.filter(function (e) { return e.note.para === i; }).forEach(function (e) { items.push(noteCard(e, w, comments)); });
      drafts.filter(function (n) { return n.para === i; }).forEach(function (n) { items.push(draftCard(n, w)); });
      if (rd.composer && !rd.composer.editId && rd.composer.para === i) items.push(composerCard(w));
      if (items.length) groups.push(h('div', { 'data-for': String(i), style: 'display:flex;flex-direction:column;gap:10px' }, items));
    });
    var notesCount = pub.length + drafts.length;
    if (notesCount) groups.push(h('div.margin-hint', { 'data-for': String(Math.max(0, paras.length - 1)) }, h('span.dot', null, String(notesCount)),
      WL.plural(notesCount, 'note') + ', each tagged working, unclear or suggest'));

    var margin = h('aside.margin', { 'data-align': '1', 'aria-label': 'Margin notes' }, groups);

    var bar = rd.bar ? h('div.hl-bar', { style: 'left:' + Math.max(8, rd.bar.x - 130) + 'px;top:' + rd.bar.y + 'px', role: 'toolbar', 'aria-label': 'Tag your highlight' },
      Object.keys(TAGS).map(function (t) {
        return h('button', { type: 'button', onclick: function (e) {
          e.stopPropagation();
          rd.composer = { para: rd.bar.para, quote: rd.bar.quote, tag: t, text: '' }; rd.bar = null; WL.render();
        } }, TAGS[t].label);
      }),
      h('button', { type: 'button', 'aria-label': 'Cancel', onclick: function () { rd.bar = null; WL.render(); } }, '×')) : null;

    // ----- admin / owner details -----
    var details = [];
    if (w.denialReason && (isOwner || isAdmin)) details.push(ui.card(h('h3', null, w.status === 'denied' ? 'Why it was denied' : 'Changes requested'), h('p', { style: 'margin:0;line-height:1.7' }, w.denialReason)));
    if (isAdmin && flags.length) details.push(ui.card(h('h3', null, 'Content screening record'), h('div', null, flags.map(function (f) {
      return h('div', { style: 'padding:10px 0;border-bottom:1px solid var(--split)' },
        h('div.row.wrap', { style: 'align-items:center;gap:8px;margin-bottom:6px' }, h('b', null, f.category), ui.severityTag(f.severity), f.resolved ? ui.tag('Cleared', 'green') : ui.tag('Open', 'red')),
        ui.excerpt(f.matchedExcerpt, f.matchedTerms, f.severity));
    }))));
    if (versions.length > 1) details.push(ui.card(h('h3', null, 'Version history'), h('div', null, versions.slice().reverse().map(function (v) {
      return h('div', { style: 'padding:8px 0;border-bottom:1px solid var(--split)' }, ui.tag('Version ' + v.versionNumber, 'grey'), ' ', h('span.small.muted', null, WL.fmtDate(v.createdAt)), h('div.small.mt8', null, v.note));
    }))));

    setTimeout(function () {
      layoutMargin(); updateProgress();
      // Re-align when fonts finish loading or a note changes height
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(layoutMargin);
      if (window.ResizeObserver) {
        if (marginObserver) marginObserver.disconnect();
        marginObserver = new ResizeObserver(function () { layoutMargin(); });
        document.querySelectorAll('.margin[data-align] [data-for], .page').forEach(function (el) { marginObserver.observe(el); });
      }
    }, 0);

    return h('div.container', { onmousedown: function (e) { if (rd.bar && !e.target.closest('.hl-bar')) { rd.bar = null; var b = document.querySelector('.hl-bar'); if (b) b.remove(); } } },
      readBar,
      about,
      totals,
      h('div.desk', null,
        page,
        margin,
        h('section.reviews', null,
          h('h2', null, 'Reviews (' + live.length + ')'),
          reviews.length ? reviews.map(function (c) { return reviewCard(c, w, comments); })
            : h('div.composer-gate', null, canNote ? 'No reviews yet. Yours would be the first.' : 'No reviews yet.'),
          details.length ? h('div.stack.mt24', null, details) : null)),
      bar);
  };
})(window.WL);
