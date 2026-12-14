// Tests of the site's engine: accounts, permissions, anonymity and review rules.
// Each test acts as one of the sample accounts, the same way the pages do.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { WL, as, root } = require('./load-site');

// The site ships with only the four picker accounts, so the tests add two more students
for (const [id, displayName] of [['u_t1', 'Test Reviewer'], ['u_t2', 'Test Student']]) {
  WL.db.state.users.push({ id, displayName, email: id + '@example.com', role: 'student', gradeLevel: 10,
    reviewerStatus: 'none', roleExpiresAt: null, createdAt: new Date().toISOString(), suspendedAt: null });
}

const people = {
  advisor: as('u_teacher'), officer: as('u_officer'), student: as('u_student'),
  reviewer: as('u_t1'), other: as('u_t2'),
  ids: { student: 'u_student', reviewer: 'u_t1', officer: 'u_officer' }
};
const errOf = (r) => r.error || JSON.stringify(r);
const sample = (name) => new Uint8Array(fs.readFileSync(path.join(root, 'test-files', name)));

test('the site starts with the sample data, and the picker lists the four accounts', () => {
  const picker = WL.db.state.users.filter((u) => u.onPicker).map((u) => u.id);
  assert.deepStrictEqual(picker, ['u_student', 'u_reviewer', 'u_officer', 'u_teacher']);
  assert.ok(WL.db.state.works.length >= 4);
});

test('set up the cast', () => {
  assert.strictEqual(people.advisor.act('setReviewerStatus', people.ids.reviewer, true, 'Strong trial feedback.').ok, true);
  // Officers can't make officers
  assert.strictEqual(people.officer.act('setAdminStatus', people.ids.reviewer, true, 'nope').status, 403);
});

test('the advisor can give a student account the same full permissions', () => {
  assert.strictEqual(people.student.act('setTeacherStatus', 'u_student', true, 'trying it').status, 403);
  const r = people.advisor.act('setTeacherStatus', 'u_student', true, 'Co-runs the club');
  assert.strictEqual(r.ok, true, errOf(r));
  assert.strictEqual(people.student.state().users.find((u) => u.id === 'u_student').role, 'advisor');
  assert.strictEqual(people.advisor.act('setTeacherStatus', 'u_student', false, 'End of test').ok, true);
});

test('a failed action changes nothing', () => {
  const before = JSON.stringify(WL.db.state);
  assert.strictEqual(people.other.act('approveWork', 'w_21').ok, false);
  assert.strictEqual(JSON.stringify(WL.db.state), before);
});

test('a student submits a Word file; it is cleaned and kept anonymous', async () => {
  const st = people.student;
  const up = await st.upload(sample('PASS - The Lighthouse.docx'), 'Singh_Lighthouse_DRAFT.docx');
  assert.strictEqual(up.ok, true, JSON.stringify(up));
  assert.ok(up.text.length > 100);
  // Consent comes first
  let r = st.act('createWork', { uploadId: up.uploadId, title: 'The Lighthouse', genre: 'Short Fiction' });
  assert.match(errOf(r), /terms/);
  st.act('giveConsent');
  r = st.act('createWork', { uploadId: up.uploadId, title: 'The Lighthouse', genre: 'Short Fiction', feedbackFocus: 'Voice and style', tags: ['Rough Draft', 'Not a real tag'] });
  assert.strictEqual(r.ok, true, errOf(r));
  people.workId = r.result.workId;
  const w = st.state().works.find((x) => x.id === people.workId);
  assert.strictEqual(w.status, 'pending');
  assert.deepStrictEqual(w.tags, ['Rough Draft']);
  // Other students can't see it before approval
  assert.ok(!people.other.state().works.some((x) => x.id === people.workId));
  assert.strictEqual(WL.uploads.download(WL.db.state.users.find((u) => u.id === 'u_t2'), people.workId), null);
});

test('students cannot moderate, and nobody moderates their own work', async () => {
  assert.strictEqual(people.other.act('approveWork', people.workId).status, 403);
  assert.strictEqual(people.reviewer.act('approveWork', people.workId).status, 403);
  const up = await people.officer.upload(sample('PASS - Short story.docx'), 'mine.docx');
  people.officer.act('giveConsent');
  const mine = people.officer.act('createWork', { uploadId: up.uploadId, title: 'Officer story', genre: 'Short Fiction' });
  const r = people.officer.act('approveWork', mine.result.workId);
  assert.match(errOf(r), /own writing/);
});

test('an officer approves; the author stays anonymous to students, reviewers and (by default) officers', () => {
  const r = people.officer.act('approveWork', people.workId, '');
  assert.strictEqual(r.ok, true, errOf(r));
  for (const who of ['other', 'reviewer', 'officer']) {
    const raw = JSON.stringify(people[who].state());
    assert.ok(raw.includes(people.workId), who + ' should see the approved work');
    assert.ok(!raw.includes('Singh_Lighthouse'), who + ' can see the original file name');
    const s = JSON.parse(raw);
    const w = s.works.find((x) => x.id === people.workId);
    assert.strictEqual(w.authorUserId, 'anon:' + people.workId, who + ' can see the author id');
    assert.ok(!s.audit.some((a) => a.actorUserId === people.ids.student && a.targetId === people.workId), who + ' can link the author through the audit log');
  }
  // The advisor can always see the author; the author sees their own work
  const adv = people.advisor.state().works.find((x) => x.id === people.workId);
  assert.strictEqual(adv.authorUserId, people.ids.student);
  assert.strictEqual(adv.originalFileName, 'Singh_Lighthouse_DRAFT.docx');
  // Turning on officer visibility shows officers the author
  people.advisor.act('setSetting', 'officersCanSeeAuthors', true);
  assert.strictEqual(people.officer.state().works.find((x) => x.id === people.workId).authorUserId, people.ids.student);
  people.advisor.act('setSetting', 'officersCanSeeAuthors', false);
  // Officers may not change that policy
  assert.strictEqual(people.officer.act('setSetting', 'officersCanSeeAuthors', true).status, 403);
});

