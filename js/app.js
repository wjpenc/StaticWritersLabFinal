/* ============================================================
   app.js - shell, header, account menu, router
   ============================================================ */
window.WL = window.WL || {};

(function (WL) {
  'use strict';
  var h = WL.h, ui = WL.ui, icon = WL.icon;

  var openDropdown = null; // 'account' | 'notifications' | null

  // Officer pages, shown under their own heading in the rail
  var ADMIN_LINKS = [
    { hash: '#/queue', label: 'Queue', icon: 'inbox', count: function () { return WL.queueCount(); } },
    { hash: '#/applications', label: 'Applicants', icon: 'users', count: function () { return WL.applicationCount(); } },
    { hash: '#/reports', label: 'Moderation', icon: 'flag', count: function () { return WL.reportCount(); } },
    { hash: '#/accounts', label: 'Accounts', icon: 'users' },
    { hash: '#/audit', label: 'Audit log', icon: 'scroll' },
    { hash: '#/analytics', label: 'Analytics', icon: 'chart' },
    { hash: '#/settings', label: 'Settings', icon: 'gear' }
  ];

  function currentHash() {
    return location.hash || '#/browse';
  }

  /* ---------------- Left rail and top strip ---------------- */

  function shelfHash() { return WL.can('commentAnywhere') ? '#/needs-review' : '#/browse'; }

  function railItem(label, iconName, hash, active, count, before) {
    return h('button.rail-item' + (active ? '.active' : ''), {
      type: 'button', 'aria-current': active ? 'page' : null,
      onclick: function () { if (before && before()) return; location.hash = hash; }
    }, h('span.ic', null, icon(iconName, 18)), h('span', null, label),
      count ? h('span.nav-count', null, String(count)) : null);
  }

  function rail() {
    var c = currentHash();
    var onShelf = c === '#/browse' || c === '#/needs-review';
    var reading = c.indexOf('#/work/') === 0;
    var readHash = WL.lastRead ? '#/work/' + WL.lastRead : shelfHash();
    var items = [
      h('div.rail-top', null, h('img.rail-logo', { src: 'assets/nehs-logo.png', alt: 'National English Honor Society, Hamilton Southeastern High School — Writers Lab home', role: 'link', tabindex: '0', onclick: function () { location.hash = shelfHash(); } })),
      railItem('Shelf', 'compass', shelfHash(), onShelf),
      railItem('Reading', 'book', readHash, reading, 0, function () {
        // Nothing has been read and nothing is published yet: say so instead of doing nothing
        if (WL.lastRead) return false;
        var any = WL.store.state.works.some(function (w) { return w.status === 'approved'; });
        if (any) return false;
        var shown = [].some.call(document.querySelectorAll('.toast'), function (t) { return t.textContent === 'There are no uploaded works!'; });
        if (!shown) ui.toast('There are no uploaded works!', 'plain');
        return true;
      }),
      railItem('My work', 'file', '#/mywork', c === '#/mywork'),
      railItem('Submit', 'upload', '#/submit', c === '#/submit'),
      railItem('Profile', 'award', '#/notifications', c === '#/notifications' || c === '#/apply'),
      railItem('Contact', 'mail', '#/contact', c === '#/contact')
    ];
    if (WL.can('moderate')) {
      items.push(h('div.rail-sep'), h('div.rail-label', null, 'Officer'));
      ADMIN_LINKS.forEach(function (l) {
        items.push(railItem(l.label, l.icon, l.hash, c === l.hash, l.count ? l.count() : 0));
      });
    }
    return h('nav.rail', { 'aria-label': 'Main' }, items);
  }

  function topstrip() {
    var me = WL.me();
    var c = currentHash();
    var crumb = c.indexOf('#/work/') === 0 ? 'Reading' : '';
    return h('div.topstrip', null,
      h('span.crumb', null, crumb),
      notificationBell(WL.unreadCount(me.id)), accountSwitcher(me));
  }

  function notificationBell(unread) {
    var S = WL.store.state;
    var me = WL.me();
    var open = openDropdown === 'notifications';
    var mine = S.notifications.filter(function (n) { return n.userId === me.id; }).slice(0, 6);

    return h('div.dropdown', null,
      h('button.bell-btn', {
        type: 'button', 'aria-label': 'Notifications' + (unread ? ' (' + unread + ' unread)' : ''),
        'aria-expanded': open ? 'true' : 'false',
        onclick: function (e) { e.stopPropagation(); openDropdown = open ? null : 'notifications'; WL.render(); }
      }, icon('bell', 20),
        unread ? h('span.nav-count', { style: 'position:absolute;top:-6px;right:-6px' }, String(unread)) : null),
      open ? h('div.dd-panel.wide', { onclick: function (e) { e.stopPropagation(); } },
        h('div.dd-head', null, 'Notifications' + (unread ? ' — ' + unread + ' unread' : '')),
        mine.length ? h('div', { style: 'padding:0 16px' },
          mine.map(function (n) { return WL.views.notifRow(n); }))
          : h('div.dd-note', null, 'Nothing yet.'),
        h('div.dd-sep'),
        h('button.dd-item', {
          type: 'button',
          onclick: function () { openDropdown = null; location.hash = '#/notifications'; }
        }, h('span.who', null, h('b', null, 'Open the notification centre')))
      ) : null
    );
  }

  function accountSwitcher(me) {
    var open = openDropdown === 'account';
    var role = WL.effectiveRole(me);

    function item(iconName, title, sub, onclick) {
      return h('button.dd-item', { type: 'button', onclick: function () { openDropdown = null; onclick(); } },
        h('span', { style: 'color:var(--blue);margin-top:2px' }, icon(iconName, 16)),
        h('span.who', null, h('b', null, title), sub ? h('span', null, sub) : null));
    }

    return h('div.dropdown', null,
      h('button.acct-btn', {
        type: 'button', 'aria-expanded': open ? 'true' : 'false', 'aria-haspopup': 'true',
        onclick: function (e) { e.stopPropagation(); openDropdown = open ? null : 'account'; WL.render(); }
      },
        WL.avatar(me.displayName, me.id),
        h('span.acct-meta', null,
          h('span.nm', null, me.displayName),
          h('span.rl', null, WL.roleLabel(role))),
        icon('chevDown', 13)),

      open ? h('div.dd-panel.wide', { onclick: function (e) { e.stopPropagation(); } },
        h('div.dd-head', null, me.email),
        item('bell', 'Notifications and preferences', null, function () { location.hash = '#/notifications'; }),
        !WL.can('commentAnywhere') && WL.can('applyReviewer') ? item('award', 'Apply to be a reviewer', null, function () { location.hash = '#/apply'; }) : null,
        h('div.dd-sep'),
        item('users', 'Switch account', null, function () {
          WL.account.leave().then(function () { location.hash = '#/'; });
        })
      ) : null
    );
  }

  /* ---------------- Footer ---------------- */

  function footer() {
    return h('footer.site-foot', null,
      h('div.container', { style: 'padding-top:0;padding-bottom:0' },
        h('div.spread', null,
          h('span'),
          h('div.row.wrap', { style: 'gap:20px' },
            h('button.btn-link.small', { type: 'button', onclick: function () { location.hash = '#/terms'; } }, 'Terms of use'),
            h('button.btn-link.small', { type: 'button', onclick: function () { location.hash = '#/privacy'; } }, 'Privacy policy')))));
  }

  /* ---------------- Router ---------------- */

  var ROUTES = [
    { re: /^#\/browse$/, view: function () { return WL.views.browse(); } },
    { re: /^#\/work\/([\w-]+)$/, view: function (m) { return WL.views.work({ id: m[1] }); } },
    { re: /^#\/submit$/, view: function () { return WL.views.submit(); } },
    { re: /^#\/mywork$/, view: function () { return WL.views.mywork(); } },
    { re: /^#\/needs-review$/, view: function () { return WL.views.needsReview(); } },
    { re: /^#\/queue$/, view: function () { return WL.views.queue(); } },
    { re: /^#\/applications$/, view: function () { return WL.views.applications(); } },
    { re: /^#\/apply$/, view: function () { return WL.views.apply(); } },
    { re: /^#\/reports$/, view: function () { return WL.views.reports(); } },
    { re: /^#\/accounts$/, view: function () { return WL.views.accounts(); } },
    { re: /^#\/audit$/, view: function () { return WL.views.audit(); } },
    { re: /^#\/analytics$/, view: function () { return WL.views.analytics(); } },
    { re: /^#\/settings$/, view: function () { return WL.views.settings(); } },
    { re: /^#\/notifications$/, view: function () { return WL.views.notifications(); } },
    { re: /^#\/terms$/, view: function () { return WL.views.terms(); } },
    { re: /^#\/privacy$/, view: function () { return WL.views.privacy(); } },
    { re: /^#\/contact$/, view: function () { return WL.views.contact(); } }
  ];

  function resolve() {
    var hash = currentHash();
    for (var i = 0; i < ROUTES.length; i++) {
      var m = ROUTES[i].re.exec(hash);
      if (m) {
        try { return ROUTES[i].view(m); }
        catch (err) {
          console.error(err);
          return h('div.container.narrow', null,
            ui.alert('error', h('div', null,
              h('b', null, 'Something went wrong rendering this page. '),
              String(err && err.message))));
        }
      }
    }
    return h('div.container.narrow', null,
      ui.empty('Page not found', 'That address does not match any page on Writers Lab.'));
  }

  /* ---------------- Render ---------------- */

  var rendering = false;

  function render() {
    if (rendering) return;
    rendering = true;
    try {
      var root = document.getElementById('app');
      WL.clear(root);
      var S = WL.store.state;
      if (!S.signedIn) {
        root.appendChild(h('main', { id: 'main', tabindex: '-1' }, WL.views.picker()));
      } else {
        root.appendChild(h('div.shell', null,
          rail(),
          h('div.stage', null,
            topstrip(),
            h('main', { id: 'main', tabindex: '-1' }, resolve()),
            footer())));
      }
    } finally { rendering = false; }
  }

  WL.render = render;

  /* ---------------- Boot ---------------- */

  document.addEventListener('click', function () {
    if (openDropdown) { openDropdown = null; render(); }
  });

  window.addEventListener('hashchange', function () {
    openDropdown = null;
    render();
    window.scrollTo(0, 0);
    var main = document.getElementById('main');
    // preventScroll matters: focusing <main> would otherwise scroll the
    // sticky header off the top of every page you navigate to.
    if (main) { try { main.focus({ preventScroll: true }); } catch (e) { /* older browsers */ } }
  });

  WL.store.subscribe(function () { render(); });

  function boot() {
    WL.db.load();
    WL.store.refresh().then(function () {
      if (!location.hash && WL.store.state.signedIn) location.hash = shelfHash();
      render();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window.WL);
