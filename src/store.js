// Forge KVS storage: asset registry, per-issue snapshots, overrides, audit.
// Keys are namespaced so a future migration can find them all.
import { kvs } from '@forge/kvs';

const ASSETS_KEY = 'lastday:assets';
const AUDIT_KEY = 'lastday:audit';
const snapshotKey = (issueKey) => `lastday:snapshot:${issueKey}`;
const overrideKey = (issueKey) => `lastday:override:${issueKey}`;
const demoSnapshotKey = (issueKey) => `lastday:demo-snapshot:${issueKey}`;
const demoOverrideKey = (issueKey) => `lastday:demo-override:${issueKey}`;
const taskLedgerKey = (issueKey) => `lastday:tasks:${issueKey}`;

export async function getAssets() {
  return (await kvs.get(ASSETS_KEY)) ?? [];
}

export async function saveAssets(assets) {
  await kvs.set(ASSETS_KEY, assets);
  return assets;
}

export async function getSnapshot(issueKey) {
  return (await kvs.get(snapshotKey(issueKey))) ?? null;
}

export async function saveSnapshot(issueKey, snapshot) {
  await kvs.set(snapshotKey(issueKey), snapshot);
  return snapshot;
}

export async function getOverride(issueKey) {
  return (await kvs.get(overrideKey(issueKey))) ?? null;
}

export async function saveOverride(issueKey, override) {
  await kvs.set(overrideKey(issueKey), override);
  return override;
}

export async function appendAudit(entry) {
  const audit = (await kvs.get(AUDIT_KEY)) ?? [];
  audit.unshift({ ...entry, at: Date.now() });
  await kvs.set(AUDIT_KEY, audit.slice(0, 200));
}

export async function getAudit() {
  return (await kvs.get(AUDIT_KEY)) ?? [];
}

export async function getDemoSnapshot(issueKey) { return (await kvs.get(demoSnapshotKey(issueKey))) ?? null; }
export async function saveDemoSnapshot(issueKey, snapshot) { await kvs.set(demoSnapshotKey(issueKey), snapshot); return snapshot; }
export async function getDemoOverride(issueKey) { return (await kvs.get(demoOverrideKey(issueKey))) ?? null; }
export async function saveDemoOverride(issueKey, override) { await kvs.set(demoOverrideKey(issueKey), override); return override; }
export async function getTaskLedger(issueKey) { return (await kvs.get(taskLedgerKey(issueKey))) ?? {}; }
export async function saveTaskLedger(issueKey, ledger) { await kvs.set(taskLedgerKey(issueKey), ledger); return ledger; }
