// Last Day backend: panel/global-page resolvers, the workflow validator,
// and the Rovo agent actions. All decisions come from src/core/lastday.js.
import { randomUUID } from 'node:crypto';
import ResolverModule from '@forge/resolver';

const Resolver = ResolverModule.default ?? ResolverModule;
import {
  closeVerdict,
  demoSnapshot,
  evaluateBlockers,
  makeOverride,
  taskPlan,
  blockerSummary,
  canOverride,
  clearedDemoSnapshot,
} from './core/lastday.js';
import {
  canEditIssue,
  createTasks,
  readableIssue,
  currentUser,
  fetchGroups,
  fetchOpenIssues,
  fetchOwnedPages,
  postComment,
  searchUsers,
} from './adapters.js';
import {
  appendAudit,
  getAssets,
  getAudit,
  getOverride,
  getSnapshot,
  saveAssets,
  saveOverride,
  saveSnapshot,
  getDemoSnapshot,
  saveDemoSnapshot,
  getDemoOverride,
  saveDemoOverride,
  getTaskLedger,
  saveTaskLedger,
} from './store.js';

const resolver = new Resolver();

async function stateFor(issueKey) {
  const [real, demo, realOverride, demoOverride] = await Promise.all([
    getSnapshot(issueKey), getDemoSnapshot(issueKey), getOverride(issueKey), getDemoOverride(issueKey),
  ]);
  // Demo data lives apart and never replaces a real check. The validator
  // uses the real snapshot when one exists; demo only drives a demo ticket.
  // Older versions stored the demo in the real slot; treat that as demo so
  // an upgraded demo ticket still clears and overrides against one snapshot.
  const realCheck = real && !real.demo ? real : null;
  const demoCheck = demo ?? (real?.demo ? real : null);
  const snapshot = realCheck ?? demoCheck;
  const override = snapshot?.demo ? demoOverride : realOverride;
  const verdict = closeVerdict({ snapshot, override, now: Date.now() });
  return { snapshot, override, verdict, summary: snapshot ? blockerSummary(snapshot) : [], plan: snapshot ? taskPlan(snapshot) : [] };
}
async function snapshotFor(issueKey, demo) {
  const [real, demoCheck] = await Promise.all([getSnapshot(issueKey), getDemoSnapshot(issueKey)]);
  const legacyDemo = real?.demo ? real : null;
  // A panel can still show a demo after another tab has run a real check.
  // Never translate a stale demo action into a write against the real check.
  if (demo && real && !real.demo) return null;
  if (demo) return demoCheck ?? legacyDemo;
  return (real && !real.demo ? real : null) ?? demoCheck ?? legacyDemo;
}

const accessError = 'Last Day could not verify access to this Jira issue. Check the issue key and your permissions.';

function defineIssueAction(name, action) {
  resolver.define(name, async ({ context, payload }) => {
    const key = context.extension?.issue?.key;
    if (!context.accountId || key !== payload.issueKey) return { error: accessError };
    const issue = await readableIssue(key);
    if (!issue) return { error: accessError };
    const canEdit = await canEditIssue(key).catch(() => false);
    if (!canEdit && name !== 'getState') {
      return { error: 'You need permission to edit this issue to change the offboarding check.' };
    }
    return { ...(await action({ payload, issue })), canEdit };
  });
}

defineIssueAction('getState', ({ issue }) => stateFor(issue.key));

// Leave headroom under the 240 KiB KVS limit. UTF-8 byte length can be
// considerably larger than the JS string length for names and titles.
function limitSnapshotSize(snapshot) {
  const fits = () => Buffer.byteLength(JSON.stringify(snapshot), 'utf8') <= 220000;
  if (fits()) return;
  snapshot.sourceErrors.push({
    source: 'full blocker list',
    message: 'the list is too large to store in full. Resolve the items shown and recheck',
  });
  snapshot.openIssues = snapshot.openIssues.slice(0, 300);
  snapshot.pages = snapshot.pages.slice(0, 300);
  // A fixed item count alone cannot bound the stored size.
  const lists = [snapshot.openIssues, snapshot.pages, snapshot.groups, snapshot.assets];
  while (!fits()) {
    const largest = lists.reduce((a, b) => a.length >= b.length ? a : b);
    if (!largest.length) throw new Error('Check metadata exceeds the storage limit.');
    largest.length = Math.floor(largest.length / 2);
  }
}

