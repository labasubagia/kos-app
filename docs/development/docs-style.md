# Doc style: ASD-STE100

This page gives the rules for every document in this repository.
Use ASD-STE100 (Simplified Technical English) for each document.
STE100 is a controlled language for technical text. It gives a short sentence, one meaning for one word, and a clear instruction.

## Scope

The rule applies to each text that a person reads. It applies to:

- each Markdown file in `docs/`, plus `README.md` and `AGENTS.md`
- a code comment, a doc comment and a test description
- a commit message, an issue, a PR body and a review reply

The rule does not apply to:

- an identifier, a file name or a database name. Follow the naming rule in the code conventions.
- a diagram source or a pseudocode block, for example a Mermaid block. It is code, not a sentence.
- a generated review artifact from a skill, for example `docs/ux-paths/`
- a quotation from a log, a command output or an error message

The rule applies to a comment that you write or change. You do not have to rewrite an old comment in the same PR.

## Sentence rules

1. Write a sentence with 25 words or less. Aim for 20 words.
2. Write one instruction in one sentence. Do not put two actions in one sentence.
3. Use the active voice. Write "CI runs the suite", not "the suite is run by CI".
4. Start an instruction with a verb. Write "Read the guide", not "The guide is read".
5. Use the simple present, the simple past or the simple future tense.
6. Do not use the perfect tense.
7. Write a condition first. Then write the action. Write "If CI fails, read the report."
8. Use a vertical list for three items or more.
9. Write one topic in a paragraph. Use six sentences or less in a paragraph.
10. Put a warning before the step. Use `WARNING` for a risk to data. Use `CAUTION` for a risk to work. Use `NOTE` for a fact.

## Word rules

1. Use one word for one idea. Do not change the word for variety.
2. Use a verb for an action. Do not use a noun: write "install", not "installation".
3. Put "a", "an" or "the" before a noun. Do not drop the article.
4. Do not use an idiom, a metaphor or a joke. A reader of another language can miss the meaning.
5. Do not use `should`, `may` or `shall`. Use `must` for a requirement, `can` for a possibility, and `do not` for a prohibition.
6. Do not use a Latin abbreviation. Write `for example`, not `e.g.`. Write `that is`, not `i.e.`.
7. Keep a technical name as it is. A file path, a package name, a command and an API name do not change.

Use the approved word in this table.

| Use | Do not use |
| --- | --- |
| `start` | `commence`, `begin`, `initiate` |
| `use` | `utilize`, `leverage` |
| `before` | `prior to` |
| `make sure` | `ensure` |
| `help` | `facilitate` |
| `show` | `demonstrate` |
| `stop` | `cease` |
| `remove` | `eliminate` |
| `each` | `respective` |
| `about` | `in relation to` |
| `for example` | `e.g.` |
| `and more` | `etc.`, `and so on` |

## Examples

The first line is the old text. The second line is the STE100 text.

- Old: "A required check that stays silent on a merge-queue ref blocks every merge, so the other workflows carry the queue trigger too."
  New: "A required check that does not report on a merge-queue ref blocks all merges. Therefore the other workflows also start on the merge queue."

- Old: "Flake: a red→green retry exits the run green, so the uploaded report is the only signal."
  New: "A retry can turn a red run green. After the retry, only the uploaded report shows a flake. Read the report."

- Old: "Failure handling: guardrails client-side; final integrity in DB (RLS + constraints)."
  New: "Use a guardrail in the client. The database gives the final check with RLS and constraints."

## Review checklist

Check these items before you open a PR that contains a document.

- [ ] Each sentence has 25 words or less.
- [ ] Each instruction uses the active voice and starts with a verb.
- [ ] Each requirement uses "must", "can" or "do not".
- [ ] No blocked word from the table is present.
- [ ] Each list of three items or more is vertical.
- [ ] I updated the page that owns each changed fact, or the PR gives the reason.
- [ ] I did not copy a fact into a second page.
- [ ] I wrote no measurement and no copy of a config file or of the tree.

