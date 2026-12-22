// Last Day backend: panel/global-page resolvers, the workflow validator,
// and the Rovo agent actions. All decisions come from src/core/lastday.js.
import { randomUUID } from 'node:crypto';
import ResolverModule from '@forge/resolver';
import { advisorMessage, handoverProgress, partialDemoSnapshot, progressBaseline } from './core/handover.js';
import { checkActivity, ticketTimeline } from './core/timeline.js';

const Resolver = ResolverModule.default ?? ResolverModule;
import {
  closeVerdict,
  SNAPSHOT_MAX_AGE_MS,
  demoSnapshot,
  makeOverride,
  taskPlan,
  canOverride,
  clearedDemoSnapshot,
} from './core/lastday.js';
import {
  canEditIssue,
  createTasks,
  readableIssue,
  currentUser,
  fetchEmployee,
  fetchGroups,
  fetchOpenIssues,
  fetchOwnedPages,
  postComment,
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
  withTaskLock,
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
  const saved = realCheck ?? demoCheck;
  // Historical IDs and checker identity stay on the server.
  const snapshot = saved ? { ...saved } : null;
  if (snapshot) delete snapshot.baseline;
  const override = snapshot?.demo ? demoOverride : realOverride;
  const now = Date.now();
  const verdict = closeVerdict({ snapshot, override, now });
  // An approved override may outlive the 24-hour observation window.
  const outOfDate = Boolean(snapshot && now - snapshot.checkedAt > SNAPSHOT_MAX_AGE_MS);
  const progress = outOfDate ? null : handoverProgress(saved);
  return { snapshot, override, verdict, progress, outOfDate, plan: snapshot ? taskPlan(snapshot) : [] };
}

const changedCheck = 'This check has changed. Reload the issue and review the new list before continuing.';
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
    const result = await action({ payload, issue, checkedBy: context.accountId });
    if (result.error || !result.snapshot) return { ...result, canEdit };
    // History belongs to the panel. A read failure must not change the
    // closure decision or turn a completed action into a retry.
    const timeline = await getAudit().then(audit => ticketTimeline(audit, key)).catch(() => null);
    return { ...result, canEdit, timeline };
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

defineIssueAction('runCheck', async ({ payload, checkedBy }) => {
  const { issueKey, accountId } = payload;
  const employee = await fetchEmployee(accountId).catch(() => null);
  if (!employee) return { error: 'Could not verify the employee in Jira. Select a person and try again.' };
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
    collect('access groups', () => fetchGroups(accountId)),
    collect('open Jira issues', () => fetchOpenIssues(accountId)),
    collect('Confluence pages', () => fetchOwnedPages(accountId)),
    getAssets(),
  ]);
  const snapshot = {
    id: randomUUID(),
    demo: false,
    checkedAt: Date.now(),
    employee,
    assets: assets.filter((a) => a.holderAccountId === accountId),
    groups,
    openIssues,
    pages,
    sourceErrors,
  };
  limitSnapshotSize(snapshot);
  const previous = await getSnapshot(issueKey);
  const baseline = progressBaseline(snapshot, previous, checkedBy);
  // Optional history must never truncate the check or affect the verdict.
  if (baseline && Buffer.byteLength(JSON.stringify({ ...snapshot, baseline }), 'utf8') <= 235000) {
    snapshot.baseline = baseline;
  }
  await saveSnapshot(issueKey, snapshot);
  const me = await currentUser().catch(() => ({ displayName: 'unknown' }));
  await appendAudit({
    action: 'check',
    issueKey,
    by: me.displayName,
    ...checkActivity(snapshot, previous, checkedBy),
  });
  return stateFor(issueKey);
});

async function saveDemoStep(issueKey, action, snapshot) {
  await saveDemoSnapshot(issueKey, snapshot);
  const me = await currentUser().catch(() => ({ displayName: 'unknown' }));
  const progress = handoverProgress(snapshot);
  await appendAudit({
    action, issueKey, by: me.displayName,
    detail: action === 'demo-loaded'
      ? `${snapshot.employee.displayName} · ${progress.remaining} blockers`
      : `${progress.resolved} handed over · ${progress.remaining} remaining`,
  });
  return stateFor(issueKey);
}

