export const SNAPSHOT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const OVERRIDE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const clean = (v) => (typeof v === 'string' ? v.trim() : '');

const ROUTINE_GROUP = /(user-access-admins|-(users|customers|guests|contributors|stakeholders|viewers)-|-(users|customers|guests|contributors|stakeholders|viewers)$)/i;

export function isRoutineGroup(name) {
  return ROUTINE_GROUP.test(clean(name));
}

function dedupe(items, keyOf) {
  const seen = new Set();
  return (items ?? []).filter((item) => {
    const key = keyOf(item);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function evaluateBlockers(snapshot) {
  const blockers = [];
  const name = clean(snapshot?.employee?.displayName) || 'This employee';

  for (const asset of dedupe(snapshot?.assets, (a) => a.id ?? a.label)) {
    if (asset.status === 'returned') continue;
    blockers.push({
      type: 'asset',
      id: asset.id,
      label: asset.label,
      reason: `${name} still holds ${asset.label}. It has not been marked returned.`,
    });
  }
  const groups = dedupe(snapshot?.groups, (g) => clean(g.name).toLowerCase());
  const routine = groups.filter((g) => isRoutineGroup(g.name));
  // One task can cover routine access. Progress still counts each membership.
  const collapseRoutine = routine.length >= 4;
  for (const group of groups) {
    if (collapseRoutine && isRoutineGroup(group.name)) continue;
    blockers.push({
      type: 'group',
      id: group.id ?? group.name,
      label: group.name,
      reason: `${name} is still a member of the access group "${group.name}".`,
    });
  }
  if (collapseRoutine) {
    const names = routine.map((g) => g.name);
    blockers.push({
      type: 'group-summary',
      id: 'routine-groups',
      label: `${names.length} routine product-access groups`,
      names,
      reason:
        `${name} is still a member of ${names.length} routine product-access groups ` +
        `(${names.slice(0, 5).join(', ')}${names.length > 5 ? `, and ${names.length - 5} more` : ''}). ` +
        'Deactivating the account or removing these memberships clears them together.',
    });
  }
  for (const issue of dedupe(snapshot?.openIssues, (i) => i.key)) {
    blockers.push({
      type: 'issue',
      id: issue.key,
      label: `${issue.key}: ${issue.summary}`,
      status: issue.status,
      reason: `${issue.key} is still open (${issue.status}) and assigned to ${name}.`,
    });
  }
  // Confluence personal space keys start with a tilde.
  const pages = dedupe(snapshot?.pages, (pg) => pg.id ?? `${pg.spaceKey}:${pg.title}`).filter(
    (pg) => !clean(pg.spaceKey).startsWith('~'),
  );
  for (const page of pages) {
    blockers.push({
      type: 'page',
      id: page.id,
      label: page.title,
      spaceKey: page.spaceKey,
      reason: `The Confluence page "${page.title}"${page.spaceKey ? ` (${page.spaceKey})` : ''} still belongs to ${name}. Hand it to a new owner.`,
    });
  }
  // A failed lookup must remain visible even when every other list is empty.
  for (const err of snapshot?.sourceErrors ?? []) {
    blockers.push({
      type: 'check-incomplete',
      id: err.source,
      label: `Could not check ${err.source}`,
      reason: `Last Day could not read ${err.source} (${err.message}). Fix the access problem and run the check again.`,
    });
  }
  return blockers;
}

/**
 * Validate an override request. An override never hides blockers; it records
 * that a named person accepted them, with a reason, for a limited time.
 */
export function validateOverride({ byName, byAccountId, reason } = {}) {
  const errors = [];
  if (!clean(byName) && !clean(byAccountId)) {
    errors.push('An override needs a named person. Anonymous overrides are not accepted.');
  }
  if (clean(reason).length < 10) {
    errors.push('Write the reason in at least 10 characters, so the next person understands the decision.');
  }
  return { ok: errors.length === 0, errors };
}

export function makeOverride({ byName, byAccountId, reason, snapshotId, now }) {
  const check = validateOverride({ byName, byAccountId, reason });
  if (!check.ok) return { ok: false, errors: check.errors };
  return {
    ok: true,
    override: {
      byName: clean(byName),
      byAccountId: clean(byAccountId),
      reason: clean(reason),
      snapshotId,
      createdAt: now,
      expiresAt: now + OVERRIDE_TTL_MS,
    },
  };
}

export function overrideIsValid(override, snapshot, now) {
  if (!override || !snapshot) return false;
  if (override.snapshotId !== snapshot.id) return false; // a new check needs a new decision
  if (now > override.expiresAt) return false;
  return validateOverride(override).ok;
}

/**
 * The close verdict. This is the single rule the validator enforces.
 * Returns { allowed, state, blockers, message }.
 * state: 'no-check' | 'stale-check' | 'blocked' | 'override' | 'clear'
 */
export function closeVerdict({ snapshot, override, now }) {
  if (!snapshot) {
    return {
      allowed: false,
      state: 'no-check',
      blockers: [],
      message:
        'Last Day has not checked this offboarding yet. Open the Last Day panel on this issue, run the check, then try closing again.',
    };
  }
  const blockers = evaluateBlockers(snapshot);
  // A named override is a decision about this exact list and lasts 7 days,
  // so it still applies after the 24-hour freshness window for new checks.
  if (blockers.length > 0 && overrideIsValid(override, snapshot, now)) {
    return {
      allowed: true,
      state: 'override',
      blockers,
      message: `${blockers.length} item(s) are still open, but ${override.byName || override.byAccountId} accepted them: "${override.reason}". The items stay listed in the Last Day panel.`,
    };
  }
  if (now - snapshot.checkedAt > SNAPSHOT_MAX_AGE_MS) {
    return {
      allowed: false,
      state: 'stale-check',
      blockers,
      message:
        'This check is out of date. Select Recheck in Last Day before closing the issue.',
    };
  }
  if (blockers.length === 0) {
    return {
      allowed: true,
      state: 'clear',
      blockers,
      message: 'No blockers remain. This offboarding can close.',
    };
  }
  const shown = blockers.slice(0, 12);
  const lines = shown.map((b) => `- ${b.reason}`).join('\n');
  const rest =
    blockers.length > shown.length
      ? `\n- …and ${blockers.length - shown.length} more. The full list is in the Last Day panel on this issue.`
      : '';
  return {
    allowed: false,
    state: 'blocked',
    blockers,
    message:
      `This offboarding cannot close yet. ${blockers.length} item(s) are still attached to the departing employee:\n${lines}${rest}\n` +
      'Clear them, or record a named override with a reason in the Last Day panel.',
  };
}

/**
 * One task per blocker, grouped so HR/IT can work the list.
 * Returns [{ kind, summary, description, blockerId }]
 */
export function taskPlan(snapshot) {
  const name = clean(snapshot?.employee?.displayName) || 'the departing employee';
  return evaluateBlockers(snapshot)
    .filter((b) => b.type !== 'check-incomplete')
    .map((b) => {
      switch (b.type) {
        case 'asset':
          return {
            kind: 'return',
            blockerId: b.id,
            summary: `Collect ${b.label} from ${name}`,
            description: `${b.reason} Collect it, then mark it returned in Last Day (Apps > Last Day) and run the check again.`,
          };
        case 'group':
          return {
            kind: 'revoke',
            blockerId: b.id,
            summary: `Remove ${name} from access group "${b.label}"`,
            description: `${b.reason} Ask a site admin to remove the membership, then run the check again in Last Day.`,
          };
        case 'group-summary':
          return {
            kind: 'revoke',
            blockerId: b.id,
            summary: `Remove ${name} from ${b.names.length} routine product-access groups`,
            description:
              `${b.reason} Groups: ${b.names.join(', ')}. ` +
              'Ask a site admin to review and remove these memberships, then run the check again in Last Day.',
          };
        case 'issue':
          return {
            kind: 'handover',
            blockerId: b.id,
            summary: `Hand over ${b.id} from ${name}`,
            description: `${b.reason} Reassign it to its new owner, or close it if the work is done. Then run the check again.`,
          };
        case 'page':
          return {
            kind: 'handover',
            blockerId: b.id,
            summary: `Give "${b.label}" a new owner`,
            description: `${b.reason} Transfer page ownership in Confluence, then run the check again.`,
          };
        default:
          return { kind: 'follow-up', blockerId: b.id, summary: b.label, description: b.reason };
      }
    });
}

/** Fictional demo snapshot. Clearly labelled; never mixed with real data. */
export function demoSnapshot(now) {
  return {
    id: `demo-${now}`,
    demo: true,
    checkedAt: now,
    employee: { accountId: 'demo-employee', displayName: 'Maya Chen (fictional demo)' },
    assets: [
      { id: 'LT-1042', label: 'Laptop LT-1042', kind: 'laptop', status: 'held' },
      { id: 'BDG-221', label: 'Office badge BDG-221', kind: 'badge', status: 'held' },
      { id: 'MON-087', label: 'Monitor MON-087', kind: 'monitor', status: 'returned' },
    ],
    groups: [
      { id: 'g1', name: 'jira-software-users' },
      { id: 'g2', name: 'finance-approvers' },
      { id: 'g3', name: 'vpn-remote-access' },
    ],
    openIssues: [
      { key: 'OPS-141', summary: 'Renew the office internet contract', status: 'In Progress' },
      { key: 'OPS-157', summary: 'Approve Q1 vendor invoices', status: 'To Do' },
    ],
    pages: [
      { id: 'p1', title: 'Finance approval runbook', spaceKey: 'FIN' },
      { id: 'p2', title: 'Vendor onboarding checklist', spaceKey: 'OPS' },
    ],
    sourceErrors: [],
  };
}

const categories = [
  ['Check incomplete', ['check-incomplete']],
  ['Equipment', ['asset']],
  ['Access groups', ['group', 'group-summary']],
  ['Jira tasks', ['issue']],
  ['Confluence pages', ['page']],
];

export function groupBlockers(blockers) {
  return categories
    .map(([label, types]) => ({ label, items: blockers.filter(b => types.includes(b.type)) }))
    .filter(group => group.items.length > 0);
}

export function clearedDemoSnapshot(now) {
  const snap = demoSnapshot(now);
  return {
    ...snap,
    id: `demo-cleared-${now}`,
    assets: snap.assets.map((a) => ({ ...a, status: 'returned' })),
    groups: [],
    openIssues: [],
    pages: [],
  };
}

export function canOverride(groups = []) {
  return groups.some((g) => /(^|[-_ ])(site-admins|administrators|org-admins|hr|human-resources|people-ops|offboarding-approvers)([-_ ]|$)/i.test(g.name ?? g));
}
