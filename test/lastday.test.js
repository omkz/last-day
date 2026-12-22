import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateBlockers,
  groupBlockers,
  canOverride,
  clearedDemoSnapshot,
  validateOverride,
  makeOverride,
  overrideIsValid,
  closeVerdict,
  taskPlan,
  demoSnapshot,
  SNAPSHOT_MAX_AGE_MS,
  OVERRIDE_TTL_MS,
} from '../src/core/lastday.js';

const NOW = 1_800_000_000_000;
const empty = {
  id: 's1',
  checkedAt: NOW,
  employee: { accountId: 'a1', displayName: 'Sam' },
  assets: [],
  groups: [],
  openIssues: [],
  pages: [],
  sourceErrors: [],
};

test('returned assets are not blockers, held assets are', () => {
  const snap = {
    ...empty,
    assets: [
      { id: 'LT-1', label: 'Laptop LT-1', status: 'held' },
      { id: 'BDG-1', label: 'Badge BDG-1', status: 'returned' },
    ],
  };
  const blockers = evaluateBlockers(snap);
  assert.equal(blockers.length, 1);
  assert.match(blockers[0].reason, /still holds Laptop LT-1/);
});

test('groups, open issues, and pages each become a blocker with a reason', () => {
  const snap = {
    ...empty,
    groups: [{ id: 'g1', name: 'finance-approvers' }],
    openIssues: [{ key: 'OPS-1', summary: 'Pay invoices', status: 'In Progress' }],
    pages: [{ id: 'p1', title: 'Runbook', spaceKey: 'FIN' }],
  };
  const blockers = evaluateBlockers(snap);
  assert.equal(blockers.length, 3);
  assert.deepEqual(blockers.map((b) => b.type), ['group', 'issue', 'page']);
  for (const b of blockers) assert.ok(b.reason.length > 20);
});

test('a source we could not read blocks the close (fail closed)', () => {
  const snap = { ...empty, sourceErrors: [{ source: 'access groups', message: '403' }] };
  const verdict = closeVerdict({ snapshot: snap, override: null, now: NOW });
  assert.equal(verdict.allowed, false);
  assert.equal(verdict.state, 'blocked');
  assert.match(verdict.message, /could not read access groups/);
});

test('no check yet: close is refused with instructions', () => {
  const verdict = closeVerdict({ snapshot: null, override: null, now: NOW });
  assert.equal(verdict.allowed, false);
  assert.equal(verdict.state, 'no-check');
  assert.match(verdict.message, /run the check/);
});

test('a check older than a day is stale and refused', () => {
  const verdict = closeVerdict({
    snapshot: empty,
    override: null,
    now: NOW + SNAPSHOT_MAX_AGE_MS + 1,
  });
  assert.equal(verdict.allowed, false);
  assert.equal(verdict.state, 'stale-check');
});

test('a fresh check with nothing attached allows closing', () => {
  const verdict = closeVerdict({ snapshot: empty, override: null, now: NOW + 1000 });
  assert.equal(verdict.allowed, true);
  assert.equal(verdict.state, 'clear');
});

test('override needs a named person and a real reason', () => {
  assert.equal(validateOverride({ reason: 'laptop is in the post, tracking attached' }).ok, false);
  assert.equal(validateOverride({ byName: 'Rina', reason: 'ok' }).ok, false);
  assert.equal(
    validateOverride({ byName: 'Rina', reason: 'Laptop is in the post, tracking number attached.' }).ok,
    true,
  );
});

test('a valid override allows closing but does not hide the blockers', () => {
  const snap = { ...empty, assets: [{ id: 'LT-1', label: 'Laptop LT-1', status: 'held' }] };
  const { override } = makeOverride({
    byName: 'Rina (HR lead)',
    reason: 'Laptop is in the post, tracking number attached to this ticket.',
    snapshotId: snap.id,
    now: NOW,
  });
  const verdict = closeVerdict({ snapshot: snap, override, now: NOW + 1000 });
  assert.equal(verdict.allowed, true);
  assert.equal(verdict.state, 'override');
  assert.equal(verdict.blockers.length, 1);
  assert.match(verdict.message, /Rina/);
});

test('an override expires and a new check invalidates it', () => {
  const snap = { ...empty, assets: [{ id: 'LT-1', label: 'Laptop LT-1', status: 'held' }] };
  const { override } = makeOverride({
    byName: 'Rina',
    reason: 'Laptop is in the post, tracking number attached.',
    snapshotId: snap.id,
    now: NOW,
  });
  assert.equal(overrideIsValid(override, snap, NOW + OVERRIDE_TTL_MS + 1), false);
  const newer = { ...snap, id: 's2', checkedAt: NOW + 5000 };
  assert.equal(overrideIsValid(override, newer, NOW + 6000), false);
  const verdict = closeVerdict({ snapshot: newer, override, now: NOW + 6000 });
  assert.equal(verdict.allowed, false);
});

