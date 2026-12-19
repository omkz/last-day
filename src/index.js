// Last Day backend: panel/global-page resolvers, the workflow validator,
// and the Rovo agent actions. All decisions come from src/core/lastday.js.
import ResolverModule from '@forge/resolver';

const Resolver = ResolverModule.default ?? ResolverModule;
import {
  closeVerdict,
  demoSnapshot,
  evaluateBlockers,
  makeOverride,
  taskPlan,
} from './core/lastday.js';
import {
  createTasks,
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
} from './store.js';

const resolver = new Resolver();

async function stateFor(issueKey) {
  const [snapshot, override] = await Promise.all([getSnapshot(issueKey), getOverride(issueKey)]);
  const verdict = closeVerdict({ snapshot, override, now: Date.now() });
  return { snapshot, override, verdict, plan: snapshot ? taskPlan(snapshot) : [] };
}

resolver.define('getState', async ({ payload }) => stateFor(payload.issueKey));

resolver.define('runCheck', async ({ payload }) => {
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
    id: `check-${Date.now()}`,
    demo: false,
    checkedAt: Date.now(),
    employee: { accountId: accountId.trim(), displayName: displayName?.trim() || accountId.trim() },
    assets: assets.filter((a) => a.holderAccountId === accountId.trim()),
    groups,
    openIssues,
    pages,
    sourceErrors,
  };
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

resolver.define('loadDemo', async ({ payload }) => {
  const snapshot = demoSnapshot(Date.now());
  await saveSnapshot(payload.issueKey, snapshot);
  await appendAudit({ action: 'demo-loaded', issueKey: payload.issueKey, by: 'demo', detail: 'Fictional demo data loaded' });
  return stateFor(payload.issueKey);
});

resolver.define('createTasks', async ({ payload }) => {
  const { issueKey } = payload;
  const snapshot = await getSnapshot(issueKey);
  if (!snapshot) return { error: 'Run the check first. There is no blocker list to turn into tasks yet.' };
  const plan = taskPlan(snapshot);
  if (plan.length === 0) return { error: 'Nothing is blocked, so there are no tasks to create.' };
  const results = await createTasks(issueKey, plan);
  const created = results.filter((r) => r.ok);
  const me = await currentUser().catch(() => ({ displayName: 'unknown' }));
  await appendAudit({
    action: 'tasks-created',
    issueKey,
    by: me.displayName,
    detail: `${created.length} of ${results.length} task(s) created`,
  });
  if (created.length > 0) {
    await postComment(
      issueKey,
      `Last Day created ${created.length} follow-up task(s) for this offboarding: ${created.map((r) => r.key).join(', ')}. This ticket stays open until the check comes back clear, or a named override is recorded.`,
    ).catch(() => null);
  }
  return { results, ...(await stateFor(issueKey)) };
});

resolver.define('recordOverride', async ({ payload }) => {
  const { issueKey, reason } = payload;
  const snapshot = await getSnapshot(issueKey);
  if (!snapshot) return { error: 'Run the check first. An override accepts a specific blocker list, and there is none yet.' };
  const me = await currentUser();
  const made = makeOverride({
    byName: me.displayName,
    byAccountId: me.accountId,
    reason,
    snapshotId: snapshot.id,
    now: Date.now(),
  });
  if (!made.ok) return { error: made.errors.join(' ') };
  await saveOverride(issueKey, made.override);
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

resolver.define('getRegistry', async () => ({ assets: await getAssets(), audit: await getAudit() }));

resolver.define('addAsset', async ({ payload }) => {
  const { label, kind, holderAccountId, holderName } = payload;
  if (!label?.trim() || !holderAccountId?.trim()) {
    return { error: 'Give the item a label (for example "Laptop LT-1042") and the holder\u2019s account ID.' };
  }
  const assets = await getAssets();
  assets.push({
    id: `asset-${Date.now()}`,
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
  const [snapshot, override] = await Promise.all([getSnapshot(issueKey), getOverride(issueKey)]);
  const verdict = closeVerdict({ snapshot, override, now: Date.now() });
  return { result: verdict.allowed, errorMessage: verdict.message };
}

// --- Rovo agent actions (read-only) ------------------------------------------

export async function agentBlockers(payload) {
  const issueKey = payload?.issueKey?.trim();
  if (!issueKey) return 'Tell me the offboarding issue key, for example OPS-123, and I will list what is still attached.';
  const { snapshot, verdict } = await stateFor(issueKey);
  if (!snapshot) return `Last Day has not checked ${issueKey} yet. Open the issue, use the Last Day panel, and run the check.`;
  if (verdict.blockers.length === 0) return `${issueKey} is clear. Nothing is still attached to ${snapshot.employee.displayName}.`;
  const shown = verdict.blockers.slice(0, 20);
  const lines = shown.map((b) => `- ${b.reason}`).join('\n');
  const rest = verdict.blockers.length > shown.length ? `\n- …and ${verdict.blockers.length - shown.length} more in the Last Day panel.` : '';
  return `${issueKey} cannot close yet. ${verdict.blockers.length} item(s) are still attached to ${snapshot.employee.displayName}:\n${lines}${rest}`;
}

export async function agentVerdict(payload) {
  const issueKey = payload?.issueKey?.trim();
  if (!issueKey) return 'Tell me the offboarding issue key, for example OPS-123.';
  const { verdict } = await stateFor(issueKey);
  return verdict.message;
}

// --- Daily housekeeping --------------------------------------------------------
// Snapshots and overrides expire by rule in the core; this only leaves a
// trace that the app is alive and reminds nobody. No writes to Jira.
export async function dailyHousekeeping() {
  console.log('Last Day housekeeping: expiry is enforced by the core rules on every read.');
}
