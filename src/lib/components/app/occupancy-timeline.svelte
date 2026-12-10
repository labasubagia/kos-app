<script lang="ts">
	// Occupancy timeline (issue #246): rows are the location → building → room
	// hierarchy, columns are the months of the window, and each contract renders
	// as a positioned bar. Pure positioning math lives in `$lib/logic/timeline`;
	// this component only lays it out.
	import {
		barSegments,
		billingSummary,
		dateLabel,
		dateRangeLabel,
		daysInMonth,
		isVacantNow,
		monthLabel,
		nameColumnPx,
		occupancy,
		paymentState,
		roomStatus,
		segmentZones,
		todayPct,
		type BillingSummary,
		type TimelineBar,
		type TimelineBill,
		type TimelineRow,
		type TimelineWindow,
	} from "$lib/logic/timeline";
	import { formatIDR, periodLabel } from "$lib/logic/bills";
	import { t, locale } from "svelte-i18n";

	// The arrow must match the bordered card: card fill, with a border on
	// only the two edges that face the anchor (per arrow side) so it reads
	// as part of the card instead of a floating dark square.
	const tooltipArrow =
		"bg-card fill-card border-border data-[side=top]:border-b data-[side=top]:border-r data-[side=bottom]:border-t data-[side=bottom]:border-l";
	import { Building2, ChevronLeft, ChevronRight, DoorOpen, MapPin } from "@lucide/svelte";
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
	// A month column is as wide as the number of days it holds, so the column borders sit
	// on the same day scale the bars use (#419). The shares are percentages of the lane,
	// like the bars: a flex-grow on fixed bases would add the same pixels to every month
	// and break the proportion. A 31-day month keeps the base width at the minimum.
	const dayPx = monthPx / 31;
	const windowDays = $derived(range.months.map(daysInMonth));
	const totalDays = $derived(windowDays.reduce((sum, d) => sum + d, 0));
	const gridPx = $derived(namePx + Math.round(totalDays * dayPx));

	type RenderItem =
		| { kind: "location"; label: string; key: string; occupancy: { occupied: number; total: number; pct: number } }
		| { kind: "building"; label: string; key: string; occupancy: { occupied: number; total: number; pct: number } }
		| { kind: "room"; row: TimelineRow; key: string };

	// Flatten rows into render items, emitting a location header and a building
	// header (with each group's occupancy share) whenever the group changes
	// while walking the sorted rows.
	const items = $derived.by(() => {
		const out: RenderItem[] = [];
		const byLocation = new Map<string, TimelineRow[]>();
		for (const row of rows) {
			const list = byLocation.get(row.location_name) ?? [];
			list.push(row);
			byLocation.set(row.location_name, list);
		}
		for (const [location, locationRows] of byLocation) {
			out.push({
				kind: "location",
				label: location,
				key: `loc:${location}`,
				occupancy: occupancy(locationRows),
			});
			const byBuilding = new Map<string, TimelineRow[]>();
			for (const row of locationRows) {
				const list = byBuilding.get(row.building_name) ?? [];
				list.push(row);
				byBuilding.set(row.building_name, list);
			}
			for (const [building, buildingRows] of byBuilding) {
				out.push({
					kind: "building",
					label: building,
					key: `bld:${location}/${building}`,
					occupancy: occupancy(buildingRows),
				});
				for (const row of buildingRows) out.push({ kind: "room", row, key: row.room_id });
			}
		}
		return out;
	});

	const todayPosition = $derived(todayPct(range, today));

	// Bars are colored by the tenant's payment state, not by the stay's state:
	// green paid up, amber behind after paying some bills, red never paid. A
	// checked-out stay keeps its billing color at reduced opacity. Bars carry
	// no outer outline anymore — the only line between billings is the zone
	// boundary; a stay with no bill yet marks itself with an inset dashed
	// outline (see insetOutline), so its size stays exactly like every bar's.
	// A bar is the contract: one solid band over every day it covers, and the bills paint
	// on top. A day with no bill keeps the band (not white), and the band is opaque so the
	// vacant hatch of an empty room never shows through a stay (#419).
	const barClass = {
		active: "bg-muted",
		ended: "bg-muted",
		upcoming: "bg-muted text-foreground",
	} as const;

	// Inset outlines for the states color alone cannot tell apart: absolutely
	// positioned overlays instead of borders on the bar itself, so the bar keeps
	// the exact size of every other bar. An upcoming stay (not started, so no
	// bill can exist) uses the primary tint; a billing with no bill yet is
	// dashed neutral over its white fill, and a billing with open money whose
	// bill is not due yet — unpaid or partially paid, not a tunggakan — is a
	// solid neutral outline.
	const insetOutline = {
		bar: "border border-dashed border-primary/50",
		unbilled: "border border-dashed border-foreground/40",
		pending: "border border-solid border-foreground/40",
	} as const;

	// The bills of one contract, for that bar's month segments.
	const contractBills = (contractId: string) => bills.filter((b) => b.contract_id === contractId);

	const stateLabel = $derived({
		active: $t("timeline.stateActive"),
		ended: $t("timeline.stateCheckedOut"),
		upcoming: $t("timeline.stateUpcoming"),
	});

	// A stay whose agreed end date has passed is still running, so it is not `ended`:
	// the bar keeps its billing fill and the card says what is wrong with it (#397).
	const barLabel = (bar: TimelineBar) => (bar.past_end ? $t("timeline.statePastEnd") : stateLabel[bar.state]);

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
	<!-- Legend above the chart: with many rooms it must not live below the scroll. -->
	<p class="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
		<span class="inline-flex items-center gap-1.5">
			<span class="inline-block size-2.5 rounded-sm bg-emerald-600/85"></span>
			{$t("timeline.legendPaid")}
		</span>
		<span class="inline-flex items-center gap-1.5">
			<span class="inline-block size-2.5 rounded-sm bg-red-500/90"></span>
			{$t("timeline.legendOverdue")}
		</span>
		<span class="inline-flex items-center gap-1.5">
			<span class="inline-block size-2.5 rounded-sm border bg-background"></span>
			{$t("timeline.legendPending")}
		</span>
		<span class="inline-flex items-center gap-1.5">
			<span class="inline-block size-2.5 rounded-sm border border-dashed border-foreground/40"></span>
			{$t("timeline.legendNoBill")}
		</span>
		<span class="inline-flex items-center gap-1.5">
			<span class="inline-block size-2.5 rounded-sm border border-dashed border-primary/50"></span>
			{$t("timeline.legendUpcoming")}
		</span>
		<span class="inline-flex items-center gap-1.5">
			<!-- The same dashed edge the held bar carries at its right end (#397). -->
			<span class="inline-block h-2.5 w-1.5 rounded-sm border-r-2 border-dashed border-destructive/70"></span>
			{$t("timeline.statePastEnd")}
		</span>
		<span class="inline-flex items-center gap-1.5">
			<span class="inline-block h-3 w-px bg-red-600"></span>
			{$t("timeline.today")}
		</span>
		<span class="inline-flex items-center gap-1.5">
			<!-- Bordered like Pending and Upcoming: without an outline the hatch read as
			     an empty gap rather than a swatch. -->
			<span class="inline-block size-2.5 rounded-sm border vacant-hatch-sm"></span>
			{$t("timeline.legendVacant")}
		</span>
	</p>

	<!-- A bar the window cuts keeps a chevron on the cut edge, so a short bar reads as
	     continuing past the window and not as a stay that ends there (#419). -->
	{#snippet edgeMarks(bar: TimelineBar)}
		{#if bar.continues_start}
			<span
				class="pointer-events-none absolute inset-y-0 left-0 z-10 flex w-3 items-center justify-center bg-background/80"
				title={$t("timeline.continuesBefore")}
				data-testid="bar-continues-start"
			>
				<ChevronLeft class="size-3 text-foreground" />
			</span>
		{/if}
		{#if bar.continues_end}
			<span
				class="pointer-events-none absolute inset-y-0 right-0 z-10 flex w-3 items-center justify-center bg-background/80"
				title={$t("timeline.continuesAfter")}
				data-testid="bar-continues-end"
			>
				<ChevronRight class="size-3 text-foreground" />
			</span>
		{/if}
	{/snippet}

	<div class="overflow-x-auto rounded-lg border bg-card">
		<div class="min-w-fit" style={`min-width:${gridPx}px`}>
			<!-- Month header -->
			<div class="flex border-b bg-muted/40 text-xs font-medium text-muted-foreground">
				<div class="sticky left-0 z-20 shrink-0 bg-muted px-3 py-2" style={`width:${namePx}px`}>
					{$t("timeline.room")}
				</div>
				<!-- The strip owns the lane's width, so a month's share is a share of the
				     lane the bars are placed on, not of the whole row. -->
				<div class="flex flex-1" data-slot="month-strip">
					{#each range.months as month, index (month)}
						<div
							data-slot="month-track"
							class="min-w-0 shrink-0 border-l px-2 py-2 text-center"
							style={`flex-basis:${(windowDays[index] / totalDays) * 100}%`}
						>
							{monthLabel(month, $locale)}
						</div>
					{/each}
				</div>
			</div>

			<div class="relative">
				<!-- Current-date line, drawn across every row lane. A fraction of the
				     lane's real width: the month tracks flex-grow, so the lane is
				     wider than months*monthPx on wide screens and a fixed-px offset
				     would put the line on the wrong date. -->
				{#if todayPosition !== null}
					<div
						class="pointer-events-none absolute bottom-0 top-0 z-10 w-px bg-red-600"
						style={`left:calc(${namePx}px + (100% - ${namePx}px) * ${todayPosition / 100})`}
						aria-hidden="true"
						data-testid="today-marker"
					>
						<span class="absolute left-1 top-0 rounded-b bg-red-600 px-1 text-[10px] font-medium leading-4 text-white"
							>{$t("timeline.today")}</span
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
								<span class="text-xs font-normal text-muted-foreground">
									{item.occupancy.pct}% ({item.occupancy.occupied}/{item.occupancy.total})
								</span>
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
								<span class="font-normal">{item.occupancy.pct}% ({item.occupancy.occupied}/{item.occupancy.total})</span
								>
							</div>
						</div>
					{:else}
						<!-- Level 3: the deepest indent, regular text, on the card background.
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
								class="relative h-9 flex-1 {isVacantNow(item.row) ? 'vacant-hatch' : ''}"
								role="img"
								aria-label={`${item.row.room_name} occupancy`}
							>
								{#each item.row.bars as bar (bar.contract_id)}
									{@const summary = billingFor(bar.contract_id)}
									{@const segments = barSegments(bar, contractBills(bar.contract_id), today)}
									{@const zones = segmentZones(segments)}
									{#if bar.state === "upcoming"}
										<Tooltip.Root>
											<Tooltip.Trigger
												class="absolute top-1.5 bottom-1.5 flex items-center overflow-hidden px-1.5 whitespace-nowrap text-xs {barClass[
													bar.state
												]}"
												style={`left:${bar.left_pct}%;width:${bar.width_pct}%;min-width:2px`}
												data-testid="occupancy-bar"
												data-renter={bar.renter_name}
												data-bar-state={bar.state}
												data-billing="none"
											>
												{@render edgeMarks(bar)}
												<!-- No bill can exist before check-in: the dashed outline sits as an
												inset overlay, so this bar stays exactly as tall as the others. -->
												<span class="pointer-events-none absolute inset-0 {insetOutline.bar}" aria-hidden="true"></span>
											</Tooltip.Trigger>
											<Tooltip.Content
												class="w-96 max-w-96 border bg-card p-0 text-left text-foreground shadow-md"
												arrowClasses={tooltipArrow}
											>
												<div class="w-full space-y-2 p-4 text-xs">
													<div class="flex items-center justify-between gap-2">
														<span class="text-sm font-semibold">{bar.renter_name}</span>
														<span
															class="rounded-sm bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
															>{barLabel(bar)}</span
														>
													</div>
													<div class="text-muted-foreground">
														{$t("timeline.checkIn", { values: { date: dateLabel(bar.start, $locale) } })}
													</div>
												</div>
											</Tooltip.Content>
										</Tooltip.Root>
									{:else}
										<div
											class="absolute top-1.5 bottom-1.5 flex items-center overflow-hidden px-1.5 whitespace-nowrap text-xs {barClass[
												bar.state
											]}"
											style={`left:${bar.left_pct}%;width:${bar.width_pct}%;min-width:2px`}
											data-testid="occupancy-bar"
											data-renter={bar.renter_name}
											data-bar-state={bar.state}
											data-billing={paymentState(summary)}
										>
											{@render edgeMarks(bar)}
											<!-- One hover zone per billing: a bill's slices share a single card,
											so hovering any color of that billing tells one story. Each zone after
											the first steps 3px right of the billing boundary, so a gap of the band
											shows between billings: a border sat on the fill and read as part of
											it, so the billings blurred together (#419). -->
											{#each zones as zone (zone.left_pct)}
												<Tooltip.Root>
													<Tooltip.Trigger
														class="absolute inset-y-0"
														style={zone.left_pct > 0
															? `left:calc(${zone.left_pct}% + 3px);width:calc(${zone.width_pct}% - 3px)`
															: `left:${zone.left_pct}%;width:${zone.width_pct}%`}
														data-testid="bar-segment"
														data-kind={zone.kind}
													>
														{#each zone.pieces as piece (piece.left)}
															<span
																class="absolute inset-y-0 {piece.kind === 'paid'
																	? 'bg-emerald-600/85'
																	: piece.kind === 'overdue'
																		? 'bg-red-500/90'
																		: 'bg-transparent'}"
																style={`left:${piece.left}%;width:${piece.width}%`}
																aria-hidden="true"
															></span>
														{/each}
														{#if zone.bill === null}
															<!-- No bill yet: an inset dashed outline over the white fill. -->
															<span
																class="pointer-events-none absolute inset-0 {insetOutline.unbilled}"
																aria-hidden="true"
															></span>
														{:else if zone.bill.balance > 0 && zone.bill.due_date > today}
															<!-- The bill exists but is not due yet — unpaid or partially paid,
															not a tunggakan: an inset solid outline over the billing. -->
															<span
																class="pointer-events-none absolute inset-0 {insetOutline.pending}"
																aria-hidden="true"
															></span>
														{/if}
													</Tooltip.Trigger>
													<Tooltip.Content
														class="w-96 max-w-96 border bg-card p-0 text-left text-foreground shadow-md"
														arrowClasses={tooltipArrow}
													>
														<div class="w-full space-y-2 p-4 text-xs">
															<!-- Who the bar belongs to and what state the stay is in: a closed
															stay can end inside its cycle, and the card must say so, or the
															paid slice reads cut off against the cycle it names (#419). -->
															<div class="flex items-center justify-between gap-2">
																<span class="text-sm font-semibold">{bar.renter_name}</span>
																<span
																	class="rounded-sm bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
																	>{barLabel(bar)}</span
																>
															</div>
															<div class="flex items-center justify-between gap-2">
																<span class="text-sm font-semibold">
																	{zone.bill
																		? $t("timeline.billFor", {
																				values: {
																					period: periodLabel(zone.bill.period, $locale, $t("common.allMonths")),
																				},
																			})
																		: $t("timeline.noBillYet")}
																</span>
																{#if zone.bill}
																	<span
																		class="rounded-sm bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
																		>{$t(`status.bill.${zone.bill.status}`)}</span
																	>
																{/if}
															</div>
															<!-- The stay the bar paints, from its real check-in to its own end:
															a closed stay names its leaving day, an open one its plan, and one
															that still runs says so instead of a day it never ends on. -->
															<div class="flex justify-between gap-3 text-muted-foreground">
																<span class="whitespace-nowrap">{$t("timeline.stayRange")}</span>
																<span class="whitespace-nowrap">
																	{bar.stay_end
																		? dateRangeLabel(bar.contract_start, bar.stay_end, $locale)
																		: `${dateLabel(bar.contract_start, $locale)} – ${$t("timeline.stayOpen")}`}
																</span>
															</div>
															<!-- The dates the slice covers: its billing cycle, labelled so it
															never reads as the stay's own range. -->
															<div class="flex justify-between gap-3 text-muted-foreground">
																<span class="whitespace-nowrap">
																	{zone.bill ? $t("timeline.cycleRange") : $t("timeline.unbilledRange")}
																</span>
																<span class="whitespace-nowrap">
																	{dateRangeLabel(zone.cycle_start, zone.cycle_end, $locale)}
																</span>
															</div>
															{#if zone.bill}
																<div class="space-y-1.5 border-t pt-2">
																	<div class="flex justify-between gap-2">
																		<span class="text-muted-foreground">{$t("field.amount")}</span>
																		<span class="font-medium">{formatIDR(zone.bill.amount)}</span>
																	</div>
																	<div class="flex justify-between gap-2">
																		<span class="text-muted-foreground">{$t("field.due")}</span>
																		<span>{dateLabel(zone.bill.due_date, $locale)}</span>
																	</div>
																	<div class="flex justify-between gap-2">
																		<span class="text-muted-foreground">{$t("field.balance")}</span>
																		<span class="font-medium {zone.bill.balance > 0 ? 'text-destructive' : ''}">
																			{formatIDR(zone.bill.balance)}
																		</span>
																	</div>
																</div>
															{/if}
														</div>
													</Tooltip.Content>
												</Tooltip.Root>
											{/each}
											<!-- The renter name gets its own surface instead of white text over
											whatever the segments happen to paint: white on the paid fill measured
											3.07:1, and where a name outran its last segment it sat on the light
											card at 1:1 — invisible. A chip of the page surface under the theme's
											own foreground measures 20:1 in both themes. pointer-events-none so
											segment hovers work everywhere (the e2e hang was a label intercepting
											them). -->
											<span
												class="pointer-events-none relative z-10 max-w-full truncate bg-background px-1 text-foreground"
												>{bar.renter_name}</span
											>
											{#if bar.past_end}
												<!-- The stay runs past its plan: a dashed edge at the bar's right end, which
												is today and not the date the owner agreed. -->
												<span
													class="pointer-events-none absolute inset-y-0 right-0 w-1.5 border-r-2 border-dashed border-destructive/70"
													aria-hidden="true"
												></span>
											{/if}
											{#if bar.state === "ended"}
												<!-- Checkout marker: a darker tick at the bar's right edge,
											which for an ended bar is the checkout date. -->
												<span class="absolute inset-y-0 right-0 w-1 bg-current opacity-50" aria-hidden="true"></span>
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
{/if}
