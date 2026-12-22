import { register } from 'node:module';
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { kvs, resetSite, site } from './forge.js';

register('./loader.js', import.meta.url);
const { handler, validateClose, agentVerdict, agentBlockers, agentHandover } = await import('../../src/index.js');
const issueKey = 'HR-1';
const employee = { accountId: 'employee', displayName: 'Maya' };
const equipment = { label: 'Laptop', holderAccountId: employee.accountId, holderName: employee.displayName };
const reason = 'Laptop is on its way back by courier.';
const issue = (i, summary = 'Renew contract') => ({
  key: 'OPS-' + i, fields: { summary, status: { name: 'Open' } },
});

beforeEach((t) => {
  resetSite();
  t.mock.method(Date, 'now', () => Date.UTC(2026, 0, 1));
});

function call(functionKey, payload = {}) {
  return handler({
    call: { functionKey, payload: { issueKey, ...payload } },
    context: { extension: { issue: { key: issueKey } } },
  }, { principal: { accountId: site.user.accountId } });
}

async function expectDecision(state, allowed) {
  const { verdict } = await call('getState');
  assert.equal(verdict.state, state);
  assert.equal(verdict.allowed, allowed);
  const validation = await validateClose({ issue: { key: issueKey } });
  assert.equal(validation.result, allowed);
  assert.equal(await agentVerdict({ issueKey }), verdict.message);
  if (state !== 'no-check') {
    const list = await agentBlockers({ issueKey });
    assert.ok(list.startsWith(verdict.message), list);
  }
}

test('the demo resolves all nine fictional blockers without granting closure', async () => {
  await expectDecision('no-check', false);
  const demo = await call('loadDemo');
  assert.equal(demo.verdict.blockers.length, 9);
  await expectDecision('blocked', false);
  await call('createTasks', { snapshotId: demo.snapshot.id });
  await call('createTasks', { snapshotId: demo.snapshot.id });
  assert.equal(site.tasks.length, 9);
  assert.ok(site.tasks.every(task => task.parent.key === issueKey));
  assert.equal(site.comments.length, 1);
  await call('clearDemo');
  await expectDecision('demo-complete', false);
});

test('panel and Rovo require current access even when a saved check exists', async () => {
  await call('loadDemo');
  assert.match(await agentBlockers({ issueKey: 'hr-1' }), /Maya/);
  site.canRead = false;
  const denied = await call('getState');
  assert.match(denied.error, /verify access/);
  assert.equal(denied.snapshot, undefined);
  assert.equal(await agentBlockers({ issueKey }), denied.error);
  assert.equal(await agentVerdict({ issueKey }), denied.error);
  assert.equal((await call('runCheck', employee)).error, denied.error);
  assert.equal(site.searches.length, 0);
  assert.equal((await validateClose({ issue: { key: issueKey } })).result, false);
});

test('the issue in the panel must match the Forge context', async () => {
  const result = await handler({
    call: { functionKey: 'loadDemo', payload: { issueKey } },
    context: { extension: { issue: { key: 'HR-2' } } },
  }, { principal: { accountId: site.user.accountId } });
  assert.match(result.error, /verify access/);
  await expectDecision('no-check', false);
});

test('read-only users can inspect checks but cannot change them', async () => {
  const { snapshot } = await call('loadDemo');
  site.canEdit = false;
  assert.equal((await call('getState')).canEdit, false);
  for (const action of ['loadDemo', 'clearDemo', 'runCheck', 'createTasks', 'recordOverride']) {
    const result = await call(action, { ...employee, demo: true, snapshotId: snapshot.id, reason });
    assert.match(result.error, /permission to edit/);
  }
  assert.equal(site.tasks.length, 0);
  assert.equal(site.comments.length, 0);
  await expectDecision('blocked', false);
});

test('a demo cannot replace a real check', async () => {
  site.issues = [issue(1)];
  await call('runCheck', employee);
  assert.match((await call('loadDemo')).error, /real check/);
  await expectDecision('blocked', false);
});