test('downloads: students get the cleaned copy, only author-visible admins get the original', async () => {
  const user = (id) => WL.db.state.users.find((u) => u.id === id);
  const pub = WL.uploads.download(user('u_t2'), people.workId);
  assert.strictEqual(pub.name, 'The Lighthouse.docx');
  const zip = await window.JSZip.loadAsync(pub.url.split(',')[1], { base64: true });
  const core = await zip.file('docProps/core.xml').async('string');
  assert.ok(!/<dc:creator>[^<]/.test(core), 'published copy has an author');
  assert.strictEqual(WL.uploads.download(user('u_t2'), people.workId, true), null);
  assert.strictEqual(WL.uploads.download(user('u_officer'), people.workId, true), null);
  assert.ok(WL.uploads.download(user('u_teacher'), people.workId, true));
});

test('only reviewers leave margin notes, and highlights must match the text', () => {
  const s = people.reviewer.state();
  const w = s.works.find((x) => x.id === people.workId);
  const para = w.body.split(/\n\s*\n/)[0];
  const quote = para.slice(0, 30);
  assert.strictEqual(people.other.act('addDraftNote', w.id, { para: 0, quote, tag: 'working', text: 'Nice.' }).status, 403);
  let r = people.reviewer.act('addDraftNote', w.id, { para: 0, quote: 'words that are not in the text', tag: 'working', text: 'Hmm' });
  assert.match(errOf(r), /highlight/);
  r = people.reviewer.act('addDraftNote', w.id, { para: 0, quote, tag: 'working', text: 'This opening line pulls me straight in.' });
  assert.strictEqual(r.ok, true);
  // A review needs a concrete suggestion
  r = people.reviewer.act('sendReview', w.id, { working: 'The opening.', unclear: '', suggestion: '' });
  assert.match(errOf(r), /suggestion/);
  r = people.reviewer.act('sendReview', w.id, { working: 'The opening.', unclear: 'Whose storm?', suggestion: 'Name the storm in the first paragraph.' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.result.held, true, 'a brand-new reviewer\'s first review is held (probation)');
  // Not visible to the author until an officer releases it
  assert.ok(!people.student.state().comments.some((c) => c.id === r.result.commentId));
  people.officer.act('approveHeldComment', r.result.commentId);
  const mine = people.student.state();
  const review = mine.comments.find((c) => c.id === r.result.commentId);
  assert.ok(review && review.notes.length === 1);
  assert.strictEqual(review.authorRoleAtTime, 'reviewer');
  people.reviewId = review.id;
  people.noteId = review.notes[0].id;
  assert.ok(mine.notifications.some((n) => n.type === 'comment.new'));
});

test('the author replies anonymously and can report a comment', () => {
  let r = people.student.act('replyToNote', people.workId, people.reviewId, people.noteId, 'Thank you, that helps!');
  assert.strictEqual(r.ok, true);
  const replyId = r.result.commentId;
  const seen = people.reviewer.state().comments.find((c) => c.id === replyId);
  assert.strictEqual(seen.authorUserId, 'anon:' + people.workId, 'the reviewer must not learn who the author is from a reply');
  assert.strictEqual(people.other.act('toggleHelpful', people.noteId).status, 403);
  assert.strictEqual(people.student.act('toggleHelpful', people.noteId).ok, true);
  // Students can't review other people's work
  assert.strictEqual(people.other.act('addComment', people.workId, 'This is a long enough comment to pass the length check.').status, 403);
  r = people.student.act('reportComment', people.reviewId, 'Could reveal who I am — mentions my class period.');
  assert.strictEqual(r.ok, true);
  const adminView = people.officer.state();
  const report = adminView.commentReports.find((x) => x.commentId === people.reviewId);
  assert.strictEqual(report.reporterUserId, 'anon:' + people.workId, 'reports by the author must not reveal them to officers');
  assert.strictEqual(people.officer.act('resolveReport', report.id, 'Talked to the reviewer; comment is fine.').ok, true);
});

test('suspended accounts can read but not act', () => {
  const r = people.officer.act('setSuspended', 'u_t2', true, 'Testing suspension.');
  assert.strictEqual(r.ok, true);
  const c = people.other;
  const s = c.state();
  assert.ok(s.works.some((w) => w.id === people.workId));
  assert.strictEqual(c.act('giveConsent').status, 403);
});

test('every administrative action is in the audit log, which only admins can read', () => {
  const adv = people.advisor.state();
  for (const action of ['reviewer.grant', 'teacher.grant', 'work.approve', 'comment.approve', 'report.resolve', 'account.suspend']) {
    assert.ok(adv.audit.some((a) => a.action === action), 'missing audit entry ' + action);
  }
  assert.strictEqual(people.reviewer.state().audit.length, 0);
});
