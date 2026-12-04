// A room run is a name pattern with a numeric tail: A-101, A-102, ...
// The tail is the only generated part, because that is the shape owners use for
// numbered rooms; a pattern without one is rejected instead of guessed (#200).

export type RoomRunPattern = { prefix: string; start: number; width: number };

export const ROOM_RUN_MIN = 2;
export const ROOM_RUN_MAX = 100;

export function parseRoomRunPattern(value: string): RoomRunPattern | null {
	const match = /^(.*?)(\d+)$/.exec(value.trim());
	if (!match) return null;
	const start = Number(match[2]);
	if (!Number.isSafeInteger(start)) return null;
	return { prefix: match[1], start, width: match[2].length };
}

export function roomRunNames(pattern: string, count: number): string[] {
	const parsed = parseRoomRunPattern(pattern);
	if (!parsed || !Number.isInteger(count) || count < ROOM_RUN_MIN || count > ROOM_RUN_MAX) return [];
	return Array.from(
		{ length: count },
		(_, index) => `${parsed.prefix}${String(parsed.start + index).padStart(parsed.width, "0")}`,
	);
}

/** Names from the run that already exist, in run order. */
export function existingRoomRunNames(names: string[], existing: Iterable<string>): string[] {
	const taken = new Set(existing);
	return names.filter((name) => taken.has(name));
}
