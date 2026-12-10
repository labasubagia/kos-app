# The demo dataset

This page is for a developer who wants to see the app with data that reaches the
edges of the business rules.
The dataset lives on the **local dev stack** only.
`docs/02-business-rules.md` owns the rules; this page owns the data that shows them.

## The accounts

| Account | Password | Role |
| --- | --- | --- |
| `demo22@gmail.com` | `demo22` | owner of the workspace `Demo` |
| `demo23@gmail.com` | `demo23` | admin of the same workspace |

The password is local only.
It signs nothing outside a container, and the seed never runs against a hosted
project.

## The commands

The commands are in `package.json`:

```sh
npm run dev:up        # the stack, once
npm run demo:seed     # remove the old dataset, then write the new one
npm run demo:check    # check the business rules against the data
npm run demo:reset    # remove the workspace and its two accounts
```

`scripts/demo-data.sh` runs the SQL inside the db container, so a host `psql` is
not needed.
`demo:seed` starts with a reset, so a second run gives the same data as the first.

The reset finds the workspace three ways: by its id, by its name without case,
and by one of the two accounts as an owner.
An older workspace with another name is therefore removed too.
This is safe because one user holds one workspace, so a second workspace under
these accounts does not exist by design.

## What the seed holds

`supabase/local/demo-seed.sql` is the authority for the numbers.
This list gives the shape, and the reason for the shape:

- one workspace with more than one location, so a property is not the same thing as a tenant
- a building with a numbered room run, and a room name that repeats in another building
- a room in each state: available, upcoming, occupied and maintenance
- an open-ended stay, a bounded stay and a stay that lasted one month
- a renter who moved to another room, so one renter holds two contracts and the timeline draws two bars
- a stay booked ahead, so the room reads as upcoming and the timeline draws an upcoming bar
- a renter without a contract, for the empty state
- two renters with the same name and a different phone
- an email and a NIK on most renters, and a few rows with neither, for the optional columns
- a check-in date that sits a few days before or after today for each contract, so the due days spread over the month and a start in the last days of a month shows the clamp
- a check-in on the 31st, so one bill shows the clamp of a short month and the next returns to the 31st
- a bill in each stage, and one bill of this month that appears in both the month table and the arrears table
- a renter who pays in full, one who pays part, one who stops paying and one who pays a small part
- a renter who pays one period ahead and a renter who pays three periods ahead
- one payment that settles two periods, so the FIFO run holds one row for each bill
- a bill with a late fee
- a stay whose check-in day the owner moved forward, so its bills read a later month and a different day
- a stay the owner shortened afterwards, so the bills that fall due after the new end date are gone
- a stay the owner cleared the end date on afterwards, so it reads no plan and keeps its bills
- a closed stay with nothing owed and a closed stay with a debt
- a stay that left with nothing owed and no bill after the leaving month
- a stay that ended before the check-out day, so the bill that starts on its end date is never charged
- a stay that passed its end date and is still open, so the dashboard lists it with the `room locked` note, the close action and the room held
- a room that holds one stay at a time: each stay of a room ends before the next one starts, and a case that holds a room past its plan owns its room, because that bar draws to today
- a stay that passed its end date, is still open and owes rent, so its dashboard row carries arrears and a close that refunds nothing
- a stay whose end date passed before the timeline's default window, so the timeline shows a held room only if a held bar draws to today
- a stay that is closed before its planned end date, so the row states a plan in the future and the day it really ended
- a stay closed with the leaving day corrected in the dialog, so the two dates differ
- a stay that ran past its plan and was closed later, so the leaving day is the plan
- a closed stay that owes more than its deposit
- an expense in each category, an expense without a location, and a month with a loss
- a running balance that goes below zero and comes back

## Where a case shows

