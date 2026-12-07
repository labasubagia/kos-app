// The mechanical half of `docs/development/docs-style.md`.
//
// Deliberately narrow: it finds a sentence over the word limit and a blocked
// word. Style stays with the reviewer, because a short sentence can still be
// passive and a scan for voice would need an allowlist, then maintenance.
//
// Usage:
//   node scripts/ste100-check.mjs AGENTS.md docs
//   node scripts/ste100-check.mjs --comments src/lib/logic/bills.ts scripts
//   node scripts/ste100-check.mjs --strict docs/development
//
// Without `--strict` the exit code is 0. It is a helper, not a CI gate.
//
// Known limits, so the output is read with the right trust:
//   - `--comments` reads `//`, `/* */` and the `*` of a doc comment. A `//`
//     inside a string is a false hit, and a Svelte markup comment is missed.
//   - it finds a long sentence and a blocked word. Voice and style need a person.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const MAX_WORDS = 25;

const BLOCKED = [
	["utilize", "use"],
	["utilise", "use"],
	["leverage", "use"],
	["prior to", "before"],
	["commence", "start"],
	["initiate", "start"],
	["cease", "stop"],
	["facilitate", "help"],
	["demonstrate", "show"],
	["ensure", "make sure"],
	["shall", "must"],
	["should", "must / can"],
	["e\\.g\\.", "for example"],
	["i\\.e\\.", "that is"],
	["etc\\.", "a full list"],
	["in order to", "to"],
	["due to the fact that", "because"],
	["in the event that", "if"],
	["a number of", "some"],
	["it should be noted", "remove the phrase"],
];

const strict = process.argv.includes("--strict");
const comments = process.argv.includes("--comments");
const inputs = process.argv.slice(2).filter((arg) => !arg.startsWith("-"));
const roots = inputs.length > 0 ? inputs : ["AGENTS.md", "README.md", "docs"];
const SOURCE = [".ts", ".js", ".mjs", ".svelte"];

/** Every Markdown file under the given paths. */
function markdownFiles(path) {
	if (statSync(path).isFile()) return path.endsWith(".md") ? [path] : [];
	return readdirSync(path, { recursive: true, encoding: "utf8" })
		.filter((name) => name.endsWith(".md"))
		.map((name) => join(path, name))
		.toSorted();
}

/** Every code file under the given paths, for the comment check. */
function sourceFiles(path) {
	if (statSync(path).isFile()) return path.endsWith(".md") ? [] : [path];
	return readdirSync(path, { recursive: true, encoding: "utf8" })
		.filter((name) => SOURCE.some((suffix) => name.endsWith(suffix)))
		.filter((name) => !name.includes("node_modules"))
		.map((name) => join(path, name))
		.toSorted();
}

/** The comments of a code file, without the leading `*` of a doc comment. */
function commentLines(file) {
	const out = [];
	let block = false;
	const push = (number, text) => {
		const clean = text
			.trim()
			.replace(/^\*+\s?/, "")
			.trim();
		if (clean !== "") out.push({ number, text: clean });
	};
	for (const [index, raw] of readFileSync(file, "utf8").split("\n").entries()) {
		const text = raw.trim();
		const number = index + 1;
		if (block) {
			const end = text.indexOf("*/");
			push(number, end === -1 ? text : text.slice(0, end));
			if (end !== -1) block = false;
			continue;
		}
		if (text.startsWith("/*")) {
			const end = text.indexOf("*/", 2);
			push(number, end === -1 ? text.slice(2) : text.slice(2, end));
			block = end === -1;
			continue;
		}
		const slash = text.indexOf("//");
		if (slash !== -1 && !text.slice(0, slash).includes("://")) push(number, text.slice(slash + 2));
	}
	return out;
}

/**
 * The file, without its fenced code and HTML comments. Each kept line carries
 * its own number so a finding can point at the paragraph's first line.
 */
function lines(file) {
	let fenced = false;
	return readFileSync(file, "utf8")
		.split("\n")
		.map((text, index) => {
			const fence = text.trimStart().startsWith("```");
			if (fence) {
				fenced = !fenced;
				return null;
			}
			if (fenced || text.trimStart().startsWith("<!--")) return null;
			return { number: index + 1, text };
		})
		.filter((line) => line !== null);
}

