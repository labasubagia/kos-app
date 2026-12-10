-- Demo dataset for a manual check of the app, on the local dev stack only.
--
--   npm run demo:seed      # reset, then write
--   npm run demo:check     # check the rules against the result
--
-- Sign in as demo22@gmail.com / demo22 (owner) or demo23@gmail.com / demo23
-- (admin). The pages that carry the cases are in docs/development/demo-data.md.
--
-- HOW THE RULES STAY TRUE
-- The accounts and the workspace are written as `postgres`. From that point the
-- session carries the owner's JWT claims, so every write goes through an RPC and
-- the guard inside it. Three states cannot come from an RPC, and each one is
-- marked "direct write" below: a check-out in the past, a reservation and a
-- maintenance room.
--
-- NEVER point this file at a hosted project. It overwrites the Demo workspace and
-- its two accounts, so `scripts/demo-data.sh` removes them first.
--
-- Dates hang off public.business_today(), so the stages (upcoming, incoming,
-- arrears) keep their place in a later month. `D` below is the business day of
-- the month.

begin;

-- ---------------------------------------------------------- 1. no leftovers ---
-- `demo-reset.sql` owns the removal. This file stops instead of deleting, so a
-- second run cannot collide with the first one by accident.
do $$
begin
	if exists (select 1 from public.tenants where lower(name) = 'demo') then
		raise exception 'the Demo workspace already exists — run npm run demo:reset first';
	end if;
end $$;

-- ------------------------------------------------------------- 2. accounts ---
-- GoTrue needs two details that a plain insert gets wrong: the token columns must
-- be '' and not NULL, and the auth.identities row must point at the user.
insert into auth.users (
	instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
	created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
	confirmation_token, recovery_token, email_change_token_new, email_change,
	is_sso_user, is_anonymous
) values
	('00000000-0000-0000-0000-000000000000', 'd1000000-0000-4000-8000-000000000001',
	 'authenticated', 'authenticated', 'demo22@gmail.com', crypt('demo22', gen_salt('bf')),
	 now() - interval '7 months', now() - interval '7 months', now(),
	 '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Demo Owner"}'::jsonb,
	 '', '', '', '', false, false),
	('00000000-0000-0000-0000-000000000000', 'd1000000-0000-4000-8000-000000000002',
	 'authenticated', 'authenticated', 'demo23@gmail.com', crypt('demo23', gen_salt('bf')),
	 now() - interval '7 months', now() - interval '7 months', now(),
	 '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Demo Admin"}'::jsonb,
	 '', '', '', '', false, false);

insert into auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
values
	(gen_random_uuid(), 'd1000000-0000-4000-8000-000000000001',
	 '{"sub":"d1000000-0000-4000-8000-000000000001","email":"demo22@gmail.com"}'::jsonb,
	 'email', 'd1000000-0000-4000-8000-000000000001', now(), now(), now()),
	(gen_random_uuid(), 'd1000000-0000-4000-8000-000000000002',
	 '{"sub":"d1000000-0000-4000-8000-000000000002","email":"demo23@gmail.com"}'::jsonb,
	 'email', 'd1000000-0000-4000-8000-000000000002', now(), now(), now());

-- ------------------------------------------------------------ 3. workspace ---
-- The workspace defaults are the ones the check-in dialog shows and the ones every
-- contract inherits unless it overrides them. A late fee needs a grace period that
-- the arrears can pass.
insert into public.tenants (id, name, created_at, invoice_incoming_days, grace_days, late_fee_per_period)
values ('d0000000-0000-4000-8000-000000000001', 'Demo', now() - interval '7 months', 7, 3, 50000);