## Check the documentation on every change

A change can make a page wrong. Do these steps before you open the PR.

1. Read the fact-owner table in `docs/development/repo-map.md`.
2. Find the page that owns each fact you changed.
3. Update that page in the same PR. Do not open a second PR for it.
4. If no page owns the fact, write the reason in the PR body.

Do not copy a fact into a second page. A second copy drifts. If a page needs a fact, point to the owner page.
An index or a summary can state a fact for orientation, as `AGENTS.md` does for the stack. The owner page is still the authority.

## Write an address, not a snapshot

A document owns a decision and the reason for the decision.
A document does not own a measurement.

| Write this | Not this | Why |
| --- | --- | --- |
| a decision and its reason | a duration, a timing, a result count | the number dies on the next run |
| a folder and its purpose | a list of the files in the folder | the list is a copy of the tree |
| a point to the file that pins a version | the version itself | the pin is the authority |

A measurement belongs in the PR body, which has a date and a commit. A measurement in a document is a snapshot with no date.
A version and a full command list belong to the file that pins them, for example `package.json` or `compose.yaml`. A pointer to a value is better than the value: write that the timeout is in `playwright.config.ts`.
An address stays correct while the file or the folder exists. A page reference and a folder reference are therefore good documentation.

Use this test on each sentence. Does the sentence become false when another person edits code?
If it does, and the sentence gives no reason, it is an observation. Remove the observation, or make a test check it.
Do not write how long a command takes, in numbers or in words. When a decision needs a number, the PR that measured it carries the number and the date.

## Check the meaning on a rewrite

A rewrite keeps a fact only when the fact survives the new sentence. The sentence check and the identifier diff cannot prove that.
Run the helper on the two versions of the page:

```bash
git show origin/main:docs/03-data-model.md > /tmp/old.md
node scripts/ste100-check.mjs --meaning /tmp/old.md docs/03-data-model.md
```

The helper prints the count of each word that carries meaning, and the content words that only the old text has. Then do these steps.

1. Explain each changed count in the review comment: the same claim in a new sentence, or a lost claim.
2. Check each word that only the old text has. An inflection or a synonym is safe. Read every other one.
3. Read each sentence whose operator moved. A dropped `only`, a dropped cause and a dropped mechanism are the three ways a fact dies in a rewrite.
4. Search the new text for the cause word and the mechanism word: `because`, `so`, `since`, and the name of the grant, the trigger or the migration.

A rewrite of a page is clean only when all four steps agree.

## The machine check

Run the check script on the file you changed:

```bash
node scripts/ste100-check.mjs docs/development/docs-style.md
node scripts/ste100-check.mjs --comments scripts/ste100-check.mjs
```

The script reports two things: a sentence with more than 25 words, and a blocked word.
The script is a helper. It is not a CI gate.
A text scan cannot decide style, because a short sentence can still be passive. A reviewer decides the style, and the script finds the easy misses.

## Retrofit status

The rule is new. These files follow it now.

| File | Status |
| --- | --- |
| `AGENTS.md` | follows the rule |
| `docs/development/docs-style.md` | follows the rule |
| `docs/development/repo-map.md` | follows the rule |
| `docs/development/code-conventions.md` | follows the rule |
| `docs/development/git-workflow.md` | follows the rule |
| `docs/development/test-conventions.md` | follows the rule |
| `docs/development/e2e-stack.md` | follows the rule |
| `docs/01-prd.md`, `docs/06-deployment.md` | follow the rule |
| `docs/04-tech-stack.md`, `docs/05-roadmap.md` | follow the rule |
| `docs/03-data-model.md` | follows the rule |
| `docs/02-business-rules.md` | follows the rule |
| `README.md` | follows the rule |

Do the rewrite in its own PR. Do not mix a doc rewrite with a code change.
