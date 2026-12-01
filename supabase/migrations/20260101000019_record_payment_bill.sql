-- Choose the billing period when recording a payment (issue #127).
--
-- `record_payment` always applied money FIFO to the oldest unpaid bill, and the
-- Record payment dialog had no period field, so a renter who wanted to pay
-- *this* month while an older month was still open could not say so: the money
-- silently disappeared into the old bill.
--
-- The optional `p_bill_id` restricts a payment to one bill:
--   null      → FIFO across the contract's open bills (unchanged behaviour);
--   non-null  → allocate to that bill only, after validating that it belongs to
--               the contract, is not already paid, and covers the amount.
-- The validation runs before anything is inserted, so a rejected payment leaves
-- no side effect (same atomicity rule as the cumulative overpayment guard).

-- A sixth parameter is a new signature, so the five-argument overload has to go:
-- otherwise a named-argument call (`p_contract_id => …`) is ambiguous.
drop function if exists public.record_payment(uuid, numeric, public.payment_method, date, text);

create or replace function public.record_payment(
	p_contract_id uuid,
	p_amount numeric,
	p_method public.payment_method default 'cash',
	p_date date default public.business_today(),
	p_notes text default null,
	p_bill_id uuid default null
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
	v_tenant_id uuid;
	v_outstanding numeric;
	v_bill_status public.bill_status;
	v_bill_balance numeric;
	v_remaining numeric;
	v_bill record;
	v_applied numeric;
begin
	if auth.uid() is null then raise exception 'not authenticated'; end if;
	if p_amount <= 0 then raise exception 'payment amount must be > 0'; end if;

	select tenant_id into v_tenant_id from public.contracts where id = p_contract_id;
	if v_tenant_id is null then raise exception 'contract not found'; end if;
	if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;

	if p_bill_id is null then
		-- FIFO: the payment must fit into the contract's total outstanding balance.
		select coalesce(sum(b.amount - coalesce(
				(select sum(p.amount) from public.payments p where p.bill_id = b.id), 0)), 0)
			into v_outstanding
			from public.bills b
		 where b.contract_id = p_contract_id and b.status <> 'paid';

		if p_amount > v_outstanding then
			raise exception 'overpayment: payment exceeds total outstanding balance by %',
				p_amount - v_outstanding;
		end if;
	else
		-- One chosen bill: it must belong to the contract and cover the amount.
		select b.status,
		       b.amount - coalesce((select sum(p.amount) from public.payments p where p.bill_id = b.id), 0)
			into v_bill_status, v_bill_balance
			from public.bills b
		 where b.id = p_bill_id and b.contract_id = p_contract_id;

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
	end if;

	v_remaining := p_amount;

	for v_bill in
		select b.id, b.amount,
		       coalesce((select sum(p.amount) from public.payments p where p.bill_id = b.id), 0) as paid
		  from public.bills b
		 where b.contract_id = p_contract_id
		   and b.status <> 'paid'
		   and (p_bill_id is null or b.id = p_bill_id)
		 order by b.period, b.due_date
	loop
		exit when v_remaining <= 0;
		v_applied := least(v_remaining, v_bill.amount - v_bill.paid);
		if v_applied <= 0 then continue; end if;

		insert into public.payments (tenant_id, bill_id, date, amount, method, notes)
		values (v_tenant_id, v_bill.id, p_date, v_applied, p_method, p_notes);

		update public.bills
		   set status = (case
		     when (select coalesce(sum(p.amount), 0) from public.payments p where p.bill_id = v_bill.id) >= amount then 'paid'
		     else 'partial'
		   end)::public.bill_status
		 where id = v_bill.id;

		v_remaining := v_remaining - v_applied;
	end loop;
end;
$$;

grant execute on function public.record_payment(uuid, numeric, public.payment_method, date, text, uuid)
	to authenticated;