test('registry, return and override reject a regular user', async () => {
  const { assets } = await call('addAsset', equipment);
  const { snapshot } = await call('runCheck', employee);
  site.user = { accountId: 'regular', displayName: 'Regular user' };
  assert.ok((await call('getRegistry')).error);
  assert.ok((await call('addAsset', equipment)).error);
  assert.ok((await call('markAssetReturned', { assetId: assets[0].id })).error);
  assert.match((await call('recordOverride', { reason, snapshotId: snapshot.id })).error, /Only HR/);
  site.user = { accountId: 'agent', displayName: 'Rina' };
  assert.deepEqual((await call('getRegistry')).assets, assets);
  await expectDecision('blocked', false);
});

test('equipment and checks use the Jira name for the selected account', async () => {
  const { assets } = await call('addAsset', { ...equipment, holderName: 'Someone else' });
  const { snapshot } = await call('runCheck', { ...employee, displayName: 'Someone else' });
  assert.equal(assets[0].holderName, employee.displayName);
  assert.deepEqual(snapshot.employee, employee);
  assert.deepEqual(snapshot.assets, assets);
});

test('an unknown employee cannot replace a check or receive equipment', async () => {
  const { snapshot } = await call('runCheck', employee);
  for (const accountId of ['', 'unknown']) {
    assert.ok((await call('runCheck', { accountId })).error);
    assert.ok((await call('addAsset', { ...equipment, holderAccountId: accountId })).error);
  }
  assert.deepEqual((await call('getState')).snapshot, snapshot);
  assert.deepEqual((await call('getRegistry')).assets, []);
});

test('returning a laptop clears the check after rechecking', async () => {
  const { assets } = await call('addAsset', equipment);
  await call('runCheck', employee);
  await expectDecision('blocked', false);
  await call('markAssetReturned', { assetId: assets[0].id });
  await call('runCheck', employee);
  await expectDecision('clear', true);
});

test('Rovo and validator agree during override and after a new check', async () => {
  site.issues = [issue(1)];
  const { snapshot } = await call('runCheck', employee);
  await call('recordOverride', { reason, snapshotId: snapshot.id });
  await expectDecision('override', true);
  assert.match(await agentBlockers({ issueKey }), /OPS-1/);
  await call('runCheck', employee);
  await expectDecision('blocked', false);
});

test('an override only accepts the list the approver reviewed, even for simultaneous checks', async () => {
  await call('addAsset', equipment);
  const first = await call('runCheck', employee);
  await call('addAsset', { ...equipment, label: 'Office badge' });
  const second = await call('runCheck', employee);
  assert.equal(second.verdict.blockers.length, 2);
  for (const snapshotId of [undefined, first.snapshot.id]) {
    const result = await call('recordOverride', { reason, snapshotId });
    assert.match(result.error, /review the new list/);
  }
  assert.equal(site.comments.length, 0);
  assert.equal((await call('getRegistry')).audit.some(e => e.action === 'override'), false);
  await expectDecision('blocked', false);
});

test('demo overrides require a current, blocked check too', async () => {
  const { snapshot } = await call('loadDemo');
  await call('recordOverride', { reason, snapshotId: snapshot.id });
  await expectDecision('demo-override', false);
  assert.equal(site.comments.length, 0);
  assert.match(await agentHandover({ issueKey }), /requires a real employee check/);
  const cleared = await call('clearDemo');
  assert.ok((await call('recordOverride', { reason, snapshotId: cleared.snapshot.id })).error);
  await expectDecision('demo-complete', false);
});

test('a clean but expired check is rejected by both validator and Rovo', async () => {
  const { snapshot } = await call('runCheck', employee);
  Date.now.mock.mockImplementation(() => snapshot.checkedAt + 25 * 3600_000);
  await expectDecision('stale-check', false);
});

