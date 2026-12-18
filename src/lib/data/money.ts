import { supabase } from "$lib/supabase";
import type { MoneyEventRow } from "$lib/data/schema";

/** How many lines the Finance page shows for one range: the newest are enough to
 * explain a drop, and the card stays small. */
export const MONEY_LOG_LIMIT = 50;

/**
 * The money log of a range, newest first. Read only: the check-out RPC, the two
 * delete RPCs and the balance adjustment RPCs are the only writers (#393, #439).
 */
export const listMoneyEvents = (args: { from: string; to: string; limit?: number }) =>
	supabase
		.from("money_events")
		.select("id, kind, renter_name, room_name, period, amount, note, at")
		.gte("at", args.from)
		.lte("at", args.to)
		.order("at", { ascending: false })
		.order("recorded_at", { ascending: false })
		.limit(args.limit ?? MONEY_LOG_LIMIT)
		.overrideTypes<MoneyEventRow[], { merge: false }>();
