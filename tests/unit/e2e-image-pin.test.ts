import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

// The `playwright` compose service pins its image tag to the `@playwright/test`
// version, and that pairing is load-bearing in both directions: the image only
// carries the browser builds of its own release, so a bumped package against a
// stale tag fails in the container with "browser not found" — or, worse, a
// protocol mismatch mid-test — and a newer tag would download browsers the image
// exists to save us from. Nothing else in CI runs the image, so this is the only
// place the two numbers are compared.
const e2e = readFileSync("compose.e2e.yaml", "utf8");
const script = readFileSync("scripts/compose.sh", "utf8");
const app = readFileSync("scripts/app-in-container.sh", "utf8");
const workflow = readFileSync(".github/workflows/e2e.yml", "utf8");
const seeder = readFileSync(".github/workflows/image-cache.yml", "utf8");
const scripts = (JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> }).scripts;
const base = readFileSync("compose.yaml", "utf8");
const e2eEnv = readFileSync("compose.e2e.env", "utf8");
const require = createRequire(import.meta.url);
const installed = (require("@playwright/test/package.json") as { version: string }).version;

const envValue = (name: string): string | undefined => e2eEnv.match(new RegExp(`^${name}=(\\d+)$`, "m"))?.[1];

describe("playwright container pin", () => {
	it("uses the installed @playwright/test version as the image tag", () => {
		const match = e2e.match(/image: mcr\.microsoft\.com\/playwright:v(\S+)-noble/);
		expect(match).not.toBeNull();
		expect(match?.[1]).toBe(installed);
	});

	it("keeps the runner out of `up` and on the host network", () => {
		// `profiles` keeps the suite out of `e2e:up`; `network_mode: host` is what lets
		// the browser use the published ports directly (docs/06-deployment.md). Either
		// one dropping out silently is the bug.
		expect(e2e).toContain("profiles: [e2e]");
		expect(e2e).toContain("network_mode: host");
		expect(e2e).toContain("ipc: host");
	});
});

describe("dev and e2e stacks are separate", () => {
	it("gives each project its own name", () => {
		// Two names = two volume sets. With one project, `e2e:down` (`down -v`) deleted
		// the dev database — the data loss this split fixed.
		expect(base).toMatch(/^name: kos-app-dev$/m);
		expect(e2e).toMatch(/^name: kos-app-e2e$/m);
	});

	it("publishes its own ports, and the runner follows them", () => {
		// Same ports would mean only one stack at a time, and `e2e:up` failing on a
		// running dev stack. The runner has to agree with whatever the env file says,
		// or it waits on a port the dev stack owns.
		for (const name of ["APP_PORT", "API_PORT", "DB_PORT"]) {
			expect(envValue(name), `${name} in compose.e2e.env`).toBeDefined();
			expect(base).toContain(`\${${name}:-`); // interpolated, not hard-coded
		}
		for (const name of ["APP_PORT", "API_PORT"]) {
			expect(e2e).toContain(`\${${name}:-${envValue(name)}}`);
		}
		expect(base).toContain("${APP_PORT:-5174}"); // dev app port, not the host dev port 5173
		expect(e2eEnv).toMatch(/^APP_PORT=(?!5173$)/m); // not the host dev port
		expect(e2eEnv).toMatch(/^APP_PORT=(?!5174$)/m); // not the dev stack's port
		expect(e2eEnv).toMatch(/^API_PORT=(?!54321$)/m);
	});
});

describe("e2e serves what deploys", () => {
	it("builds and previews the prerendered bundle, not the dev server", () => {
		// A green suite has to mean the deployed artifact works: `vite dev` would
		// validate a server nothing ships.
		expect(e2e).toContain("APP_MODE: preview");
		expect(app).toMatch(/npm run build/);
		expect(app).toMatch(/npm run preview/);
		// The adapter deletes its out dir, so `build/` cannot be a mount point inside
		// the container ("Device or resource busy 'build'") — no volume over it either.
		expect(app).not.toContain("build/.build-inputs");
		expect(e2e).not.toContain("app/build");
	});

	it("keeps the dev stack on vite dev", () => {
		// `dev:up` is the hot-reload stack; preview mode is the e2e project's alone.
		expect(base).not.toContain("APP_MODE");
	});
});

