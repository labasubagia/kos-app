# Git workflow

This page gives the rule for an issue, a branch, a PR and a merge.
Read this page before you open an issue, write a PR body or merge.

This page does not give the CI triggers, the merge queue or the release pipeline.
Read `docs/06-deployment.md` for those items.

## Step 1: open an issue

Open one issue before you start a task. A feature, a bug and a refactor each need an issue.
A small typo or a doc fix can go to a PR without an issue.

Give the issue one label: `bug`, `enhancement`, `chore` or `docs`.
The label selects the template. Fill every section of that template.

| Label | Sections |
| --- | --- |
| `bug` | Description, Steps to Reproduce, Expected Behavior, Actual Behavior |
| `enhancement` | Goal, Acceptance Criteria, Scope & Non-Goals |
| `chore` | Context, Task Breakdown |

The workflow `.github/workflows/issue-validation.yml` reads the issue body.
When a section is missing, it adds a comment with the missing section names.
A comment is not a pass. Complete the sections before you write code.

## Step 2: create a branch

Branch from `main`. Use this pattern:

- `feat/<description>` for a feature
- `fix/<description>` for a bug
- `chore/<description>` for a chore
- `docs/<description>` for a document

Do not push to `main` directly. Each change needs a PR.

## Step 3: open a PR

Fill the PR template. Do not replace it with a summary.

| Section | Content |
| --- | --- |
| Description | what the change does and why. Put the issue link here. |
| Type of change | tick the boxes that apply |
| Changes | the key changes, as a list |
| Testing | what you ran and what you checked by hand |
| Database / Migrations | "No DB changes", or the migration name and the compatibility note |
| Checklist | tick each box. Give a page for the docs check, or a reason why no page owns the fact. |

The workflow `.github/workflows/pr-validation.yml` fails the PR when one of these sections is missing: Description, Type of change, Changes, Testing, Checklist.
A body with only "closes #123" and a summary fails.

Write the closing keyword as plain text: `fixes #123` or `closes #123`.
Do not put it in code formatting or in a code block. GitHub closes the issue only on plain text.

Do not put a secret in the diff. Read the section "secrets" in `docs/06-deployment.md`.

## Step 4: check the documentation

A change can make a page wrong. Do this step before you wait for CI.

1. Read the fact-owner table in `docs/development/repo-map.md`.
2. Find the page that owns each fact you changed.
3. Update that page in the same PR.
4. If no page owns the fact, write the reason in the PR body.

Do not copy a fact into a second page. If a page needs the fact, point to the owner page.
The rule is in `docs/development/docs-style.md`, section "Check the documentation on every change".

## Step 5: wait for CI

The check job runs the secret scan, `npm run check`, `npm run lint`, `npm run format:check`, `npm run build` and an online dependency audit.
The e2e job runs the full Playwright suite.

Read each job until it passes. Do not merge with a red job. Do not merge with a pending job.
There is no Netlify preview while the free plan is used up.
Test UI work on the local stack. Do not test against the staging data or the production data.

## Step 6: review the gap between the issue and the PR

Do this review before the merge. It is not optional.

1. Read the issue again. List each acceptance criterion and each scope or non-goal item.
2. Compare each item with the diff.
3. Write one result for each item: the PR implements it, the PR tests it, or the PR departs from it on purpose.

An item that is unimplemented is a gap. An item that is dropped is a gap. An item that the diff contradicts is a gap.
Fix each gap, or write it in the PR and update the issue. Do this before the merge.
Put the gap list in the merge summary. Do not report an unchecked item as done.

## Step 7: tick the acceptance criteria

Tick each checkbox in the issue body by hand before the merge.
GitHub does not tick the box when a PR closes the issue.
Tick only the item that CI or a manual check verified.

## Step 8: merge

Do not merge without explicit approval from the user.
Propose the PR. Then wait for the approval.

Merge with the merge queue when the repository uses it.
Do not use a local merge and do not use a force push.

## Status tracking

Use GitHub Projects with three columns: Todo, In Progress, Done.
Assign the issue to yourself. Move the card when the status changes.

## Release

A merge to `main` deploys the site to GitHub Pages.
A tag `v<major>.<minor>.<patch>` marks the release, for example `v1.0.0`.
Push the tag with `git push origin v1.0.0`. The tag does not deploy. It marks the commit.

## Database migration

Put a schema change in a new file in `supabase/migrations/`.
Generate the file with `supabase db diff` and review the SQL before the merge.
Write a forward migration for a fix. Do not edit a migration that a database already ran.
Read `docs/06-deployment.md` for the apply steps in staging and production.
