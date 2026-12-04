// The port guard that playwright.config.ts runs before starting `vite dev`.
//
// #199: a local suite must not reuse another checkout's server, and a busy port must
// name the port and the fix instead of failing after the 180 s timeout. These cases
// spawn the script the config spawns, so the message is the one a developer sees.
import { spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { describe, expect, it } from "vitest";

function run(port: string | undefined) {
	const env = { ...process.env };
	if (port === undefined) delete env.PW_PORT;
	else env.PW_PORT = port;
	return spawnSync(process.execPath, ["scripts/e2e-port.mjs"], { encoding: "utf8", env });
}

/** A port the OS says is free right now. */
function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const server = createServer();
		server.once("error", reject);
		server.listen(0, () => {
			const address = server.address();
			const port = typeof address === "object" && address ? address.port : 0;
			server.close(() => resolve(port));
		});
	});
}

/** A port held open until `close()` is called. */
function busyPort(): Promise<{ port: number; close: () => void }> {
	return new Promise((resolve, reject) => {
		const server = createServer();
		server.once("error", reject);
		server.listen(0, () => {
			const address = server.address();
			const port = typeof address === "object" && address ? address.port : 0;
			resolve({ port, close: () => server.close() });
		});
	});
}

describe("scripts/e2e-port.mjs", () => {
	it("passes on a free port", async () => {
		const result = run(String(await freePort()));
		expect(result.status).toBe(0);
		expect(result.stderr).toBe("");
	});

	it("names a busy port and the PW_PORT fix", async () => {
		const busy = await busyPort();
		try {
			const result = run(String(busy.port));
			expect(result.status).toBe(1);
			expect(result.stderr).toContain(`port ${busy.port} is already in use`);
			expect(result.stderr).toContain("PW_PORT=<free port>");
			expect(result.stderr).toContain("PW_REUSE=1");
		} finally {
			busy.close();
		}
	});

	it("rejects a non-numeric PW_PORT", () => {
		const result = run("not-a-port");
		expect(result.status).toBe(1);
		expect(result.stderr).toContain('PW_PORT="not-a-port" is not a port (1-65535)');
	});

	it("rejects an out-of-range PW_PORT", () => {
		const result = run("70000");
		expect(result.status).toBe(1);
		expect(result.stderr).toContain('PW_PORT="70000" is not a port (1-65535)');
	});
});
