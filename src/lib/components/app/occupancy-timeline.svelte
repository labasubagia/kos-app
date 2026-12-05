<script lang="ts">
	// Occupancy timeline (issue #246): rows are the location → building → room
	// hierarchy, columns are the months of the window, and each contract renders
	// as a positioned bar. Pure positioning math lives in `$lib/logic/timeline`;
	// this component only lays it out.
	import {
		barSegments,
		billingSummary,
		dateLabel,
		isVacantNow,
		monthLabel,
		nameColumnPx,
		paymentState,
		roomStatus,
		todayPct,
		type BillingSummary,
		type TimelineBar,
		type TimelineBill,
		type TimelineRow,
		type TimelineWindow,
	} from "$lib/logic/timeline";
	import { formatIDR, periodLabel } from "$lib/logic/bills";
	import { Building2, DoorOpen, MapPin } from "@lucide/svelte";
	import * as Tooltip from "$lib/components/ui/tooltip/index.js";

	let {
		rows,
		range,
		today,
		bills,
		currentPeriod,
	}: {
		rows: TimelineRow[];
		/** The visible month window the bars are positioned against. */
		range: TimelineWindow;
		/** The business day (Asia/Jakarta) the current-date line is drawn at. */
		today: string;
		/** Open + current-period bills, for the hover cards. */
		bills: TimelineBill[];
		/** The running period (YYYY-MM) the billing summary is split at. */
		currentPeriod: string;
	} = $props();

	// The name column is sized from the data (logic/timeline nameColumnPx), so a
	// long room or building name is never truncated while short names leave the
	// months more room. The month tracks grow with the container (flex-grow on a
	// shared basis), so bars and columns stay aligned at any width and the grid
	// fills the card instead of leaving a dead strip on the right.
	const namePx = $derived(nameColumnPx(rows.flatMap((r) => [r.room_name, r.building_name, r.location_name])));
	const monthPx = 132;

	type RenderItem =
		| { kind: "location"; label: string; key: string }
		| { kind: "building"; label: string; key: string }
		| { kind: "room"; row: TimelineRow; key: string };

	// Flatten rows into render items, emitting a location header and a building
	// header whenever the group changes while walking the sorted rows.
	const items = $derived.by(() => {
		const out: RenderItem[] = [];
		let location = "";
		let building = "";
		for (const row of rows) {
			if (row.location_name !== location) {
				location = row.location_name;
				building = "";
				out.push({ kind: "location", label: location, key: `loc:${location}` });
			}
			if (row.building_name !== building) {
				building = row.building_name;
				out.push({ kind: "building", label: building, key: `bld:${location}/${building}` });
			}
			out.push({ kind: "room", row, key: row.room_id });
		}
		return out;
	});

	const todayPosition = $derived(todayPct(range, today));

	// Bars are colored by the tenant's payment state, not by the stay's state:
	// green paid up, amber behind after paying some bills, red never paid. A
	// checked-out stay keeps its billing color at reduced opacity; a stay that
	// has not started yet keeps the dashed outline (no bills exist for it).
	const barClass = {
		// The bar keeps a clearly visible border around its payment segments; the
		// fill itself comes from the segments.
		active: "border-2 border-foreground/30",
		ended: "border-2 border-foreground/30 opacity-60",
		upcoming: "bg-background text-foreground border-2 border-primary/50 border-dashed",
	} as const;

	// The bills of one contract, for that bar's month segments.
	const contractBills = (contractId: string) => bills.filter((b) => b.contract_id === contractId);

	const stateLabel = {
		active: "Active",
		ended: "Checked out",
		upcoming: "Upcoming",
	} as const;

	// The row's left-border strip: green while a contract runs today, red once
	// the room sits empty — a checked-out stay leaves the room vacant.
	const statusBorder = {
		active: "border-l-emerald-600",
		vacant: "border-l-red-500",
	} as const;

	// The hover card: contract stay + billing state (arrears and the running
	// month's bill), computed from the bills the page fetched once.
	function billingFor(contractId: string): BillingSummary {
		return billingSummary(bills, contractId, currentPeriod);
	}
