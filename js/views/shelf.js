/* ============================================================
   views/shelf.js - the Shelf.
   One card grid serves both "Needs review" (reviewers) and
   "All approved work" (everyone).
   ============================================================ */
window.WL = window.WL || {}; WL.views = WL.views || {};

(function (WL) {
  'use strict';
  var h = WL.h, ui = WL.ui, A = WL.actions;

  var st = { q: '', genre: '', tag: '', feedback: '', sort: 'newest' };

  function count(w) {
    return WL.workComments(w.id).filter(function (c) { return !c.deletedAt && !c.heldForApproval && !c.parentCommentId; }).length;
  }
  function wantsLabel(w) {
    var f = (w.feedbackFocus || 'General impressions').toLowerCase();
    return 'Wants: ' + f.replace(' and organization', '').replace(' and mechanics', '').replace(' and citation', '').replace(' and style', '').replace(' strength', '').replace('general impressions', 'general');
  }
  function lede(w) { return String(w.body || w.description || '').split('\n')[0]; }

  function card(w, opts) {
    var me = WL.me();
    var claim = WL.activeClaim(w.id);
    var mine = claim && claim.userId === me.id;
    var reviewer = WL.can('commentAnywhere') && w.authorUserId !== me.id;

    var action;
    if (opts.reviewMode && reviewer) {
      if (mine) action = h('button.btn.btn-primary.btn-sm', { type: 'button', onclick: function () { location.hash = '#/work/' + w.id; } }, 'Start reading');
      else if (claim) action = h('button.btn.btn-sm', { type: 'button', disabled: true }, 'Claimed by a reviewer');
      else action = h('button.btn.btn-sm', {
        type: 'button',
        onclick: function () { A.claimWork(w.id).then(function (r) { if (r.ok) ui.toast('Claimed for 48 hours. Other reviewers will see you are on it.'); }); }
      }, 'Claim 48 h');
    } else {
      action = h('button.btn.btn-sm', { type: 'button', onclick: function () { location.hash = '#/work/' + w.id; } }, 'Read');
    }

    return h('article.piece' + (mine ? '.mine-claim' : ''), null,
      h('div.top', null,
        h('div', { style: 'min-width:0' },
          h('h3', { tabindex: '0', role: 'link', onclick: function () { location.hash = '#/work/' + w.id; },
            onkeydown: function (e) { if (e.key === 'Enter') location.hash = '#/work/' + w.id; } }, w.title),
          null),
        w.needsAttention ? h('span.attn', null, 'Needs attention')
          : null),
      h('div.lede', null, lede(w)),
      (w.tags || []).length ? h('div.row.wrap', { style: 'gap:6px' }, w.tags.slice(0, 3).map(function (t) { return ui.writingTag(t); })) : null,
      h('div.foot', null, h('span.wants', null, wantsLabel(w)), action));
  }

  function filters(S) {
    return h('div.shelf-filters', null,
      h('input.input', {
        type: 'search', placeholder: 'Search titles, tags…', value: st.q, 'aria-label': 'Search approved work',
        oninput: function (e) { st.q = e.target.value; WL.render(); var el = document.querySelector('.shelf-filters .input'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }
      }),
      ui.select([{ value: '', label: 'Genre ▾' }].concat(WL.GENRES.map(function (g) { return { value: g, label: g }; })),
        st.genre, function (v) { st.genre = v; WL.render(); }, { label: 'Filter by genre' }),
      ui.select([{ value: '', label: 'Course / tag ▾' }].concat(S.tags.map(function (t) { return { value: t, label: t }; })),
        st.tag, function (v) { st.tag = v; WL.render(); }, { label: 'Filter by tag' }),
      ui.select([{ value: '', label: 'Wants ▾' }].concat(WL.FEEDBACK_FOCUS.map(function (f) { return { value: 'focus:' + f, label: f }; }))
        .concat([{ value: 'none', label: 'No reviews yet' }, { value: 'some', label: 'Has reviews' }]),
        st.feedback, function (v) { st.feedback = v; WL.render(); }, { label: 'Filter by feedback' }),
      ui.select([{ value: 'newest', label: 'Newest' }, { value: 'title', label: 'Title A–Z' }, { value: 'most', label: 'Most reviews' }, { value: 'fewest', label: 'Fewest reviews' }],
        st.sort, function (v) { st.sort = v; WL.render(); }, { label: 'Sort' }));
  }

  function applyFilters(list) {
    return list.filter(function (w) {
      if (st.genre && w.genre !== st.genre) return false;
      if (st.tag && (w.tags || []).indexOf(st.tag) === -1) return false;
      if (st.feedback === 'none' && count(w) > 0) return false;
      if (st.feedback === 'some' && count(w) === 0) return false;
      if (st.feedback.indexOf('focus:') === 0 && w.feedbackFocus !== st.feedback.slice(6)) return false;
      if (st.q) {
        var hay = (w.title + ' ' + (w.description || '') + ' ' + (w.tags || []).join(' ') + ' ' + w.genre).toLowerCase();
        if (hay.indexOf(st.q.toLowerCase()) === -1) return false;
      }
      return true;
    });
  }

  function go(hash) { if (location.hash === hash) WL.render(); else location.hash = hash; }

  function shelf(tab) {
    var S = WL.store.state;
    var me = WL.me();
    var isReviewer = WL.can('commentAnywhere');
    var approved = S.works.filter(function (w) { return w.status === 'approved'; });

    var reviewable = approved.filter(function (w) { return w.authorUserId !== me.id; });
    var needs = reviewable.slice().sort(function (a, b) {
      if (!!b.needsAttention !== !!a.needsAttention) return b.needsAttention ? 1 : -1;
      var ca = count(a), cb = count(b);
      if (ca !== cb) return ca - cb;
      return new Date(a.moderatedAt || a.createdAt) - new Date(b.moderatedAt || b.createdAt);
    });
    var claimedByMe = reviewable.filter(function (w) { var c = WL.activeClaim(w.id); return c && c.userId === me.id; });

    var list;
    if (tab === 'needs') list = applyFilters(needs);
    else if (tab === 'claimed') list = applyFilters(claimedByMe);
    else {
      list = applyFilters(approved);
      var keyFns = {
        newest: [function (w) { return w.moderatedAt || w.createdAt; }, 'desc'],
        title: [function (w) { return w.title.toLowerCase(); }, 'asc'],
        most: [count, 'desc'], fewest: [count, 'asc']
      };
      var k = keyFns[st.sort] || keyFns.newest;
      list = WL.sortBy(list, k[0], k[1]);
    }

    var myReviews = S.comments.filter(function (c) { return c.authorUserId === me.id && !c.deletedAt && !c.parentCommentId; }).length;
    var credit = isReviewer ? h('div.credit', null,
      h('span.n', null, String(myReviews)),
      h('b', null, myReviews === 1 ? 'review from you' : 'reviews from you')) : null;

    var titles = { needs: ['Needs review'], claimed: ['Claimed by me'], all: ['Shelf'] };

    return h('div.container', null,
      h('div.shelf-head', null,
        h('div', null,
          h('h1', null, titles[tab][0]),
          h('div.shelf-tabs', { role: 'tablist' },
          isReviewer ? h('button.shelf-tab' + (tab === 'needs' ? '.on' : ''), { type: 'button', role: 'tab', onclick: function () { WL.views._shelfTab = null; go('#/needs-review'); } }, 'Needs review (' + needs.length + ')') : null,
          isReviewer ? h('button.shelf-tab' + (tab === 'claimed' ? '.on' : ''), { type: 'button', role: 'tab', onclick: function () { WL.views._shelfTab = 'claimed'; go('#/needs-review'); } }, 'Claimed by me (' + claimedByMe.length + ')') : null,
          h('button.shelf-tab' + (tab === 'all' ? '.on' : ''), { type: 'button', role: 'tab', onclick: function () { go('#/browse'); } }, 'All approved work'))),
        credit),
      h('div.shelf-bar', null, filters(S)),
      !isReviewer && tab === 'all' ? h('div.mb16', null, ui.alert('info', h('div', null,
        'You can read any piece and reply to notes on your own work. Want to leave notes for others? ',
        h('button.btn-link', { type: 'button', onclick: function () { location.hash = '#/apply'; } }, 'Apply to be a peer reviewer'), '.'))) : null,
      list.length
        ? h('div.shelf-grid', null, list.map(function (w) { return card(w, { reviewMode: tab !== 'all' }); }))
        : ui.empty('Nothing matches', tab === 'claimed' ? 'Claim a piece from Needs review and it shows up here.' : 'Try clearing a filter.'));
  }

  WL.views.browse = function () { WL.views._shelfTab = null; return shelf('all'); };
  WL.views.needsReview = function () {
    if (!WL.can('commentAnywhere')) { location.hash = '#/browse'; return h('div'); }
    return shelf(WL.views._shelfTab === 'claimed' ? 'claimed' : 'needs');
  };
})(window.WL);
