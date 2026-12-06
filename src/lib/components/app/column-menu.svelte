<script lang="ts">
	import { onMount } from "svelte";
	import { Check, Square, RotateCcw, Columns3 } from "@lucide/svelte";
	import { t } from "svelte-i18n";
	import { Popover, PopoverContent, PopoverTrigger } from "$lib/components/ui/popover/index.js";
	import { Badge } from "$lib/components/ui/badge/index.js";
	import { Button } from "$lib/components/ui/button/index.js";
	import * as Tooltip from "$lib/components/ui/tooltip/index.js";

	interface ColumnOption {
		key: string;
		label: string;
		// A locked column (usually the row's identifier) can never be hidden, so a
		// table always keeps something to recognise its rows by.
		locked?: boolean;
		// Where a column is visible only above a breakpoint, say so: the toggle is
		// honest about what the reader will actually see.
		hint?: string;
	}

	let {
		visible = $bindable<Record<string, boolean>>({}),
		options = [],
		storageKey = "",
	}: {
		visible: Record<string, boolean>;
		options: ColumnOption[];
		storageKey?: string;
	} = $props();

	// The columns tooltip and its popover share the trigger button; both are
	// controlled so one layer closes before the other opens (see the markup).
	let tipOpen = $state(false);
	let menuOpen = $state(false);

	const hiddenCount = $derived(options.filter((o) => !o.locked && visible[o.key] === false).length);
	const isShown = (key: string) => visible[key] !== false;

	// Stored preferences are applied after mount (localStorage is browser-only) and
	// saved back on every change. Writes start only once the read has finished, so
	// the defaults cannot overwrite preferences on the first render.
	let ready = $state(false);

	onMount(() => {
		if (storageKey) {
			try {
				const raw = localStorage.getItem(storageKey);
				if (raw) {
					const stored = JSON.parse(raw) as Record<string, unknown>;
					const next = { ...visible };
					for (const opt of options) {
						const value = stored[opt.key];
						if (typeof value === "boolean") next[opt.key] = value;
					}
					visible = next;
				}
			} catch {
				// Corrupt or unavailable storage: fall back to showing every column.
			}
		}
		ready = true;
	});

	$effect(() => {
		const snapshot = { ...visible };
		if (!ready || !storageKey) return;
		try {
			localStorage.setItem(storageKey, JSON.stringify(snapshot));
		} catch {
			// A full or blocked storage just means the choice is not remembered.
		}
	});

	function toggle(opt: ColumnOption) {
		if (opt.locked) return;
		visible = { ...visible, [opt.key]: visible[opt.key] === false };
	}

	function showAll() {
		visible = { ...visible, ...Object.fromEntries(options.map((o) => [o.key, true])) };
	}
</script>

<Popover>
	<PopoverTrigger>
		{#snippet child({ props: popoverProps })}
			<Tooltip.Root>
				<Tooltip.Trigger>
					{#snippet child({ props: tooltipProps })}
						<!-- Icon-only with a hover tooltip, like the row actions; the
						     hidden column count rides as a small superscript badge. The
						     popover trigger owns the click, so its props spread last. -->
						<Button
							variant="outline"
							size="icon-sm"
							{...tooltipProps}
							{...popoverProps}
							class="relative"
							aria-label={$t("list.columns.button")}
						>
							<Columns3 class="h-4 w-4" />
							{#if hiddenCount > 0}
								<Badge variant="secondary" class="absolute -top-1 -right-1 h-4 min-w-4 px-1 text-[10px] leading-none">
									{hiddenCount}
								</Badge>
							{/if}
						</Button>
					{/snippet}
				</Tooltip.Trigger>
				{#if !menuOpen}
					<Tooltip.Content>{$t("list.columns.button")}</Tooltip.Content>
				{/if}
			</Tooltip.Root>
		{/snippet}
	</PopoverTrigger>
	<PopoverContent class="w-64 p-2" side="bottom" align="end">
		<p class="px-2 py-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{$t("list.columns.show")}</p>
		<div class="space-y-0.5">
			{#each options as opt (opt.key)}
				<button
					type="button"
					role="checkbox"
					aria-checked={isShown(opt.key)}
					disabled={opt.locked}
					title={opt.locked ? $t("list.columns.alwaysShown", { values: { label: opt.label } }) : undefined}
					class="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-accent disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent"
					onclick={() => toggle(opt)}
				>
					{#if isShown(opt.key)}
						<Check class="h-3.5 w-3.5 text-primary" />
					{:else}
						<Square class="h-3.5 w-3.5 text-muted-foreground" />
					{/if}
					<span class="flex-1">{opt.label}</span>
					{#if opt.hint}
						<span class="text-xs text-muted-foreground">{opt.hint}</span>
					{/if}
					{#if opt.locked}
						<span class="text-xs text-muted-foreground">{$t("list.columns.fixed")}</span>
					{/if}
				</button>
			{/each}
		</div>
		{#if hiddenCount > 0}
			<div class="mt-2 border-t pt-2">
				<button
					type="button"
					class="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-sm hover:bg-accent"
					onclick={showAll}
				>
					<span>{$t("list.columns.showAll")}</span>
					<RotateCcw class="h-3.5 w-3.5 text-muted-foreground" />
				</button>
			</div>
		{/if}
	</PopoverContent>
</Popover>