test('task plan creates return, revoke, and handover tasks', () => {
  const plan = taskPlan(demoSnapshot(NOW));
  const kinds = plan.map((t) => t.kind);
  assert.ok(kinds.includes('return'));
  assert.ok(kinds.includes('revoke'));
  assert.ok(kinds.includes('handover'));
  // 2 held assets + 3 groups + 2 issues + 2 pages; returned monitor excluded.
  assert.equal(plan.length, 9);
  for (const t of plan) {
    assert.ok(t.summary.length > 10);
    assert.match(t.description, /run the check again/);
  }
});

test('demo snapshot is labelled fictional and blocks closing', () => {
  const snap = demoSnapshot(NOW);
  assert.equal(snap.demo, true);
  assert.match(snap.employee.displayName, /fictional/);
  const verdict = closeVerdict({ snapshot: snap, override: null, now: NOW });
  assert.equal(verdict.allowed, false);
  assert.equal(verdict.blockers.length, 9);
});

test('blocked message lists every reason in plain words', () => {
  const verdict = closeVerdict({ snapshot: demoSnapshot(NOW), override: null, now: NOW });
  assert.match(verdict.message, /cannot close yet/);
  assert.match(verdict.message, /Laptop LT-1042/);
  assert.match(verdict.message, /finance-approvers/);
  assert.match(verdict.message, /fictional items/);
  assert.doesNotMatch(verdict.message, /named override/);
});

test('routine product-access groups collapse, notable groups stay listed', () => {
  const routine = Array.from({ length: 20 }, (_, i) => ({
    id: `r${i}`,
    name: `product-${i}-users-one-atlas`,
  }));
  const snap = {
    ...empty,
    groups: [
      ...routine,
      { id: 'a', name: 'site-admins' },
      { id: 'b', name: 'finance-approvers' },
      { id: 'dup', name: 'finance-approvers' },
    ],
  };
  const blockers = evaluateBlockers(snap);
  assert.equal(blockers.length, 3);
  const summary = blockers.find((b) => b.type === 'group-summary');
  assert.equal(summary.names.length, 20);
  assert.equal(groupBlockers(blockers)[0].items.length, 3);
  assert.match(summary.reason, /20 routine product-access groups/);
  const plan = taskPlan(snap);
  assert.equal(plan.length, 3);
  assert.match(plan.find((t) => t.blockerId === 'routine-groups').description, /product-19-users/);
});

test('personal-space pages are not blockers', () => {
  const snap = {
    ...empty,
    pages: [
      { id: 'p1', title: 'My notes', spaceKey: '~557058abc' },
      { id: 'p2', title: 'Runbook', spaceKey: 'OPS' },
    ],
  };
  const blockers = evaluateBlockers(snap);
  assert.equal(blockers.length, 1);
  assert.match(blockers[0].reason, /Runbook/);
});

test('long blocked message is summarised, full list stays in blockers', () => {
  const snap = {
    ...empty,
    openIssues: Array.from({ length: 30 }, (_, i) => ({
      key: `OPS-${i + 1}`,
      summary: 'Work',
      status: 'To Do',
    })),
  };
  const verdict = closeVerdict({ snapshot: snap, override: null, now: NOW });
  assert.equal(verdict.blockers.length, 30);
  assert.match(verdict.message, /and 18 more/);
  assert.match(verdict.message, /full list is in the Last Day panel/);
});

test('override still applies after check freshness window, until its own expiry', () => {
  const snap = { ...empty, assets: [{ id: 'LT-1', label: 'Laptop LT-1', status: 'held' }] };
  const { override } = makeOverride({ byName: 'Rina', reason: 'Laptop is in the post, tracking attached.', snapshotId: snap.id, now: NOW });
  const verdict = closeVerdict({ snapshot: snap, override, now: NOW + SNAPSHOT_MAX_AGE_MS + 1000 });
  assert.equal(verdict.allowed, true);
  assert.equal(verdict.state, 'override');
});

test('panel groups every blocker once and puts incomplete checks first', () => {
  const snapshot = demoSnapshot(NOW);
  snapshot.sourceErrors.push({ source: 'inventory', message: 'unavailable' });
  const blockers = evaluateBlockers(snapshot);
  const groups = groupBlockers(blockers);
  assert.deepEqual(groups.map(g => [g.label, g.items.length]), [
    ['Check incomplete', 1], ['Equipment', 2], ['Access groups', 3], ['Jira tasks', 2], ['Confluence pages', 2],
  ]);
  assert.deepEqual(new Set(groups.flatMap(g => g.items)), new Set(blockers));
  assert.equal(groups[3].items[0].status, 'In Progress');
  assert.equal(groups[4].items[0].spaceKey, 'FIN');
});

test('a cleared demo has no panel groups but cannot authorize closing', () => {
  assert.deepEqual(groupBlockers(evaluateBlockers(clearedDemoSnapshot(NOW))), []);
  const verdict = closeVerdict({ snapshot: clearedDemoSnapshot(NOW), override: null, now: NOW });
  assert.equal(verdict.state, 'demo-complete');
  assert.equal(verdict.allowed, false);
});

test('only HR, approvers, or admins can override a real check', () => {
  assert.equal(canOverride([{ name: 'site-admins' }]), true);
  assert.equal(canOverride([{ name: 'hr-team' }]), true);
  assert.equal(canOverride([{ name: 'jira-software-users' }]), false);
});