test('a stale panel cannot create tasks for items added by another check', async () => {
  await call('addAsset', equipment);
  const first = await call('runCheck', employee);
  await call('addAsset', { ...equipment, label: 'Badge' });
  const second = await call('runCheck', employee);
  for (const snapshotId of [first.snapshot.id, undefined]) {
    const result = await call('createTasks', { snapshotId });
    assert.match(result.error, /review the new list/);
  }
  assert.equal(site.tasks.length, 0);
  assert.equal(site.comments.length, 0);
  const { results } = await call('createTasks', { snapshotId: second.snapshot.id });
  assert.equal(results.length, 2);
});

test('two panels creating the same nine tasks produce one set and one comment', async () => {
  const { snapshot } = await call('loadDemo');
  const create = () => call('createTasks', { snapshotId: snapshot.id });
  const attempts = await Promise.all([create(), create()]);
  assert.equal(site.tasks.length, 9);
  assert.equal(site.comments.length, 1);
  assert.equal(attempts.filter(r => r.results?.length === 9).length, 1);
  assert.match(attempts.find(r => r.error).error, /in progress/);
  assert.ok((await create()).results.every(r => r.alreadyCreated));
  assert.equal(site.tasks.length, 9);
  assert.equal(site.comments.length, 1);
});

test('a failed ledger read releases the issue for another attempt', async t => {
  const { snapshot } = await call('loadDemo');
  const get = kvs.get;
  t.mock.method(kvs, 'get', async key => {
    if (key.startsWith('lastday:tasks:')) throw new Error('Ledger unavailable');
    return get(key);
  });
  const create = () => call('createTasks', { snapshotId: snapshot.id });
  await assert.rejects(create, /Ledger unavailable/);
  assert.equal(site.tasks.length, 0);
  kvs.get.mock.restore();
  assert.equal((await create()).results.length, 9);
});

test('rechecking the same employee creates only new follow-up tasks', async () => {
  site.issues = [issue(1)];
  const first = await call('runCheck', employee);
  await call('createTasks', { snapshotId: first.snapshot.id });
  site.issues.push(issue(2));
  const { snapshot } = await call('runCheck', employee);
  const { results } = await call('createTasks', { snapshotId: snapshot.id });
  assert.equal(results[0].alreadyCreated, true);
  assert.deepEqual(results.map(r => r.key), ['TASK-1', 'TASK-2']);
  assert.equal(site.tasks.length, 2);
  const comment = site.comments.at(-1).body.content[0].content[0].text;
  assert.match(comment, /TASK-2/);
  assert.doesNotMatch(comment, /TASK-1/);
  const { audit } = await call('getRegistry');
  assert.equal(audit.find(entry => entry.action === 'tasks-created').detail, 'Created 1 of 1 requested sub-tasks');
});

test('two pages with the same title keep distinct sub-task keys', async () => {
  site.confluence = () => Response.json({
    results: ['FIN', 'ENG'].map(id => ({ id, title: 'Onboarding', space: { key: id } })),
  });
  const { snapshot } = await call('runCheck', employee);
  const { results } = await call('createTasks', { snapshotId: snapshot.id });
  assert.deepEqual(results.map(r => r.key), ['TASK-1', 'TASK-2']);
  assert.deepEqual((await call('createTasks', { snapshotId: snapshot.id })).results.map(r => r.key), ['TASK-1', 'TASK-2']);
  assert.equal(site.comments.length, 1);
});

test('Jira pagination includes issues after the first 100', async () => {
  site.issues = Array.from({ length: 101 }, (_, i) => issue(i + 1));
  const { snapshot } = await call('runCheck', employee);
  assert.deepEqual(site.searches.map(q => q.nextPageToken), [undefined, '100']);
  assert.equal(snapshot.openIssues.length, 101);
  assert.equal(snapshot.openIssues.at(-1).key, 'OPS-101');
});

