import { describe, expect, it } from "vitest";
import { existingRoomRunNames, parseRoomRunPattern, roomRunNames } from "../../src/lib/logic/room-run";

describe("room run names", () => {
	it("counts up the numeric tail and keeps its width", () => {
		expect(roomRunNames("A-101", 3)).toEqual(["A-101", "A-102", "A-103"]);
		expect(roomRunNames("A-009", 2)).toEqual(["A-009", "A-010"]);
		expect(roomRunNames("A-099", 2)).toEqual(["A-099", "A-100"]);
	});

	it("keeps a prefix with spaces and punctuation", () => {
		expect(roomRunNames("Kos Melati / 7", 2)).toEqual(["Kos Melati / 7", "Kos Melati / 8"]);
	});

	it("rejects a pattern without a numeric tail", () => {
		expect(parseRoomRunPattern("A")).toBeNull();
		expect(roomRunNames("A", 3)).toEqual([]);
	});

	it("rejects counts below two or above the cap", () => {
		expect(roomRunNames("A-101", 1)).toEqual([]);
		expect(roomRunNames("A-101", 101)).toEqual([]);
		expect(roomRunNames("A-101", 2.5)).toEqual([]);
	});

	it("reports existing names in run order", () => {
		const names = roomRunNames("A-101", 4);
		expect(existingRoomRunNames(names, ["A-103", "A-101"])).toEqual(["A-101", "A-103"]);
	});
});
