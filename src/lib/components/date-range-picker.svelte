<script lang="ts">
	import { CalendarDate, getLocalTimeZone, type DateValue } from "@internationalized/date";
	import * as Popover from "$lib/components/ui/popover";
	import { RangeCalendar } from "$lib/components/ui/range-calendar";
	import { businessToday } from "$lib/stores/auth.svelte";
	import { locale, t } from "svelte-i18n";
	import { calendarTag, intlTag } from "$lib/i18n";
	import CalendarDaysIcon from "@lucide/svelte/icons/calendar-days";

	// Two-ended date range in one calendar: the first click starts the range, the
	// second ends it. `from`/`to` are YYYY-MM-DD strings and only change once the
	// range is complete, so a filter never fires on a half-finished selection.
	let {
		from = $bindable(""),
		to = $bindable(""),
		open = $bindable(false),
		class: klass = "",
		id = undefined,
	}: {
		from?: string;
		to?: string;
		/** Lets the page open the calendar from another control (the range menu). */
		open?: boolean;
		class?: string;
		id?: string;
	} = $props();

	function isoToCal(iso: string): CalendarDate | undefined {
		if (!iso) return undefined;
		const [y, m, d] = iso.split("-").map(Number);
		return new CalendarDate(y, m, d);
	}

	const ym = (n: number) => String(n).padStart(2, "0");
	const calToIso = (d: DateValue) => `${d.year}-${ym(d.month)}-${ym(d.day)}`;

	// The calendar's own selection, so a started range is visible before it ends.
	let picked = $state<{ start: DateValue | undefined; end: DateValue | undefined }>({
		start: undefined,
		end: undefined,
	});
	let synced = "";

	// A preset (or the initial window) moves the calendar with it.
	$effect(() => {
		const key = `${from}|${to}`;
		if (synced === key) return;
		synced = key;
		picked = { start: isoToCal(from), end: isoToCal(to) };
	});

	// Publish only a complete range.
	$effect(() => {
		if (!picked.start || !picked.end) return;
		const nextFrom = calToIso(picked.start);
		const nextTo = calToIso(picked.end);
		if (nextFrom !== from) from = nextFrom;
		if (nextTo !== to) to = nextTo;
	});

	const fmt = $derived(new Intl.DateTimeFormat(intlTag($locale), { day: "2-digit", month: "short", year: "numeric" }));
	// An empty range opens on the business month, not the browser's (#224).
	const businessDate = $derived(isoToCal($businessToday ?? ""));
	const label = $derived.by(() => {
		const start = isoToCal(from);
		const end = isoToCal(to);
		if (!start || !end) return $t("picker.pickRange");
		return `${fmt.format(start.toDate(getLocalTimeZone()))} – ${fmt.format(end.toDate(getLocalTimeZone()))}`;
	});
</script>

<Popover.Root bind:open>
	<Popover.Trigger
		data-slot="date-range-trigger"
		data-testid="date-range-trigger"
		class="inline-flex h-8 shrink-0 items-center justify-start gap-2 rounded-none border border-input bg-background px-3 text-sm transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none data-[state=open]:bg-accent {klass}"
	>
		<CalendarDaysIcon class="size-4 opacity-50" />
		<span class="whitespace-nowrap">{label}</span>
	</Popover.Trigger>
	<Popover.Content align="end" class="w-auto max-w-[calc(100vw-2rem)] overflow-x-auto p-0">
		<RangeCalendar
			data-slot="range-calendar"
			bind:value={picked}
			numberOfMonths={2}
			class="[--cell-size:--spacing(8)]"
			captionLayout="dropdown"
			placeholder={isoToCal(from) ?? businessDate}
			locale={calendarTag($locale)}
		/>
	</Popover.Content>
</Popover.Root>
