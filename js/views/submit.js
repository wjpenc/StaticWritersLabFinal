/* ============================================================
   views/submit.js - upload flow
   Four steps: consent, file, details, processing.
   ============================================================ */
window.WL = window.WL || {}; WL.views = WL.views || {};

(function (WL) {
  'use strict';
  var h = WL.h, ui = WL.ui, icon = WL.icon, A = WL.actions;

  var f = null;

  function fresh() {
    return {
      step: 1, file: null, check: null, uploading: false, uploadId: null, nameChecked: false, sending: false,
      body: '', title: '', description: '', genre: '', focus: 'General impressions',
      tags: [], consent: { visible: false, ownership: false, moderation: false, withdraw: false },
      processing: null, result: null, errors: []
    };
  }

  function go(n) { f.step = n; WL.render(); window.scrollTo(0, 0); }

  /* ---------------- Step chrome ---------------- */

  function steps(current) {
    var labels = ['Consent', 'Your writing', 'Details', 'Processing'];
    return h('div.steps', null, labels.map(function (l, i) {
      var n = i + 1;
      return h('div.step' + (n === current ? '.on' : n < current ? '.done' : ''), null,
        h('span.num', null, n < current ? '✓' : String(n)),
        h('span.tt', null, l),
        i < labels.length - 1 ? h('span.line') : null
      );
    }));
  }

  /* ---------------- Step 1: consent ---------------- */

  function stepConsent() {
    var c = f.consent;
    var items = [
      ['visible', 'I understand that my work will be visible to other users of the Writers Lab once it is approved, and that approved reviewers will be able to leave written feedback on it.'],
      ['ownership', 'I understand that I keep ownership of my writing. Submitting it here does not give the school or the club any right to publish it elsewhere.'],
      ['moderation', 'I understand that every submission is reviewed by an officer or the advisor before it is published, and that it may be denied or returned to me for changes.'],
      ['withdraw', 'I understand that I can withdraw my work at any time, and that I can request permanent deletion under the retention policy.']
    ];
    var allChecked = items.every(function (it) { return c[it[0]]; });

    return h('div.stack', null,
      ui.card(h('h3', null, 'Before your first submission'),
        h('div', null,
          h('p', { style: 'font-size:15px;line-height:1.8' },
            'This screen appears once. Read it and tick each line — the four points below are the whole agreement.'),
          h('div.mt24'),
          items.map(function (it) {
            var id = 'cs_' + it[0];
            return h('label.checkline', { for: id },
              h('input', {
                type: 'checkbox', id: id, checked: c[it[0]],
                onchange: function (e) { c[it[0]] = e.target.checked; WL.render(); }
              }),
              h('span', null, it[1]));
          }),
          h('div.mt24'),
          ui.alert('warn', h('div', null,
            h('b', null, 'One thing the system cannot do for you. '),
            'Uploading removes hidden file metadata — your name is written into a Word document automatically, whether or not you put it there. ',
            'It cannot remove your name if you have typed it into the body of the document, into a header, or into a footer. Check those yourself.')),
          h('div.mt16'),
          h('p.small.muted', null,
            'By continuing you also accept the ',
            h('button.btn-link', { type: 'button', onclick: function () { location.hash = '#/terms'; } }, 'terms of use'),
            ' and the ',
            h('button.btn-link', { type: 'button', onclick: function () { location.hash = '#/privacy'; } }, 'privacy policy'),
            '.')
        )),
      h('div.btn-row', null,
        h('button.btn.btn-primary.btn-lg', {
          type: 'button', disabled: !allChecked,
          onclick: function () { A.giveConsent().then(function (r) { if (r.ok) go(2); }); }
        }, 'I agree — continue')
      )
    );
  }

  /* ---------------- Step 2: the writing ---------------- */

  function checkLine(ok, label, detail) {
    return h('div.scan-line', null,
      h('span.st', { style: 'color:' + (ok === true ? 'var(--green)' : ok === false ? 'var(--red)' : 'var(--gold)') },
        icon(ok === true ? 'checkCircle' : ok === false ? 'xCircle' : 'warn', 16)),
      h('span.lb', null, label),
      detail ? h('span.rs', null, detail) : null);
  }

  // What the file check found (engine/files.js)
  function checkReport(r) {
    if (!r) return null;
    if (!r.ok) {
      return h('div', null,
        (r.checks || []).map(function (c) { return checkLine(c.ok, c.label, c.detail); }),
        h('div.mt16', null, ui.alert('error', h('div', null,
          h('b', null, 'This file can’t be accepted. '),
          (r.errors && r.errors.length ? r.errors.join(' ') : r.error) || 'Try a different file.'))));
    }
    var warnings = [];
    if (r.embeddedImageCount) warnings.push('This file has ' + WL.plural(r.embeddedImageCount, 'image') + '. An officer looks at images by hand, so it may take a little longer to approve.');
    if (r.likelyScan) warnings.push('Almost no text could be read from this PDF, so it may be a scan or a photo. Reviewers can still download it, but they can’t highlight it. If you have the Word file, upload that instead.');
    return h('div', null,
      r.checks.map(function (c) { return checkLine(c.ok, c.label, c.detail); }),
      r.strippedMetadata.length ? h('div.mt16', null, ui.alert('ok', h('div', null,
        h('b', null, 'Hidden information removed. '),
        'These parts of the file could have shown your name. They are gone from the copy other students can download:',
        h('ul', null, r.strippedMetadata.map(function (m) { return h('li.mono', null, m); }))))) : null,
      warnings.length ? h('div.mt16', null, ui.alert('info', h('ul', { style: 'margin:0;padding-left:20px' },
        warnings.map(function (w) { return h('li', null, w); })))) : null,
      r.nameHits && r.nameHits.length ? h('div.mt16', null, ui.alert('warn', h('div', null,
        h('b', null, 'Your name might be typed in this file. '),
        'Writers Lab removes hidden metadata, but it can’t remove a name you typed into the page, a header or a footer. We found:',
        h('ul', null, r.nameHits.map(function (n) { return h('li', null, '“' + n.excerpt + '”'); })),
        h('label.checkline', { for: 'name_ok' },
          h('input', { type: 'checkbox', id: 'name_ok', checked: f.nameChecked, onchange: function (e) { f.nameChecked = e.target.checked; WL.render(); } }),
          h('span', null, 'I checked. That isn’t me, or I’m fine with it. (Otherwise remove your name, save, and choose the file again.)'))))) : null
    );
  }

  function stepFile() {
    var fileInput = h('input', {
      type: 'file', accept: '.docx,.pptx,.pdf', style: 'display:none',
      'aria-label': 'Choose a .docx, .pptx or .pdf file to submit',
      onchange: function (e) { handleFile(e.target.files[0]); }
    });

    function handleFile(file) {
      if (!file) return;
      f.file = file; f.uploading = true; f.check = null; f.nameChecked = false; WL.render();
      WL.store.upload(file).then(function (r) {
        f.uploading = false; f.check = r;
        if (r.ok) {
          f.uploadId = r.uploadId;
          if (!f.body.trim()) f.body = r.text || '';
          if (!f.title) f.title = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
        } else {
          f.uploadId = null;
        }
        WL.render();
      });
    }

    var dz = h('div.dropzone', {
      role: 'button', tabindex: '0',
      onclick: function () { fileInput.click(); },
      onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); } },
      ondragover: function (e) { e.preventDefault(); dz.classList.add('drag'); },
      ondragleave: function () { dz.classList.remove('drag'); },
      ondrop: function (e) { e.preventDefault(); dz.classList.remove('drag'); handleFile(e.dataTransfer.files[0]); }
    },
      h('div', { style: 'color:var(--blue)' }, icon('upload', 34, { w: 1.4 })),
      h('div.big', null, 'Choose a file or drag it here'),
      h('div.sm', null, '.docx, .pptx or .pdf only — up to ' + WL.store.state.settings.maxFileSizeMB + ' MB.'),
      fileInput
    );

    var bodyTa = h('textarea.input', {
      rows: 9, value: f.body,
      placeholder: 'Paste the text of your piece here…',
      oninput: function (e) { f.body = e.target.value; }
    });

    var fileOk = f.check && f.check.ok && (!f.check.nameHits || !f.check.nameHits.length || f.nameChecked);
    var canContinue = !f.uploading && (f.file ? fileOk : f.body.trim().length > 40);

    return h('div.stack', null,
      ui.card(h('h3', null, 'Upload your file'),
        h('div', null,
          f.file ? h('div.stack', null,
            h('div.filelist', null,
              h('span', { style: 'color:var(--blue)' }, icon('file', 18)),
              h('span.nm', null, f.file.name),
              h('span.small.muted', null, WL.fmtBytes(f.file.size)),
              h('button.btn.btn-sm', {
                type: 'button',
                onclick: function () { f.file = null; f.check = null; f.uploadId = null; WL.render(); }
              }, 'Remove')),
            f.uploading
              ? h('div.row', { style: 'align-items:center;gap:10px;padding:14px 0' },
                  h('span.spin'), h('span.muted', null, 'Checking the file and removing hidden information…'))
              : checkReport(f.check)
          ) : dz
        )),

      ui.card(h('div.spread.grow', null,
        h('h3', null, f.file ? 'The text reviewers will read' : 'Or paste your text')),
        h('div', null,
          h('p.muted', { style: 'line-height:1.75' }, f.file
            ? 'This is the text we read out of your file. Reviewers highlight and comment on it in the reading view, and it is what the automatic content check reads. Fix anything that came out wrong.'
            : 'No file? Paste your writing here instead. It is used for the reading view and the automatic content check.'),
          bodyTa
        )),

      h('div.btn-row', null,
        h('button.btn', { type: 'button', onclick: function () { go(1); } }, 'Back'),
        h('button.btn.btn-primary.btn-lg', {
          type: 'button', disabled: !canContinue,
          onclick: function () { go(3); }
        }, 'Continue to details')
      )
    );
  }

  /* ---------------- Step 3: details ---------------- */

  function stepDetails() {
    var S = WL.store.state;

    var titleIn = h('input.input', {
      type: 'text', value: f.title, placeholder: 'The title readers will see',
      oninput: function (e) { f.title = e.target.value; }
    });
    var descIn = h('textarea.input', {
      rows: 3, value: f.description,
      placeholder: 'Anything a reviewer should know before reading — where you are stuck, what stage this is at…',
      oninput: function (e) { f.description = e.target.value; }
    });

    var genreSel = ui.select(
      [{ value: '', label: 'Choose a genre…' }].concat(WL.GENRES),
      f.genre, function (v) { f.genre = v; }, { label: 'Genre' });

    var focusSel = ui.select(WL.FEEDBACK_FOCUS, f.focus, function (v) { f.focus = v; }, { label: 'Feedback focus' });

    function chip(t) {
      var on = f.tags.indexOf(t) !== -1;
      return h('button.chip.wtag', {
        type: 'button', 'aria-pressed': on ? 'true' : 'false', style: ui.tagStyle(t),
        onclick: function () {
          if (on) f.tags = f.tags.filter(function (x) { return x !== t; });
          else if (f.tags.length >= 6) { ui.toast('Pick up to 6 tags.'); return; }
          else f.tags = f.tags.concat([t]);
          WL.render();
        }
      }, t);
    }
    var courseTags = S.tags.filter(function (t) { return WL.COURSE_TAGS.indexOf(t) !== -1; });
    var otherTags = S.tags.filter(function (t) { return WL.COURSE_TAGS.indexOf(t) === -1; });
    var tagChips = h('div', null,
      courseTags.length ? h('div.small.muted.mb8', null, 'Class') : null,
      courseTags.length ? h('div.chips.mb16', null, courseTags.map(chip)) : null,
      otherTags.length ? h('div.small.muted.mb8', null, 'Other') : null,
      otherTags.length ? h('div.chips', null, otherTags.map(chip)) : null);

    return h('div.stack', null,
      ui.card(h('h3', null, 'Submission details'),
        h('div', null,
          ui.field('Title', titleIn, null, true),
          ui.field('Context for reviewers', descIn,
            'Optional, but pieces with a note here get noticeably more useful feedback.'),
          h('div.field-row', null,
            ui.field('Genre', genreSel, null, true),
            ui.field('What kind of feedback do you want?', focusSel,
              'Reviewers see this at the top of the feedback form.')),
          h('div.field', null,
            h('label.lbl', null, 'Tags'),
            tagChips,
            h('div.hint', null,
              'Chosen from a list the administrators maintain. A free-text tag field turns into three hundred spellings of “rough draft” by December.'))
        )),
      h('div.btn-row', null,
        h('button.btn', { type: 'button', onclick: function () { go(2); } }, 'Back'),
        h('button.btn.btn-primary.btn-lg', {
          type: 'button',
          onclick: function () {
            var errs = [];
            if (!f.title.trim()) errs.push('a title');
            if (!f.genre) errs.push('a genre');
            if (errs.length) { ui.toast('Please add ' + errs.join(' and ') + '.', 'warn'); return; }
            runProcessing();
          }
        }, 'Submit for review')
      )
    );
  }

  /* ---------------- Step 4: sending and the result ---------------- */

  function runProcessing() {
    f.step = 4; f.result = null; f.sending = true;
    WL.render(); window.scrollTo(0, 0);
    A.createWork({
      uploadId: f.uploadId || null,
      title: f.title.trim(),
      description: f.description.trim(),
      genre: f.genre,
      feedbackFocus: f.focus,
      tags: f.tags,
      body: f.body.trim()
    }).then(function (r) {
      f.sending = false;
      if (!r.ok) { f.step = 3; WL.render(); return; }
      f.result = r.result;
      WL.render(); window.scrollTo(0, 0);
    });
  }

  function stepProcessing() {
    if (!f.result) {
      return ui.card(h('h3', null, 'Sending your submission'),
        h('div.row', { style: 'align-items:center;gap:10px;padding:14px 0' },
          h('span.spin'), h('span.muted', null, 'Saving, screening and adding it to the review queue…')));
    }

    var r = f.result;
    var w = WL.work(r.workId) || {};
    var severity = WL.screening.highest(r.findings);
    var held = r.status === 'flagged';

    return h('div.stack', null,
      held
        ? ui.alert('warn', h('div', null,
            h('b', null, 'Submitted, and held for a person to read. '),
            'Automated screening raised ' + WL.plural(r.findings.length, 'flag') +
            ' on this piece. Screening never rejects anything on its own; it only decides what an officer looks at first. ' +
            'Most flags turn out to be ordinary writing.'))
        : ui.alert('ok', h('div', null,
            h('b', null, 'Submitted. '),
            'Your piece is in the review queue. You’ll get a notification when an officer or the advisor has looked at it.')),

      ui.card(h('h3', null, 'What happened to your file'),
        h('div', null,
          h('dl.desc', null,
            h('dt', null, 'Status'), h('dd', null, ui.statusTag(r.status)),
            h('dt', null, 'Your file name'),
            h('dd', null, w.originalFileName ? h('span.mono', null, w.originalFileName) : h('span.muted', null, 'Text only, no file'),
              h('div.hint', null, 'Kept private. Other students never see it: a name like “Nguyen_Rough_Draft.docx” would give you away.')),
            h('dt', null, 'Hidden information removed'),
            h('dd', null, (w.strippedMetadata && w.strippedMetadata.length)
              ? h('div', null, w.strippedMetadata.map(function (p) { return h('div.mono', null, p); }))
              : h('span.muted', null, 'Nothing found to remove.'))
          )
        )),

      r.findings.length ? ui.card(
        h('div.spread.grow', null, h('h3', null, 'Screening flags'), ui.severityTag(severity)),
        h('div', null, r.findings.map(function (fd) {
          return h('div', { style: 'padding:14px 0;border-bottom:1px solid var(--split)' },
            h('div.row.wrap', { style: 'align-items:center;gap:10px;margin-bottom:8px' },
              ui.severityDot(fd.severity), h('b', null, fd.category),
              ui.severityTag(fd.severity), ui.tag(fd.source, 'grey', { plain: true })),
            ui.excerpt(fd.matchedExcerpt, fd.matchedTerms, fd.severity));
        }),
          h('div.hint.mt16', null,
            'The officer sees exactly this: the category, the severity, and the passage in context.'))
      ) : null,

      h('div.btn-row', null,
        h('button.btn.btn-primary', {
          type: 'button', onclick: function () { f = fresh(); location.hash = '#/mywork'; }
        }, 'Go to my submissions'),
        h('button.btn', {
          type: 'button', onclick: function () { f = fresh(); go(1); }
        }, 'Submit another piece')
      )
    );
  }

  /* ---------------- Page ---------------- */

  WL.views.submit = function () {
    var S = WL.store.state;
    var me = WL.me();
    if (!f) f = fresh();
    if (f.step === 1 && (S.consentGiven[me.id] || !S.settings.requireConsent)) f.step = 2;

    if (me.suspendedAt) {
      return h('div.container.narrow', null,
        h('h1.page-title', null, 'Submit Work'),
        ui.alert('error', h('div', null,
          h('b', null, 'This account is suspended. '),
          'You can still browse approved work. ',
          (me.suspendReason || ''))));
    }

    var content;
    if (f.step === 1) content = stepConsent();
    else if (f.step === 2) content = stepFile();
    else if (f.step === 3) content = stepDetails();
    else content = stepProcessing();

    return h('div.container.mid', null,
      h('h1.page-title.with-sub', null, 'Submit Work'),
      steps(f.step),
      content
    );
  };

  WL.views.submit.resetForm = function () { f = fresh(); };
})(window.WL);