/** A table row becomes one unit per cell; prose becomes one unit per paragraph. */
function units(source) {
	const list = [];
	let paragraph = null;
	const flush = () => {
		if (paragraph) list.push(paragraph);
		paragraph = null;
	};
	for (const line of source) {
		const text = line.text.trim();
		const item = /^([-*+]|\d+\.)\s/.test(text);
		if (text === "" || text.startsWith("#")) {
			flush();
			continue;
		}
		// A list item is a sentence of its own: two items are two instructions.
		if (item) flush();
		if (text.startsWith("|")) {
			flush();
			for (const cell of text.split("|")) {
				if (cell.trim() !== "" && !/^[-\s:]+$/.test(cell)) {
					list.push({ number: line.number, text: cell.trim() });
				}
			}
			continue;
		}
		if (paragraph) {
			paragraph.text += ` ${text.replace(/^[-*+]\s+|^\d+\.\s+/, "")}`;
		} else {
			paragraph = { number: line.number, text: text.replace(/^[-*+]\s+|^\d+\.\s+/, "") };
		}
	}
	flush();
	return list;
}

/** Split on sentence ends, but keep a path, a URL and a version number whole. */
function sentences(text) {
	return text
		.replace(/`[^`]*`/g, " CODE ")
		.replace(/\S*\/\S*/g, " PATH ")
		.replace(/\b\d+\.\d+[\d.]*/g, " NUM ")
		.split(/(?<=[.!?:])\s+/)
		.map((sentence) => sentence.trim())
		.filter((sentence) => sentence !== "");
}

const words = (sentence) => sentence.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;

let long = 0;
let blocked = 0;
let scanned = 0;

// `--meaning OLD NEW` compares two versions of a page. A rewrite can keep every
// word and lose a fact, so it prints the words that carry meaning. It also
// prints the content words that only the old text has. A difference is not a
// failure: the reviewer explains it in the review comment. See docs-style.md.
const MEANING = [
	"must",
	"never",
	"only",
	"not",
	"cannot",
	"each",
	"every",
	"all",
	"before",
	"after",
	"unless",
	"instead",
	"without",
	"may",
];

const STOP = new Set(
	"the and that this these those with from into their there they them then than such when where which what have has been being was were are is not also each every all any one two first after before over under between within across while because since until unless however therefore thus here below above section page docs row column column table view index value type default granted".split(
		" ",
	),
);

const countWord = (text, word) => (text.match(new RegExp(`\\b${word}\\b`, "gi")) ?? []).length;

function contentWords(file) {
	const text = readFileSync(file, "utf8")
		.replace(/`[^`]*`/g, " ")
		.toLowerCase();
	return new Set((text.match(/[a-z][a-z-]{3,}/g) ?? []).filter((word) => !STOP.has(word)));
}

if (process.argv.includes("--meaning")) {
	const [oldFile, newFile] = process.argv.slice(2).filter((arg) => !arg.startsWith("-"));
	const oldText = readFileSync(oldFile, "utf8");
	const newText = readFileSync(newFile, "utf8");
	const count = countWord;
	let different = 0;
	console.log("| Word | Old | New | |");
	console.log("| --- | --- | --- | --- |");
	for (const word of MEANING) {
		const before = count(oldText, word);
		const after = count(newText, word);
		if (before !== after) different += 1;
		console.log(`| \`${word}\` | ${before} | ${after} | ${before === after ? "same" : "explain"} |`);
	}
	const fresh = contentWords(newFile);
	const lost = [...contentWords(oldFile)].filter((word) => !fresh.has(word)).toSorted();
	console.log(`\nOnly in the old text: ${lost.length === 0 ? "none" : lost.join(", ")}`);
	console.log(
		`${different} word(s) need an explanation. A lost mechanism, a dropped "only" or a dropped cause is a lost fact.`,
	);
	process.exit(strict && different > 0 ? 1 : 0);
}

for (const file of roots.flatMap(comments ? sourceFiles : markdownFiles)) {
	scanned += 1;
	const findings = [];
	for (const unit of units(comments ? commentLines(file) : lines(file))) {
		for (const sentence of sentences(unit.text)) {
			const count = words(sentence);
			if (count > MAX_WORDS) {
				long += 1;
				findings.push(`  ${file}:${unit.number} ${count} words: ${sentence.slice(0, 90)}…`);
			}
		}
		// A word in backticks is a mention of the word, not a use of it.
		const prose = unit.text.replace(/`[^`]*`/g, " ");
		for (const [pattern, replace] of BLOCKED) {
			const hit = new RegExp(`\\b${pattern}\\b`, "i").exec(prose);
			if (hit) {
				blocked += 1;
				findings.push(`  ${file}:${unit.number} "${hit[0]}" — write "${replace}"`);
			}
		}
	}
	if (findings.length > 0) {
		console.log(`\n${file}`);
		for (const finding of findings) console.log(finding);
	}
}

if (scanned === 0) {
	console.log(`No file matched. Check the path, or the mode (${comments ? "--comments" : "Markdown"}).`);
}

console.log(`\n${long} sentence(s) over ${MAX_WORDS} words, ${blocked} blocked word(s).`);
console.log("Style stays with the reviewer. This script only finds the easy misses.");
process.exit(strict && (long > 0 || blocked > 0) ? 1 : 0);
