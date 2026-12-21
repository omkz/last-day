# Last Day

An offboarding ticket should not close while the person who left still has
the laptop.

Last Day is a Forge app for Jira Service Management. It sits on the
offboarding ticket and answers one question: is anything still attached to
this employee? Equipment from a simple registry, access groups, open Jira
issues, and Confluence pages they own. While the list is not empty, the
close transition is refused, with every reason written out in plain words.

Closing anyway is allowed, because real life is messy. But it takes a named
person, a written reason, and it expires in seven days. The blockers stay
visible the whole time. The machine holds the line; a human makes the call.

## What it does

- **Check, on the issue.** The Last Day panel collects what the departing
  employee still holds: registered equipment, group memberships, open
  issues assigned to them, and Confluence pages they own. Routine
  product-access groups are grouped into one blocker; groups that matter,
  like site-admins, still show one by one. If a source cannot be read,
  that itself blocks the close. Last Day fails closed.
- **A gate, not a report.** A workflow validator refuses the close
  transition while blockers remain, and shows the list as the error.
  No check yet, or a check older than a day, is also refused, with
  instructions to run the check again.
- **One click to clear the list.** Follow-up sub-tasks are created for each
  item: collect the equipment, remove the access, hand the work over.
  Clicking again does not duplicate tasks for the same check.
  Last Day never revokes access itself; a site admin does that.
- **Named override.** HR, People Ops, an offboarding approver, or a site
  admin can accept the open items with a written reason. It is recorded
  on the issue and in an audit log, tied to that exact check, and expires
  after seven days. A new check needs a new decision.
- **Equipment registry.** A deliberately simple list (Apps > Last Day):
  item, holder, returned or still out. No guessing at your asset system.
- **Rovo agent.** Ask "What does this departing employee still hold?" with
  an issue key. The agent only reads the stored check. It cannot close,
  revoke, reassign, or override anything.
- **Fictional demo.** One click loads invented data (a departing employee
  with a laptop, a badge, three access groups, two open issues, and two
  pages) so the refusal can be seen in under a minute. It is labelled
  fictional everywhere it appears, stored separately from real checks,
  and can be simulated as fully handed over to see a clear verdict.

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
and Confluence if you want the page check.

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
2. Select **Load fictional demo instead**. Expect nine blockers. Closing
   should still fail.
3. In Rovo, select **Last Day** and ask “Can this offboarding close? HR-1”
   using your issue key. Compare the answer with the panel.
4. Select **Simulate everything handed over**. Check that the panel and
   Rovo now agree the ticket is clear. Try closing it again.
5. Optional, on a second fresh issue, load the demo and select **Create 9
   follow-up task(s)** twice. Expect nine sub-tasks total. Record an override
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

## Honest limits

- Equipment comes from Last Day's own registry, not Jira Service
  Management Assets. Asset schemas differ per company; a simple list that
  works beats a clever integration that guesses.
- Access is never revoked automatically. Removing someone from a group
  needs a site admin, so Last Day creates the task and re-checks after.
- Confluence pages are found by current owner, so pages already handed
  to a new owner do not block the close.
- The validator must be attached to the workflow by an admin, and only
  works in company-managed projects. That is how Forge workflow rules work.
- The check reads as the person who clicks, so it only sees what they can
  see. If a source is unreadable, the close is refused rather than waved
  through.
- A check is trusted for one day. After that, closing requires a fresh
  check. Overrides last seven days and apply to one specific check.