test('Confluence follows a cursor even after a short page and checks ownership', async () => {
  const calls = [];
  site.confluence = params => {
    calls.push(params);
    return Response.json(params.has('cursor') ? {
      results: [{ id: 'p2', title: 'Handbook', space: { key: 'OPS' } }],
    } : {
      results: [{ id: 'p1', title: 'Notes', space: { key: '~maya' } }],
      _links: { next: '/rest/api/content/search?cursor=abc%2Bdef%3D' },
    });
  };
  const { verdict } = await call('runCheck', employee);
  assert.deepEqual(calls.map(q => q.get('cursor')), [null, 'abc+def=']);
  assert.ok(calls.every(q => q.get('cql').includes('owner = "employee"')));
  assert.deepEqual(verdict.blockers.map(b => b.id), ['p2']);
  await expectDecision('blocked', false);
});

test('a Confluence next link without a usable cursor leaves the check incomplete', async () => {
  for (const next of ['?start=100', '?cursor=', '?cursor=%20']) {
    site.confluence = () => Response.json({ results: [], _links: { next } });
    const { snapshot, plan } = await call('runCheck', employee);
    assert.match(snapshot.sourceErrors[0].message, /cursor/);
    assert.deepEqual(plan, []);
    await expectDecision('blocked', false);
  }
});

test('a failed Confluence request is reported and blocks closure', async () => {
  site.confluence = () => new Response('Unavailable', { status: 503 });
  const { snapshot, plan } = await call('runCheck', employee);
  assert.match(snapshot.sourceErrors[0].message, /503/);
  assert.deepEqual(plan, []);
  await expectDecision('blocked', false);
});

test('a stale demo tab cannot clear, override or create tasks after a real check', async () => {
  const demo = await call('loadDemo');
  site.issues = [issue(1)];
  await call('runCheck', employee);
  const result = await call('clearDemo');
  assert.equal(result.verdict.state, 'blocked');
  assert.equal(result.snapshot.demo, false);
  assert.ok((await call('createTasks', { snapshotId: demo.snapshot.id })).error);
  assert.ok((await call('recordOverride', { snapshotId: demo.snapshot.id, reason })).error);
  assert.equal(site.tasks.length, 0);
  assert.equal(site.comments.length, 0);
  await expectDecision('blocked', false);
});

test('UTF-8 checks exceeding the storage limit keep closure blocked', async () => {
  // A thousand such summaries fit the old character budget but not the byte budget.
  site.issues = Array.from({ length: 1000 }, (_, i) => issue(i, '漢'.repeat(100)));
  const { snapshot } = await call('runCheck', employee);
  assert.ok(snapshot.openIssues.length < site.issues.length);
  assert.ok(snapshot.sourceErrors.some(e => e.source === 'full blocker list'));
  await expectDecision('blocked', false);
});

test('very long page titles still fit after a second size check', async () => {
  site.confluence = params => {
    const page = Number(params.get('cursor') ?? 0);
    return Response.json({
      results: Array.from({ length: 100 }, (_, i) => ({
        id: String(page * 100 + i), title: '😀'.repeat(120), space: { key: 'OPS' },
      })),
      _links: page < 4 ? { next: '?cursor=' + (page + 1) } : {},
    });
  };
  site.issues = Array.from({ length: 500 }, (_, i) => issue(i, '漢'.repeat(200)));
  const { snapshot } = await call('runCheck', employee);
  assert.ok(snapshot.sourceErrors.some(e => e.source === 'full blocker list'));
  await expectDecision('blocked', false);
});

test('advisor uses the issue access check and needs a saved check', async () => {
  assert.match(await agentHandover({}), /issue key/);
  assert.match(await agentHandover({ issueKey }), /not checked/);
  await call('loadDemo');
  site.canRead = false;
  assert.equal(await agentHandover({ issueKey }), (await call('getState')).error);
});

