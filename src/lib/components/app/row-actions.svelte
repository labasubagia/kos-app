<script lang="ts" module>
	import type { Component } from "svelte";

	/**
	 * One action on a table row. `label` is the hover tooltip; `ariaLabel` defaults
	 * to it, so the visible hint and the accessible name cannot drift apart.
	 */
	export type RowAction = {
		label: string;
		/** Accessible name when it should be more specific than the tooltip. */
		ariaLabel?: string;
		icon: Component;
		/** Extra classes for the icon, e.g. `animate-spin` for a busy state. */
		iconClass?: string;
		onclick?: (event: MouseEvent) => void;
		/** Renders a link instead of a button: navigation actions keep their semantics. */
		href?: string;
		tone?: "default" | "destructive";
		disabled?: boolean;
	};

	// A row is `count` 32px buttons with a 4px `gap-1` between them, inside the
	// cell's own horizontal padding. Widths are literal class names because
	// Tailwind reads them from source, and `border-box` means the cell padding is
	// part of the width: `default` assumes `px-3` (the table default), `compact`
	// assumes `px-1.5` (the dense bills table, which keeps its own rhythm).
	const ACTION_WIDTH: Record<"default" | "compact", Record<number, string>> = {
		default: { 1: "w-14", 2: "w-24", 3: "w-32", 4: "w-44" },
		compact: { 1: "w-12", 2: "w-21", 3: "w-30", 4: "w-39" },
	};

	/** Width class for the actions `<th>`, matching the buttons rendered in the row.
	 * `py-0` keeps the 32px buttons from driving the row taller than the shared
	 * `h-10` rhythm; `align-middle` on the cell centers them in it. */
	export function actionsColumnClass(count: number, padding: "default" | "compact" = "default"): string {
		const widths = ACTION_WIDTH[padding];
		const width = widths[Math.min(Math.max(count, 1), 4)] ?? widths[4];
		return `${width} py-0 text-right`;
	}
</script>

<script lang="ts">
	import { cn } from "$lib/utils.js";
	import { Button } from "$lib/components/ui/button/index.js";
	import * as Tooltip from "$lib/components/ui/tooltip/index.js";

	let { actions = [] }: { actions: RowAction[] } = $props();

	// Quiet icons that darken on hover, so the one destructive action is the only
	// coloured thing in the row.
	const triggerClass = "text-muted-foreground";
	const destructiveClass = "text-destructive hover:bg-destructive/10 hover:text-destructive";
</script>

<div class="-my-1 flex items-center justify-end gap-1">
	{#each actions as action, index (index)}
		<Tooltip.Root>
			<Tooltip.Trigger>
				{#snippet child({ props })}
					<!-- A disabled control fires no pointer events, so the tooltip cannot
					     open there; the native `title` covers that case and is dropped
					     everywhere else to avoid showing two hints at once. -->
					<Button
						{...props}
						variant="ghost"
						size="icon-sm"
						href={action.href}
						disabled={action.disabled}
						onclick={action.onclick}
						aria-label={action.ariaLabel ?? action.label}
						title={action.disabled ? action.label : undefined}
						class={cn(triggerClass, action.tone === "destructive" && destructiveClass)}
					>
						<action.icon class={action.iconClass} />
					</Button>
				{/snippet}
			</Tooltip.Trigger>
			<Tooltip.Content>{action.label}</Tooltip.Content>
		</Tooltip.Root>
	{/each}
</div>
