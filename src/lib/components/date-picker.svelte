<script lang="ts">
	import { CalendarDate, getLocalTimeZone, type DateValue } from "@internationalized/date";
	import * as Popover from "$lib/components/ui/popover";
	import { Calendar } from "$lib/components/ui/calendar";
	import { businessToday } from "$lib/stores/auth.svelte";
	import { locale, t } from "svelte-i18n";
	import { calendarTag, intlTag } from "$lib/i18n";
	import CalendarDaysIcon from "@lucide/svelte/icons/calendar-days";
	import XIcon from "@lucide/svelte/icons/x";

	let {
		value = $bindable(""),
		placeholder,
		class: klass = "",
		id = undefined,
		clearable = false,
	}: { value?: string; placeholder?: string; class?: string; id?: string; clearable?: boolean } = $props();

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
	<!-- The clear control is a sibling of the trigger, not a child: a button inside a
	     button is invalid, and the trigger keeps its own role and keyboard path. -->
	<div class="relative">
		<Popover.Trigger
			data-slot="date-picker-trigger"
			{id}
			class="inline-flex h-10 w-full items-center justify-start gap-2 rounded-md border border-input bg-background px-3 text-sm shadow-sm transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring data-[state=open]:bg-accent {clearable &&
			selected
				? 'pr-9'
				: ''} {klass}"
		>
			<CalendarDaysIcon class="size-4 opacity-50" />
			<span class={selected ? "" : "text-muted-foreground"}>
				{selected ? fmt.format(selected.toDate(getLocalTimeZone())) : (placeholder ?? $t("picker.pickDate"))}
			</span>
		</Popover.Trigger>
		{#if clearable && selected}
			<button
				type="button"
				data-slot="date-picker-clear"
				aria-label={$t("picker.clearDate")}
				title={$t("picker.clearDate")}
				class="absolute top-1/2 right-2 -translate-y-1/2 rounded-sm p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
				onclick={() => (value = "")}
			>
				<XIcon class="size-4" />
			</button>
		{/if}
	</div>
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
