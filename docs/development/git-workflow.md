# Git workflow

This page gives the rule for an issue, a branch, a PR, a review and a merge.
Read this page before you open an issue, write a PR body or merge.

This page does not give the CI triggers, the merge queue or the release pipeline.
Read `docs/06-deployment.md` for those items.

## The flow

```text
# 1. the issue: the label selects the template
issue = open_issue(label, template)
assert check_issue_template(issue) == pass   # state the result in the session

# 2. the branch
branch = create_branch(from="main", type, name)

# 3. the PR. CI starts here, in the background.
pr = create_pr(branch, template, closes=issue)

# 4. and 5. review 1 always runs, then only while a round finds something
round    = 0
findings = "not reviewed yet"      # not empty, so the loop must run once
while round < 5 and findings is not empty:
    round   += 1
    findings = review(pr)          # gap, docs drift, CI
    tick_verified(issue, pr, ci(pr))  # a box needs the diff and CI as proof
    write_comment(pr, review_log(round, findings))
    if findings has a blocking finding:
        fix(pr)
        push(pr)                   # CI restarts on the new commit

if findings is not empty:          # round 5 is not clean
    stop("the loop hit its limit")
    ask_user()

# 6. merge. A red job on the last commit is a finding, so the loop runs again.
assert ci(pr, last_commit) is green
wait_approval(pr)
merge(pr)
move_card(issue, "Done")
```

The pseudocode is the rule. The flowchart is a view of it, so a detail changes in the pseudocode first.

```mermaid
flowchart TD
    A["1. Open the issue"] --> B["2. Create the branch"]
    B --> C["3. Create the PR<br/>CI starts here"]
    C --> R1["4. Review 1<br/>always runs"]
    R1 --> CHK["Three checks:<br/>issue against PR, docs drift, CI"]
    CHK --> F{"Finding?"}
    F -->|no| CLEAN["The round is clean<br/>write it as a PR comment"]
    F -->|yes| FIX["Fix it and push<br/>CI restarts"]
    FIX --> RN["5. Review 2 to 5<br/>a finding in round 5 stops the loop"]
    RN --> F
    CLEAN --> W{"Approval, and green CI<br/>on the last commit?"}
    W -->|"CI is red"| RN
    W -->|no| ASK["Ask the user, then wait"]
    ASK --> W
    W -->|yes| M["6. Merge<br/>move the card to Done"]
```

## Step 1: open the issue

Open one issue before you start a task. A feature, a bug and a refactor each need an issue.
A small typo or a doc fix can go to a PR without an issue.

Give the issue one label: `bug`, `enhancement`, `chore` or `docs`.
The label selects the template. Fill every section of that template.

| Label | Sections |
| --- | --- |
| `bug` | Description, Steps to Reproduce, Expected Behavior, Actual Behavior, How to Test |
| `enhancement` | Goal, Acceptance Criteria, Scope & Non-Goals, How to Test |
| `chore` | Context, Task Breakdown, How to Test |

Use the GitHub issue form in `.github/ISSUE_TEMPLATE/` to open the issue.
Do not write the body by hand from memory.

Then check the issue against the GitHub template. Do these steps before you write code:

1. Open the issue on GitHub.
2. Compare each section heading with the template for the label.
3. Write the result in the session: `Issue #<id> matches the <label> template`.
4. If a section is missing or has the wrong heading, edit the issue and check again.

Each issue must have a `How to Test` section. Write the steps that prove the change.
A reader must use these steps to check the change by hand.

The steps use the local dev stack and its demo dataset. Do not write a step that needs production data.
Start the stack with `npm run dev:up`. Read `docs/development/e2e-stack.md` for the stack rules.
The accounts, the seed command and the dataset are in `docs/development/demo-data.md`.
A step names the account, the page and the action. Example: log in as the demo owner, open Bills,
then select the period.

`How to Test` is a required field of each template. The workflow `.github/workflows/issue-validation.yml`
reads the issue body and checks the section names of the template for the label.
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
| Checklist | tick each box: the docs page or the reason, and the review-log round |

The workflow `.github/workflows/pr-validation.yml` fails the PR when one of these sections is missing: Description, Type of change, Changes, Testing, Checklist.
A body with only "closes #123" and a summary fails.

