// Per-test, in-memory Forge services. No credentials, network, or Jira writes.
const storage = new Map();
export let site;

export function resetSite() {
  storage.clear();
  site = {
    user: { accountId: 'agent', displayName: 'Rina' },
    groups: { agent: [{ groupId: 'g1', name: 'offboarding-approvers' }] },
    issues: [],
    canRead: true,
    canEdit: true,
    confluence: () => Response.json({ results: [] }),
    searches: [],
    tasks: [],
    comments: [],
  };
}

export const kvs = {
  async get(key) {
    return structuredClone(storage.get(key));
  },
  async delete(key) {
    storage.delete(key);
  },
  async set(key, value, options) {
    if (options?.keyPolicy === 'FAIL_IF_EXISTS' && storage.has(key)) {
      throw new Error('Key already exists');
    }
    const json = JSON.stringify(value);
    if (Buffer.byteLength(json, 'utf8') > 240 * 1024) throw new Error('KVS value too large');
    storage.set(key, JSON.parse(json));
  },
};

export function route(parts, ...values) {
  return new URL(String.raw(parts, ...values.map(encodeURIComponent)), 'https://test.invalid');
}

async function requestJira(url, { method = 'GET', body } = {}) {
  const path = url.pathname;
  if (method === 'GET') {
    if (path === '/rest/api/3/myself') return Response.json(site.user);
    if (path === '/rest/api/3/user') {
      if (url.searchParams.get('accountId') !== 'employee') return new Response(null, { status: 404 });
      return Response.json({ accountId: 'employee', displayName: 'Maya', accountType: 'atlassian' });
    }
    if (path === '/rest/api/3/user/groups') {
      return Response.json(site.groups[url.searchParams.get('accountId')] ?? []);
    }
    if (path === '/rest/api/3/issue/HR-1') {
      if (!site.canRead) return new Response(null, { status: 404 });
      return Response.json({ key: 'HR-1', fields: { project: { key: 'HR' } } });
    }
    if (path === '/rest/api/3/mypermissions' && url.searchParams.get('issueKey') === 'HR-1'
        && url.searchParams.get('permissions') === 'EDIT_ISSUES') {
      return Response.json({ permissions: { EDIT_ISSUES: { havePermission: site.canEdit } } });
    }
    if (path === '/rest/api/3/project/HR') {
      return Response.json({ issueTypes: [{ id: '7', subtask: true }] });
    }
  }
  if (method === 'POST' && path === '/rest/api/3/search/jql') {
    const query = JSON.parse(body);
    site.searches.push(query);
    const start = Number(query.nextPageToken ?? 0);
    const end = start + query.maxResults;
    const isLast = end >= site.issues.length;
    return Response.json({
      issues: site.issues.slice(start, end), isLast,
      nextPageToken: isLast ? undefined : String(end),
    });
  }
  if (method === 'POST' && path === '/rest/api/3/issue') {
    site.tasks.push(JSON.parse(body).fields);
    return Response.json({ key: 'TASK-' + site.tasks.length });
  }
  if (method === 'POST' && path === '/rest/api/3/issue/HR-1/comment') {
    site.comments.push(JSON.parse(body));
    return Response.json({ id: String(site.comments.length) });
  }
  throw new Error('Unexpected Jira request: ' + method + ' ' + path);
}

async function requestConfluence(url) {
  if (url.pathname !== '/wiki/rest/api/content/search') throw new Error('Unexpected Confluence request');
  return site.confluence(url.searchParams);
}

export default { asUser: () => ({ requestJira, requestConfluence }) };