</script>

{#if rows.length === 0}
	<div class="p-10 text-center text-sm text-muted-foreground">
		No rooms yet. Add a location, building and room first.
	</div>
{:else}
	<Tooltip.Provider delayDuration={150}>
		<!-- Legend above the chart: with many rooms it must not live below the scroll. -->
		<p class="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
			<span class="inline-flex items-center gap-1.5">
				<span class="inline-block size-2.5 rounded-sm bg-emerald-600/85"></span> Paid
			</span>
			<span class="inline-flex items-center gap-1.5">
				<span class="inline-block size-2.5 rounded-sm bg-red-500/90"></span> Overdue
			</span>
			<span class="inline-flex items-center gap-1.5">
				<span class="inline-block size-2.5 rounded-sm border bg-background"></span> Pending
			</span>
			<span class="inline-flex items-center gap-1.5">
				<span class="inline-block size-2.5 rounded-sm border border-dashed border-primary/50"></span> Upcoming
			</span>
			<span class="inline-flex items-center gap-1.5">
				<span class="inline-block h-3 w-px bg-red-500/70"></span> Today
			</span>
			<span class="inline-flex items-center gap-1.5">
				<span
					class="inline-block size-2.5 rounded-sm bg-[repeating-linear-gradient(45deg,transparent,transparent_2px,var(--color-muted)_2px,var(--color-muted)_4px)]"
				></span>
				Vacant now
			</span>
		</p>

		<div class="overflow-x-auto rounded-lg border bg-card">
			<div class="min-w-fit" style={`min-width:${namePx + range.months.length * monthPx}px`}>
				<!-- Month header -->
				<div class="flex border-b bg-muted/40 text-xs font-medium text-muted-foreground">
					<div class="sticky left-0 z-20 shrink-0 bg-muted px-3 py-2" style={`width:${namePx}px`}>Room</div>
					{#each range.months as month (month)}
						<div class="min-w-[132px] grow border-l px-2 py-2 text-center" style={`flex-basis:${monthPx}px`}>
							{monthLabel(month)}
						</div>
					{/each}
				</div>

				<div class="relative">
					<!-- Current-date line, drawn across every row lane. A fraction of the
					     lane's real width: the month tracks flex-grow, so the lane is
					     wider than months*monthPx on wide screens and a fixed-px offset
					     would put the line on the wrong date. -->
					{#if todayPosition !== null}
						<div
							class="pointer-events-none absolute bottom-0 top-0 z-10 w-px bg-red-500/70"
							style={`left:calc(${namePx}px + (100% - ${namePx}px) * ${todayPosition / 100})`}
							aria-hidden="true"
							data-testid="today-marker"
						>
							<span
								class="absolute left-1 top-0 rounded-b bg-red-500/70 px-1 text-[10px] font-medium leading-4 text-white"
								>Today</span
							>
						</div>
					{/if}

					{#each items as item (item.key)}
						{#if item.kind === "location"}
							<!-- Level 1: a solid band, so one location reads as one block. -->
							<div class="flex border-b border-t border-t-border bg-muted">
								<div class="sticky left-0 z-20 flex items-center gap-1.5 bg-muted px-3 py-2 text-sm font-semibold">
									<MapPin class="size-3.5 text-muted-foreground" />
									{item.label}
								</div>
							</div>
						{:else if item.kind === "building"}
							<!-- Level 2: indented under its location, lighter than the band. -->
							<div class="flex border-b bg-muted/40">
								<div
									class="sticky left-0 z-20 flex items-center gap-1.5 bg-muted/40 py-1.5 pr-3 text-xs font-medium text-muted-foreground"
									style={`padding-left:${namePx >= 180 ? 36 : 20}px`}
								>
									<Building2 class="size-3.5" />
									{item.label}
								</div>
							</div>
						{:else}
							<!-- Level 3: the deepest indent, regular text, on the card background.
							     The left-border strip reads the room's state at a glance (green
							     The left-border strip reads the room's state at a glance (green
							     occupied while a contract runs today, red vacant otherwise —
							     a checked-out stay leaves the room empty) and a room with no
							     active stay covering today also gets a hatched lane. -->
							<div class="flex border-b hover:bg-muted/30 last:border-b-0">
								<div
									class="sticky left-0 z-20 flex shrink-0 items-center gap-1.5 border-l-4 border-r bg-card py-2 pr-3 text-sm {statusBorder[
										roomStatus(item.row)
									]}"
									style={`width:${namePx}px;padding-left:${(namePx >= 180 ? 44 : 28) - 4}px`}
									title={item.row.room_name}
									data-testid="room-row"
									data-room-status={roomStatus(item.row)}
								>
									<DoorOpen class="size-3.5 shrink-0 text-muted-foreground" />
									<span class="truncate">{item.row.room_name}</span>
								</div>
								<div
									class="relative h-9 flex-1 {isVacantNow(item.row)
										? 'bg-[repeating-linear-gradient(45deg,transparent,transparent_8px,var(--color-muted)_8px,var(--color-muted)_14px)]'
										: ''}"
									role="img"
									aria-label={`${item.row.room_name} occupancy`}
								>
									{#snippet contractCard(bar: TimelineBar, summary: BillingSummary)}
										<Tooltip.Content class="w-64 border bg-card text-left text-foreground shadow-md">
											<div class="space-y-1.5 p-3 text-xs">
												<div class="flex items-center justify-between gap-2">
													<span class="text-sm font-semibold">{bar.renter_name}</span>
													<span class="flex items-center gap-1">
														{#if bar.indefinite}
															<span
																class="rounded-sm border border-primary/40 bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary"
																>Indefinite</span
															>
														{/if}
														<span
															class="rounded-sm bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
															>{stateLabel[bar.state]}</span
														>
													</span>
												</div>
												<div class="text-muted-foreground">
													{#if summary.paid_through}
														Paid through {periodLabel(summary.paid_through)} ·
													{:else if summary.paid_count === 0}
														Nothing paid yet ·
													{/if}
													{bar.start === bar.end
														? dateLabel(bar.start)
														: `${dateLabel(bar.start)} – ${dateLabel(bar.end)}`}
													· {formatIDR(bar.monthly_rent)}/month
												</div>
												<div class="space-y-1 border-t pt-1.5">
													<div class="flex justify-between gap-2">
														<span class="text-muted-foreground">Arrears</span>
														{#if summary.arrears_count > 0}
															<span class="font-medium text-destructive">
																{formatIDR(summary.arrears_total)} · {summary.arrears_count}
																{summary.arrears_count === 1 ? "bill" : "bills"}
															</span>
														{:else}
															<span>None</span>
														{/if}
													</div>
													<div class="flex justify-between gap-2">
														<span class="text-muted-foreground">{periodLabel(currentPeriod)} bill</span>
														{#if summary.current_bill}
															<span class="font-medium">
																{formatIDR(summary.current_bill.amount)}
																<span class="text-muted-foreground">
																	({summary.current_bill.status})
																</span>
															</span>
														{:else}
															<span class="text-muted-foreground">Not issued yet</span>
														{/if}
													</div>
												</div>
											</div>
										</Tooltip.Content>
									{/snippet}
									{#each item.row.bars as bar (bar.contract_id)}
										{@const summary = billingFor(bar.contract_id)}
										{@const segments = barSegments(bar, contractBills(bar.contract_id), today)}
										{#if bar.state === "upcoming"}
											<Tooltip.Root>
												<Tooltip.Trigger
													class="absolute top-1.5 bottom-1.5 flex items-center overflow-hidden rounded border-2 px-1.5 whitespace-nowrap text-xs {barClass[
														bar.state
													]}"
													style={`left:${bar.left_pct}%;width:${bar.width_pct}%;min-width:2px`}
													data-testid="occupancy-bar"
													data-renter={bar.renter_name}
													data-bar-state={bar.state}
													data-billing="none"
												></Tooltip.Trigger>
												{@render contractCard(bar, summary)}
											</Tooltip.Root>
										{:else}
											<div
												class="absolute top-1.5 bottom-1.5 flex items-center overflow-hidden rounded border-2 px-1.5 whitespace-nowrap text-xs {barClass[
													bar.state
												]} {bar.continues_start ? 'rounded-l-none border-l-0' : ''} {bar.continues_end
													? 'rounded-r-none border-r-0'
													: ''} {segments.some((seg) => seg.kind !== 'paid') ? 'text-foreground' : 'text-white'}"
												style={`left:${bar.left_pct}%;width:${bar.width_pct}%;min-width:2px`}
												data-testid="occupancy-bar"
												data-renter={bar.renter_name}
												data-bar-state={bar.state}
												data-billing={paymentState(summary)}
											>
												<!-- One tooltip per segment: that cycle's bill and the dates it covers. -->
												{#each segments as seg (seg.left_pct)}
													<Tooltip.Root>
														<Tooltip.Trigger
															class="absolute inset-y-0"
															style={`left:${seg.left_pct}%;width:${seg.width_pct}%`}
															data-testid="bar-segment"
															data-kind={seg.kind}
														>
															<span
																class="absolute inset-y-0 left-0 right-0 {seg.kind === 'paid'
																	? 'bg-emerald-600/85'
																	: seg.kind === 'overdue'
																		? 'bg-red-500/90'
																		: 'bg-background border-r'}"
																aria-hidden="true"
															></span>
														</Tooltip.Trigger>
														<Tooltip.Content class="w-56 border bg-card text-left text-foreground shadow-md">
															<div class="space-y-1.5 p-3 text-xs">
																<div class="flex items-center justify-between gap-2">
																	<span class="text-sm font-semibold">
																		{seg.bill ? `Bill ${periodLabel(seg.bill.period)}` : "No bill yet"}
																	</span>
																	{#if seg.bill}
																		<span
																			class="rounded-sm bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
																			>{seg.bill.status}</span
																		>
																	{/if}
																</div>
																<!-- The dates the bill covers: its billing cycle, per the review. -->
																<div class="text-muted-foreground">
																	{dateLabel(seg.cycle_start)} – {dateLabel(seg.cycle_end)}
																</div>
																{#if seg.bill}
																	<div class="space-y-1 border-t pt-1.5">
																		<div class="flex justify-between gap-2">
																			<span class="text-muted-foreground">Amount</span>
																			<span class="font-medium">{formatIDR(seg.bill.amount)}</span>
																		</div>
																		<div class="flex justify-between gap-2">
																			<span class="text-muted-foreground">Due</span>
																			<span>{dateLabel(seg.bill.due_date)}</span>
																		</div>
																		<div class="flex justify-between gap-2">
																			<span class="text-muted-foreground">Balance</span>
																			<span class="font-medium {seg.bill.balance > 0 ? 'text-destructive' : ''}">
																				{formatIDR(seg.bill.balance)}
																			</span>
																		</div>
																	</div>
																{/if}
															</div>
														</Tooltip.Content>
													</Tooltip.Root>
												{/each}
												<!-- The renter label keeps the contract card: stay, rent, arrears summary. -->
												<Tooltip.Root>
													<Tooltip.Trigger class="relative z-10 truncate">{bar.renter_name}</Tooltip.Trigger>
													{@render contractCard(bar, summary)}
												</Tooltip.Root>
												{#if bar.state === "ended"}
													<!-- Checkout marker: a darker tick at the bar's right edge,
												which for an ended bar is the checkout date. -->
													<span
														class="absolute inset-y-0 right-0 w-1 rounded-r-[inherit] bg-current opacity-50"
														aria-hidden="true"
													></span>
												{/if}
											</div>
										{/if}
									{/each}
								</div>
							</div>
						{/if}
					{/each}
				</div>
			</div>
		</div>
	</Tooltip.Provider>
{/if}
