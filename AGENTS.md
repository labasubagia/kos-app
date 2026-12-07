# Repository rules

This file is the index. Each rule has one home.
The hard rules stay here. The other rules live in a document, and the index sends you to it.

## Hard rules

Apply these rules on every task.

1. Use English for every development artifact: code, identifiers, comments, commits, issues, PRs, docs and discussions.
2. Write every development artifact in ASD-STE100: docs, code comments, commit messages, issue text, PR text and review replies. Read `docs/development/docs-style.md` before you write.
3. Open an issue before you start a task. Use one label: `bug`, `enhancement`, `chore` or `docs`.
4. Do not merge a PR without explicit approval from the user.
5. Do not merge a PR that has red CI.
6. Do the issue ↔ PR gap review before the merge. Tick the acceptance criteria yourself.
7. Check the documentation on every change. Find the page that owns each changed fact and update it. If no page owns the fact, say so in the PR. Read `docs/development/repo-map.md` for the owner table.
8. Do not hardcode `tenant_id`. Take it from the session through `memberships`.
9. Do not write user-visible text in `src/routes/**` or `src/lib/components/**`.
10. Do not put a secret in the diff.

## Index

Read the document before you do the work. The document owns the rule.

| Read this | Before you | It owns |
| --- | --- | --- |
| `docs/development/repo-map.md` | add, move or delete a file, or change a fact that a page owns | the purpose of each folder, the fact-owner table, the shared UI homes, the generated files |
| `docs/development/code-conventions.md` | write or change app code | naming, errors, async, state, tenant context, i18n, locale |
| `docs/development/git-workflow.md` | open an issue, write a PR body or merge | issue and PR templates, branches, the docs check, gap review, board, merge approval |
| `docs/development/test-conventions.md` | add or change a test | test level, fixtures, locators, e2e rules |
| `docs/development/docs-style.md` | write a doc, a comment, a commit message, an issue or a PR | the STE100 rules and the review checklist |
| `docs/06-deployment.md` | change CI, e2e, secrets or deploy | workflow triggers, merge queue, release, migrations |

## Product

The app is a SaaS for boarding-house management.
It holds locations, buildings, rooms, renters, contracts, bills, payments, expenses, dashboard, finance, members and settings.
Each owner is a tenant. Each owner has a separate data area. An owner can add admins.

Stack: SvelteKit with `adapter-static`, Tailwind CSS, shadcn-svelte, and Supabase (Postgres, Auth, RLS, Edge Functions).
GitHub Pages serves production. Netlify is off.

The UI has two languages: `en` (source catalog) and `id`.
The app reads the device language first. The user can change the language in Settings.

## Commands that have no other home

```bash
supabase link --project-ref <staging|prod>   # per environment
supabase db push                            # apply the migrations
git tag v<major>.<minor>.<patch>            # SemVer release marker
```

Setup, scripts and the local stack are in `README.md`. Deploy is in `docs/06-deployment.md`.
