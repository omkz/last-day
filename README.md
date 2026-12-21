# Last Day

Last Day checks whether an employee leaving the company still has equipment,
group access, open Jira work or Confluence pages to hand over. It runs on
Atlassian Forge inside the Jira Service Management ticket.

For example, IT marks a laptop returned and clicks **Recheck**. The laptop
drops off the list. If the employee still owns the finance runbook, the
ticket stays open and HR can create a sub-task to transfer that page.

## How closing works

- **Check** saves what the signed-in user can see. Unreadable sources
  appear as incomplete checks. The panel, workflow validator and Rovo
  actions use the same saved result.
- **Create missing sub-tasks** tracks outstanding work. A recheck reuses
  recorded sub-task keys for the same employee and blocker on this ticket.
  Creating tasks does not remove access or transfer ownership.
- **Recheck** refreshes the list. A clean result allows closing for 24 hours.
  Without a current check or valid override, the validator refuses closure.
- **Record override** lets an authorized user accept outstanding items
  with a written reason. The decision applies only to that check, expires
  after seven days and remains visible in the audit log.
- **Rovo** answers questions about the last check. It cannot change the
  ticket or approve an override.

## Quick tests

From the repository root, use Node 22 or 24. Run `npm install` once on a fresh
checkout, then use this command after each change.

```bash
npm run test:all
```

- `npm test` runs the decision rules alone.
- `npm run test:integration` runs the backend flows alone.
- `npm run test:all` runs both suites. A failed assertion exits nonzero.

The integration tests call the actual Forge resolver, validator, Rovo action
handlers, adapters and storage code. Jira, Confluence and Forge KVS are
simulated in memory. They use fictional people, make no network requests
and require no Forge login. Each test starts with empty storage.

Use the Jira walkthrough below to verify UI rendering, workflow configuration,
site permissions and Rovo chat responses on an installed app.

## Install

You need Node 22 or newer and the Forge CLI.

```bash
npm install -g @forge/cli
forge login            # your Atlassian account and API token
cd last-day
npm install
forge register         # writes your app id into manifest.yml
forge deploy
forge install --demo-site
```

`forge install --demo-site` installs into a Forge demo site with Jira,
Confluence, Jira Service Management, and Rovo. To install on your own site,
run `forge install` and pick the site and product. Install for both Jira
and Confluence so the page check can run.

Then one manual step, because workflow rules belong to admins:

1. Open the offboarding project's workflow (company-managed projects only).
2. Edit the transition that closes the ticket.
3. Add the validator **"Last Day: offboarding is clear"**.
4. Publish the workflow.

## Try it as a judge

Use a test project with the validator above. Start with a fresh issue.
The demo data is fictional, but creating sub-tasks and posting comments
on an installed site writes to Jira.

1. Open **Last Day** on the issue. Try closing before a check. Expect a refusal.
2. Select **Load fictional demo**. Expect nine blockers. Closing
   should still fail.
3. In Rovo, select **Last Day** and ask “Can this offboarding close? HR-1”
   using your issue key. Compare the answer with the panel.
4. Select **Simulate everything handed over**. Check that the panel and
   Rovo now agree the ticket is clear. Try closing it again.
5. Optional, on a second fresh issue, load the demo and select **Create
   missing sub-tasks**. Expect nine sub-tasks total. Record an override
   with a reason. The remaining items and approver should stay visible.
   Other Jira workflow rules may still prevent closing with open sub-tasks.
6. For a real check, register a test laptop in **Apps > Last Day** with an
   authorized account. Select its holder on a new ticket and run **Check
   what they still hold**. Mark the laptop returned and click **Recheck**.
   The laptop should disappear from the list even if other blockers remain.

## How it is built

- `src/core/lastday.js` — the whole decision rule as pure functions:
  blocker evaluation, close verdict, override rules, task planning.
  No Forge imports. `npm test` runs 18 unit tests against it.
- `src/adapters.js` — live reads as the signed-in user (groups, open
  issues, Confluence pages), sub-task creation, comments.
- `src/store.js` — Forge KVS: equipment registry, per-issue check
  snapshots, overrides, audit log.
- `src/index.js` — panel and global-page resolvers, the workflow
  validator (reads the stored snapshot, so it is fast and deterministic),
  and the read-only Rovo actions.
- `src/frontend/` — UI Kit panel and global page.

Everything runs on Atlassian. There is no external server and no data
leaves the site.

## Limits

- Equipment comes from the Last Day registry. Jira Service Management
  Assets is not connected.
- Jira and Confluence results depend on the person running the check.
  Pages in personal spaces are excluded. Large results may be shortened
  and flagged as incomplete.
- Only company-managed workflows with the validator on the close transition
  enforce the decision. A fresh ticket can use simulated data for testing.
  Use the demo only on test tickets.
