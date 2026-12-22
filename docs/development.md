# Developing Last Day

[Back to the README](../README.md) · [Test on a Jira site](evaluation.md)

## Run tests

Use Node.js 22 or 24. The integration suite calls the Forge handlers with
in-memory Jira, Confluence and storage fixtures. No site credentials are required.

```bash
npm install
npm run test:all
```

Use `npm test` for the decision rules or `npm run test:integration` for the
Forge handlers. To check the UI and actual workflow transitions, follow
the [site walkthrough](evaluation.md).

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
site. Then [configure the close rule](evaluation.md#set-up-the-close-rule).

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
  with a written reason. A new check ends the exception. Otherwise it
  expires after seven days. The audit log records the decision.
- **Handover progress** compares the visible items on the latest check
  with the first complete check for this employee and checker. A different
  employee or checker starts a fresh comparison. Each group membership
  counts separately even when the panel groups them into one row.
- **Rovo Handover Advisor** suggests the next steps, teams and reasons
  using the last check. It cannot change the ticket or approve an override.
  It lists up to ten recommendations in priority order. The suggested teams
  still need to carry out the work.

## Why the counts can differ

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

## Code map

| Question | Source |
| --- | --- |
| Can this ticket close? | [Blockers, overrides and task planning](../src/core/lastday.js) |
| What should the team do next? | [Progress and Rovo priorities](../src/core/handover.js) |
| What changed since the last check? | [Timeline](../src/core/timeline.js) |
| Which data can the checker read? | [Jira and Confluence requests](../src/adapters.js) |
| Where is the check saved? | [Forge KVS](../src/store.js) |
| How do Jira and Rovo use the same result? | [Resolvers, validator and Rovo actions](../src/index.js) |
| What does HR see? | [Issue panel](../src/frontend/panel.jsx) and [equipment registry](../src/frontend/global.jsx) |

The Confluence check excludes personal spaces. Failed lookups and oversized
results appear as incomplete checks. The validator uses the last saved check,
so run **Recheck** after making changes.
