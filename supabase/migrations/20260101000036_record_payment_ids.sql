-- Return the payment rows a run wrote (issue #191).
--
-- `record_payment` used to return void, so the app could not name the rows an
-- oldest-first run booked: a pinned payment writes exactly one row, but FIFO
-- spreads the same money across several bills and writes one row per bill share.
-- The dialog guessed with `latestPaymentForBill(bill_id, amount)`, which cannot
-- tell two same-amount payments on one bill apart.
--
-- The ids come back in allocation order (oldest bill first), so a caller can print
-- one receipt per row or state the real split. A run that writes no row returns an
-- empty array.
--
-- A different return type cannot be `create or replace`d, so the function is
-- dropped and recreated. The argument list is unchanged: an older bundle calls the
-- same signature and simply ignores the new body.

drop function if exists public.record_payment(uuid, numeric, public.payment_method, date, text, uuid);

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
	v_payment_id uuid;
	v_ids uuid[] := '{}';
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

grant execute on function public.record_payment(uuid, numeric, public.payment_method, date, text, uuid)
	to authenticated;

-- The signature is unchanged but the return type is; reload so PostgREST does not
-- keep answering with the void schema until its next restart.
select pg_notify('pgrst', 'reload schema');
