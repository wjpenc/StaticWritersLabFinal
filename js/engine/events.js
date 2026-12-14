/* ============================================================
   engine/events.js - the audit log and in-app notifications.
   ============================================================ */
window.WL = window.WL || {};

(function (WL) {
  'use strict';

  var db = WL.db, rules = WL.rules;
  var now = function () { return new Date().toISOString(); };

  // Append-only: nothing in the site edits or deletes audit entries.
  function audit(s, actorUserId, action, targetType, targetId, reason, metadata) {
    s.audit.unshift({
      id: db.nextId('a'), actorUserId: actorUserId || null, action: action, targetType: targetType, targetId: targetId || null,
      reason: reason || null, metadata: metadata || null, createdAt: now()
    });
  }

  function wantsNotif(s, userId, type) {
    var p = s.notifPrefs && s.notifPrefs[userId];
    return !(p && p[String(type).split('.')[0]] === false);
  }

  function notify(s, userId, type, title, body, link) {
    if (!userId || !wantsNotif(s, userId, type)) return;
    s.notifications.unshift({
      id: db.nextId('n'), userId: userId, type: type, title: title, body: body || '', link: link || null, createdAt: now(), readAt: null
    });
  }

  // Sends to every active officer and advisor, if the matching site setting is on
  function notifyAdmins(s, type, title, body, link, settingKey, exceptUserId) {
    if (settingKey && !s.settings[settingKey]) return;
    s.users.forEach(function (u) {
      if (u.id === exceptUserId) return;
      if (rules.isActive(u) && rules.roleRank(rules.effectiveRole(u, s.settings)) >= 3) notify(s, u.id, type, title, body, link);
    });
  }

  WL.events = { audit: audit, notify: notify, notifyAdmins: notifyAdmins, now: now };
})(window.WL);
