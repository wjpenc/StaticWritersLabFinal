/* ============================================================
   views/picker.js - the first page: choose which account to use.

   There is no sign-in. Each card is one of the sample accounts;
   picking it shows the whole site as that person, with their
   role's permissions. "Switch account" in the top-right menu
   comes back here. Everything is saved in this browser, and the
   reset link at the bottom puts the sample data back.
   ============================================================ */
window.WL = window.WL || {}; WL.views = WL.views || {};

(function (WL) {
  'use strict';
  var h = WL.h, ui = WL.ui;

  function accountCard(a) {
    return h('button.picker-card', { type: 'button', onclick: function () { WL.account.use(a.id); } },
      WL.avatar(a.displayName, a.id, true),
      h('b', null, a.displayName),
      ui.roleBadge(a.role),
      h('span.small.muted', null, a.blurb));
  }

  function resetLink() {
    return h('div', { style: 'text-align:center;margin-top:28px' },
      h('button.btn-link.small', { type: 'button', onclick: function () {
        ui.confirmModal({
          title: 'Reset the site?', danger: true, confirmLabel: 'Reset',
          body: 'This erases every change made in this browser and puts back the sample accounts, writing and reviews.',
          onConfirm: function () { WL.account.reset().then(function () { ui.toast('The site is back to the sample data.'); }); }
        });
      } }, 'Reset the site to the sample data'));
  }

  WL.views.picker = function () {
    return h('div.signin-page', null,
      h('div.picker', null,
        h('img.signin-logo', { src: 'assets/nehs-logo.png', alt: 'National English Honor Society, Hamilton Southeastern High School', width: '120', height: '120' }),
        h('h1', { style: 'font-size:30px;text-align:center' }, 'Writers Lab'),
        h('p.muted', { style: 'text-align:center;margin:8px 0 28px' }, 'Online Peer Review by HSE NEHS. Choose an account to continue.'),
        h('div.picker-grid', null, WL.account.choices().map(accountCard)),
        resetLink()));
  };
})(window.WL);
