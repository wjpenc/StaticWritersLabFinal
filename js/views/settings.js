/* ============================================================
   views/settings.js - site settings
   Officers get a limited subset; the advisor gets all of it.
   ============================================================ */
window.WL = window.WL || {}; WL.views = WL.views || {};

(function (WL) {
  'use strict';
  var h = WL.h, ui = WL.ui, A = WL.actions;

  function rubricsCard(full) {
    var S = WL.store.state;
    var genreSel = ui.select(WL.GENRES, WL.GENRES[0], function () {}, { label: 'Genre' });
    var crit = h('textarea.input', { rows: '4', placeholder: 'One question per line, e.g. Is the thesis arguable?', 'aria-label': 'Rubric questions' });
    return ui.card(h('h3', null, 'Feedback rubrics'),
      h('div', null,
        h('p.muted', { style: 'line-height:1.75;margin-top:0' },
          'A rubric attaches to a genre and appears beside the comment box on every piece in that genre, so reviewers know what to look for.' +
          (full ? '' : ' Only the advisor can create or remove rubrics.')),
        (S.rubrics || []).length ? h('div.stack', { style: 'gap:10px' }, S.rubrics.map(function (r) {
          return h('div', { style: 'border:1px solid var(--split);border-radius:4px;padding:10px 14px' },
            h('div.spread', null, h('b', null, r.genre),
              full ? h('button.btn-link.small', { type: 'button', onclick: function () { A.removeRubric(r.id).then(function (r) { if (r.ok) ui.toast('Rubric removed.'); }); } }, 'Remove') : null),
            h('ul', { style: 'margin:6px 0 0;padding-left:20px;line-height:1.7' }, r.criteria.map(function (c) { return h('li', null, c); })));
        })) : h('p.muted', null, 'No rubrics yet.'),
        full ? h('div.mt16', null,
          h('div.row', { style: 'gap:10px;max-width:420px' }, h('span.grow', null, genreSel)),
          h('div.mt8', null, crit),
          h('div.btn-row.mt8', null, h('button.btn', {
            type: 'button',
            onclick: function () {
              var lines = crit.value.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
              if (!lines.length) { ui.toast('Add at least one question.', 'warn'); return; }
              A.addRubric(genreSel.value, lines).then(function (r) { if (r.ok) ui.toast('Rubric saved for ' + genreSel.value + '.'); });
            }
          }, 'Save rubric'))) : null));
  }

  function saved(r) { if (r && r.ok) ui.toast('Saved and logged.'); }

  function roleExpiryCard(full) {
    var S = WL.store.state;
    var expIn = h('input.input', { type: 'date', value: (S.settings.roleExpiresOn || '').slice(0, 10), 'aria-label': 'Roles expire on', disabled: !full });
    return ui.card(h('h3', null, 'Role expiry date'),
      h('div.field', null, h('label.lbl', null, 'Elevated roles expire on'),
        h('div.row', { style: 'gap:10px;max-width:420px' }, h('span.grow', null, expIn),
          full ? h('button.btn', { type: 'button', onclick: function () {
            A.setSetting('roleExpiresOn', expIn.value + 'T23:59:00', 'Role expiry date changed.').then(saved);
          } }, 'Save') : null),
        h('div.hint', null, 'Applies to roles granted or renewed from now on.' + (full ? '' : ' Only the advisor can change it.'))));
  }

  WL.views.settings = function () {
    var S = WL.store.state;
    if (!WL.can('limitedSettings')) return WL.views.denied('site settings');

    var full = WL.can('fullSettings');

    function set(key, label) {
      return function (v) {
        A.setSetting(key, v, label + ' set to ' + (v ? 'ON' : 'OFF') + '.').then(function (r) { if (r.ok) ui.toast('Setting saved and logged.'); });
      };
    }

    var tagInput = h('input.input', { type: 'text', placeholder: 'New tag name' });
    var kwInput = h('input.input', { type: 'text', placeholder: 'New keyword' });

    return h('div.container.mid', null,
      h('h1.page-title.with-sub', null, 'Site Settings'),

      h('div.stack', null,
        ui.card(h('h3', null, 'Author visibility policy'),
          h('div', null,
            ui.alert(full ? 'info' : 'warn', h('div', null,
              h('b', null, 'This is the decision the whole anonymity model turns on. '),
              'Officers are peers of the students submitting work. Students may write more honestly if only teachers can de-anonymise them. ' +
              'It is a site setting rather than a code path so it can be changed after a conversation with the advisor, not after a deployment.')),
            h('div.mt16'),
            ui.switchLine(
              'Officers can see author identities',
              full
                ? 'Currently ' + (S.settings.officersCanSeeAuthors ? 'ON — officers see who wrote every submission.' : 'OFF — officers moderate without author names. The advisor can always see them.')
                : 'Only the advisor can change this setting.',
              S.settings.officersCanSeeAuthors,
              set('officersCanSeeAuthors', 'Officer author visibility'),
              !full))),

        ui.card(h('h3', null, 'Peer review'),
          h('div', null,
            ui.switchLine('Probationary period for new reviewers',
              'The first ' + S.settings.probationCommentCount + ' comments from a newly approved reviewer are held for administrator approval before the author sees them.',
              S.settings.probationaryComments, set('probationaryComments', 'Probationary comments')),
            ui.switchLine('Show the structured feedback scaffold',
              'Displays “what is working / what is unclear / one concrete suggestion” next to the comment box. An empty box reliably produces “this is good!”.',
              S.settings.showFeedbackScaffold, set('showFeedbackScaffold', 'Feedback scaffold')),
            h('div.switchline', null,
              h('div.txt', null,
                h('b', null, 'Minimum comment length'),
                h('span', null, 'Comments shorter than this get a warning before posting. They are not blocked.')),
              h('span.ctrl.ctrl-sm', null,
                ui.select([80, 140, 200, 300].map(function (n) { return { value: n, label: n + ' characters' }; }),
                  S.settings.minCommentLength,
                  function (v) { A.setSetting('minCommentLength', parseInt(v, 10), 'Minimum comment length changed.').then(function (r) { if (r.ok) ui.toast('Saved.'); }); },
                  { label: 'Minimum comment length' }))))),

        ui.card(h('h3', null, 'Uploads and processing'),
          h('div', null,
            h('div.switchline', null,
              h('div.txt', null,
                h('b', null, 'Maximum file size'),
                h('span', null, 'Files above this are rejected before anything else happens.')),
              h('span.ctrl.ctrl-sm', null,
                ui.select([10, 25, 50].map(function (n) { return { value: n, label: n + ' MB' }; }),
                  S.settings.maxFileSizeMB,
                  function (v) { A.setSetting('maxFileSizeMB', parseInt(v, 10), 'Maximum file size changed.').then(function (r) { if (r.ok) ui.toast('Saved.'); }); },
                  { label: 'Maximum file size' }))),
            h('div.switchline', null,
              h('div.txt', null,
                h('b', null, 'Uploads per student per day'),
                h('span', null, 'Stops the review queue from being flooded.')),
              h('span.ctrl.ctrl-sm', null,
                ui.select([3, 5, 10, 20].map(function (n) { return { value: n, label: n + ' a day' }; }),
                  S.settings.uploadsPerDay,
                  function (v) { A.setSetting('uploadsPerDay', parseInt(v, 10), 'Daily upload limit changed.').then(saved); },
                  { label: 'Uploads per day' }))),
            ui.alert('info', h('div', null,
              h('b', null, 'Always on: '),
              'every upload is checked by its contents (not its name), rejected if it contains macros, scripts or embedded programs, and stripped of author names, company, tracked changes, comments and revision history before anyone else can download it. These are not settings, because switching them off would break the anonymity promise.')),
            h('div.mt16'),
            ui.switchLine('Require the consent screen before a first upload',
              'Confirms the author understands visibility, ownership, moderation and withdrawal.',
              S.settings.requireConsent, set('requireConsent', 'Consent screen'), !full))),

        ui.card(h('h3', null, 'Automated content screening'),
          h('div', null,
            ui.switchLine('Run automated screening on submissions and comments',
              'Screening never rejects anything. It decides what an administrator sees first, and always shows the flagged passage in context.',
              S.settings.autoScreening, set('autoScreening', 'Automated screening')),
            h('div.mt24'),
            h('label.lbl', null, 'School-specific keyword list'),
            h('p.hint', { style: 'margin-bottom:12px' },
              'Staff names, local slurs, and anything else a general model would not know to look for. A match raises a medium-severity flag for a person to judge.'),
            h('div.chips.mb16', null, S.keywords.map(function (k) {
              return h('span.chip', null, k,
                h('button.rm', {
                  type: 'button', 'aria-label': 'Remove ' + k,
                  style: 'background:none;border:0;cursor:pointer;padding:0',
                  onclick: function () { A.removeKeyword(k); }
                }, '×'));
            })),
            h('div.row', { style: 'gap:10px;max-width:420px' },
              h('span.grow', null, kwInput),
              h('button.btn', {
                type: 'button',
                onclick: function () {
                  if (!kwInput.value.trim()) return;
                  A.addKeyword(kwInput.value.trim()).then(function (r) { if (r.ok) ui.toast('Keyword added.'); });
                }
              }, 'Add')))),

        ui.card(h('h3', null, 'Tag vocabulary'),
          h('div', null,
            h('p.muted', { style: 'line-height:1.75' },
              'Authors pick from this list rather than typing free text. Without a controlled vocabulary the site accumulates three hundred spellings of “rough draft” and the filters stop working.'),
            h('div.chips.mt16.mb16', null, S.tags.map(function (t) {
              return h('span.chip.wtag', { style: ui.tagStyle(t) }, t,
                h('button.rm', {
                  type: 'button', 'aria-label': 'Remove ' + t,
                  style: 'background:none;border:0;cursor:pointer;padding:0',
                  onclick: function () { A.removeTag(t); }
                }, '×'));
            })),
            h('div.row', { style: 'gap:10px;max-width:420px' },
              h('span.grow', null, tagInput),
              h('button.btn', {
                type: 'button',
                onclick: function () {
                  if (!tagInput.value.trim()) return;
                  A.addTag(tagInput.value.trim()).then(function (r) { if (r.ok) ui.toast('Tag added.'); });
                }
              }, 'Add')))),

        rubricsCard(full),

        ui.card(h('h3', null, 'Administrator notifications'),
          h('div', null,
            h('p.muted', { style: 'line-height:1.75' },
              'Every administrator notification type is individually switchable. Notifications appear in the in-app notification centre (the bell). Email delivery is not set up yet.'),
            h('div.mt16'),
            ui.switchLine('New submission awaiting review', 'Fires whenever anything enters the queue.',
              S.settings.notifyAdminNewSubmission, set('notifyAdminNewSubmission', 'New submission notification')),
            ui.switchLine('High-severity content flag raised', 'The one you should not turn off.',
              S.settings.notifyAdminHighSeverity, set('notifyAdminHighSeverity', 'High-severity notification')),
            ui.switchLine('New reviewer application received', '',
              S.settings.notifyAdminNewApplication, set('notifyAdminNewApplication', 'Application notification')),
            ui.switchLine('Comment reported', '',
              S.settings.notifyAdminCommentReported, set('notifyAdminCommentReported', 'Comment report notification')))),

        ui.card(h('h3', null, 'Annual role review'),
          h('div', null,
            ui.switchLine('Elevated roles expire at the end of the school year',
              'Officer and reviewer roles carry an expiry date of ' +
              WL.fmtDate(S.settings.roleExpiresOn) + '. Expired roles fall back to the base student role automatically rather than persisting silently.',
              S.settings.roleExpiryEnabled, set('roleExpiryEnabled', 'Role expiry'), !full),
            h('div.mt16'),
            ui.alert('info', h('div', null,
              h('b', null, 'Why this exists. '),
              'Without expiring roles, administrator access accumulates across graduating cohorts. Within three years the site has a dozen administrators, most of whom no longer attend the school.')))),

        roleExpiryCard(full)
      )
    );
  };
})(window.WL);
