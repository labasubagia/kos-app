// Unit coverage for the Record-payment renter options (issue #229).
//
// The picker used to key options by `renter_name`, so two renters who share a
// name collapsed into one option with their arrears added together and the
// contract picker was the only thing that could tell them apart. These tests pin
// the replacement: the value is the renter id, and a shared name leads its hint
// with the phone.
import { describe, expect, it } from "vitest";
import { buildRenterChoices, type RenterChoiceSource } from "$lib/logic/payments";

const idr = (amount: number) => `Rp ${amount.toLocaleString("id-ID")}`;

const contract = (
	renter_id: string,
	renter_name: string,
	renter_phone: string | null,
	payable: number,
): RenterChoiceSource => ({
	renter_id,
	renter_name,
	renter_phone,
	outstanding: { payable },
});

describe("buildRenterChoices", () => {
	it("keeps one option per renter and uses the id, not the name, as the value", () => {
		const choices = buildRenterChoices(
			[contract("r1", "Andi", "081200000001", 400_000), contract("r2", "Budi", null, 500_000)],
			idr,
		);

		expect(choices).toEqual([
			{ value: "r1", label: "Andi", hint: "Rp 400.000" },
			{ value: "r2", label: "Budi", hint: "Rp 500.000" },
		]);
	});

	it("keeps two renters with the same name apart and names the phone in the hint", () => {
		const choices = buildRenterChoices(
			[contract("r1", "Ibu Rina", "081200000001", 400_000), contract("r2", "Ibu Rina", "081200000002", 500_000)],
			idr,
		);

		// Same label is honest - they are both Ibu Rina - but the values are the
		// identity, and the hint is what the owner reads to pick.
		expect(choices.map((c) => c.label)).toEqual(["Ibu Rina", "Ibu Rina"]);
		expect(choices.map((c) => c.value)).toEqual(["r1", "r2"]);
		expect(choices[0].hint).toBe("081200000001 · Rp 400.000");
		expect(choices[1].hint).toBe("081200000002 · Rp 500.000");
	});

	it("never prints a missing phone on a shared name", () => {
		const choices = buildRenterChoices(
			[contract("r1", "Ibu Rina", null, 400_000), contract("r2", "Ibu Rina", "081200000002", 500_000)],
			idr,
		);

		expect(choices[0].hint).toBe("Rp 400.000");
		expect(choices[1].hint).toBe("081200000002 · Rp 500.000");
		expect(choices.some((c) => c.hint.includes("null"))).toBe(false);
	});

	it("adds up a renter's contracts and says how many there are", () => {
		const choices = buildRenterChoices(
			[contract("r1", "Andi", "081200000001", 400_000), contract("r1", "Andi", "081200000001", 600_000)],
			idr,
		);

		expect(choices).toEqual([{ value: "r1", label: "Andi", hint: "Rp 1.000.000 · 2 contracts" }]);
	});

	it("orders the options by name, then id, so two same-name renters keep a stable order", () => {
		const choices = buildRenterChoices(
			[contract("r3", "Budi", null, 1), contract("r2", "Andi", null, 1), contract("r1", "Andi", null, 1)],
			idr,
		);

		expect(choices.map((c) => c.value)).toEqual(["r1", "r2", "r3"]);
	});

	it("is empty when nothing is payable", () => {
		expect(buildRenterChoices([], idr)).toEqual([]);
	});
});
