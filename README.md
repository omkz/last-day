# Last Day

Last Day checks what a departing employee still holds before HR closes
an offboarding ticket in Jira Service Management.

[Watch the demo (1:26)](https://www.youtube.com/watch?v=-_qaBOyOd8I) · [Test it in Jira](docs/evaluation.md) · [Developer guide](docs/development.md)

In the demo, IT marks a laptop returned. HR clicks **Recheck** and the
blocker count drops from **38 to 37**. The timeline records the return.
Group access and Confluence page ownership still need review.

## How it works

1. **Check** a person’s equipment, Jira groups, open issues and Confluence
   pages from the ticket. Equipment comes from Last Day’s own registry.
2. **Plan the handover.** Ask the Last Day agent in Rovo what to prioritize.
   HR can create Jira sub-tasks for outstanding items.
3. **Recheck** after each handover. The panel shows progress and records
   what changed since the previous check.
4. **Close the ticket.** The Forge workflow validator uses the latest saved
   result. A clear check lasts 24 hours. An authorized reviewer can accept
   outstanding items with a written reason.

## Install for evaluation

Use the installation link in the Codegeist submission to install Last Day
for **Jira and Confluence** on the same test site. Enable Rovo to try the agent.

Add **Last Day: offboarding is clear** to each closing transition in a
dedicated company-managed workflow, then publish it.

Use a restricted test project. Anyone who can read the ticket can see the
saved results. In this build, a completed simulation can allow closure.

[Setup and test cases](docs/evaluation.md) · [Privacy](PRIVACY.md)

## Run tests

Use Node.js 22 or 24. The tests run offline with simulated Atlassian services.

```bash
npm install
npm run test:all
```

For Forge deployment, progress calculations and the code map, see the
[developer guide](docs/development.md).
