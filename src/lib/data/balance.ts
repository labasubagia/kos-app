// Manual balance adjustments: the opening balance of a workspace and later
// corrections. Every write goes through an RPC, because each change also writes
// a line to the append-only money log (#439).
import { supabase } from "$lib/supabase";

export interface BalanceAdjustmentPayload {
	/** YYYY-MM-DD */
	date: string;
	/** Signed cash effect; never zero. */
	amount: number;
	reason: string;
}

export const createBalanceAdjustment = (payload: BalanceAdjustmentPayload) =>
	supabase.rpc("create_balance_adjustment", {
		p_date: payload.date,
		p_amount: payload.amount,
		p_reason: payload.reason,
	});

export const updateBalanceAdjustment = (id: string, payload: BalanceAdjustmentPayload) =>
	supabase.rpc("update_balance_adjustment", {
		p_id: id,
		p_date: payload.date,
		p_amount: payload.amount,
		p_reason: payload.reason,
	});

export const deleteBalanceAdjustment = (id: string) => supabase.rpc("delete_balance_adjustment", { p_id: id });