test('demo shows 0, 67 and 100 percent with read-only advice at each stage', async () => {
  const demo = await call('loadDemo');
  assert.equal(demo.progress.percent, 0);
  const first = await agentHandover({ issueKey: ' hr-1 ' });
  assert.match(first, /Fictional demo/);
  assert.match(first, /High \| Facilities/);
  assert.match(first, /Medium \| IT Support/);
  const partial = await call('partialDemo', { snapshotId: demo.snapshot.id });
  assert.deepEqual(partial.progress, { percent: 67, resolved: 6, remaining: 3, added: 0 });
  assert.match((await call('partialDemo', { snapshotId: demo.snapshot.id })).error, /changed/);
  const advice = await agentHandover({ issueKey });
  assert.match(advice, /67%.*6 resolved.*3 remaining/);
  assert.match(advice, /High \| IT Security.*finance-approvers/);
  assert.match(advice, /High \| Space admin.*Finance approval runbook/);
  assert.match(advice, /Medium \| Team lead.*OPS-157/);
  assert.ok(advice.indexOf('finance-approvers') < advice.indexOf('OPS-157'));
  assert.doesNotMatch(advice, /Laptop/);
  assert.equal(site.comments.length + site.tasks.length, 0);
  await expectDecision('blocked', false);
  const done = await call('clearDemo');
  assert.equal(done.progress.percent, 100);
  assert.match(await agentHandover({ issueKey }), /requires a real employee check.*\n.*100%/);
  await expectDecision('demo-complete', false);
});

test('a replacement item remains visible even when the count is unchanged', async () => {
  site.issues = [issue(1), issue(2)];
  const initial = await call('runCheck', employee);
  assert.equal(initial.snapshot.baseline, undefined);
  site.issues = [issue(2, 'Renamed'), issue(3)];
  const next = await call('runCheck', employee);
  assert.deepEqual(next.progress, { resolved: 1, remaining: 2, added: 1, percent: 33 });
  assert.deepEqual((await call('getState')).progress, next.progress);
  site.issues = [issue(1), issue(2)];
  assert.equal((await call('runCheck', employee)).progress.resolved, 0);
  site.issues = [];
  assert.equal((await call('runCheck', employee)).progress.percent, 100);
});

test('a failed source pauses progress and does not erase the original check', async () => {
  site.issues = [issue(1)];
  await call('runCheck', employee);
  site.issues = [];
  const working = site.confluence;
  site.confluence = () => new Response('Unavailable', { status: 503 });
  assert.equal((await call('runCheck', employee)).progress, null);
  const message = await agentHandover({ issueKey });
  assert.match(message, /Site admin.*Confluence/);
  assert.doesNotMatch(message, /%/);
  site.confluence = working;
  assert.equal((await call('runCheck', employee)).progress.resolved, 1);
});

test('a change of checker starts a new comparison, independent of client input', async () => {
  site.issues = [issue(1), issue(2)];
  await call('runCheck', employee);
  site.user.accountId = 'another-agent';
  site.issues = [issue(2)];
  const next = await call('runCheck', { ...employee, checkedBy: 'agent' });
  assert.deepEqual(next.progress, { percent: 0, resolved: 0, remaining: 1, added: 0 });
});

test('advice distinguishes override from resolution and hides outdated priorities', async () => {
  site.issues = [issue(1)];
  const { snapshot } = await call('runCheck', employee);
  await call('recordOverride', { snapshotId: snapshot.id, reason });
  assert.match(await agentHandover({ issueKey }), /approved by override.*\n.*0%.*1 remaining/);
  Date.now.mock.mockImplementation(() => snapshot.checkedAt + 25 * 3600_000);
  await expectDecision('override', true);
  const old = await agentHandover({ issueKey });
  assert.match(old, /Recheck for current priorities/);
  assert.doesNotMatch(old, /OPS-1|%/);
  Date.now.mock.mockImplementation(() => snapshot.checkedAt + 8 * 86400_000);
  assert.match(await agentHandover({ issueKey }), /out of date/);
  await expectDecision('stale-check', false);
});

