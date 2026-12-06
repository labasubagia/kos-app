<script lang="ts">
	import { CalendarDate, getLocalTimeZone, type DateValue } from "@internationalized/date";
	import * as Popover from "$lib/components/ui/popover";
	import { Calendar } from "$lib/components/ui/calendar";
	import { businessToday } from "$lib/stores/auth.svelte";
	import { locale, t } from "svelte-i18n";
	import { calendarTag, intlTag } from "$lib/i18n";
	import CalendarDaysIcon from "@lucide/svelte/icons/calendar-days";

	let {
		value = $bindable(""),
		placeholder,
		class: klass = "",
		id = undefined,
	}: { value?: string; placeholder?: string; class?: string; id?: string } = $props();

	function isoToCal(iso: string): CalendarDate | undefined {
		if (!iso) return undefined;
		const [y, m, d] = iso.split("-").map(Number);
		return new CalendarDate(y, m, d);
	}
	const ym = (n: number) => String(n).padStart(2, "0");

	const selected = $derived(isoToCal(value));
	// An empty field opens on the business month, not the browser's (#224).
	const businessDate = $derived(isoToCal($businessToday ?? ""));

	function choose(d: DateValue | undefined) {
		value = d ? `${d.year}-${ym(d.month)}-${ym(d.day)}` : "";
	}

	const fmt = $derived(
		new Intl.DateTimeFormat(intlTag($locale), {
			day: "2-digit",
			month: "short",
			year: "numeric",
		}),
	);
</script>

<Popover.Root>
	<Popover.Trigger
		data-slot="date-picker-trigger"
		{id}
		class="inline-flex h-10 w-full items-center justify-start gap-2 rounded-md border border-input bg-background px-3 text-sm shadow-sm transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring data-[state=open]:bg-accent {klass}"
	>
		<CalendarDaysIcon class="size-4 opacity-50" />
		<span class={selected ? "" : "text-muted-foreground"}>
			{selected ? fmt.format(selected.toDate(getLocalTimeZone())) : (placeholder ?? $t("picker.pickDate"))}
		</span>
	</Popover.Trigger>
	<Popover.Content align="start" class="w-auto p-0">
		<Calendar
			type="single"
			value={selected}
			onValueChange={choose}
			placeholder={selected ?? businessDate}
			locale={calendarTag($locale)}
		/>
	</Popover.Content>
</Popover.Root>
