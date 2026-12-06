<script lang="ts">
	// The shell every simple CRUD dialog on the list pages repeats: header, field
	// grid, inline form error, and a Cancel + Save/Create footer with the submitting
	// state. Pages keep their own fields, validation and submit handler.
	//
	// Two layouts are kept because the pages genuinely differ: `grid` (a plain
	// `div` with the dialog's buttons) and `form` (a `<form onsubmit>`, so Enter
	// submits, with `space-y-4` and a `Dialog.Close` cancel).
	import {
		Dialog,
		DialogContent,
		DialogDescription,
		DialogFooter,
		DialogHeader,
		DialogTitle,
		DialogClose,
	} from "$lib/components/ui/dialog/index.js";
	import { Button } from "$lib/components/ui/button";
	import { t } from "svelte-i18n";
	import type { Snippet } from "svelte";

	let {
		open = $bindable(false),
		title,
		description,
		error = "",
		submitting = false,
		isEdit = false,
		saveLabel,
		createLabel,
		secondaryLabel = "",
		secondaryDisabled = false,
		size = "md",
		layout = "grid",
		onsubmit,
		/** Runs `secondaryLabel`; the dialog stays open - the caller decides. */
		onsecondary,
		fields,
	}: {
		open?: boolean;
		title: string;
		description: string;
		/** Message under the fields; empty hides the line. */
		error?: string;
		submitting?: boolean;
		isEdit?: boolean;
		saveLabel?: string;
		createLabel?: string;
		/** A second action beside Save, e.g. "Save and add another" (#178). */
		secondaryLabel?: string;
		secondaryDisabled?: boolean;
		size?: "md" | "lg";
		layout?: "grid" | "form";
		onsubmit: () => void;
		/** Runs `secondaryLabel`; the dialog stays open - the caller decides. */
		onsecondary?: () => void;
		fields: Snippet;
	} = $props();

	const width = $derived(size === "lg" ? "sm:max-w-lg" : "sm:max-w-md");
	const label = $derived(
		submitting ? $t("common.saving") : isEdit ? (saveLabel ?? $t("common.save")) : (createLabel ?? $t("common.create")),
	);

	function submit(event: SubmitEvent) {
		event.preventDefault();
		onsubmit();
	}
</script>

<Dialog bind:open>
	<DialogContent class={width}>
		<DialogHeader>
			<DialogTitle>{title}</DialogTitle>
			<DialogDescription>{description}</DialogDescription>
		</DialogHeader>

		{#if layout === "form"}
			<form onsubmit={submit} class="space-y-4">
				{@render fields()}
				{#if error}
					<p class="text-sm text-destructive">{error}</p>
				{/if}
				<DialogFooter>
					<DialogClose>
						{#snippet child({ props })}
							<Button variant="outline" type="button" {...props}>{$t("common.cancel")}</Button>
						{/snippet}
					</DialogClose>
					{#if secondaryLabel}
						<!-- type="button", never submit: Enter must still run the primary action. -->
						<Button
							variant="outline"
							type="button"
							disabled={submitting || secondaryDisabled}
							onclick={() => onsecondary?.()}>{secondaryLabel}</Button
						>
					{/if}
					<Button type="submit" disabled={submitting}>{label}</Button>
				</DialogFooter>
			</form>
		{:else}
			<div class="grid gap-4">
				{@render fields()}
				{#if error}
					<p class="text-sm text-destructive">{error}</p>
				{/if}
			</div>
			<DialogFooter>
				<Button variant="outline" onclick={() => (open = false)}>{$t("common.cancel")}</Button>
				{#if secondaryLabel}
					<Button variant="outline" disabled={submitting || secondaryDisabled} onclick={() => onsecondary?.()}
						>{secondaryLabel}</Button
					>
				{/if}
				<Button onclick={onsubmit} disabled={submitting}>{label}</Button>
			</DialogFooter>
		{/if}
	</DialogContent>
</Dialog>