| Page | Look at | Case |
| --- | --- | --- |
| Dashboard | the cash flow card under `All months`, then a negative month | `G4`, `H6` |
| Dashboard | the arrears card: the total holds past-due bills only, and the footer holds the incoming amount | `D4`, `D5`, `S16`, `S17` |
| Dashboard | the contracts card: the arrears column and the rows that scroll | `C5`, `H3`, `H4` |
| Locations | the occupancy percentage of each location | `B1`, `H5` |
| Buildings | a building with no occupied room | `B2`, `H5` |
| Rooms | the four statuses, the vip room, and a room run | `B3`, `B6`, `B7`, `S14` |
| Renters | the arrears column, its badge, the sort and the `Has arrears` filter | `S3`, `S19` |
| Renters | open a renter with a former stay: the two tabs and the total row | `S8`, `S10` |
| Renters | the two renters with the same name, told apart by the phone | `S13` |
| Renters | the email and NIK columns: filled on most rows, empty on a few, with a filter on each | `S23` |
| Dashboard | the contracts card on the current month: the ended row that does not cover that month, its `room locked` note and its `Close stay` action | `S26`, `S31` |
| Dashboard | a closed stay that covers the month: no badge and no action, because nothing is left to do | `S24`, `S25` |
| Dashboard | an open stay that ends later in the selected month: the badge counts from today, so it reads `30d` | `C-108` |
| Timeline | a room held past its plan: the bar reaches today and is labelled `Past end date`, and the row is not `Vacant now` | `S26`, `S31` |
| Bills | a stay past its plan: the bills stop at the month before the leaving day, so the last month of the stay is not billed | `S26` |
| Bills | a renter checked in this month: the first bill exists without pressing `Generate bills` | `S24`, `S25` |
| Bills | a stay of one year from a mid-month check-in: twelve bills, all paid, and no bill for the month the stay ends in | `S36` |
| Timeline | the same, when the plan ended before the visible window: the bar still covers the window up to today | `S32` |
| Dashboard | a month after a stay was closed early: the room reads free, although the planned end date reaches that month | `S27` |
| Contracts | the row of a closed stay: the planned end date, and the day it ended under it | `S29` |
| Contracts | the check-out dialog: the day the stay ends, filled with today, and the plan when the plan has passed | `S30` |
| Renters | a closed stay whose arrears are larger than its deposit | `S28` |
| Contracts | the row of a booking that has not started (`Wahyu Pratama`, `Nabila Rahma`): `Cancel booking` in the row actions, then the confirm frees the room | — |
| Contracts | a booking that already holds a payment: the cancel refuses it and names the period | `S33` |
| Contracts | a stay whose check-in day moved forward: the row reads the new day, and its bills read the month of that day | `S37` |
| Contracts | a shortened stay: the row reads the new end date, and the bills stop before it | `S38` |
| Contracts | a stay whose plan was cleared: the row reads no end date, and its bills stay | `S39` |
| Finance | the money log: a settlement line with the deposit and the arrears, and the deduction line for a withheld deposit, with `Broken window latch` as the reason | `S29` |
| Bills | a bill that holds a payment: the delete refuses it and names the amount | `S5`, `S6` |
| Bills | the month table, then the arrears table above it | `D1`, `D2`, `D3`, `D7` |
| Bills | a bill of a later period, already paid | `S5`, `S6` |
| Bills | the renter who left with nothing owed: no bill after the leaving month | `S24` |
| Bills | the renter who ended the stay before the check-out: no bill for the leaving month | `S25` |
| Renters | that same renter reads no arrears | `S24` |
| Bills | the amount of the latest bill of the renter with a late fee | `S7` |
| Bills | the due day of the renter who checked in on the 31st: 30 in a short month | `C2` |
| Payments | the period picker: FIFO first, then the open periods with their balance | `D2` |
| Bills | the renter paid for two periods at once: one payment row for each period | `E4` |
| Payments | the contract card: arrears, incoming and current period apart | `S19` |
| Timeline | a room with two stays in a row, and a room booked ahead | `S8`, `S11` |
| Finance | the balance line that crosses zero, and the red area under it | `G4` |
| Finance | a month with income only in the ledger | `G3` |
| Expenses | the four categories, and the row without a location | `G1`, `G2` |
| Members | sign in as `demo23@gmail.com`: the admin sees the list and no member menu | `A2` |
| Settings | the incoming window, the grace period and the late fee the workspace holds | `S7` |

## The dates

Every date comes from `public.business_today()`, never from `now()` and never from
a literal day.
A contract that starts on the business day of the month has its rent due today, so
its bill is in arrears.
A start a few days later puts the due date inside the incoming window.
The seed builds this from the business day, so the stages keep their place in a
later month.

## How the writes stay inside the rules

The accounts and the workspace are written as `postgres`.
After that the session carries the owner's JWT claims, so `auth.uid()` answers and
`is_member()` holds.
Every write after that point goes through an RPC, and the guard inside it runs:
`check_in_contract`, `generate_bills_for_tenant`, `generate_bills_for_contract`
and `record_payment`.

The periods are generated in order, and each one is paid before the next is
generated.
This order matters: the late fee is decided when a bill is generated, from the
payment state of the period before it.

Three states cannot come from an RPC:

| State | Why | Where |
| --- | --- | --- |
| a check-out in the past | `check_out_contract` stamps the business day and stores no refund | `direct write` in section 10 |
| a reservation | a contract that starts later, so the room reads `upcoming` from the contract | `pg_temp.book()` |
| a room out of service | no RPC changes a room to maintenance | `direct write` in section 10 |

## What the dataset cannot show

These cases exist only for one moment, or they must be refused.
They are covered by the integration tests and the e2e suite, not by seeded rows:

- a check-out on the day the stay starts
- an extension to a date that is not after the current end
- a payment above the remaining balance
- bill generation for a period outside the stay window
- an invite for an account that already owns a workspace
- the removal of the last owner
- a room run that repeats a name in the same building
- a payment against a bill of a closed stay, because no page offers one: the payment
  picker lists active contracts only
- a refund and a damage deduction, which `check_out_contract` returns and does not store
- a check-out that runs while the monthly sweep writes a bill for the same contract

## Add a case

1. Add the row to the section that owns it in `supabase/local/demo-seed.sql`.
   A check-in goes through `pg_temp.check_in`; a payment policy goes into `seed_plan`.
2. Add one check to `supabase/local/demo-check.sql`.
   Name the case in the exception, so a failure says what broke.
3. Add the case to the list above when it is a new behaviour, not a new row.

Do not copy a rule into the seed.
Call the function that owns it, for example `due_date_for`, `pg_temp.check_in`
or `generate_bills_for_tenant`.
