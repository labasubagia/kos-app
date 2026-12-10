-- A payment fills the oldest open bill before any later month (#413).
--
-- The FIFO path always did that. The period path did not: `record_payment(p_bill_id)`
-- took the whole payment for a later bill while an earlier bill was still open, so a
-- renter could hold a partial December bill while October stayed unpaid. The timeline
-- then shows money on a month that is not the next month to settle, and the arrears
-- figure hides the real order of the debt.
--
-- The period path now refuses that bill, and the sentence names the period to settle
-- first. A payment in advance stays allowed: while nothing is open before the chosen
-- period, the call passes. So a renter who is current can still pay the next month.
--
-- The rule reads the due date, then the period, so two bills of one contract that fall
-- due on the same day still have one order. A bill with no open balance is skipped: it
-- is not money that waits.

create or replace function public.record_payment(
	p_contract_id uuid,
	p_amount numeric,
	p_method public.payment_method default 'cash',
	p_date date default public.business_today(),
	p_notes text default null,
	p_bill_id uuid default null
)
returns uuid[]
language plpgsql security definer
set search_path to 'public'
as $$
declare
	v_tenant_id uuid;
	v_outstanding numeric;
	v_bill_status public.bill_status;
	v_bill_balance numeric;
	v_remaining numeric;
	v_bill record;
	v_applied numeric;
	v_payment_id uuid;
	v_ids uuid[] := '{}';
	v_oldest_id uuid;
	v_oldest_period text;
begin
	if auth.uid() is null then raise exception 'not authenticated'; end if;
	if p_amount <= 0 then raise exception 'payment amount must be > 0'; end if;

	select tenant_id into v_tenant_id from public.contracts where id = p_contract_id;
	if v_tenant_id is null then raise exception 'contract not found'; end if;
	if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;

	if p_bill_id is null then
		-- FIFO: the payment must fit into the contract's total outstanding balance.
		select coalesce(sum(b.amount - coalesce(
				(select sum(p.amount) from public.payments p
				  where p.bill_id = b.id and p.tenant_id = v_tenant_id), 0)), 0)
			into v_outstanding
			from public.bills b
		 where b.contract_id = p_contract_id
		   and b.tenant_id = v_tenant_id
		   and b.status <> 'paid';

		if p_amount > v_outstanding then
			raise exception 'overpayment: payment exceeds total outstanding balance by %',
				p_amount - v_outstanding;
		end if;
	else
		-- One chosen bill: it must belong to the contract and cover the amount.
		select b.status,
		       b.amount - coalesce((select sum(p.amount) from public.payments p
		                             where p.bill_id = b.id and p.tenant_id = v_tenant_id), 0)
			into v_bill_status, v_bill_balance
			from public.bills b
		 where b.id = p_bill_id
		   and b.contract_id = p_contract_id
		   and b.tenant_id = v_tenant_id;

		if not found then
			raise exception 'bill not found for this contract';
		end if;
		if v_bill_status = 'paid' or v_bill_balance <= 0 then
			raise exception 'bill is already paid';
		end if;
		if p_amount > v_bill_balance then
			raise exception 'overpayment: payment exceeds the bill balance by %',
				p_amount - v_bill_balance;
		end if;

		-- The oldest bill that still holds money decides the order (#413). A later
		-- period cannot take the money while that bill waits.
		select b.id, b.period into v_oldest_id, v_oldest_period
			from public.bills b
		 where b.contract_id = p_contract_id
		   and b.tenant_id = v_tenant_id
		   and b.status <> 'paid'
		   and b.amount > coalesce((select sum(p.amount) from public.payments p
		                             where p.bill_id = b.id and p.tenant_id = v_tenant_id), 0)
		 order by b.due_date, b.period
		 limit 1;

		if v_oldest_id is not null and v_oldest_id <> p_bill_id then
			raise exception 'the bill for % is still open; settle the oldest period first',
				v_oldest_period;
		end if;
	end if;

	v_remaining := p_amount;

	for v_bill in
		select b.id, b.amount,
		       coalesce((select sum(p.amount) from public.payments p
		                  where p.bill_id = b.id and p.tenant_id = v_tenant_id), 0) as paid
		  from public.bills b
		 where b.contract_id = p_contract_id
		   and b.tenant_id = v_tenant_id
		   and b.status <> 'paid'
		   and (p_bill_id is null or b.id = p_bill_id)
		 order by b.period, b.due_date
	loop
		exit when v_remaining <= 0;
		v_applied := least(v_remaining, v_bill.amount - v_bill.paid);
		if v_applied <= 0 then continue; end if;

		insert into public.payments (tenant_id, bill_id, date, amount, method, notes)
		values (v_tenant_id, v_bill.id, p_date, v_applied, p_method, p_notes)
		returning id into v_payment_id;
		v_ids := array_append(v_ids, v_payment_id);

		update public.bills
		   set status = (case
		     when (select coalesce(sum(p.amount), 0) from public.payments p
		            where p.bill_id = v_bill.id and p.tenant_id = v_tenant_id) >= amount then 'paid'
		     else 'partial'
		   end)::public.bill_status
		 where id = v_bill.id and tenant_id = v_tenant_id;

		v_remaining := v_remaining - v_applied;
	end loop;

	return v_ids;
end;
$$;
