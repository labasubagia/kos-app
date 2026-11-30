#!/usr/bin/env node
// Print the docker volume that holds the local Supabase Postgres data directory.
//
// Used by the CI cache steps so the E2E and seeding workflows agree on one
// name: prefer the volume docker actually has, otherwise derive the name the
// CLI is about to create from `project_id` in supabase/config.toml.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const configUrl = new URL("../supabase/config.toml", import.meta.url);

function existingVolume() {
	try {
		const out = execFileSync("docker", ["volume", "ls", "--format", "{{.Name}}"], { encoding: "utf8" });
		return out
			.split("\n")
			.map((line) => line.trim())
			.find((name) => name.startsWith("supabase_db_"));
	} catch {
		return undefined;
	}
}

const volume = existingVolume() ?? `supabase_db_${projectId()}`;
process.stdout.write(`${volume}\n`);

function projectId() {
	const config = readFileSync(configUrl, "utf8");
	const match = config.match(/^\s*project_id\s*=\s*"([^"]+)"/m);
	if (!match) {
		console.error(`could not read project_id from ${fileURLToPath(configUrl)}`);
		process.exit(1);
	}
	return match[1];
}