test('a real check ignores demo history and counts each group across the folding threshold', async () => {
  const demo = await call('loadDemo');
  site.groups.employee = [1, 2, 3, 4].map(n => ({ name: 'product-' + n + '-users' }));
  const first = await call('runCheck', employee);
  assert.equal(first.progress.remaining, 4);
  assert.ok((await call('partialDemo', { snapshotId: demo.snapshot.id })).error);
  site.groups.employee.pop();
  const next = await call('runCheck', employee);
  assert.deepEqual(next.progress, { resolved: 1, remaining: 3, added: 0, percent: 25 });
});

test('the advisor limits long lists and quotes multiline ticket data', async () => {
  site.issues = Array.from({ length: 12 }, (_, i) => issue(i, 'First\nSecond'));
  await call('runCheck', employee);
  const advice = await agentHandover({ issueKey });
  assert.match(advice, /2 more in the Last Day panel/);
  assert.equal(advice.split('\n').filter(line => line.includes('Team lead')).length, 10);
  assert.ok(advice.includes('First\\nSecond'));
});

test('timeline follows actual actions, newest first, without duplicating task retries', async () => {
  const { snapshot } = await call('loadDemo');
  await call('createTasks', { snapshotId: snapshot.id });
  await call('createTasks', { snapshotId: snapshot.id });
  await call('partialDemo', { snapshotId: snapshot.id });
  const { timeline } = await call('clearDemo');
  assert.deepEqual(timeline.map(row => row.title), [
    'Simulation complete', 'Demo handover', 'Demo · Created 9 sub-tasks', 'Demo loaded',
  ]);
  assert.ok(timeline.every(row => row.by === 'Rina' && row.at === Date.now()));
  assert.equal(timeline[1].detail, '6 handed over · 3 remaining');
  assert.equal(timeline[2].detail, 'TASK-1, TASK-2, TASK-3 and 6 more');
  assert.deepEqual((await call('getState')).timeline, timeline);
});

test('read-only viewers get only known events for their ticket, including older audit records', async () => {
  await call('loadDemo');
  const original = { issueKey, by: 'Rina', at: Date.now() };
  await kvs.set('lastday:audit', [
    { ...original, action: 'override', detail: 'Accepted 9 blocker(s): private reason' },
    { ...original, action: 'tasks-created', detail: 'Created 9 of 9 requested sub-tasks' },
    { ...original, action: 'demo-loaded', by: 'demo', detail: 'Fictional demo data loaded' },
    { ...original, action: 'check', issueKey: 'HR-10', detail: 'another employee' },
    { ...original, action: 'asset-returned', detail: 'registry detail' },
    { ...original, action: 'future-event', detail: 'unrecognized metadata' },
  ]);
  site.user = { accountId: 'viewer', displayName: 'Viewer' };
  site.canEdit = false;
  const { timeline } = await call('getState');
  assert.deepEqual(timeline.map(row => row.title), [
    'Override recorded', 'Created 9 of 9 requested sub-tasks', 'Demo loaded',
  ]);
  assert.doesNotMatch(JSON.stringify(timeline), /private reason|another employee|registry detail|unrecognized metadata/);
  assert.ok((await call('getRegistry')).error);
  site.canRead = false;
  assert.equal((await call('getState')).timeline, undefined);
});

test('a recheck reports a registered return and distinguishes a swap from completion', async () => {
  const { assets } = await call('addAsset', equipment);
  site.issues = [issue(1)];
  const first = await call('runCheck', employee);
  assert.equal(first.timeline[0].detail, 'Maya · 2 blockers');
  await call('markAssetReturned', { assetId: assets[0].id });
  assert.deepEqual((await call('getState')).timeline, first.timeline);
  site.issues = [issue(2)];
  const later = Date.now() + 60000;
  Date.now.mock.mockImplementation(() => later);
  const { timeline } = await call('runCheck', employee);
  assert.equal(timeline[0].at, later);
  assert.equal(timeline[0].title, 'Rechecked');
  assert.match(timeline[0].detail, /Laptop marked returned.*OPS-1 no longer listed.*OPS-2 newly listed/);
  assert.equal(timeline.length, 2);
  site.issues = [];
  const next = await call('runCheck', employee);
  assert.equal(next.timeline[0].title, 'Clear to close');
  assert.doesNotMatch(next.timeline[0].detail, /returned|closed|transferred/i);
});

