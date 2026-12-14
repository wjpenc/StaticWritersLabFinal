/* ============================================================
   rules.js - roles and the permission table.

   Used in two places, so they can never disagree:
     - the engine (js/engine/actions.js) checks every action
       against it before changing anything;
     - the pages use it to decide which buttons to show.
       Hiding a button is a convenience, not a lock.
   ============================================================ */
window.WL = window.WL || {};

(function (WL) {
  'use strict';

  var ROLES = {
    student: { label: 'Student', rank: 1, color: 'grey' },
    reviewer: { label: 'Reviewer', rank: 2, color: 'cyan' },
    officer: { label: 'Officer', rank: 3, color: 'purple' },
    advisor: { label: 'Advisor', rank: 4, color: 'gold' }
  };

  var STATUS = {
    pending: { label: 'Pending Review', color: 'gold' },
    flagged: { label: 'Flagged', color: 'red' },
    approved: { label: 'Approved', color: 'green' },
    denied: { label: 'Denied', color: 'red' },
    changes_requested: { label: 'Changes Requested', color: 'volcano' },
    withdrawn: { label: 'Withdrawn', color: 'grey' }
  };

  var GENRES = [
    'Personal Essay', 'Argumentative Essay', 'Literary Analysis', 'Short Fiction',
    'Poetry', 'College Application Essay', 'Research Paper', 'Creative Nonfiction',
    'Journalism', 'Speech / Oratory'
  ];

  // The school's English courses. Shown first, as their own group, when tagging a submission.
  var COURSE_TAGS = [
    'English 9', 'English 9H', 'English 10', 'English 10H', 'Literacy Lab', 'English 11',
    'AP Literature', 'AP Language', 'AP Seminar', 'AP Research', 'ACP Discovering Literature', 'ACP Speech',
    'Genres: Gothic/Horror Literature', 'Genres: Young Adult Literature', 'Themes: Sports Literature',
    'Themes: War Literature', 'Classical Literature', 'Poetry', 'Ethnic Literature', 'Creative Writing'
  ];

  var FEEDBACK_FOCUS = [
    'Structure and organization', 'Grammar and mechanics', 'Argument strength',
    'Voice and style', 'Evidence and citation', 'General impressions'
  ];

  // Settings officers may change. Everything else is advisor-only.
  var OFFICER_SETTINGS = [
    'probationaryComments', 'probationCommentCount', 'minCommentLength', 'showFeedbackScaffold',
    'maxFileSizeMB', 'uploadsPerDay', 'autoScreening',
    'notifyAdminNewSubmission', 'notifyAdminNewApplication', 'notifyAdminHighSeverity',
    'notifyAdminCommentReported'
  ];

  function roleLabel(roleKey) { return (ROLES[roleKey] || {}).label || roleKey; }
  function roleRank(roleKey) { return (ROLES[roleKey] || {}).rank || 0; }

  // Expired elevated roles fall back to the base student role
  function effectiveRole(u, settings) {
    if (!u) return 'student';
    if (u.role === 'advisor') return u.role;
    if (settings && settings.roleExpiryEnabled && u.roleExpiresAt &&
        new Date(u.roleExpiresAt).getTime() < Date.now()) return 'student';
    return u.role;
  }

  // Is this account allowed to do anything? (Suspended accounts may only read.)
  function isActive(u) {
    return !!u && !u.suspendedAt;
  }

  /* can(user, capability, ctx, settings)
     ctx.work is the submission involved, when there is one. */
  function can(u, capability, ctx, settings) {
    if (!u) return false;
    if (u.suspendedAt) return false;   // suspended accounts may only read
    var rank = roleRank(effectiveRole(u, settings));
    var isAdmin = rank >= 3;
    var isTeacher = rank >= 4;

    switch (capability) {
      case 'upload':
      case 'reportComment':
      case 'applyReviewer':
        return true;

      case 'comment':
        // Reviewers and administrators may comment on anything.
        // Ordinary students may reply only on their own work.
        if (rank >= 2) return true;
        return !!(ctx && ctx.work && ctx.work.authorUserId === u.id);

      case 'commentAnywhere':
        return rank >= 2;

      case 'moderate':            // approve / deny submissions, clear flags
      case 'reviewApplications':
      case 'deleteComment':
      case 'revokeReviewer':
      case 'manageAccounts':
      case 'viewAudit':
      case 'limitedSettings':
      case 'viewAnalytics':
        return isAdmin;

      case 'viewAuthorIdentity':
        if (isTeacher) return true;
        if (rank === 3) return !!(settings && settings.officersCanSeeAuthors);
        return false;

      case 'grantAdmin':
      case 'transferAdvisor':
      case 'fullSettings':
        return isTeacher;

      default:
        return false;
    }
  }

  function canSeeAuthorOf(u, w, settings) {
    if (!u || !w) return false;
    if (w.authorUserId === u.id) return true;
    return can(u, 'viewAuthorIdentity', null, settings);
  }

  // Who may read a submission at all
  function canViewWork(u, w, settings) {
    if (!u || !w) return false;
    if (w.authorUserId === u.id) return true;
    if (can(u, 'moderate', null, settings)) return true;
    return w.status === 'approved';   // suspended accounts can still read
  }

  WL.rules = {
    ROLES: ROLES, STATUS: STATUS, GENRES: GENRES, COURSE_TAGS: COURSE_TAGS, FEEDBACK_FOCUS: FEEDBACK_FOCUS,
    OFFICER_SETTINGS: OFFICER_SETTINGS,
    roleLabel: roleLabel, roleRank: roleRank, effectiveRole: effectiveRole,
    isActive: isActive, can: can, canSeeAuthorOf: canSeeAuthorOf, canViewWork: canViewWork
  };
})(window.WL);
