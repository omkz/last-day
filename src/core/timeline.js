import { evaluateBlockers } from './lastday.js';
import { itemKeys } from './handover.js';

const count = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;

// Compare identities, not totals. Unchanged totals can hide a handover
// and a new assignment. Group membership counts ignore panel folding.
function difference(from, to) {
  const counts = new Map();
  let issueKey;
  for (const key of from) {
    if (to.has(key)) continue;
    const type = key.split(':', 1)[0];
    if (type === 'issue') issueKey = key.slice('issue:'.length);
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  const names = { asset: 'asset', group: 'group', issue: 'Jira issue', page: 'Confluence page' };
  return [...counts].map(([type, n]) => {
    if (type === 'issue' && n === 1) return issueKey;
    return count(n, names[type]);
  }).join(', ');
}

export function checkActivity(snapshot, previous, checkedBy) {
  const sameEmployee = previous && !previous.demo &&
    previous.employee.accountId === snapshot.employee.accountId;
  const name = snapshot.employee.displayName;
  if (snapshot.sourceErrors.length) {
    const sources = snapshot.sourceErrors.map(error => error.source).join(', ');
    return { title: 'Check incomplete', detail: `${name} · Could not check ${sources}` };
  }

  const total = evaluateBlockers(snapshot).length;
  const title = total === 0 ? 'Clear to close' : sameEmployee ? 'Rechecked' : 'Employee checked';
  const lines = [name, count(total, 'blocker')];
  if (sameEmployee && !previous.sourceErrors?.length && previous.baseline?.checkedBy === checkedBy) {
    const before = itemKeys(previous);
    const after = itemKeys(snapshot);
    // Only the registry can confirm a return. A Jira or Confluence item
    // disappearing from search does not prove who took it over.
    const returned = snapshot.assets.filter(a => a.status === 'returned' && before.has('asset:' + a.id));
    for (const asset of returned) before.delete('asset:' + asset.id);
    if (returned.length === 1) lines.push(`${returned[0].label.slice(0, 80)} marked returned`);
    if (returned.length > 1) lines.push(`${returned.length} assets marked returned`);
    const removed = difference(before, after);
    const added = difference(after, before);
    if (removed) lines.push(`${removed} no longer listed`);
    if (added) lines.push(`${added} newly listed`);
    if (!returned.length && !removed && !added) lines.push('No change in items');
  }
  return { title, detail: lines.join(' · ') };
}

// The site audit also contains unrelated tickets, registry changes and private
// override text. Project only known events for the Jira issue already verified.
export function ticketTimeline(audit, issueKey) {
  const rows = [];
  for (const entry of audit) {
    if (entry.issueKey !== issueKey) continue;
    const { at, by, action } = entry;
    let title;
    let detail = entry.detail;
    switch (action) {
      case 'check':
        title = entry.title ?? 'Employee checked';
        break;
      case 'tasks-created':
        title = entry.created != null && entry.created === entry.requested
          ? `Created ${count(entry.created, 'sub-task')}` : entry.detail;
        detail = entry.taskKeys?.join(', ');
        if (entry.created > entry.taskKeys?.length) detail += ` and ${entry.created - entry.taskKeys.length} more`;
        break;
      case 'override':
        title = 'Override recorded';
        detail = entry.accepted != null ? `${count(entry.accepted, 'blocker')} accepted` : '';
        break;
      case 'demo-loaded':
        title = 'Demo loaded';
        break;
      case 'demo-partial':
        title = 'Demo handover';
        break;
      case 'demo-cleared':
        title = 'Demo · Clear to close';
        break;
      default:
        continue;
    }
    rows.push({
      at,
      by: by === 'demo' || by === 'unknown' ? '' : by,
      title: entry.demo ? 'Demo · ' + title : title,
      detail: detail ?? '',
    });
  }
  return rows;
}
