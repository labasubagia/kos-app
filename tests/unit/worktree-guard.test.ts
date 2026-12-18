// The worktree guard keeps one owner worktree for each compose project.
//
// A linked worktree must not take over a stack that belongs to another worktree.
// The test runs the real script in a temporary git repository with two worktrees.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const scriptSource = join(repoRoot, "scripts", "worktree-guard.mjs");
const project = "kos-app-test";

let temp = "";
let main = "";
let linked = "";
let ownerFile = "";

/** Run git in one directory and return its trimmed output. */
function git(cwd: string, args: string[]): string {
	return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();
}

/** Run the guard from one worktree. */
function run(cwd: string, args: string[], env: Record<string, string> = {}) {
	return spawnSync(process.execPath, [join(cwd, "scripts", "worktree-guard.mjs"), ...args], {
		cwd,
		encoding: "utf8",
		env: { ...process.env, KOS_ALLOW_FOREIGN_STACK: "", ...env },
	});
}

/** Read the owner worktree from the owner file. */
function readOwner(): string {
	return (JSON.parse(readFileSync(ownerFile, "utf8")) as { worktree: string }).worktree;
}

beforeAll(() => {
	temp = realpathSync(mkdtempSync(join(tmpdir(), "kos-worktree-guard-")));
	main = join(temp, "main");
	linked = join(temp, "linked");
	mkdirSync(join(main, "scripts"), { recursive: true });
	writeFileSync(join(main, "scripts", "worktree-guard.mjs"), readFileSync(scriptSource, "utf8"));
	git(main, ["init", "-q"]);
	git(main, ["add", "."]);
	git(main, ["-c", "user.email=guard@test.dev", "-c", "user.name=Guard", "commit", "-q", "-m", "init"]);
	git(main, ["worktree", "add", "-q", "--detach", linked, "HEAD"]);
	ownerFile = join(main, ".git", "kos-app-stacks", `${project}.owner`);
});

beforeEach(() => {
	rmSync(ownerFile, { force: true });
});

afterAll(() => {
	rmSync(temp, { recursive: true, force: true });
});

describe("worktree guard", () => {
	it("claims an unowned project and refuses a foreign worktree", () => {
		expect(run(main, ["check", project]).status).toBe(0);
		expect(run(main, ["claim", project]).status).toBe(0);
		expect(readOwner()).toBe(main);

		const foreignCheck = run(linked, ["check", project]);
		expect(foreignCheck.status).toBe(1);
		expect(foreignCheck.stderr).toContain(main);

		const foreignClaim = run(linked, ["claim", project]);
		expect(foreignClaim.status).toBe(1);
		expect(foreignClaim.stderr).toContain(main);
		expect(foreignClaim.stderr).toContain(linked);
		expect(readOwner()).toBe(main);
	});

	it("releases the owner only from the owner worktree", () => {
		expect(run(main, ["claim", project]).status).toBe(0);

		const denied = run(linked, ["release", project]);
		expect(denied.status).toBe(1);
		expect(existsSync(ownerFile)).toBe(true);

		expect(run(main, ["release", project]).status).toBe(0);
		expect(existsSync(ownerFile)).toBe(false);
		expect(run(linked, ["claim", project]).status).toBe(0);
		expect(readOwner()).toBe(linked);
	});

	it("takes over the owner with KOS_ALLOW_FOREIGN_STACK=1", () => {
		expect(run(main, ["claim", project]).status).toBe(0);

		const takeover = run(linked, ["claim", project], { KOS_ALLOW_FOREIGN_STACK: "1" });
		expect(takeover.status).toBe(0);
		expect(takeover.stderr).toContain(main);
		expect(readOwner()).toBe(linked);

		const released = run(main, ["release", project], { KOS_ALLOW_FOREIGN_STACK: "1" });
		expect(released.status).toBe(0);
		expect(existsSync(ownerFile)).toBe(false);
	});

	it("refuses a corrupt owner file until the override removes it", () => {
		mkdirSync(dirname(ownerFile), { recursive: true });
		writeFileSync(ownerFile, "not json\n");

		const denied = run(main, ["check", project]);
		expect(denied.status).toBe(1);
		expect(denied.stderr).toContain(ownerFile);
		expect(run(main, ["check", project], { KOS_ALLOW_FOREIGN_STACK: "1" }).status).toBe(0);
		expect(run(main, ["release", project], { KOS_ALLOW_FOREIGN_STACK: "1" }).status).toBe(0);
		expect(existsSync(ownerFile)).toBe(false);
	});
});

describe("stack scripts", () => {
	it("calls the guard for each stack command", () => {
		const compose = readFileSync(join(repoRoot, "scripts", "compose.sh"), "utf8");
		for (const call of [
			"guard claim kos-app-dev",
			"guard check kos-app-dev",
			"guard release kos-app-dev",
			"guard claim kos-app-e2e",
			"guard check kos-app-e2e",
			"guard release kos-app-e2e",
		]) {
			expect(compose, call).toContain(call);
		}
		expect(compose).toContain("down -v && guard release kos-app-e2e");
		expect(readFileSync(join(repoRoot, "scripts", "demo-data.sh"), "utf8")).toContain(
			'worktree-guard.mjs" check kos-app-dev',
		);
		expect(readFileSync(join(repoRoot, "scripts", "dev-e2e.sh"), "utf8")).toContain(
			"worktree-guard.mjs check kos-app-e2e",
		);
		expect(readFileSync(join(repoRoot, "scripts", "e2e-here.sh"), "utf8")).toContain(
			"worktree-guard.mjs check kos-app-e2e",
		);
	});
});
