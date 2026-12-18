#!/usr/bin/env node
// Keep one owner worktree for each compose project.
//
// The compose projects use fixed names. Two linked worktrees therefore share the
// same containers, volumes and ports. This guard records the owner worktree in the
// common git directory and refuses a command from another worktree.
//
// Usage:
//   node scripts/worktree-guard.mjs check <project>
//   node scripts/worktree-guard.mjs claim <project>
//   node scripts/worktree-guard.mjs release <project>
//
// Set KOS_ALLOW_FOREIGN_STACK=1 to override the owner from another worktree.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ALLOW_FOREIGN = process.env.KOS_ALLOW_FOREIGN_STACK === "1";
const PROJECT_NAME = /^[A-Za-z0-9._-]+$/;

const scriptDir = dirname(realpathSync(fileURLToPath(import.meta.url)));
const repoRoot = dirname(scriptDir);

/** Read one git value at the repository root. */
function git(args) {
	return execFileSync("git", ["-C", repoRoot, ...args], { encoding: "utf8" }).trim();
}

/** Normalize a path for a comparison, even when the worktree is gone. */
function normalizePath(path) {
	try {
		return realpathSync(path);
	} catch {
		return resolve(path);
	}
}

/** Stop the command with a message on each line. */
function fail(lines) {
	for (const line of lines) console.error(`worktree-guard: ${line}`);
	process.exit(1);
}

/** Stop the command with the usage line. */
function usage() {
	console.error("worktree-guard: usage: worktree-guard.mjs {check|claim|release} <project>");
	process.exit(2);
}

const [command, project] = process.argv.slice(2);
if (!command || !project) usage();
if (!["check", "claim", "release"].includes(command)) usage();
if (!PROJECT_NAME.test(project)) fail([`invalid project name: ${project}`]);

const worktreeRoot = normalizePath(git(["rev-parse", "--show-toplevel"]));
const commonDir = resolve(repoRoot, git(["rev-parse", "--git-common-dir"]));
const stateDir = join(commonDir, "kos-app-stacks");
const ownerPath = join(stateDir, `${project}.owner`);

/** Read the owner record, or null when the project has no owner. */
function readOwner() {
	if (!existsSync(ownerPath)) return null;
	let data = null;
	try {
		data = JSON.parse(readFileSync(ownerPath, "utf8"));
	} catch {
		data = null;
	}
	if (!data || typeof data.worktree !== "string" || data.worktree === "") {
		return { file: ownerPath, worktree: null };
	}
	return { file: ownerPath, worktree: data.worktree };
}

/** True when the owner record points to the current worktree. */
function isCurrent(owner) {
	return owner.worktree !== null && normalizePath(owner.worktree) === worktreeRoot;
}

/** Show the foreign owner and the way out. */
function failForeign(owner) {
	fail([
		`project ${project} belongs to another worktree.`,
		`owner:   ${owner.worktree ?? `${owner.file} (cannot read)`}`,
		`current: ${worktreeRoot}`,
		"Stop the stack in the owner worktree (dev:down or e2e:down).",
		"Set KOS_ALLOW_FOREIGN_STACK=1 to override the owner.",
	]);
}

/** Reference the current owner record when the command may continue. */
function assertOwner() {
	const owner = readOwner();
	if (!owner) return null;
	if (isCurrent(owner)) return owner;
	if (ALLOW_FOREIGN) return owner;
	failForeign(owner);
}

/** Write the current worktree as the owner. */
function claim() {
	const owner = assertOwner();
	if (owner && isCurrent(owner)) return;
	if (owner) {
		console.error(`worktree-guard: take ${project} from ${owner.worktree ?? owner.file}`);
	}
	mkdirSync(stateDir, { recursive: true });
	writeFileSync(ownerPath, `${JSON.stringify({ worktree: worktreeRoot }, null, 2)}\n`);
}

/** Remove the owner record. */
function release() {
	const owner = assertOwner();
	if (!owner) return;
	if (!isCurrent(owner)) {
		console.error(`worktree-guard: remove the owner record of ${owner.worktree ?? owner.file}`);
	}
	rmSync(owner.file, { force: true });
}

if (command === "check") assertOwner();
if (command === "claim") claim();
if (command === "release") release();
