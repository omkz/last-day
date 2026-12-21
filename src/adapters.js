// Live reads against Jira and Confluence, always as the signed-in user, so
// Atlassian permissions apply and nobody sees more through Last Day than
// they can already see. Every failure is reported, never swallowed: the
// core turns a failed source into a blocker (fail closed).
import apiModule, { route } from '@forge/api';

const api = apiModule.default ?? apiModule;

async function readJson(response, what) {
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`${what} returned ${response.status}${text ? `: ${text.slice(0, 160)}` : ''}`);
  }
  return response.json();
}

export async function fetchGroups(accountId) {
  const res = await api
    .asUser()
    .requestJira(route`/rest/api/3/user/groups?accountId=${accountId}`);
  const data = await readJson(res, 'Reading access groups');
  const list = Array.isArray(data) ? data : (data.values ?? []);
  return list.map((g) => ({ id: g.groupId ?? g.name, name: g.name }));
}

export async function fetchOpenIssues(accountId) {
  const jql = `assignee = "${accountId}" AND statusCategory != Done ORDER BY updated DESC`;
  const issues = [];
  let nextPageToken;
  for (let page = 0; page < 20; page += 1) {
    const res = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jql, maxResults: 100, fields: ['summary', 'status'], ...(nextPageToken ? { nextPageToken } : {}) }),
    });
    const data = await readJson(res, 'Reading open issues');
    issues.push(...(data.issues ?? []));
    nextPageToken = data.nextPageToken;
    if (!nextPageToken || data.isLast) break;
    if (page === 19) throw new Error('More than 2000 open issues; Last Day stopped rather than report an incomplete check.');
  }
  return issues.map((issue) => ({
    key: issue.key,
    summary: issue.fields?.summary ?? '(no summary)',
    status: issue.fields?.status?.name ?? 'Open',
  }));
}

export async function fetchOwnedPages(accountId) {
  // CQL owner, not creator: a page already handed to a new owner is clear.
  const cql = `type = page AND owner = "${accountId}" ORDER BY lastmodified DESC`;
  const pages = [];
  let cursor;
  for (let page = 0; page < 20; page += 1) {
    const res = cursor
      ? await api.asUser().requestConfluence(route`/wiki/rest/api/content/search?cql=${cql}&limit=${100}&cursor=${cursor}&expand=${'space'}`)
      : await api.asUser().requestConfluence(route`/wiki/rest/api/content/search?cql=${cql}&limit=${100}&expand=${'space'}`);
    const data = await readJson(res, 'Reading Confluence pages');
    pages.push(...(data.results ?? []));
    const next = data._links?.next;
    if (!next) break;
    cursor = new URL(next, 'https://example.atlassian.net').searchParams.get('cursor');
    if (!cursor?.trim()) {
      throw new Error('Confluence returned a next page without a cursor. Run the check again.');
    }
    if (page === 19) throw new Error('More than 2000 owned pages; Last Day stopped rather than report an incomplete check.');
  }
  return pages.map((page) => ({
    id: page.id,
    title: page.title,
    spaceKey: page.space?.key ?? '',
  }));
}

async function fetchIssue(issueKey) {
  const res = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}?fields=${'project'}`);
  return readJson(res, 'Reading this issue');
}

// Jira applies issue security to the signed-in user. Never fall back to app access.
export async function readableIssue(issueKey) {
  if (typeof issueKey !== 'string' || !/^[A-Z][A-Z0-9_]*-\d+$/.test(issueKey)) return null;
  const issue = await fetchIssue(issueKey).catch(() => null);
  return issue?.key === issueKey ? issue : null;
}

export async function canEditIssue(issueKey) {
  const res = await api.asUser().requestJira(
    route`/rest/api/3/mypermissions?issueKey=${issueKey}&permissions=${'EDIT_ISSUES'}`,
  );
  const data = await readJson(res, 'Checking edit access');
  return data.permissions?.EDIT_ISSUES?.havePermission === true;
}

async function subtaskTypeId(projectKey) {
  const res = await api.asUser().requestJira(route`/rest/api/3/project/${projectKey}`);
  const project = await readJson(res, 'Reading the project');
  const subtask = (project.issueTypes ?? []).find((t) => t.subtask);
  return subtask?.id ?? null;
}

const adf = (text) => ({
  type: 'doc',
  version: 1,
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

/** Create one subtask per planned task. Returns per-task results. */
export async function createTasks(issue, plan) {
  const issueKey = issue.key;
  const projectKey = issue.fields?.project?.key;
  const typeId = projectKey ? await subtaskTypeId(projectKey) : null;
  const results = [];
  for (const task of plan) {
    try {
      if (!typeId) throw new Error('This project has no sub-task type, so Last Day could not create the task.');
      const res = await api.asUser().requestJira(route`/rest/api/3/issue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fields: {
            project: { key: projectKey },
            parent: { key: issueKey },
            issuetype: { id: typeId },
            summary: task.summary,
            description: adf(task.description),
            labels: ['last-day'],
          },
        }),
      });
      const created = await readJson(res, `Creating "${task.summary}"`);
      results.push({ summary: task.summary, ok: true, key: created.key });
    } catch (err) {
      results.push({ summary: task.summary, ok: false, error: err.message });
    }
  }
  return results;
}

export async function postComment(issueKey, text) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ body: adf(text) }),
  });
  return readJson(res, 'Posting the summary comment');
}

export async function currentUser() {
  const res = await api.asUser().requestJira(route`/rest/api/3/myself`);
  const me = await readJson(res, 'Reading your account');
  return { accountId: me.accountId, displayName: me.displayName };
}

export async function fetchEmployee(accountId) {
  if (typeof accountId !== 'string' || !accountId.trim()) return null;
  const res = await api.asUser().requestJira(route`/rest/api/3/user?accountId=${accountId}`);
  const user = await readJson(res, 'Looking up the employee');
  if (user.accountId !== accountId || user.accountType === 'app' || !user.displayName) return null;
  return { accountId: user.accountId, displayName: user.displayName };
}
