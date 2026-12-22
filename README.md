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
  The validator only accepts a current, clear real check or an authorized
  override of that real check. Fictional checks never authorize closure.
- **Record override** lets an authorized user accept outstanding items
  with a written reason. The decision applies only to that check, expires
  after seven days and remains visible in the audit log.
- **Handover progress** compares the visible items on the latest check
  with the first complete check for this employee and checker. A different
  employee or checker starts a fresh comparison. Each group membership
  counts separately even when the panel groups them into one row.
- **Rovo Handover Advisor** suggests the next steps, teams and reasons
  using the last check. It cannot change the ticket or approve an override.
  Rules put missing checks first, then access and badges, page ownership,
  open work and other equipment. Teams are suggestions, not assignments.
  The advisor shows up to ten recommendations and flags any remaining items.

Progress counts an original item as resolved when it disappears from a
complete recheck. New items still open count towards the total. For example,
if six of nine original items disappear and a new one appears, the panel
shows 60% (six resolved and four remaining, including one new). Results
depend on what the checker can see. Changes in visibility can affect the
counts. An override never resolves an item. Progress is hidden for incomplete
or outdated checks, empty comparisons and checks without room for history.
After upgrading, run a fresh check to start tracking on an existing ticket.

## Offboarding timeline

The issue panel shows the four most recent Last Day events for this ticket,
grouped by date. **Show older activity** reveals four more at a time.
Anyone who can read the ticket can see these events. The server filters the
site's last 200 audit entries by issue key and event type. Older activity
can roll off. Historical override reasons stay out of the timeline.

The time on a recheck is when the checker observed the change. For example,
if IT marks a laptop returned at 10:30 and HR runs **Recheck** at 11:00,
the return appears under the 11:00 check. A missing Jira issue or page
is reported as no longer listed because visibility may have changed.
The panel compares consecutive complete checks by the same checker for
the same employee. **Clear to close** records the check result. Jira's
own history records the actual transition to Done.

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

## Install for evaluation

Use the installation link in the submission. As a site admin, install
Last Day for **Jira and Confluence** on the same test site. A real check
needs both. The fictional demo works without employee records or equipment.
Enable Rovo on the site to try the agent.

### Set up the close rule

Use a dedicated **company-managed** workflow. The validator runs on every
ticket that uses the selected transition, so avoid workflows shared with
unrelated tickets or sub-tasks.

1. As a Jira admin, open **Settings → Work items → Workflows**. Find the
   offboarding workflow and choose **••• → Edit**.
2. Select the transition into **Done** or **Closed**. Under **Rules**,
   select **Add → Validate details**. In the older editor, choose
   **Validators → Add validator**.
3. Add **Last Day: offboarding is clear**. Repeat for each transition
   that can close the ticket. Publish the workflow.

Anyone who can view the ticket can see its saved check in the panel and
through Rovo, including titles of work and pages found by the last person
to run it. Restrict access to the offboarding project accordingly.
Changing a check requires **Edit issues**. Real overrides and the equipment
registry require membership in a group such as `offboarding-approvers`,
`hr`, `people-ops` or `site-admins`.

## Try it as a judge

Start with a fresh issue using the workflow above. If it closes before a
check, verify the workflow and the exact transition used by that issue.
The demo data is fictional, but creating sub-tasks and posting comments
on an installed site writes to Jira.

1. Open **Last Day** on the issue. Try closing before a check. Expect a refusal.
2. Select **Load fictional demo**. Expect nine blockers. Closing
   should still fail.
3. In Rovo, select **Last Day** and ask “Can this offboarding close? HR-1”
   using your issue key. Compare the answer with the panel.
4. Select **Simulate handing over 6 items**. Expect 67% and three items
   remaining. Ask Last Day in Rovo “What should we prioritize for HR-1?”
   using your key. Look for finance access, the finance runbook and OPS-157.
   Try closing the ticket while these three items remain. Expect a refusal.
5. Select **Simulate everything handed over**. Check that the panel and
   Rovo both show a finished simulation. In **Offboarding timeline**, look
   for the three demo steps with 0, 3 and 9 items remaining, newest first.
   Try closing the ticket again. Expect a refusal even at 100% because
   the handover was simulated. Select **Start a real check** to switch.
6. Optional, on a second fresh issue, load the demo and select **Create
   missing sub-tasks**. Expect nine sub-tasks total. Record an override
   with a reason using **Simulate override**. The audit log records the
   simulation. Jira still refuses closure and no approval comment is posted.
7. For a real check, register a test laptop in **Apps > Last Day** with an
   authorized account. Select the same person by name on a new ticket and
   run **Check what they still hold**. Mark the laptop returned and click
   **Recheck**.
   The laptop should disappear from the list even if other blockers remain.
   Only a clear real check or an authorized real override allows the
   transition. Other Jira workflow rules may also apply.

## Run a development copy

From the repository root, install dependencies and sign in with the Forge
CLI. Run `forge register` only for a new copy that needs its own app ID.
Keep your existing registered ID when updating a development installation.

```bash
npm install -g @forge/cli
npm install
forge login
forge register  # first setup of a new app only
forge deploy -e development
forge install --demo-site -e development
```

Choose Jira, then repeat the install command for Confluence on the same
site. Follow the workflow setup above before testing the close rule.

## How it is built

- `src/core/lastday.js` — the whole decision rule as pure functions:
  blocker evaluation, close verdict, override rules, task planning.
- `src/core/handover.js` — progress comparisons and read-only priority rules.
  No Forge imports.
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
