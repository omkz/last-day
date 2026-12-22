# Test Last Day in Jira

[Back to the README](../README.md) · [Watch the demo](https://www.youtube.com/watch?v=-_qaBOyOd8I)

Use a restricted test project. In this build, completing a simulation can
allow a ticket to close. The demo can also create real Jira sub-tasks and comments.

## Install on a test site

Use the installation link in the submission. As a site admin, install
Last Day for **Jira and Confluence** on the same test site. A real check
needs both. The fictional demo works without employee records or equipment.
Enable Rovo on the site to try the agent.

## Set up the close rule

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

## Check the workflow with fictional data

Create a fresh issue on the offboarding workflow. Open **Last Day** and
try moving the issue to Done. If Jira allows it, check that the validator
is on the transition you used.

| Action | Expected result |
| --- | --- |
| Select **Load fictional demo**. | Maya has nine blockers. Jira refuses to close the ticket. |
| Select **Simulate handing over 6 items**. | Progress reaches 67%. Three items still block closure. |
| Ask the **Last Day** agent in Rovo what to prioritize. | It suggests reviewing finance access, transferring the approval runbook and reassigning OPS-157. |
| Select **Simulate everything handed over**. | Progress reaches 100%. Last Day allows the transition. Other Jira rules may still apply. |

Replace HR-1 with your issue key when you ask Rovo.

> What should we prioritize for HR-1?

> Can this offboarding close? HR-1

Compare the answers with the panel. In **Offboarding timeline**, the three
events should show zero, three and nine items remaining, newest first.

## Check follow-up tasks and exceptions

On another disposable issue, load the demo and select **Create missing sub-tasks**.
You should see nine Jira sub-tasks. Repeat the action after reopening the
panel to confirm that the same items do not produce duplicate tasks.

Use **Record override** with a reason of at least ten characters. Confirm that
the panel still shows the outstanding items and the person who accepted them.
Jira may have a separate rule that prevents closing with open sub-tasks.

## Reproduce the laptop return

1. In **Apps → Last Day**, enter a test laptop label, choose a consenting test
   account as the holder and select **Register item**.
2. On a new restricted ticket, open **Last Day**, select the same account
   and click **Check what they still hold**. Find the laptop under **Equipment**.
3. Back in the registry, select **Mark returned** for that laptop.
4. On the ticket, select **Recheck**. The laptop should disappear from the
   blocker list. Look for the return in **Offboarding timeline**.

The video shows 38 blockers falling to 37. Your totals depend on the account,
site and permissions. [How Last Day counts items](development.md#why-the-counts-can-differ)