test('an incomplete source or change of checker cannot imply a transfer', async () => {
  site.issues = [issue(1)];
  await call('runCheck', employee);
  site.issues = [];
  const working = site.confluence;
  site.confluence = () => new Response('Internal error text', { status: 503 });
  const failed = await call('runCheck', employee);
  assert.equal(failed.timeline[0].title, 'Check incomplete');
  assert.match(failed.timeline[0].detail, /Confluence pages/);
  assert.doesNotMatch(failed.timeline[0].detail, /Internal error|no longer|OPS-1/);
  site.confluence = working;
  site.issues = [issue(2)];
  const recovered = await call('runCheck', employee);
  assert.doesNotMatch(recovered.timeline[0].detail, /newly listed/);
  site.user = { accountId: 'other', displayName: 'Other' };
  site.issues = [issue(3)];
  const changed = await call('runCheck', employee);
  assert.doesNotMatch(changed.timeline[0].detail, /no longer|newly listed/);
});

test('an override records the decision separately from completion', async () => {
  site.issues = [issue(1)];
  const { snapshot } = await call('runCheck', employee);
  const { timeline } = await call('recordOverride', { snapshotId: snapshot.id, reason });
  assert.equal(timeline[0].title, 'Override recorded');
  assert.equal(timeline[0].detail, '1 blocker accepted');
  assert.ok(!JSON.stringify(timeline).includes(reason));
  assert.ok((await call('getRegistry')).audit[0].detail.includes(reason));
});

test('failed timeline reads do not change the panel verdict, validator or Rovo', async t => {
  await call('loadDemo');
  const get = kvs.get;
  t.mock.method(kvs, 'get', async key => {
    if (key === 'lastday:audit') throw new Error('History unavailable');
    return get(key);
  });
  assert.equal((await call('getState')).timeline, null);
  await expectDecision('blocked', false);
});

test('completed demos from both storage layouts stay blocked after upgrade', async () => {
  await call('loadDemo');
  const { snapshot } = await call('clearDemo');
  const demoKey = 'lastday:demo-snapshot:' + issueKey;
  await kvs.delete(demoKey);
  await kvs.set('lastday:snapshot:' + issueKey, snapshot);
  await expectDecision('demo-complete', false);
  await kvs.delete('lastday:snapshot:' + issueKey);
  await kvs.set(demoKey, { ...snapshot, demo: false });
  await expectDecision('demo-complete', false);
  assert.match(await agentVerdict({ issueKey }), /requires a real employee check/);
});

test('a real check supersedes simulation, including a saved demo override', async () => {
  const demo = await call('loadDemo');
  await call('recordOverride', { reason, snapshotId: demo.snapshot.id });
  await expectDecision('demo-override', false);
  site.issues = [issue(1)];
  const check = await call('runCheck', employee);
  assert.equal(check.override, null);
  await expectDecision('blocked', false);
  site.issues = [];
  await call('runCheck', employee);
  await expectDecision('clear', true);
});

test('a simulated override does not give an editor approval rights on a real check', async () => {
  site.groups.agent = [];
  const demo = await call('loadDemo');
  await call('recordOverride', { reason, snapshotId: demo.snapshot.id });
  await expectDecision('demo-override', false);
  site.issues = [issue(1)];
  const real = await call('runCheck', employee);
  const attempt = await call('recordOverride', { reason, snapshotId: real.snapshot.id, demo: true });
  assert.match(attempt.error, /approver/);
  await expectDecision('blocked', false);
  assert.equal(site.comments.length, 0);
});
