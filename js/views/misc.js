/* ============================================================
   views/misc.js - notification centre, terms, privacy, contact
   ============================================================ */
window.WL = window.WL || {}; WL.views = WL.views || {};

(function (WL) {
  'use strict';
  var h = WL.h, ui = WL.ui, icon = WL.icon, A = WL.actions;

  var NOTIF_STYLE = {
    'work.approved': ['checkCircle', 'var(--green)', 'var(--green-bg)'],
    'work.denied': ['xCircle', 'var(--red)', 'var(--red-bg)'],
    'work.changes': ['edit', 'var(--volcano)', 'var(--volcano-bg)'],
    'work.new': ['inbox', 'var(--blue)', 'var(--blue-light)'],
    'work.deletion': ['trash', 'var(--red)', 'var(--red-bg)'],
    'comment.new': ['msg', 'var(--blue)', 'var(--blue-light)'],
    'comment.deleted': ['trash', 'var(--red)', 'var(--red-bg)'],
    'comment.reported': ['flag', 'var(--volcano)', 'var(--volcano-bg)'],
    'comment.probation': ['clock', 'var(--gold)', 'var(--gold-bg)'],
    'flag.high': ['warn', 'var(--red)', 'var(--red-bg)'],
    'application.new': ['users', 'var(--purple)', 'var(--purple-bg)'],
    'application.decided': ['award', 'var(--green)', 'var(--green-bg)'],
    'role.changed': ['award', 'var(--purple)', 'var(--purple-bg)'],
    'advisor.transfer': ['swap', 'var(--purple)', 'var(--purple-bg)'],
    'account.status': ['lock', 'var(--red)', 'var(--red-bg)'],
    'role.renewal': ['clock', 'var(--gold)', 'var(--gold-bg)'],
    'report.received': ['flag', 'var(--muted)', 'var(--subtle)'],
    'report.resolved': ['checkCircle', 'var(--green)', 'var(--green-bg)']
  };

  function notifRow(n) {
    var s = NOTIF_STYLE[n.type] || ['info', 'var(--blue)', 'var(--blue-light)'];
    return h('div.notif' + (n.readAt ? '' : '.unread'), {
      role: n.link ? 'button' : null,
      tabindex: n.link ? '0' : null,
      style: n.link ? 'cursor:pointer' : null,
      onclick: n.link ? function () { A.markRead(n.id); location.hash = n.link; } : null,
      onkeydown: n.link ? function (e) {
        if (e.key === 'Enter') { A.markRead(n.id); location.hash = n.link; }
      } : null
    },
      h('span.ic', { style: 'background:' + s[2] + ';color:' + s[1] }, icon(s[0], 16)),
      h('div.tx', null,
        h('b', null, n.title),
        h('span', null, n.body)),
      h('time', { datetime: n.createdAt }, WL.fmtAgo(n.createdAt))
    );
  }

  WL.views.notifRow = notifRow;

  WL.views.notifications = function () {
    var S = WL.store.state;
    var me = WL.me();
    var mine = S.notifications.filter(function (n) { return n.userId === me.id; });
    var unread = mine.filter(function (n) { return !n.readAt; }).length;

    return h('div.container.narrow', null,
      h('div.spread.mb8', null,
        h('h1.page-title.with-sub', { style: 'margin-bottom:0' }, 'Notifications'),
        unread ? h('button.btn', {
          type: 'button', onclick: function () { A.markAllRead().then(function (r) { if (r.ok) ui.toast('All marked as read.'); }); }
        }, 'Mark all as read') : null),

      renewalCard(me),
      ui.card(null, mine.length
        ? h('div', null, mine.map(function (n) { return notifRow(n); }))
        : ui.empty('Nothing yet', 'Notifications about your work and your role appear here.')),
      h('div.mt16'),
      prefsCard(me)
    );
  };

  /* ---------------- Role renewal and personal preferences ---------------- */

  function renewalCard(me) {
    var role = WL.effectiveRole(me);
    if (!(role === 'reviewer' || role === 'officer') || !me.roleExpiresAt) return null;
    return h('div.mb16', null, ui.card(h('h3', null, 'Your ' + WL.roleLabel(role).toLowerCase() + ' role expires ' + WL.fmtDate(me.roleExpiresAt)),
      h('div', null,
        h('p.muted', { style: 'line-height:1.75;margin-top:0' },
          'Elevated roles lapse every summer so graduates lose access. If you want to keep your role next year, ask now and the advisor will see it in the annual role review.'),
        me.renewalRequestedAt
          ? ui.alert('success', 'Renewal requested ' + WL.fmtDate(me.renewalRequestedAt) + '. The advisor has been notified.')
          : h('button.btn.btn-primary', {
            type: 'button',
            onclick: function () { A.requestRenewal().then(function (r) { if (r.ok) ui.toast('Renewal request sent to the advisor and officers.'); }); }
          }, 'Ask to renew my role'))));
  }

  var PREF_GROUPS = [
    { key: 'comment', label: 'Feedback on my work', desc: 'New comments and replies on pieces you submitted.' },
    { key: 'work', label: 'Decisions on my submissions', desc: 'Approved, denied or sent back for changes.' },
    { key: 'application', label: 'Reviewer applications', desc: 'Decisions on your application, and new applications if you are an officer.' },
    { key: 'report', label: 'Comment reports', desc: 'Confirmation that a report you made was received and resolved.' },
    { key: 'role', label: 'Role changes and expiry', desc: 'When your role is granted, revoked or about to expire.' },
    { key: 'flag', label: 'High-severity content flags', desc: 'Officers and advisor only.', admin: true }
  ];

  function prefsCard(me) {
    var isAdmin = WL.can('moderate');
    return ui.card(h('h3', null, 'My notification preferences'),
      h('div', null,
        h('p.muted', { style: 'line-height:1.75;margin-top:0' },
          'These apply to your account only. The advisor controls which administrator notifications exist at all in Site Settings.'),
        PREF_GROUPS.filter(function (g) { return !g.admin || isAdmin; }).map(function (g) {
          return ui.switchLine(g.label, g.desc, WL.wantsNotif(me.id, g.key + '.x'), function (v) {
            A.setNotifPref(g.key, v).then(function (r) { if (r.ok) ui.toast(g.label + (v ? ' turned on.' : ' turned off.')); });
          });
        })));
  }

  /* ---------------- Legal pages ---------------- */

  WL.views.terms = function () {
    return h('div.container.narrow', null,
      h('h1.page-title.with-sub', null, 'Terms of Use'),
      ui.card(null, h('div.legal', null,
        h('h2', null, 'Who may use this site'),
        h('p', null, 'The Writers Lab is operated by the school’s National English Honor Society chapter under the supervision of an advisor. Accounts are for current students and staff of the school.'),

        h('h2', null, 'What you may submit'),
        h('p', null, 'Submit your own writing. Do not submit:'),
        h('ul', null,
          h('li', null, 'work that is not yours, or work that copies a published source without attribution;'),
          h('li', null, 'anything that identifies another student by name in a way that would embarrass them, or that discusses a specific classmate’s grades, discipline record or private circumstances;'),
          h('li', null, 'material that would violate the school’s student conduct policy if you said it out loud in a classroom.'),
          h('li', null, 'files in any format other than .docx, .pptx or .pdf.')),
        h('p', null, 'Writing about difficult subjects is not prohibited. Fiction about violence, essays about grief, and honest personal writing all belong here. What matters is the treatment, and a person makes that judgement — not a filter.'),

        h('h2', null, 'Conduct expected of reviewers'),
        h('p', null, 'Feedback is about the writing. A comment that is about the writer rather than the work will be removed.'),
        h('ul', null,
          h('li', null, 'Name something specific that works, and say why.'),
          h('li', null, 'Point at the sentence or paragraph that is unclear, not at the whole piece.'),
          h('li', null, 'Offer one concrete thing the writer could do next.'),
          h('li', null, 'Do not attempt to identify an anonymous author, and do not share what you read here outside the site.')),

        h('h2', null, 'Moderation and enforcement'),
        h('p', null, 'Every submission is read by an officer or the advisor before publication. Denials come with a written reason. Comments may be removed, and reviewer status revoked, with the reason recorded in an audit log that administrators cannot edit.'),
        h('p', null, 'Automated screening flags submissions for human attention. It never rejects anything on its own, and a flag is not an accusation — most flags are ordinary writing.'),

        h('h2', null, 'Your control over your work'),
        h('p', null, 'You keep ownership of everything you write. Submitting it here does not give the school or the club any right to publish it elsewhere. You can withdraw a submission from public view at any time, yourself, without asking anyone. You can request permanent deletion, subject to the retention policy.'),

        h('h2', null, 'Anonymity, and its limits'),
        h('p', null, 'Your name is not shown to other students, and it is not present in the file they can download. Administrators can see it, subject to the site’s author-visibility setting; the advisor always can.'),
        h('p', null, 'The system removes hidden file metadata automatically. It cannot remove your name if you typed it into the body of your document, into a header, or into a footer.'),

        h('h2', null, 'Safety'),
        h('p', null, 'If writing submitted here suggests that a student may be at risk of harm, the advisor will follow the school’s existing reporting obligations. Anonymity on this site does not override those obligations.')
      )));
  };

  WL.views.privacy = function () {
    return h('div.container.narrow', null,
      h('h1.page-title.with-sub', null, 'Privacy Policy'),
      ui.card(null, h('div.legal', null,
        h('h2', null, 'What is collected'),
        h('ul', null,
          h('li', null, h('b', null, 'Account information: '), 'your name, your school email address, your grade level, and your role on the site.'),
          h('li', null, h('b', null, 'Submissions: '), 'the file you upload, the text extracted from it for screening, the title, description and tags you supply, and the identity of the account that submitted it.'),
          h('li', null, h('b', null, 'Comments: '), 'the text you write, the work it is attached to, and the role you held when you wrote it.'),
          h('li', null, h('b', null, 'Administrative records: '), 'every moderation decision, role change and account action, with who did it, when, and the reason given.'),
          h('li', null, h('b', null, 'Activity: '), 'when you last used the site.')),

        h('h2', null, 'Who can see what'),
        h('p', null, 'Author names are stored in the database and shown only to roles permitted to see them. Whether officers — who are students themselves — can see author names is a site setting decided by the advisor.'),
        h('p', null, 'Comment authors are never anonymous to administrators, even on submissions where the writer is. This is deliberate: peer review is where one student writes directly about another student’s work, and someone has to be accountable for what is written.'),
        h('p', null, 'No student data is sold, shared with advertisers, or used to train anything.'),

        h('h2', null, 'Files'),
        h('p', null, 'Two copies of each submission are kept. The original retains its metadata and is reachable only by administrators. The published copy is stripped of document properties, tracked changes and revision history, renamed to a generated identifier, and is the only version other users can download.'),

        h('h2', null, 'How long it is kept'),
        h('p', null, 'Set by the school’s retention policy, which the advisor is responsible for establishing before launch. The decision about what happens to the archive if the program ends is documented in the operations handbook rather than left to whoever is holding the password.'),

        h('h2', null, 'Deleting your data'),
        h('p', null, 'You can withdraw any submission from public view immediately and without approval. You can request permanent deletion through the site; the request and its date are recorded, and the work is withdrawn from view in the meantime.'),
        h('p', null, 'Comments are soft-deleted rather than erased, so that the audit trail behind a moderation decision survives. The text stops being visible to users and remains visible to administrators.'),

        h('h2', null, 'Security'),
        h('ul', null,
          h('li', null, 'Permissions checked on every action. A hidden button is not a permission.'),
          h('li', null, 'Uploaded files validated by content rather than filename, and rejected if they contain macros or scripts.'),
          h('li', null, 'Comment text sanitised before rendering.')),

        h('h2', null, 'Who to contact'),
        h('p', null, 'The advisor is the point of contact for any question about data on this site, including from a parent or guardian.')
      )));
  };

  /* ---------------- Contact (NEHS board) ---------------- */

  var BOARD = [
    ['Advisors', [['Jacquie Carson', 'JCarson@hse.k12.in.us'], ['Asa Suriano', 'asuriano@hse.k12.in.us']]],
    ['President', [['Rahul Mehta', 'rahulmeh000@hsestudents.org']]],
    ['Vice President', [['Will Pence', 'pencewil000@hsestudents.org']]],
    ['Secretary', [['Andrew Butler', 'butleand004@hsestudents.org']]],
    ['Activities Manager', [['Aislin James', 'jamesais000@hsestudents.org']]],
    ['Communications Director', [['Yukthasri Vasa', 'vasayuk000@hsestudents.org']]],
    ['Volunteer Coordinator', [['Lauren Krack', 'kracklau000@hsestudents.org']]]
  ];

  WL.views.contact = function () {
    return h('div.container.contact', null,
      h('div.contact-text', null,
        h('div.contact-head', null,
          h('h1', null, 'Contact'),
          h('p.sub', null, 'Reach out to the NEHS board with any issues:')),
        h('dl', null, BOARD.map(function (row) {
        return [
          h('dt', null, row[0]),
          h('dd', null, row[1].map(function (p) {
            return h('div', null, p[0] + ' — ', h('a', { href: 'mailto:' + p[1] }, p[1]));
          }))
        ];
      }))),
      h('img.contact-logo', { src: 'assets/nehs-logo.png', alt: 'National English Honor Society, Hamilton Southeastern High School' }));
  };
})(window.WL);
