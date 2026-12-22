# Last Day

A Jira Service Management panel and workflow validator for employee offboarding.
Last Day checks equipment, Jira groups, open issues and Confluence page ownership
before HR moves a ticket to Done.

[Watch the 86-second demo](https://www.youtube.com/watch?v=-_qaBOyOd8I) · [Install for evaluation](#install-for-evaluation) · [Run tests](#run-tests) · [Privacy](PRIVACY.md)

In the video, a test laptop comes back. The next check drops from **38 blockers
to 37**. The timeline records the return, and HR can see that group access and
Confluence ownership still need review. The app uses its own equipment registry.
It does not query Jira Service Management Assets.

## What the close rule checks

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
- **Handover progress** compares the visible items on the latest check
  with the first complete check for this employee and checker. A different
  employee or checker starts a fresh comparison. Each group membership
  counts separately even when the panel groups them into one row.
- **Rovo Handover Advisor** suggests the next steps, teams and reasons
  using the last check. It cannot change the ticket or approve an override.
  It lists up to ten recommendations in priority order. The suggested teams
  still need to carry out the work.

### Why the counts can differ

Four or more routine access groups share one blocker and one follow-up task.
Remove one membership from a set of four and the other three appear separately.
There are now three rows where there was one, but progress is **25%**.
Progress compares item IDs. The total includes new assignments still open.

The panel hides progress if there is nothing to count, the check is incomplete
or stale, or there is no room to save the comparison. A change in permissions
can hide an issue or page. The timeline says “no longer listed” because a
search result alone cannot confirm a transfer.

The panel shows four events at a time from the site's latest 200 audit events.
**Show older activity** reveals the next four for this ticket. Times reflect
when a check observed the change. Jira tracks the actual transition to Done.

## Run tests

Use Node.js 22 or 24. The integration suite calls the Forge handlers with
in-memory Jira, Confluence and storage fixtures. No site credentials are required.

```bash
npm install
npm run test:all
```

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

### Test the workflow

Use a disposable issue on a test site. The demo writes real Jira sub-tasks
and comments if you use those actions. If a new ticket can close before
any check, verify that the validator is on the transition you used.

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
   Rovo now agree the ticket is clear. In **Offboarding timeline**, look
   for the three demo steps with 0, 3 and 9 items remaining, newest first.
   Try closing the ticket again.
6. Optional, on a second fresh issue, load the demo and select **Create
   missing sub-tasks**. Expect nine sub-tasks total. Record an override
   with a reason. The remaining items and approver should stay visible.
   Other Jira workflow rules may still prevent closing with open sub-tasks.
7. For a real check, register a test laptop in **Apps > Last Day** with an
   authorized account. Select the same person by name on a new ticket and
   run **Check what they still hold**. Mark the laptop returned and click
   **Recheck**.
   The laptop should disappear from the list even if other blockers remain.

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

## Code map

| Question | Source |
| --- | --- |
| Can this ticket close? | [Blockers, overrides and task planning](src/core/lastday.js) |
| What should the team do next? | [Progress and Rovo priorities](src/core/handover.js) |
| What changed since the last check? | [Timeline](src/core/timeline.js) |
| Which data can the checker read? | [Jira and Confluence requests](src/adapters.js) |
| Where is the check saved? | [Forge KVS](src/store.js) |
| How do Jira and Rovo use the same result? | [Resolvers, validator and Rovo actions](src/index.js) |
| What does HR see? | [Issue panel](src/frontend/panel.jsx) and [equipment registry](src/frontend/global.jsx) |

The Confluence check excludes personal spaces. Failed lookups and oversized
results appear as incomplete checks. The validator uses the last saved check,
so run **Recheck** after making changes.