insert into public.memberships (user_id, tenant_id, role) values
	('d1000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 'owner'),
	('d1000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000001', 'admin');

-- From here the session acts as the owner: auth.uid() answers, is_member() holds,
-- and every RPC below validates the caller.
select set_config('request.jwt.claims', '{"sub":"d1000000-0000-4000-8000-000000000001","role":"authenticated"}', false);

-- -------------------------------------------------------------- 4. helpers ---
-- The month offset anchor: 0 is the current business month, -6 is six months back.
create or replace function pg_temp.ms(p_offset int) returns date
language sql stable as $$
	select (date_trunc('month', public.business_today()) + make_interval(months => p_offset))::date;
$$;

-- A day in a month, clamped to that month's last day by the same function the
-- bills use, so a start date on the 31st behaves like a due date on the 31st.
create or replace function pg_temp.day_of(p_offset int, p_day int) returns date
language sql stable as $$
	select public.due_date_for(to_char(pg_temp.ms(p_offset), 'YYYY-MM'), make_date(2024, 1, p_day));
$$;

create or replace function pg_temp.period(p_offset int) returns text
language sql stable as $$ select to_char(pg_temp.ms(p_offset), 'YYYY-MM'); $$;

create or replace function pg_temp.today_day() returns int
language sql stable as $$ select extract(day from public.business_today())::int; $$;

-- The day of the month of yesterday, so a stay can end the day before the check-out.
create or replace function pg_temp.yesterday_day() returns int
language sql stable as $$ select extract(day from public.business_today() - 1)::int; $$;

-- A date in a past month that keeps a day of the month. Month arithmetic clamps, so a
-- day 31 skips the months that are shorter. The search takes the nearest month that
-- has the day, so the date is the same shape on every day of the year.
create or replace function pg_temp.day_back(p_day int) returns date
language sql stable as $$
	select m + (p_day - 1)
	  from (
		select (date_trunc('month', public.business_today()) - make_interval(months => k))::date as m
		  from generate_series(1, 7) k
	  ) s
	 where p_day <= extract(day from (m + interval '1 month - 1 day'))
	 order by m desc
	 limit 1;
$$;

-- A check-in date that sits a few days before or after today, counted back a
-- number of months. The month offset is negative for a stay that began in the
-- past. A day offset can cross a month boundary, so a start near the start of a
-- month does not pile up on the first day. Both numbers are written down in
-- section 7, so a second run gives the same dates.
create or replace function pg_temp.day_off(p_month_offset int, p_day_offset int) returns date
language sql stable as $$
	select (public.business_today() + make_interval(months => p_month_offset))::date + p_day_offset;
$$;

create or replace function pg_temp.room(p_bld text, p_room text) returns uuid
language sql stable as $$
	select r.id from public.rooms r join public.buildings b on b.id = r.building_id
	 where b.name = p_bld and r.name = p_room;
$$;

-- A check-in with the room's own rent, so the rent in the dialog and the rent on
-- the bill cannot drift apart.
create or replace function pg_temp.check_in(
	p_name text, p_phone text, p_bld text, p_room text, p_start date,
	p_end date default null, p_grace int default null, p_fee numeric default null,
	p_deposit numeric default null
) returns uuid language plpgsql as $$
declare
	v_renter uuid;
	v_room uuid;
	v_rent numeric;
begin
	select id into v_renter from public.renters where name = p_name and phone = p_phone;
	if v_renter is null then raise exception 'unknown renter % / %', p_name, p_phone; end if;
	v_room := pg_temp.room(p_bld, p_room);
	if v_room is null then raise exception 'unknown room %', p_room; end if;
	select monthly_rent into v_rent from public.rooms where id = v_room;
	return public.check_in_contract(v_renter, v_room, p_start, p_end, v_rent,
		coalesce(p_deposit, v_rent), null, p_grace, p_fee);
end $$;

-- A reservation: the stay is booked, the room is held. `check_in_contract` sets a
-- room to occupied even when the stay starts later, so the status is corrected by
-- a direct write.
create or replace function pg_temp.book(
	p_name text, p_phone text, p_bld text, p_room text, p_start date
) returns uuid language plpgsql as $$
declare
	v_id uuid;
begin
	v_id := pg_temp.check_in(p_name, p_phone, p_bld, p_room, p_start);
	-- No room write: the view derives `upcoming` from the contract that starts later (#396).
	return v_id;
end $$;

-- ------------------------------------------------------------ 5. hierarchy ---
insert into public.locations (id, tenant_id, name) values
	('d2000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 'Demo Pusat'),
	('d2000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000001', 'Demo Selatan'),
	('d2000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000001', 'Demo Utara');

insert into public.buildings (id, tenant_id, location_id, name) values
	('d3000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001', 'Gedung A'),
	('d3000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001', 'Gedung B'),
	('d3000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000002', 'Gedung C'),
	('d3000000-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000003', 'Gedung D'),
	('d3000000-0000-4000-8000-000000000005', 'd0000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000003', 'Gedung E'),
	('d3000000-0000-4000-8000-000000000006', 'd0000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000003', 'Gedung F');

-- A numbered run in each building. The rent climbs with the room number, so the
-- occupancy and total tiles do not all read the same amount.
insert into public.rooms (tenant_id, building_id, name, type, capacity, monthly_rent, status)
select 'd0000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000001',
       'A-' || (100 + i), 'regular', 1, 750000 + (i - 1) * 50000, 'available'
  from generate_series(1, 5) i;

insert into public.rooms (tenant_id, building_id, name, type, capacity, monthly_rent, status)
select 'd0000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000002',
       'B-' || (100 + i), 'regular', 1, 700000 + (i - 1) * 25000, 'available'
  from generate_series(1, 5) i;

insert into public.rooms (tenant_id, building_id, name, type, capacity, monthly_rent, status)
select 'd0000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000003',
       'C-' || (100 + i), 'regular', 1, 800000, 'available'
  from generate_series(1, 8) i;

-- This run holds one room more than the stays fill: case S37 needs a room of its own in
-- section 9b, and case B6 needs one room left free.
insert into public.rooms (tenant_id, building_id, name, type, capacity, monthly_rent, status)
select 'd0000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000004',
       'D-' || (100 + i), 'regular', 1, 650000 + (i - 1) * 25000, 'available'
  from generate_series(1, 6) i;

-- Case S32 needs a room of its own: a stay that passed its plan draws its bar to today,
-- and that bar must not cover the days of a later stay of the same room (#412).
insert into public.rooms (tenant_id, building_id, name, type, capacity, monthly_rent, status)
select 'd0000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000005',
       'E-' || (100 + i), 'regular', 1, 700000 + (i - 1) * 25000, 'available'
  from generate_series(1, 5) i;

insert into public.rooms (tenant_id, building_id, name, type, capacity, monthly_rent, status)
select 'd0000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000006',
       'F-' || (100 + i), 'regular', 1, 750000, 'available'
  from generate_series(1, 9) i;

-- Case S31 needs a room that no earlier stay holds: a room holds one stay at a time
-- (#412), so the case owns F-110.
insert into public.rooms (tenant_id, building_id, name, type, capacity, monthly_rent, status)
values ('d0000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000006',
        'F-110', 'regular', 1, 750000, 'available');

-- A VIP room: a different type, room for two, and the highest rent on the list.
update public.rooms set type = 'vip', capacity = 2, monthly_rent = 1500000 where name = 'C-105';

-- -------------------------------------------------------------- 6. renters ---
-- Two renters share a name on purpose: the payment picker is keyed by renter_id,
-- and the phone is the hint that tells them apart. Email and NIK are optional, so
-- most rows carry them and a few rows leave them empty; both columns have a filter
-- and a sort on the renters list.
insert into public.renters (tenant_id, name, phone, email, nik, notes) values
	('d0000000-0000-4000-8000-000000000001', 'Rina Wijaya',      '0812-1000-0001', 'rina.wijaya@example.com',      '3273010101010001', null),
	('d0000000-0000-4000-8000-000000000001', 'Agus Prasetyo',    '0812-1000-0002', 'agus.prasetyo@example.com',    '3273010101010002', null),
	('d0000000-0000-4000-8000-000000000001', 'Siti Nurhaliza',   '0812-1000-0003', 'siti.nurhaliza@example.com',   '3273010101010003', null),
	('d0000000-0000-4000-8000-000000000001', 'Dewi Lestari',     '0812-1000-0004', 'dewi.lestari@example.com',     '3273010101010004', null),
	('d0000000-0000-4000-8000-000000000001', 'Eko Saputra',      '0812-1000-0005', 'eko.saputra@example.com',      '3273010101010005', 'Pays a quarter in advance'),
	('d0000000-0000-4000-8000-000000000001', 'Budi Hartono',     '0812-1000-0006', 'budi.hartono@example.com',     '3273010101010006', null),
	('d0000000-0000-4000-8000-000000000001', 'Fitri Handayani',  '0812-1000-0007', 'fitri.handayani@example.com',  '3273010101010007', null),
	('d0000000-0000-4000-8000-000000000001', 'Rudi Hartono',     '0812-1000-0008', 'rudi.hartono@example.com',     '3273010101010008', null),
	('d0000000-0000-4000-8000-000000000001', 'Siti Nurhaliza',   '0812-1000-0009', 'siti.nurhaliza2@example.com',  '3273010101010009', 'Same name, other phone'),
	('d0000000-0000-4000-8000-000000000001', 'Andi Wijaya',      '0812-1000-0010', 'andi.wijaya@example.com',      '3273010101010010', null),
	('d0000000-0000-4000-8000-000000000001', 'Maya Sari',        '0812-1000-0011', 'maya.sari@example.com',        '3273010101010011', null),
	('d0000000-0000-4000-8000-000000000001', 'Bayu Nugroho',     '0812-1000-0012', 'bayu.nugroho@example.com',     '3273010101010012', null),
	('d0000000-0000-4000-8000-000000000001', 'Lina Marlina',     '0812-1000-0013', 'lina.marlina@example.com',     '3273010101010013', null),
	('d0000000-0000-4000-8000-000000000001', 'Hendra Gunawan',   '0812-1000-0014', 'hendra.gunawan@example.com',   '3273010101010014', 'Pays a small part each month'),
	('d0000000-0000-4000-8000-000000000001', 'Ratna Kurniawati', '0812-1000-0015', 'ratna.kurniawati@example.com', '3273010101010015', null),
	('d0000000-0000-4000-8000-000000000001', 'Joko Susilo',      '0812-1000-0016', null, null, 'No deposit, no email, no NIK'),
	('d0000000-0000-4000-8000-000000000001', 'Putri Ayu',        '0812-1000-0017', 'putri.ayu@example.com',        '3273010101010017', 'Moved from Gedung E to Gedung C'),
	('d0000000-0000-4000-8000-000000000001', 'Slamet Riyadi',    '0812-1000-0018', 'slamet.riyadi@example.com',    '3273010101010018', null),
	('d0000000-0000-4000-8000-000000000001', 'Nur Aisyah',       '0812-1000-0019', 'nur.aisyah@example.com',       '3273010101010019', 'Stayed one month'),
	('d0000000-0000-4000-8000-000000000001', 'Fajar Ramadhan',   '0812-1000-0020', 'fajar.ramadhan@example.com',   '3273010101010020', null),
	('d0000000-0000-4000-8000-000000000001', 'Indah Permata',    '0812-1000-0021', 'indah.permata@example.com',    '3273010101010021', 'Left with the deposit paid back'),
	('d0000000-0000-4000-8000-000000000001', 'Teguh Santoso',    '0812-1000-0022', 'teguh.santoso@example.com',    '3273010101010022', 'Left with a debt'),
	('d0000000-0000-4000-8000-000000000001', 'Dimas Prakoso',    '0812-1000-0023', 'dimas.prakoso@example.com',    '3273010101010023', null),
	('d0000000-0000-4000-8000-000000000001', 'Yuni Astuti',      '0812-1000-0024', 'yuni.astuti@example.com',      '3273010101010024', 'Left at the end of last month'),
	('d0000000-0000-4000-8000-000000000001', 'Wahyu Pratama',    '0812-1000-0025', null, null, 'Booking, not yet checked in'),
	('d0000000-0000-4000-8000-000000000001', 'Nabila Rahma',     '0812-1000-0026', 'nabila.rahma@example.com',     '3273010101010026', 'Booking, not yet checked in'),
	('d0000000-0000-4000-8000-000000000001', 'Bagus Setiawan',   '0812-1000-0027', null, '3273010101010027', 'No contract yet'),
	('d0000000-0000-4000-8000-000000000001', 'Yusuf Maulana',    '0812-1000-0028', 'yusuf.maulana@example.com',    '3273010101010028', 'Rent is due on the 31st'),
	('d0000000-0000-4000-8000-000000000001', 'Sari Wulandari',   '0812-1000-0029', 'sari.wulandari@example.com',   '3273010101010029', 'Left on the day the rent was due'),
	('d0000000-0000-4000-8000-000000000001', 'Wulan Sari',       '0812-1000-0030', 'wulan.sari@example.com',       '3273010101010030', 'Left yesterday, checked out today'),
	('d0000000-0000-4000-8000-000000000001', 'Bambang Sutejo',   '0812-1000-0031', 'bambang.sutejo@example.com',   '3273010101010031', 'Contract ended, still in the room'),
	('d0000000-0000-4000-8000-000000000001', 'Rizky Pratama',    '0812-1000-0032', 'rizky.pratama@example.com',    '3273010101010032', 'Left before the end date'),
	('d0000000-0000-4000-8000-000000000001', 'Yuliana Sari',     '0812-1000-0033', 'yuliana.sari@example.com',     '3273010101010033', 'Left five days before the owner closed the stay'),
	('d0000000-0000-4000-8000-000000000001', 'Hasan Basri',      '0812-1000-0034', 'hasan.basri@example.com',      '3273010101010034', 'Contract ended a month ago, closed today'),
	('d0000000-0000-4000-8000-000000000001', 'Firman Nugroho',   '0812-1000-0035', 'firman.nugroho@example.com',   '3273010101010035', 'Contract ended, owes rent, still in the room'),
	('d0000000-0000-4000-8000-000000000001', 'Bagas Prasetya',   '0812-1000-0036', 'bagas.prasetya@example.com',   '3273010101010036', 'Contract ended months ago, still in the room'),
	('d0000000-0000-4000-8000-000000000001', 'Siti Aminah',      '0812-1000-0037', 'siti.aminah@example.com',      '3273010101010037', 'Booking ahead, first bill paid'),
	('d0000000-0000-4000-8000-000000000001', 'Ayu Lestari',      '0812-1000-0038', 'ayu.lestari@example.com',      '3273010101010038', 'A year from a mid-month check-in'),
	('d0000000-0000-4000-8000-000000000001', 'Dian Puspita',     '0812-1000-0039', 'dian.puspita@example.com',     '3273010101010039', 'The owner moved the check-in day afterwards'),
	('d0000000-0000-4000-8000-000000000001', 'Taufik Hidayat',   '0812-1000-0040', 'taufik.hidayat@example.com',   '3273010101010040', 'The owner cleared the end date afterwards');

-- ------------------------------------------------------------ 7. check-ins ---
-- A check-in starts a few days before or after today's day of the month, and its
-- rent is due on that day every month after. The offsets are written down, not
-- drawn at random, so a second run gives the same dates. The spread is deliberate:
--   a start before today keeps this month's bill in arrears
--   a start on today's day makes this month's bill due today
--   a start after today puts this month's bill in incoming or upcoming
--
-- One renter (Putri Ayu) has two contracts: the stay in Gedung E ended, and the
-- stay in Gedung C is running. The timeline draws both bars.
select pg_temp.check_in('Rina Wijaya',      '0812-1000-0001', 'Gedung A', 'A-101', pg_temp.day_off(-6, -9));
select pg_temp.check_in('Agus Prasetyo',    '0812-1000-0002', 'Gedung A', 'A-102', pg_temp.day_off(-5, -7));
select pg_temp.check_in('Siti Nurhaliza',   '0812-1000-0003', 'Gedung A', 'A-103', pg_temp.day_off(-4, -5));
select pg_temp.check_in('Dewi Lestari',     '0812-1000-0004', 'Gedung A', 'A-104', pg_temp.day_off(-3, -3));
select pg_temp.check_in('Eko Saputra',      '0812-1000-0005', 'Gedung A', 'A-105', pg_temp.day_off(-6, 0));
select pg_temp.check_in('Budi Hartono',     '0812-1000-0006', 'Gedung B', 'B-101', pg_temp.day_off(-6, -2));
select pg_temp.check_in('Fitri Handayani',  '0812-1000-0007', 'Gedung B', 'B-102', pg_temp.day_off(-2, 2));
select pg_temp.check_in('Rudi Hartono',     '0812-1000-0008', 'Gedung B', 'B-103', pg_temp.day_off(-3, 0));
select pg_temp.check_in('Siti Nurhaliza',   '0812-1000-0009', 'Gedung B', 'B-104', pg_temp.day_off(-2, -1));
select pg_temp.check_in('Andi Wijaya',      '0812-1000-0010', 'Gedung B', 'B-105', pg_temp.day_off(-5, -4));
select pg_temp.check_in('Maya Sari',        '0812-1000-0011', 'Gedung C', 'C-101', pg_temp.day_off(-1, 3));
select pg_temp.check_in('Bayu Nugroho',     '0812-1000-0012', 'Gedung C', 'C-102', pg_temp.day_off(-3, 5));
select pg_temp.check_in('Lina Marlina',     '0812-1000-0013', 'Gedung C', 'C-103', pg_temp.day_off(-6, 1));
select pg_temp.check_in('Hendra Gunawan',   '0812-1000-0014', 'Gedung C', 'C-104', pg_temp.day_off(-4, 7), null, 7);
select pg_temp.check_in('Ratna Kurniawati', '0812-1000-0015', 'Gedung C', 'C-105', pg_temp.day_off(-6, -6), null, null, null, 3000000);
select pg_temp.check_in('Joko Susilo',      '0812-1000-0016', 'Gedung C', 'C-106', pg_temp.day_off(-3, 4), null, null, null, 0);
select pg_temp.check_in('Putri Ayu',        '0812-1000-0017', 'Gedung C', 'C-107', pg_temp.day_off(-1, 2));
select pg_temp.check_in('Slamet Riyadi',    '0812-1000-0018', 'Gedung C', 'C-108', pg_temp.day_off(-6, -8), public.business_today() + 15);
-- A stay that lasted one month: the start and the end fall in the same month.
select pg_temp.check_in('Fajar Ramadhan',   '0812-1000-0020', 'Gedung D', 'D-102', pg_temp.day_off(-1, 6));
-- The one-month stay sits before the next stay of the room, because a room holds one
-- stay at a time (#412).
select pg_temp.check_in('Nur Aisyah',       '0812-1000-0019', 'Gedung D', 'D-101', pg_temp.day_of(-5, 5), pg_temp.day_of(-5, 25));
-- The start stays inside the first period the billing loop covers (six months back):
-- a bill for an earlier month would be the oldest open one, and a payment for this
-- month cannot pass it (#413).
select pg_temp.check_in('Indah Permata',    '0812-1000-0021', 'Gedung E', 'E-102', pg_temp.day_off(-6, -9), pg_temp.day_of(-1, 28));
select pg_temp.check_in('Teguh Santoso',    '0812-1000-0022', 'Gedung E', 'E-103', pg_temp.day_off(-5, -3), pg_temp.day_of(-2, 28));
select pg_temp.check_in('Putri Ayu',        '0812-1000-0017', 'Gedung E', 'E-104', pg_temp.day_off(-6, -1), pg_temp.day_of(-2, 20));
select pg_temp.check_in('Dimas Prakoso',    '0812-1000-0023', 'Gedung F', 'F-101', pg_temp.day_off(-6, 8), public.business_today() + 40);
select pg_temp.check_in('Yuni Astuti',      '0812-1000-0024', 'Gedung F', 'F-102', pg_temp.day_off(-4, 9), pg_temp.day_of(-1, 28));
-- A check-in on the 31st: the due date clamps to the last day of a short month and
-- returns to the 31st in a long one. The anchor day never changes.
select pg_temp.check_in('Yusuf Maulana',    '0812-1000-0028', 'Gedung F', 'F-103', pg_temp.day_of(-4, 31));
-- A stay that leaves on or after the day its rent falls due. Section 10 closes it
-- through the RPC, so the periods after the leaving month are never charged. Case S24.
select pg_temp.check_in('Sari Wulandari',   '0812-1000-0029', 'Gedung F', 'F-104', pg_temp.day_off(-2, 0));
-- A bounded stay that ends the day before the check-out. The start keeps the day of
-- the end date, so the bill for the leaving month starts exactly on it. Case S25.
select pg_temp.check_in('Wulan Sari',       '0812-1000-0030', 'Gedung F', 'F-105',
	pg_temp.day_back(pg_temp.yesterday_day()), public.business_today() - 1);
-- A bounded stay whose end date passed and nobody closed it. The dashboard flags it
-- as ended, the room stays occupied, and the bills stop at the month before the leaving
-- day: the period that falls due on that day covers no time of the stay. Case S26.
select pg_temp.check_in('Bambang Sutejo',   '0812-1000-0031', 'Gedung F', 'F-106',
	pg_temp.day_of(-5, 9), pg_temp.day_of(-1, 9));
-- A stay that is closed before its planned end date, so the row keeps a future end
-- date. Section 10 closes it, and the reporting helpers then count it for the later
-- months on the dates alone. Case S27.
select pg_temp.check_in('Rizky Pratama',    '0812-1000-0032', 'Gedung F', 'F-107',
	pg_temp.day_off(-2, 3), pg_temp.day_of(1, 28));
-- A stay whose check-in day the owner wrote before the handover was complete. Section 9
-- moves the day forward afterwards, so its bills follow the new day. Case S37.
select pg_temp.check_in('Dian Puspita',     '0812-1000-0039', 'Gedung D', 'D-105', pg_temp.day_of(-2, 2));
-- A stay that was planned to end far ahead, and section 9d clears that plan. The end
-- date is far from the two alerts of the contracts card, so clearing it moves no case.
select pg_temp.check_in('Taufik Hidayat',   '0812-1000-0040', 'Gedung D', 'D-106',
	pg_temp.day_off(-2, 20), public.business_today() + 200);

-- ------------------------------------------------------- 8. payment policy ---
-- One row for each room in use. `mode` decides what each period gets:
--   full  the whole bill
--   part  40% of this month's bill, the whole of every earlier one
--   heavy 10% of this month's bill, the whole of every earlier one
--   cur_late  nothing this month      fee  nothing for the last two periods
--   stop  nothing from `arg_period` on
--   leave  nothing in the leaving month, so the check-out in section 10 decides it
-- A payment fills the oldest open bill first (#413), so a month can stay partial only
-- while no earlier month is open. `part` and `heavy` therefore leave the money of every
-- earlier month in full, and a later month never holds money that an earlier one waits for.
-- The three modes ahead generate the next three periods. `adv1` pays the next one,
-- `adv3` pays all three, and `adv1_upcoming` pays none of them, so those bills stay
-- open for the incoming and upcoming stages.
create temp table seed_plan (
	room text primary key,
	mode text not null,
	arg_period text,
	delay_days int not null default 0
) on commit drop;

insert into seed_plan (room, mode, arg_period, delay_days) values
	('A-101', 'full',   null, 0),
	('A-102', 'part',   null, 1),
	('A-103', 'stop',   pg_temp.period(-3), 0),
	('A-104', 'adv1',   null, 0),
	('A-105', 'adv3',   null, 0),
	('B-101', 'fee',    null, 0),
	('B-102', 'full',   null, 0),
	('B-103', 'cur_late', null, 0),
	('B-104', 'part',   null, 2),
	('B-105', 'fifo',   null, 0),
	('C-101', 'fee',    null, 0),
	('C-102', 'adv1_upcoming', null, 0),
	('C-103', 'stop',   pg_temp.period(-3), 0),
	('C-104', 'heavy',  null, 2),
	('C-105', 'full',   null, 0),
	('C-106', 'full',   null, 0),
	('C-107', 'part',   null, 1),
	('C-108', 'full',   null, 0),
	('D-101', 'full',   null, 0),
	('D-102', 'part',   null, 1),
	('E-102', 'full',   null, 0),
	('E-103', 'stop',   pg_temp.period(-4), 0),
	('E-104', 'full',   null, 0),
	('F-101', 'full',   null, 0),
	('F-102', 'full',   null, 0),
	('F-103', 'part',   null, 1),
	('F-104', 'adv1_upcoming', null, 0),
	('F-105', 'leave',  null, 0),
	('F-106', 'full',   null, 0),
	('F-107', 'full',   null, 0),
	-- Nothing is paid, so the corrected check-in day of section 9b passes every guard.
	('D-105', 'stop',   pg_temp.period(-6), 0),
	('D-106', 'full',   null, 0);

-- -------------------------------------------------------------- 9. billing ---
-- The periods run in order, and each one is generated and then paid. The late fee
-- is decided when a bill is generated: `generate_bills_in_scope` looks at the
-- previous period and adds the fee when that bill is unpaid past the grace period.
-- A single generation at the end would put a fee on every month, so the loop must
-- keep this order.
do $$
declare
	v_tenant uuid := 'd0000000-0000-4000-8000-000000000001';
	v_off int;
	v_period text;
	v_ratio numeric;
	v_amount numeric;
	v_date date;
	r record;
	v_bill record;
begin
	for v_off in -6..0 loop
		v_period := pg_temp.period(v_off);
		perform public.generate_bills_for_tenant(v_period, v_tenant);

		for r in
			select c.id as contract_id, rm.name as room, sp.mode, sp.arg_period, sp.delay_days
			  from public.contracts c
			  join public.rooms rm on rm.id = c.room_id
			  join seed_plan sp on sp.room = rm.name
			 where c.tenant_id = v_tenant and c.active
		loop
			v_ratio := case r.mode
				when 'full' then 1
				when 'part' then case when v_period = pg_temp.period(0) then 0.4 else 1 end
				when 'heavy' then case when v_period = pg_temp.period(0) then 0.1 else 1 end
				when 'cur_late' then case when v_period = pg_temp.period(0) then 0 else 1 end
				when 'fee' then case when v_period in (pg_temp.period(-1), pg_temp.period(0)) then 0 else 1 end
				-- Nothing from the two periods before this month: the FIFO run at the end of
				-- section 9 pays the oldest bills first, which is the case this mode shows.
				when 'fifo' then case when v_period >= pg_temp.period(-2) then 0 else 1 end
				when 'stop' then case when v_period >= r.arg_period then 0 else 1 end
				-- The leaving month is left open, so the check-out in section 10 decides it.
				when 'leave' then case when v_period = (
					select to_char(c.end_date, 'YYYY-MM') from public.contracts c where c.id = r.contract_id
				) then 0 else 1 end
				else 1
			end;

			continue when v_ratio = 0;

			select bl.id as bill_id, bl.amount, bl.due_date
			  into v_bill
			  from public.bills bl
			 where bl.contract_id = r.contract_id and bl.period = v_period;
			continue when not found;

			v_amount := round(v_bill.amount * v_ratio);
			v_date := least(v_bill.due_date + r.delay_days, public.business_today());
			perform public.record_payment(
				r.contract_id, v_amount,
				case when r.delay_days = 0 then 'transfer' else 'cash' end::public.payment_method,
				v_date, 'Demo dataset', v_bill.bill_id);
		end loop;
	end loop;

	-- The periods ahead: only the renters who pay in advance have a bill there.
	for v_off in 1..3 loop
		v_period := pg_temp.period(v_off);
		for r in
			select c.id as contract_id, sp.mode
			  from public.contracts c
			  join public.rooms rm on rm.id = c.room_id
			  join seed_plan sp on sp.room = rm.name
			 where c.tenant_id = v_tenant and c.active
			   and sp.mode in ('adv1', 'adv3', 'adv1_upcoming')
		loop
			perform public.generate_bills_for_contract(v_period, r.contract_id);
			continue when r.mode = 'adv1_upcoming';
			continue when r.mode = 'adv1' and v_off > 1;

			select bl.id as bill_id, bl.amount into v_bill
			  from public.bills bl
			 where bl.contract_id = r.contract_id and bl.period = v_period;
			continue when not found;

			perform public.record_payment(r.contract_id, v_bill.amount, 'transfer'::public.payment_method,
				public.business_today(), 'Rent in advance', v_bill.bill_id);
		end loop;
	end loop;

	-- One payment for two open periods. No bill id, so the FIFO order decides the
	-- split and the RPC writes one row for each bill it touches.
	for r in
		select c.id as contract_id
		  from public.contracts c
		  join public.rooms rm on rm.id = c.room_id
		  join seed_plan sp on sp.room = rm.name
		 where c.tenant_id = v_tenant and c.active and sp.mode = 'fifo'
	loop
		select coalesce(sum(b.amount - coalesce(
			(select sum(p.amount) from public.payments p where p.bill_id = b.id), 0)), 0)
		  into v_amount
		  from public.bills b
		 where b.contract_id = r.contract_id and b.status <> 'paid';

		if v_amount > 0 then
			perform public.record_payment(r.contract_id, v_amount, 'cash'::public.payment_method,
				public.business_today() - 5, 'Two months at once', null);
		end if;
	end loop;
end $$;

-- ------------------------------------------- 9b. a corrected check-in day ---
-- The owner wrote the check-in day while the handover was still incomplete, then moved
-- it forward. The bills of the stay follow the day: their periods and their due dates
-- move with it, and their amounts and their payments do not. Case S37.
select public.shift_contract(
	(select c.id from public.contracts c join public.rooms rm on rm.id = c.room_id
	  where rm.name = 'D-105' and c.active),
	pg_temp.day_of(-1, 15));

-- ---------------------------------------- 9c. a shortened, bounded stay ---
-- The same owner writes the end date afterwards, and the shorter stay leaves the last
-- bills outside it: their due day is the 15th, and the stay now ends on the 10th. Only
-- the bill of the check-in month is left, and its due date did not change. Case S38.
select public.set_contract_end_date(
	(select c.id from public.contracts c join public.rooms rm on rm.id = c.room_id
	  where rm.name = 'D-105' and c.active),
	pg_temp.day_of(0, 10));

-- ------------------------------------------- 9d. a plan the owner cleared ---
-- A stay that was planned to end keeps running instead, so the owner clears the end
-- date and the row reads no plan again. No bill changes, because the wider window
-- keeps every bill the shorter one already allowed. Case S39.
select public.set_contract_end_date(
	(select c.id from public.contracts c join public.rooms rm on rm.id = c.room_id
	  where rm.name = 'D-106' and c.active),
	null);

-- ------------------------------------------------- 10. departures and rooms ---
-- direct write: `check_out_contract` stamps today, so a stay that ended last month
-- cannot come from it. The room needs no write: closing the contract is what frees it,
-- because the view derives the state (#396). These five close before the money log
-- existed, so they carry no settlement line; they state the day they ended as their
-- plan, which is the fact the dataset knows.
update public.contracts set active = false, checked_out_on = end_date
 where tenant_id = 'd0000000-0000-4000-8000-000000000001' and active
   and room_id in (select id from public.rooms where name in ('D-101', 'E-102', 'E-103', 'E-104', 'F-102'));

-- A stay that left on the day its rent fell due, with the periods after it still
-- open. This check-out comes from the RPC and not from the direct write above, so
-- the function that owns the rule removes the bills that start on or after the
-- leaving day, frees the room and closes the contract. Case S24.
select public.check_out_contract(
	(select c.id from public.contracts c join public.rooms rm on rm.id = c.room_id
	  where rm.name = 'F-104' and c.active), 0);

-- A bounded stay that ended the day before the check-out. The bill for its leaving
-- month starts on the end date, so it covers no time of the stay. Case S25.
select public.check_out_contract(
	(select c.id from public.contracts c join public.rooms rm on rm.id = c.room_id
	  where rm.name = 'F-105' and c.active), 0);

-- A stay that ends before its planned end date. The ended date keeps the plan, and the
-- check-out records the day it really ended, so the dashboard counts the room up to
-- that day and no further. Case S27.
select public.check_out_contract(
	(select c.id from public.contracts c join public.rooms rm on rm.id = c.room_id
	  where rm.name = 'F-107' and c.active), 0);

-- A stay the owner closed five days after the renter left, with the day corrected in
-- the dialog. The plan stays in the future for the later months, and the row states
-- the two dates apart: planned until next month, left five days ago. The owner withholds
-- part of the deposit and says why, so the money log carries a deduction and a refund.
-- Case S29.
do $$
declare
	v_id uuid;
	v_leaving date := public.business_today() - 5;
begin
	-- The stay starts after the earlier stay of the room ended: a room holds one stay
	-- at a time (#412).
	v_id := pg_temp.check_in('Yuliana Sari', '0812-1000-0033', 'Gedung E', 'E-104',
		pg_temp.day_of(-1, 25), pg_temp.day_of(1, 3));

	perform public.generate_bills_for_contract(pg_temp.period(off), v_id)
	  from generate_series(-3, 0) as off;

	-- Settle what fell due before the leaving day, so the check-out has no open
	-- balance to stop on. FIFO applies the total to the oldest bill first, and the
	-- total is exactly those bills.
	perform public.record_payment(v_id, sum(b.amount), 'transfer', public.business_today(), 'Demo dataset')
	  from public.bills b
	 where b.contract_id = v_id and b.due_date < v_leaving and b.status <> 'paid'
	having sum(b.amount) > 0;

	perform public.check_out_contract(v_id, 200000, v_leaving, 'Broken window latch');
end $$;

-- A stay that ran past its plan and the owner closes it today. The leaving day is the
-- plan, not the day of the click, so the room counts as empty from the day after the
-- plan. The bill for the leaving month starts on that day and is not owed. Case S30.
do $$
declare
	v_id uuid;
	v_plan_end date := pg_temp.day_of(-1, 20);
begin
	v_id := pg_temp.check_in('Hasan Basri', '0812-1000-0034', 'Gedung D', 'D-101',
		pg_temp.day_of(-4, 20), v_plan_end);

	perform public.generate_bills_for_contract(pg_temp.period(off), v_id)
	  from generate_series(-4, -1) as off;

	perform public.record_payment(v_id, sum(b.amount), 'transfer', public.business_today(), 'Demo dataset')
	  from public.bills b
	 where b.contract_id = v_id and b.due_date < v_plan_end and b.status <> 'paid'
	having sum(b.amount) > 0;

	perform public.check_out_contract(v_id, 0);
end $$;

-- A stay that passed its end date and also owes money. The dashboard row carries the
-- flag, the arrears and the close action, and the room stays occupied. Closing it
-- refunds nothing and leaves the open bills on a closed contract, which the payments
-- page can still collect. Case S31.
do $$
declare
	v_id uuid;
	v_paid numeric;
begin
	v_id := pg_temp.check_in('Firman Nugroho', '0812-1000-0035', 'Gedung F', 'F-110',
		pg_temp.day_of(-5, 12), pg_temp.day_of(-1, 12));

	perform public.generate_bills_for_contract(pg_temp.period(off), v_id)
	  from generate_series(-5, -1) as off;

	-- The two oldest bills are settled, and the rest stay open, so the row owes money.
	select coalesce(sum(b.amount), 0) into v_paid
	  from public.bills b
	 where b.contract_id = v_id
	   and b.period in (pg_temp.period(-5), pg_temp.period(-4));

	perform public.record_payment(v_id, v_paid, 'transfer', public.business_today(), 'Demo dataset');
end $$;

-- A stay that passed its end date months ago and nobody closed it. The plan ends before
-- the timeline's default window, so the bar only reaches today because a held stay draws
-- to today and not to its agreed end date. Every bill is paid, so the row owes nothing
-- and the only action it needs is the close. Case S32.
do $$
declare
	v_id uuid;
	v_total numeric;
begin
	-- The plan ends at the month its bills stop in. The room is its own, because a held
	-- stay draws to today and must not cover the days of a later stay (#412).
	v_id := pg_temp.check_in('Bagas Prasetya', '0812-1000-0036', 'Gedung E', 'E-105',
		pg_temp.day_of(-10, 8), pg_temp.day_of(-5, 5));

	perform public.generate_bills_for_contract(pg_temp.period(off), v_id)
	  from generate_series(-10, -4) as off;

	select coalesce(sum(b.amount), 0) into v_total
	  from public.bills b
	 where b.contract_id = v_id and b.status <> 'paid';

	perform public.record_payment(v_id, v_total, 'transfer', public.business_today(), 'Demo dataset');
end $$;

-- A room out of service: no contract, and it stays off the occupancy count.
update public.rooms set status = 'maintenance'
 where tenant_id = 'd0000000-0000-4000-8000-000000000001' and name = 'E-101';

-- Three stays booked ahead. The room is held, so the booking reads `upcoming` and
-- not as an occupied room. The first two carry no bill, so the owner can cancel
-- either of them by hand.
select pg_temp.book('Wahyu Pratama', '0812-1000-0025', 'Gedung D', 'D-103',
	least(public.business_today() + 10, (pg_temp.ms(1) - 1)::date));
select pg_temp.book('Nabila Rahma', '0812-1000-0026', 'Gedung D', 'D-104',
	public.business_today() + 20);

-- The third booking already holds money: its first bill is paid. The cancel refuses
-- it and names the period, because a payment must not leave with the booking. Case
-- S33.
do $$
declare
	v_id uuid;
	v_period text := to_char(public.business_today() + 45, 'YYYY-MM');
	v_amount numeric;
begin
	v_id := pg_temp.book('Siti Aminah', '0812-1000-0037', 'Gedung F', 'F-108',
		public.business_today() + 45);
	perform public.generate_bills_for_contract(p_contract_id => v_id, p_period => v_period);
	select amount into v_amount
	  from public.bills where contract_id = v_id order by period limit 1;
	perform public.record_payment(v_id, v_amount, 'transfer', public.business_today(),
		'Paid ahead of the move-in');
end $$;

-- A stay of one year from a mid-month check-in, still running, with every bill paid on
-- its due date. The bills stop at the month before the leaving day, so the year carries
-- twelve of them and not thirteen (#382). The renter reads as a good payer with a year of
-- history, and the last month of the stay is not charged. Case S36.
do $$
declare
	v_id uuid;
	v_start date := ((public.business_today() - interval '12 months')::date + 6);
	v_end date := (v_start + interval '12 months')::date;
	v_period text;
	v_amount numeric;
begin
	v_id := pg_temp.check_in('Ayu Lestari', '0812-1000-0038', 'Gedung F', 'F-109', v_start, v_end);

	for v_period in
		select to_char(m, 'YYYY-MM')
		  from generate_series(date_trunc('month', v_start), date_trunc('month', v_end), interval '1 month') m
		 where public.due_date_for(to_char(m, 'YYYY-MM'), v_start) >= v_start
		   and public.due_date_for(to_char(m, 'YYYY-MM'), v_start) < v_end
		 order by 1
	loop
		perform public.generate_bills_for_contract(p_contract_id => v_id, p_period => v_period);
		select amount into v_amount from public.bills where contract_id = v_id and period = v_period;
		perform public.record_payment(v_id, v_amount, 'transfer',
			public.due_date_for(v_period, v_start), 'A year of rent, paid on time');
	end loop;
end $$;

-- ------------------------------------------------------------- 11. expenses ---
-- A fixed cost for each location, a fixed cost for each building, and a repair
-- from a tradesman. One month is left without an expense on purpose, so the
-- finance page has a month that carries income only.
insert into public.expenses (tenant_id, location_id, category, amount, date, notes)
select 'd0000000-0000-4000-8000-000000000001', l.id, 'water',
       250000 + (5 + off) * 15000,
       least(pg_temp.day_of(off, 5), public.business_today()),
       'Water bill'
  from public.locations l, generate_series(-5, 0) off
 where l.tenant_id = 'd0000000-0000-4000-8000-000000000001'
   and off <> -4;

insert into public.expenses (tenant_id, location_id, building_id, category, amount, date, notes)
select 'd0000000-0000-4000-8000-000000000001', b.location_id, b.id, 'electricity',
       300000 + (5 + off) * 25000,
       least(pg_temp.day_of(off, 8), public.business_today()),
       'Electricity bill ' || b.name
  from public.buildings b, generate_series(-5, 0) off
 where b.tenant_id = 'd0000000-0000-4000-8000-000000000001'
   and off <> -4;

insert into public.expenses (tenant_id, location_id, category, amount, date, notes)
select 'd0000000-0000-4000-8000-000000000001', l.id, 'maintenance',
       600000 + (5 + off) * 50000,
       least(pg_temp.day_of(off, 15), public.business_today()),
       'Tradesman: ' || (array['door lock', 'water pump', 'ceiling fan', 'drain pipe'])[1 + (5 + off) % 4] || ' at ' || l.name
  from public.locations l, generate_series(-5, 0) off
 where l.tenant_id = 'd0000000-0000-4000-8000-000000000001'
   and off <> -4;

-- An expense with no location and no building: both columns are nullable.
insert into public.expenses (tenant_id, category, amount, date, notes)
values ('d0000000-0000-4000-8000-000000000001', 'other', 450000,
        least(pg_temp.day_of(-2, 20), public.business_today()), 'Wifi subscription');

-- A small renovation in one month. The amount is set from the balance before that
-- month, so the month closes at a loss and the running balance crosses zero. A
-- fixed number would drift once a rent changes.
do $$
declare
	v_tenant uuid := 'd0000000-0000-4000-8000-000000000001';
	v_month date := pg_temp.ms(-3);
	v_before numeric;
	v_income numeric;
	v_spent numeric;
	v_amount numeric;
begin
	select coalesce((select sum(p.amount) from public.payments p
	                  where p.tenant_id = v_tenant and p.date < v_month), 0)
	     - coalesce((select sum(e.amount) from public.expenses e
	                  where e.tenant_id = v_tenant and e.date < v_month), 0)
	  into v_before;

	select coalesce((select sum(p.amount) from public.payments p
	                  where p.tenant_id = v_tenant
	                    and p.date >= v_month and p.date < v_month + interval '1 month'), 0)
	  into v_income;

	select coalesce((select sum(e.amount) from public.expenses e
	                  where e.tenant_id = v_tenant
	                    and e.date >= v_month and e.date < v_month + interval '1 month'), 0)
	  into v_spent;

	v_amount := v_before + v_income - v_spent + 1500000;

	if v_amount > 0 then
		insert into public.expenses (tenant_id, location_id, category, amount, date, notes)
		values (v_tenant, 'd2000000-0000-4000-8000-000000000001', 'maintenance', v_amount,
		        v_month + 11, 'Small renovation: roof repair and paint');
	end if;
end $$;

commit;
