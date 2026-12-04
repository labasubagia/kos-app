// Refuse to start the e2e app on a port that is already taken.
//
// `playwright.config.ts` runs this before `vite dev`/`vite preview` unless reuse is
// explicitly opted into (`PW_REUSE=1`). Without it, a stale dev server on 5173 is
// reused and the suite tests another checkout's build — the failure that looks like
// a missing selector, not like a wrong tree (#199). Playwright's own busy-port error
// names the port but not `PW_PORT`, so this prints the fix.
//
// The bind is on all interfaces (no host) so it also catches a server listening on
// `::1` only, which a 127.0.0.1 check would miss while `localhost` would still
// connect to it.
import { createServer } from "node:net";

const raw = process.env.PW_PORT ?? "5173";
const port = Number(raw);

function fail(message) {
	console.error(`e2e: ${message}`);
	process.exit(1);
}

if (!Number.isInteger(port) || port < 1 || port > 65_535) {
	fail(`PW_PORT=${JSON.stringify(raw)} is not a port (1-65535)`);
}

const server = createServer();

server.once("error", (error) => {
	if (error.code === "EADDRINUSE") {
		fail(
			`port ${port} is already in use — stop that server, or run with PW_PORT=<free port> ` +
				`(5199 is allowed by the local gateway; add PW_REUSE=1 only when that server is this checkout's own build)`,
		);
	}
	fail(`port ${port}: ${error.message}`);
});

server.listen({ port, exclusive: true }, () => {
	server.close(() => process.exit(0));
});