defineIssueAction('runCheck', async ({ payload }) => {
  const { issueKey, accountId, displayName } = payload;
  if (!accountId?.trim()) {
    return { error: 'Enter the departing employee\u2019s Atlassian account ID first. You can copy it from their profile, or load the fictional demo below.' };
  }
  const sourceErrors = [];
  const collect = async (source, fn) => {
    try {
      return await fn();
    } catch (err) {
      sourceErrors.push({ source, message: err.message });
      return [];
    }
  };
  const [groups, openIssues, pages, assets] = await Promise.all([
    collect('access groups', () => fetchGroups(accountId.trim())),
    collect('open Jira issues', () => fetchOpenIssues(accountId.trim())),
    collect('Confluence pages', () => fetchOwnedPages(accountId.trim())),
    getAssets(),
  ]);
  const snapshot = {
    id: randomUUID(),
    demo: false,
    checkedAt: Date.now(),
    employee: { accountId: accountId.trim(), displayName: displayName?.trim() || accountId.trim() },
    assets: assets.filter((a) => a.holderAccountId === accountId.trim()),
    groups,
    openIssues,
    pages,
    sourceErrors,
  };
  limitSnapshotSize(snapshot);
  await saveSnapshot(issueKey, snapshot);
  const me = await currentUser().catch(() => ({ displayName: 'unknown' }));
  await appendAudit({
    action: 'check',
    issueKey,
    by: me.displayName,
    detail: `${evaluateBlockers(snapshot).length} blocker(s) for ${snapshot.employee.displayName}`,
  });
  return stateFor(issueKey);
});

resolver.define('searchUsers', async ({ payload }) => {
  const query = payload.query?.trim();
  if (!query || query.length < 2) return { users: [] };
  try {
    return { users: await searchUsers(query) };
  } catch (err) {
    return { error: `Could not search people: ${err.message}` };
  }
});

defineIssueAction('loadDemo', async ({ payload }) => {
  const real = await getSnapshot(payload.issueKey);
  if (real && !real.demo) {
    return { error: 'This issue already has a real check, so the fictional demo will not replace it. Use a fresh issue to try the demo.' };
  }
  const snapshot = { ...demoSnapshot(Date.now()), id: randomUUID() };
  await saveDemoSnapshot(payload.issueKey, snapshot);
  await appendAudit({ action: 'demo-loaded', issueKey: payload.issueKey, by: 'demo', detail: 'Fictional demo data loaded' });
  return stateFor(payload.issueKey);
});

defineIssueAction('clearDemo', async ({ payload }) => {
  if (!(await snapshotFor(payload.issueKey, true))) return stateFor(payload.issueKey);
  await saveDemoSnapshot(payload.issueKey, clearedDemoSnapshot(Date.now()));
  await appendAudit({ action: 'demo-cleared', issueKey: payload.issueKey, by: 'demo', detail: 'Fictional demo items simulated as handed over' });
  return stateFor(payload.issueKey);
});

defineIssueAction('createTasks', async ({ payload, issue }) => {
  const { issueKey } = payload;
  const snapshot = await snapshotFor(issueKey, payload.demo);
  if (!snapshot) return { error: 'Run the check first. There is no blocker list to turn into tasks yet.' };
  const fullPlan = taskPlan(snapshot);
  if (fullPlan.length === 0) return { error: 'Nothing is blocked, so there are no tasks to create.' };
  const ledger = await getTaskLedger(issueKey);
  const employeeId = snapshot.employee.accountId;
  const done = ledger[employeeId] ?? {};
  const pending = fullPlan.filter(task => !done[task.blockerId]);
  const fresh = pending.length ? await createTasks(issue, pending) : [];

  // Page titles can repeat. Match each response to the blocker that requested it.
  const byBlocker = new Map(pending.map((task, i) => [task.blockerId, fresh[i]]));
  const results = fullPlan.map(task => byBlocker.get(task.blockerId) ?? {
    summary: task.summary, ok: true, key: done[task.blockerId], alreadyCreated: true,
  });

  if (fresh.length) {
    const created = fresh.filter(result => result.ok);
    for (const [id, result] of byBlocker) {
      if (result.ok) done[id] = result.key;
    }
    ledger[employeeId] = done;
    await saveTaskLedger(issueKey, ledger);
    const me = await currentUser().catch(() => ({ displayName: 'unknown' }));
    await appendAudit({
      action: 'tasks-created',
      issueKey,
      by: me.displayName,
      detail: `Created ${created.length} of ${pending.length} requested sub-tasks`,
    });
    if (created.length) {
      const keys = created.map(result => result.key).join(', ');
      await postComment(issueKey, `Last Day created ${keys}. Recheck after the handover.`).catch(() => null);
    }
  }
  return { results, ...(await stateFor(issueKey)) };
});

defineIssueAction('recordOverride', async ({ payload }) => {
  const { issueKey, reason } = payload;
  const { snapshot, verdict } = await stateFor(issueKey);
  if (!snapshot) return { error: 'Run the check first. An override accepts a specific blocker list, and there is none yet.' };
  if (!payload.snapshotId || payload.snapshotId !== snapshot.id) {
    return { error: 'This check has changed. Reload the issue and review the new list before approving.' };
  }
  if (verdict.state !== 'blocked') {
    return { error: 'Only a current, blocked check can be overridden. Reload the issue to see its status.' };
  }
  const me = await currentUser();
  if (!snapshot.demo) {
    const groups = await fetchGroups(me.accountId).catch(() => []);
    if (!canOverride(groups)) {
      return { error: 'Only HR, People Ops, an offboarding approver, or a site admin can record an override for a real offboarding.' };
    }
  }
  const made = makeOverride({
    byName: me.displayName,
    byAccountId: me.accountId,
    reason,
    snapshotId: snapshot.id,
    now: Date.now(),
  });
  if (!made.ok) return { error: made.errors.join(' ') };
  if (snapshot.demo) await saveDemoOverride(issueKey, made.override); else await saveOverride(issueKey, made.override);
  await appendAudit({
    action: 'override',
    issueKey,
    by: me.displayName,
    detail: `Accepted ${evaluateBlockers(snapshot).length} blocker(s): ${made.override.reason}`,
  });
  await postComment(
    issueKey,
    `Last Day override recorded by ${me.displayName}: "${made.override.reason}". The blockers stay listed in the Last Day panel and this decision expires in 7 days.`,
  ).catch(() => null);
  return stateFor(issueKey);
});