Write the closing keyword as plain text: `fixes #123` or `closes #123`.
Do not put it in code formatting or in a code block. GitHub closes the issue only on plain text.

Do not put a secret in the diff. Read the section "secrets" in `docs/06-deployment.md`.

CI starts when the PR opens. You do not have to wait on it before you review. It is background work.

## Step 4: review round 1

Do this round on every PR. A one-line diff still gets a round.
Read the full diff. Do not rely on your memory of the change.

The writer of the code does the review. A second person is not the reviewer here.
A change to a migration, to RLS or to a secret still needs a human before the merge.

### The four checks

1. **Gap.** Read the issue. List each acceptance criterion and each scope or non-goal item.
   Compare each item with the diff. Write one result for each item: the PR implements it, the PR tests it, or the PR departs from it.
2. **Documentation drift.** Read the fact-owner table in `docs/development/repo-map.md`.
   Update the page that owns each changed fact in the same PR. If no page owns the fact, write the reason in the PR.
3. **CI.** Read each job when the result is ready. A red job is a finding.
4. **Meaning.** Do this check when the PR rewrites text: a page, a section or a rule. The sentence check and the identifier diff cannot prove that a fact survived a new sentence. Run the method in `docs/development/docs-style.md`, section "Check the meaning on a rewrite". A dropped `only`, a dropped cause or a dropped mechanism is a finding of kind `docs`.

### A finding

A finding has a kind: `code`, `docs`, `test`, `quality` or `ci`.
A finding has a severity: `blocking` or `minor`.

| Severity | Meaning | Action |
| --- | --- | --- |
| `blocking` | a defect, a broken rule, a stale page or a failed test | fix it in this round |
| `minor` | a matter of style or of taste | fix it, or accept it with a one-line reason |

A round is clean when it has no `blocking` finding and each `minor` finding has a reason.
A `minor` finding without a reason becomes `blocking`.

### Tick the acceptance criteria

Tick a checkbox in the issue only after the diff and CI prove it.
Do not tick a box to close the loop faster. An unproved box stays empty, and the PR comment gives the reason.

## Step 5: review rounds 2 to 5

Do round 2 only when round 1 finds something. Then repeat the same four checks.
A new round reads the full diff again, not only the last fix.

The limit is 5 rounds. Round 5 with a `blocking` finding stops the loop. Write that result in the PR comment, then ask the user.
The same finding in two rounds means the approach is wrong. Change the approach, or ask the user.
A red CI job on the last commit is a finding of kind `ci`. It opens a new round.

## The review log

Write one comment on the PR for each round. This comment is the record.
A note in the agent session is not the record, because the next reader cannot see it.

```markdown
## Review round N — clean or findings

Commit: <sha> · Diff: `git diff origin/main...HEAD`
Checks: gap issue vs PR · docs drift · CI: pass, fail or pending · meaning (on a rewrite)

Findings: <count>

| # | Kind | Where | Finding | Severity | Action |
| --- | --- | --- | --- | --- | --- |
| 1 | docs | `docs/03-data-model.md` | the new enum is not listed | blocking | fixed in <sha> |
| 2 | quality | `src/lib/logic/bills.ts:88` | two returns in one branch | minor | accepted: kept for clarity |

Ticks: AC1 and AC2 ticked in issue #<id>. AC3 stays open: CI does not prove it.
Exit: loop continues, or no findings and loop closed
```

Use one row for each finding. Write the exit line in the round that ends the loop.

## Step 6: merge

Do not merge without explicit approval from the user.
Propose the PR. Then wait for the approval.

Merge with the merge queue when the repository uses it.
Do not use a local merge and do not use a force push.

Put the last review round in the merge summary. Do not report an unchecked item as done.

## Status tracking

Use GitHub Projects with three columns: Todo, In Progress, Done.
Assign the issue to yourself. Move the card when the status changes.

## Release

A merge to `main` deploys the site to GitHub Pages.
A tag marks the release.
Read the section "Prod release" in `docs/06-deployment.md` for the command and the pipeline.

## Database migration

Put a schema change in a new file in `supabase/migrations/`.
Generate the file with `supabase db diff` and review the SQL before the merge.
Write a forward migration for a fix. Do not edit a migration that a database already ran.
Read `docs/06-deployment.md` for the apply steps in staging and production.
