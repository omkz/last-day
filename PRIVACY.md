# Last Day privacy

Last Day runs entirely on Atlassian Forge. There is no external server,
and no data is sent to the developer or to any third party.

What the app stores, inside your own Atlassian site using Forge storage:

- The equipment registry you enter: item labels, and the name and
  account ID of the person holding each item.
- The result of each offboarding check: the departing employee's name
  and account ID, and the list of items still attached to them
  (equipment, access groups, open issues, Confluence pages).
- Overrides: who accepted the open items, the reason they wrote, and
  when.
- An audit log of checks, task creation, overrides, and registry
  changes.

Checks read Jira and Confluence as the signed-in user who pressed the
button, so the app only ever sees what that user can already see.

Deleting the app from your site removes its stored data with it.
Questions: open an issue at https://github.com/omkz/last-day/issues