// --- Asset registry (global page) -------------------------------------------
async function requireRegistryAccess() {
  const me = await currentUser();
  const groups = await fetchGroups(me.accountId).catch(() => []);
  return canOverride(groups) ? null : { error: 'Only HR, People Ops, an offboarding approver, or a site admin can use the equipment registry and audit log.' };
}

resolver.define('getRegistry', async () => (await requireRegistryAccess()) ?? ({ assets: await getAssets(), audit: await getAudit() }));

resolver.define('addAsset', async ({ payload }) => {
  const denied = await requireRegistryAccess(); if (denied) return denied;
  const { label, kind, holderAccountId, holderName } = payload;
  if (!label?.trim() || !holderAccountId?.trim()) {
    return { error: 'Give the item a label (for example "Laptop LT-1042") and the holder\u2019s account ID.' };
  }
  const assets = await getAssets();
  assets.push({
    id: randomUUID(),
    label: label.trim(),
    kind: kind?.trim() || 'equipment',
    holderAccountId: holderAccountId.trim(),
    holderName: holderName?.trim() || holderAccountId.trim(),
    status: 'held',
  });
  await saveAssets(assets);
  const me = await currentUser().catch(() => ({ displayName: 'unknown' }));
  await appendAudit({
    action: 'asset-registered',
    by: me.displayName,
    detail: `${label.trim()} held by ${holderName?.trim() || holderAccountId.trim()}`,
  });
  return { assets, audit: await getAudit() };
});

resolver.define('markAssetReturned', async ({ payload }) => {
  const denied = await requireRegistryAccess(); if (denied) return denied;
  const assets = await getAssets();
  const asset = assets.find((a) => a.id === payload.assetId);
  if (asset) asset.status = 'returned';
  await saveAssets(assets);
  const me = await currentUser().catch(() => ({ displayName: 'unknown' }));
  await appendAudit({ action: 'asset-returned', by: me.displayName, detail: asset?.label ?? payload.assetId });
  return { assets, audit: await getAudit() };
});

export const handler = resolver.getDefinitions();

// --- Workflow validator ------------------------------------------------------
// Attached by an admin to the close transition. Reads the stored snapshot
// only: fast, deterministic, and fail-closed when no fresh check exists.
export async function validateClose(args) {
  const issueKey = args?.issue?.key;
  if (!issueKey) {
    return { result: false, errorMessage: 'Last Day could not tell which issue is closing, so it refused the transition. Run the Last Day check and try again.' };
  }
  const { verdict } = await stateFor(issueKey);
  return { result: verdict.allowed, errorMessage: verdict.message };
}

// --- Rovo agent actions (read-only) ------------------------------------------

export async function agentBlockers(payload) {
  const issueKey = typeof payload?.issueKey === 'string' ? payload.issueKey.trim().toUpperCase() : '';
  if (!issueKey) return 'Tell me the offboarding issue key, for example OPS-123, and I will list what is still attached.';
  if (!(await readableIssue(issueKey))) return accessError;
  const { snapshot, verdict } = await stateFor(issueKey);
  if (!snapshot) return `Last Day has not checked ${issueKey} yet. Open the issue, use the Last Day panel, and run the check.`;
  const shown = verdict.blockers.slice(0, 20);
  const lines = shown.map((b) => `- ${b.reason}`).join('\n');
  const rest = verdict.blockers.length > shown.length ? `\n- …and ${verdict.blockers.length - shown.length} more in the Last Day panel.` : '';
  const list = lines ? `\n${lines}${rest}` : '';
  return `${verdict.message}${verdict.state === 'blocked' ? '' : list}`;
}

export async function agentVerdict(payload) {
  const issueKey = typeof payload?.issueKey === 'string' ? payload.issueKey.trim().toUpperCase() : '';
  if (!issueKey) return 'Tell me the offboarding issue key, for example OPS-123.';
  if (!(await readableIssue(issueKey))) return accessError;
  const { verdict } = await stateFor(issueKey);
  return verdict.message;
}

// --- Daily housekeeping --------------------------------------------------------
// Snapshots and overrides expire by rule in the core; this only leaves a
// trace that the app is alive and reminds nobody. No writes to Jira.
export async function dailyHousekeeping() {
  console.log('Last Day housekeeping: expiry is enforced by the core rules on every read.');
}