defineIssueAction('loadDemo', async ({ payload }) => {
  const real = await getSnapshot(payload.issueKey);
  if (real && !real.demo) {
    return { error: 'This issue already has a real check, so the fictional demo will not replace it. Use a fresh issue to try the demo.' };
  }
  const snapshot = { ...demoSnapshot(Date.now()), id: randomUUID() };
  return saveDemoStep(payload.issueKey, 'demo-loaded', snapshot);
});

defineIssueAction('partialDemo', async ({ payload }) => {
  const current = await stateFor(payload.issueKey);
  if (!current.snapshot?.demo || current.snapshot.id !== payload.snapshotId
      || current.verdict.state !== 'blocked' || current.progress?.resolved !== 0) {
    return { error: changedCheck };
  }
  return saveDemoStep(payload.issueKey, 'demo-partial', { ...partialDemoSnapshot(Date.now()), id: randomUUID() });
});

defineIssueAction('clearDemo', async ({ payload }) => {
  const current = await stateFor(payload.issueKey);
  if (!current.snapshot?.demo) return current;
  return saveDemoStep(payload.issueKey, 'demo-cleared', clearedDemoSnapshot(Date.now()));
});

defineIssueAction('createTasks', ({ payload, issue }) =>
  withTaskLock(issue.key, () => createMissingTasks(issue, payload.snapshotId)),
);

async function createMissingTasks(issue, snapshotId) {
  const issueKey = issue.key;
  const { snapshot, plan: fullPlan } = await stateFor(issueKey);
  if (!snapshot || snapshot.id !== snapshotId) return { error: changedCheck };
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
      demo: snapshot.demo,
      created: created.length,
      requested: pending.length,
      taskKeys: created.slice(0, 3).map(task => task.key),
      by: me.displayName,
      detail: `Created ${created.length} of ${pending.length} requested sub-tasks`,
    });
    if (created.length) {
      const keys = created.map(result => result.key).join(', ');
      await postComment(issueKey, `Last Day created ${keys}. Recheck after the handover.`).catch(() => null);
    }
  }
  return { results, ...(await stateFor(issueKey)) };
}

defineIssueAction('recordOverride', async ({ payload }) => {
  const { issueKey, reason } = payload;
  const { snapshot, verdict } = await stateFor(issueKey);
  if (!snapshot) return { error: 'Run the check first. An override accepts a specific blocker list, and there is none yet.' };
  if (payload.snapshotId !== snapshot.id) return { error: changedCheck };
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
    demo: snapshot.demo,
    accepted: verdict.blockers.length,
    by: me.displayName,
    detail: `Accepted ${verdict.blockers.length} blocker(s): ${made.override.reason}`,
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
  const { label, kind, holderAccountId } = payload;
  if (!label?.trim()) return { error: 'Give the item a label, for example Laptop LT-1042.' };
  const holder = await fetchEmployee(holderAccountId).catch(() => null);
  if (!holder) return { error: 'Could not verify the holder in Jira. Select a person and try again.' };
  const assets = await getAssets();
  assets.push({
    id: randomUUID(),
    label: label.trim(),
    kind: kind?.trim() || 'equipment',
    holderAccountId: holder.accountId,
    holderName: holder.displayName,
    status: 'held',
  });
  await saveAssets(assets);
  const me = await currentUser().catch(() => ({ displayName: 'unknown' }));
  await appendAudit({
    action: 'asset-registered',
    by: me.displayName,
    detail: `${label.trim()} held by ${holder.displayName}`,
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

export async function agentHandover(payload) {
  const issueKey = typeof payload?.issueKey === 'string' ? payload.issueKey.trim().toUpperCase() : '';
  if (!issueKey) return 'Tell me the offboarding issue key, for example OPS-123.';
  if (!(await readableIssue(issueKey))) return accessError;
  return advisorMessage(await stateFor(issueKey));
}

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
