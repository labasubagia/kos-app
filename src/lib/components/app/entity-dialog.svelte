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
	import type { Snippet } from "svelte";

	let {
		open = $bindable(false),
		title,
		description,
		error = "",
		submitting = false,
		isEdit = false,
		saveLabel = "Save",
		createLabel = "Create",
		size = "md",
		layout = "grid",
		onsubmit,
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
		size?: "md" | "lg";
		layout?: "grid" | "form";
		onsubmit: () => void;
		fields: Snippet;
	} = $props();

	const width = $derived(size === "lg" ? "sm:max-w-lg" : "sm:max-w-md");
	const label = $derived(submitting ? "Saving…" : isEdit ? saveLabel : createLabel);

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
							<Button variant="outline" type="button" {...props}>Cancel</Button>
						{/snippet}
					</DialogClose>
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
				<Button variant="outline" onclick={() => (open = false)}>Cancel</Button>
				<Button onclick={onsubmit} disabled={submitting}>{label}</Button>
			</DialogFooter>
		{/if}
	</DialogContent>
</Dialog>