describe("one compose entry point", () => {
	it("is the whole e2e cycle, and up/down are the same script", () => {
		// Two paths to compose is how the project name and the env file drifted apart
		// before; `e2e:test` has to be up → suite → teardown on its own.
		expect(scripts["e2e:test"]).toBe("sh scripts/compose.sh e2e run");
		expect(scripts["e2e:up"]).toBe("sh scripts/compose.sh e2e up");
		expect(scripts["e2e:down"]).toBe("sh scripts/compose.sh e2e down");
	});

	it("routes dev through the same script, with no engine suffix left behind", () => {
		// Engine detection belongs in one place: a `dev:up:podman` twin is how the two
		// paths drifted (different ports, different `--wait` behaviour) before.
		expect(scripts["dev:up"]).toBe("sh scripts/compose.sh dev up");
		expect(scripts["dev:down"]).toBe("sh scripts/compose.sh dev down");
		expect(Object.keys(scripts).filter((name) => name.endsWith(":podman"))).toEqual([]);
		expect(script).toContain("command -v docker");
		expect(script).toContain("COMPOSE_ENGINE");
	});

	it("polls readiness instead of relying on `up --wait`", () => {
		// podman-compose has no `--wait`, and Docker's would trip over the one-shots
		// exiting 0, so both engine paths wait the same way: on a URL.
		expect(script).not.toMatch(/up -d --wait/);
		expect(script).toContain("scripts/wait-for-url.mjs");
	});

	it("tears the stack down even when the suite fails", () => {
		// A green suite that leaves containers behind breaks the next run on the same
		// ports; the trap is what makes the one command safe to run unattended.
		expect(script).toMatch(/trap '[^']*down -v/);
		expect(script).toContain("E2E_KEEP"); // the iteration loop opts out of teardown
	});
});

describe("CI runs the same containers as local", () => {
	it("has no host stack left: no Supabase CLI, no browser install", () => {
		// The apt step is the hang this whole change is about, and the CLI is a second
		// stack definition next to the compose files.
		expect(workflow).not.toMatch(/supabase start/);
		expect(workflow).not.toMatch(/setup-cli/);
		expect(workflow).not.toMatch(/playwright install/);
	});

	it("brings the stack up through the script", () => {
		expect(workflow).toContain("sh scripts/compose.sh e2e up");
		expect(workflow).toContain("sh scripts/compose.sh e2e run");
		expect(workflow).toContain("COMPOSE_ENGINE: docker");
	});

	it("derives the runner-side vitest env from the compose files", () => {
		// These DB flows stay on the runner while only the stack is containerized, and
		// tests/support/local-env.ts defaults to the dev stack's 54321 — so the
		// workflow reads the api port from compose.e2e.env and the anon key from the
		// app service rather than carrying a third copy of either.
		expect(workflow).toContain("compose.e2e.env");
		expect(workflow).toContain("PUBLIC_SUPABASE_ANON_KEY");
		expect(workflow).toMatch(/API_PORT/);
		// No hard-coded e2e port in the workflow: it must follow compose.e2e.env.
		expect(workflow).not.toContain(`127.0.0.1:${envValue("API_PORT")}`);
	});

	it("takes the report directories back before the flake report writes", () => {
		// The runner container is root: `test-results/` it created is not writable by
		// the job user, and the flake report writes flaky.json into it.
		const chown = workflow.indexOf("chown -R");
		expect(chown).toBeGreaterThan(workflow.indexOf("compose.sh e2e run"));
		expect(chown).toBeLessThan(workflow.indexOf("node scripts/e2e-flaky-report.mjs"));
	});

	it("enables the e2e profile when listing images to save", () => {
		// The `playwright` service is behind `profiles: [e2e]`, so a bare
		// `config --images` lists the five stack images and silently omits the 2.6 GB
		// browser bundle — the seeder's guard failed on exactly that (#235).
		expect(seeder).toContain("docker compose --profile e2e");
		expect(seeder).toContain("config --images");
		// `docker pull` takes one image; xargs without `-n1` hands it the whole list
		// (`requires 1 argument`, #235). `docker save` does take several.
		expect(seeder).toContain("xargs -r -n1 docker pull");
	});

	it("caches the image tars the seeder writes, keyed on the compose files", () => {
		// A key mismatch is a job that silently pulls 2.6 GB on every run instead of
		// restoring; both sides hash the same files on purpose.
		for (const key of ["supabase-images-", "playwright-image-"]) {
			expect(workflow).toContain(key);
			expect(seeder).toContain(key);
		}
		expect(workflow).toContain("hashFiles('compose.yaml', 'compose.e2e.env')");
		expect(seeder).toContain("hashFiles('compose.yaml', 'compose.e2e.env')");
		expect(workflow).toContain("hashFiles('compose.e2e.yaml', 'package-lock.json')");
		expect(seeder).toContain("hashFiles('compose.e2e.yaml', 'package-lock.json')");
	});
});
