<svelte:head><title>Renters</title></svelte:head>

<script lang="ts">
	import { onMount } from "svelte";
	import { Plus, Pencil, Trash2, Filter, X, Info } from "@lucide/svelte";
	import { tenant } from "$lib/stores/auth.svelte";
	import { createRenter, listRenterFilterOptions, listRentersPage, removeRenter, updateRenter } from "$lib/db";
	import * as Table from "$lib/components/ui/table";
	import * as Dialog from "$lib/components/ui/dialog";
	import * as Input from "$lib/components/ui/input";
	import * as Label from "$lib/components/ui/label";
	import { Button } from "$lib/components/ui/button";
	import { toast } from "svelte-sonner";
	import { Skeleton } from "$lib/components/ui/skeleton";
	import { Popover, PopoverContent, PopoverTrigger } from "$lib/components/ui/popover/index.js";
	import { Badge } from "$lib/components/ui/badge/index.js";
	import { FilterCombobox } from "$lib/components/ui/combobox/index.js";
	import { type SortState } from "$lib/sorting";
	import SortMenu from "$lib/components/ui/sort-menu.svelte";
	import ColumnMenu from "$lib/components/ui/column-menu.svelte";
	import RenterDetailDialog from "$lib/components/renter-detail-dialog.svelte";
	import TablePagination from "$lib/components/ui/table-pagination.svelte";
	import { DEFAULT_PAGE_SIZE, clampPage } from "$lib/list-query";
	import { formatIDR } from "$lib/logic/bills";
	import { debouncedValue } from "$lib/debounced.svelte";

	// A row of v_renters_list: the renter plus its arrears figures, aggregated in
	// Postgres (docs/03-data-model.md).
	interface Renter {
		id: string;
		name: string;
		phone: string;
		email: string | null;
		nik: string | null;
		notes: string | null;
		arrears_total: number;
		arrears_count: number;
	}

	let renters = $state<Renter[]>([]);
	let total = $state(0);
	let page = $state(1);
	let pageSize = $state(DEFAULT_PAGE_SIZE);
	let loading = $state(true);
	// Name/email/NIK values for the filter menus, independent of the current page.
	let filterOptions = $state<{ name: string; email: string | null; nik: string | null }[]>([]);

	let formOpen = $state(false);
	let editingId = $state<string | null>(null);
	let saving = $state(false);
	let formError = $state("");

	let name = $state("");
	let phone = $state("");
	let email = $state("");
	let nik = $state("");
	let notes = $state("");

	let deleting = $state<Renter | null>(null);
	let confirmingDelete = $state(false);

	// ---- filter/sort ----
	type SortKey = "name" | "phone" | "email" | "nik" | "arrears";
	const SORT_OPTIONS: { key: SortKey; label: string; dir?: SortState<SortKey>["dir"] }[] = [
		{ key: "name", label: "Name" },
		// Who owes most comes first: the owner's next call, not the alphabet.
		{ key: "arrears", label: "Arrears", dir: "desc" },
		{ key: "phone", label: "Phone" },
		{ key: "email", label: "Email" },
		{ key: "nik", label: "NIK" }
	];

	// ---- column visibility + detail ----
	const COLUMNS = [
		{ key: "name", label: "Name", locked: true },
		{ key: "arrears", label: "Arrears" },
		{ key: "phone", label: "Phone" },
		{ key: "email", label: "Email" },
		{ key: "nik", label: "NIK" },
		{ key: "notes", label: "Notes" }
	];
	let visible = $state<Record<string, boolean>>({
		name: true,
		arrears: true,
		phone: true,
		email: true,
		nik: true,
		notes: true
	});
	let detail = $state<Renter | null>(null);
	// Data columns still shown, plus the always-visible actions column.
	const columnCount = $derived(1 + COLUMNS.filter((c) => visible[c.key] !== false).length);
	let filterName = $state("");
	let filterEmail = $state("");
	let filterNik = $state("");
	let filterNotes = $state("");
	// "arrears" / "clear" (v_renters_list.arrears_status); empty is every renter.
	let filterArrears = $state("");
	let sorts = $state<SortState<SortKey>[]>([]);

	// Text inputs are debounced so typing does not fire one query per key.
	let nameInput = $state("");
	let notesInput = $state("");
	const searchName = debouncedValue(() => nameInput);
	const searchNotes = debouncedValue(() => notesInput);

	const emailOptions = $derived(
		[...new Set(filterOptions.map((r) => r.email).filter((v): v is string => !!v))].toSorted()
	);
	const nikOptions = $derived(
		[...new Set(filterOptions.map((r) => r.nik).filter((v): v is string => !!v))].toSorted()
	);

	function hasActiveFilters() {
		return (
			searchName() !== "" ||
			filterEmail !== "" ||
			filterNik !== "" ||
			searchNotes() !== "" ||
			filterArrears !== ""
		);
	}

	function clearFilters() {
		nameInput = "";
		filterEmail = "";
		filterNik = "";
		notesInput = "";
		filterArrears = "";
	}

	const query = $derived({
		page,
		pageSize,
		name: searchName(),
		email: filterEmail,
		nik: filterNik,
		notes: searchNotes(),
		arrears: filterArrears,
		sorts
	});

	// Only the newest response may touch `renters`, so a slow query cannot
	// overwrite a newer one.
	let listSeq = 0;

	async function loadList(next: typeof query) {
		const seq = ++listSeq;
		try {
			const { data, count, error } = await listRentersPage({
				name: next.name,
				email: next.email,
				nik: next.nik,
				notes: next.notes,
				arrears: next.arrears,
				sorts: next.sorts,
				page: next.page,
				pageSize: next.pageSize
			});
			if (seq !== listSeq) return;
			if (error) {
				toast.error(error.message);
				return;
			}
			renters = (data as Renter[]) ?? [];
			total = count ?? 0;
			if (renters.length === 0 && total > 0 && next.page > 1) {
				page = clampPage(next.page, total, next.pageSize);
			}
		} finally {
			if (seq === listSeq) loading = false;
		}
	}

	async function loadFilterOptions() {
		const { data } = await listRenterFilterOptions();
		filterOptions = (data ?? []) as typeof filterOptions;
	}

	$effect(() => {
		void loadList(query);
	});

	// A filter or sort change starts again from the first page.
	const filterSignature = $derived(
		JSON.stringify([searchName(), filterEmail, filterNik, searchNotes(), filterArrears, sorts])
	);
	let lastSignature = "";
	$effect(() => {
		if (filterSignature === lastSignature) return;
		lastSignature = filterSignature;
		// Only the filter/sort inputs are read here, so paging never re-triggers this.
		page = 1;
	});

	function openCreate() {
		editingId = null;
		name = "";
		phone = "";
		email = "";
		nik = "";
		notes = "";
		formError = "";
		formOpen = true;
	}

	// The editable fields only: the detail dialog carries no arrears figures.
	function openEdit(r: Omit<Renter, "arrears_total" | "arrears_count">) {
		editingId = r.id;
		name = r.name;
		phone = r.phone;
		email = r.email ?? "";
		nik = r.nik ?? "";
		notes = r.notes ?? "";
		formError = "";
		formOpen = true;
	}

	async function save() {
		const trimmedName = name.trim();
		const trimmedPhone = phone.trim();
		if (!trimmedName || !trimmedPhone) {
			formError = "Name and phone are required.";
			return;
		}
		if (trimmedPhone.length > 20) {
			formError = "Phone must be at most 20 characters.";
			return;
		}
		const tenantId = $tenant?.tenantId;
		if (!tenantId) {
			formError = "No workspace selected.";
			return;
		}
		const payload = {
			tenant_id: tenantId,
			name: trimmedName,
			phone: trimmedPhone,
			email: email.trim() || null,
			nik: nik.trim() || null,
			notes: notes.trim() || null,
		};
		saving = true;
		try {
			const { error } = editingId
				? await updateRenter(editingId, payload)
				: await createRenter(payload);
			if (error) {
				formError = error.message;
				return;
			}
			formOpen = false;
			toast.success(editingId ? "Renter updated" : "Renter created");
			await Promise.all([loadList(query), loadFilterOptions()]);
		} finally {
			saving = false;
		}
	}

	async function confirmDelete() {
		if (!deleting) return;
		confirmingDelete = true;
		const { error } = await removeRenter(deleting.id);
		confirmingDelete = false;
		if (error) {
			deleting = null;
			if (error.code === "23503") {
				toast.error("Cannot delete this renter because they are referenced by a contract.");
			} else {
				toast.error(error.message);
			}
			return;
		}
		deleting = null;
		toast.success("Renter deleted");
		await Promise.all([loadList(query), loadFilterOptions()]);
	}

	onMount(() => {
		void loadFilterOptions();
	});
</script>

<div class="space-y-6">
	<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
		<div>
			<h1 class="text-3xl font-bold tracking-tight">Renters</h1>
			<p class="text-sm text-muted-foreground">Manage people renting rooms</p>
		</div>
	</div>

	<!-- Toolbar: Filter + Sort -->
	<div class="flex flex-wrap items-center justify-between gap-2">
		<div class="flex flex-wrap items-center gap-2">
			<Popover>
				<PopoverTrigger>
					{#snippet child({ props })}
						<Button variant="outline" size="sm" {...props} class="gap-2">
							<Filter class="h-4 w-4" />
							Filter
							{#if hasActiveFilters()}
								<Badge variant="secondary" class="ml-1 h-5 px-1.5 text-xs">
									{ (searchName() ? 1 : 0) +
									(filterEmail ? 1 : 0) +
									(filterNik ? 1 : 0) +
									(searchNotes() ? 1 : 0) +
									(filterArrears ? 1 : 0) }
								</Badge>
							{/if}
						</Button>
					{/snippet}
				</PopoverTrigger>
				<PopoverContent class="w-80 p-4" side="bottom" align="end">
					<div class="space-y-4">
						<div>
							<Label.Root for="filter-name" class="text-sm font-medium">Name</Label.Root>
							<Input.Root id="filter-name" bind:value={nameInput} placeholder="Search renters..." />
						</div>
						<div>
							<Label.Root class="text-sm font-medium">Email</Label.Root>
							<FilterCombobox
								bind:value={filterEmail}
								items={[{ value: "", label: "All emails" }, ...emailOptions.map((e) => ({ value: e, label: e }))]}
								placeholder="All emails"
							/>
						</div>
						<div>
							<Label.Root class="text-sm font-medium">NIK</Label.Root>
							<FilterCombobox
								bind:value={filterNik}
								items={[{ value: "", label: "All NIK" }, ...nikOptions.map((n) => ({ value: n, label: n }))]}
								placeholder="All NIK"
							/>
						</div>
						<div>
							<Label.Root for="filter-notes" class="text-sm font-medium">Notes</Label.Root>
							<Input.Root id="filter-notes" bind:value={notesInput} placeholder="Search notes..." />
						</div>
						<div>
							<Label.Root class="text-sm font-medium">Arrears</Label.Root>
							<FilterCombobox
								bind:value={filterArrears}
								items={[
									{ value: "", label: "All renters" },
									{ value: "arrears", label: "Has arrears" },
									{ value: "clear", label: "No arrears" }
								]}
								placeholder="All renters"
							/>
						</div>
					</div>
					<div class="mt-4 border-t pt-3">
						<button
							type="button"
							class="text-destructive flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-sm hover:bg-destructive/10"
							onclick={clearFilters}
						>
							<span>Clear all filters</span>
							<X class="h-3.5 w-3.5" />
						</button>
					</div>
				</PopoverContent>
			</Popover>

			<SortMenu bind:sorts={sorts} options={SORT_OPTIONS} />
			<ColumnMenu bind:visible options={COLUMNS} storageKey="kos.columns.renters" />
		</div>

		<Button size="sm" onclick={openCreate}><Plus class="h-4 w-4" /> Add renter</Button>
	</div>

	<div class="rounded-2xl border bg-card">
		<Table.Root>
			<Table.Header>
				<Table.Row>
					{#if visible.name !== false}<Table.Head>Name</Table.Head>{/if}
					{#if visible.arrears !== false}<Table.Head class="text-right">Arrears</Table.Head>{/if}
					{#if visible.phone !== false}<Table.Head>Phone</Table.Head>{/if}
					{#if visible.email !== false}<Table.Head>Email</Table.Head>{/if}
					{#if visible.nik !== false}<Table.Head>NIK</Table.Head>{/if}
					{#if visible.notes !== false}<Table.Head>Notes</Table.Head>{/if}
					<Table.Head class="w-32 text-right">Actions</Table.Head>
				</Table.Row>
			</Table.Header>
			<Table.Body>
				{#if loading}
					{#each Array(3) as _, i (i)}
						<Table.Row>
							{#each COLUMNS.filter((c) => visible[c.key] !== false) as col (col.key)}
								<Table.Cell><Skeleton class="h-4 w-20" /></Table.Cell>
							{/each}
							<Table.Cell class="text-right"><Skeleton class="ml-auto h-4 w-16" /></Table.Cell>
						</Table.Row>
					{/each}
				{:else if total === 0 && hasActiveFilters()}
					<Table.Row>
						<Table.Cell colspan={columnCount} class="h-24 text-center text-muted-foreground">
							<p class="text-sm font-medium text-foreground">No renters match your filters</p>
							<p class="text-sm">Try adjusting or clearing the filters.</p>
							<Button variant="outline" size="sm" class="mt-2" onclick={clearFilters}>
								<X class="h-4 w-4 mr-2" /> Clear filters
							</Button>
						</Table.Cell>
					</Table.Row>
				{:else if total === 0}
					<Table.Row>
						<Table.Cell colspan={columnCount} class="h-24 text-center text-muted-foreground">
							<p class="text-sm font-medium text-foreground">No renters yet</p>
							<p class="text-sm">Add your first renter to get started.</p>
						</Table.Cell>
					</Table.Row>
				{:else}
					{#each renters as r (r.id)}
						<Table.Row>
							{#if visible.name !== false}<Table.Cell class="font-medium">{r.name}</Table.Cell>{/if}
							{#if visible.arrears !== false}
								<Table.Cell class="text-right">
									{#if r.arrears_total > 0}
										<!-- Amount first, count pill second: the number is what the owner
										     reads, the pill only says how many bills it is. A 16px pill
										     keeps the row the same height as every other row. -->
										<div class="flex items-center justify-end gap-1.5 whitespace-nowrap">
											<span class="font-semibold tabular-nums text-destructive" data-testid="renter-arrears-total"
												>{formatIDR(r.arrears_total)}</span
											>
											<Badge
												variant="destructive"
												class="h-4 min-w-4 px-1 text-[10px] leading-none tabular-nums"
												data-testid="renter-arrears-badge"
												title={`${r.arrears_count} past-due ${r.arrears_count === 1 ? "bill" : "bills"}`}
											>
												{r.arrears_count}
											</Badge>
										</div>
									{:else}
										<span class="text-muted-foreground/60">—</span>
									{/if}
								</Table.Cell>
							{/if}
							{#if visible.phone !== false}<Table.Cell>{r.phone}</Table.Cell>{/if}
							{#if visible.email !== false}<Table.Cell>{r.email ?? "—"}</Table.Cell>{/if}
							{#if visible.nik !== false}<Table.Cell>{r.nik ?? "—"}</Table.Cell>{/if}
							{#if visible.notes !== false}<Table.Cell class="max-w-xs truncate">{r.notes ?? "—"}</Table.Cell>{/if}
							<Table.Cell class="text-right">
								<div class="flex justify-end gap-1">
									<Button variant="ghost" size="sm" onclick={() => (detail = r)} title="Details">
										<Info class="h-4 w-4" />
									</Button>
									<Button variant="ghost" size="sm" onclick={() => openEdit(r)} title="Edit">
										<Pencil class="h-4 w-4" />
									</Button>
									<Button variant="ghost" size="sm" onclick={() => (deleting = r)} title="Delete" class="text-destructive hover:text-destructive">
										<Trash2 class="h-4 w-4" />
									</Button>
								</div>
							</Table.Cell>
						</Table.Row>
					{/each}
				{/if}
			</Table.Body>
		</Table.Root>
		{#if !loading && total > 0}
			<TablePagination bind:page bind:pageSize {total} />
		{/if}
	</div>
</div>

<RenterDetailDialog
	renter={detail}
	onClose={() => (detail = null)}
	onEdit={(r) => {
		detail = null;
		openEdit(r);
	}}
/>

<Dialog.Root bind:open={formOpen}>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>{editingId ? "Edit renter" : "Add renter"}</Dialog.Title>
			<Dialog.Description>{editingId ? "Update renter details." : "Add a new renter to your workspace."}</Dialog.Description>
		</Dialog.Header>
		<form onsubmit={(e) => { e.preventDefault(); void save(); }} class="space-y-4">
			<div class="space-y-2">
				<Label.Root for="renter-name">Name</Label.Root>
				<Input.Root id="renter-name" bind:value={name} placeholder="e.g. Budi Santoso" />
			</div>
			<div class="space-y-2">
				<Label.Root for="renter-phone">Phone</Label.Root>
				<Input.Root id="renter-phone" bind:value={phone} maxlength={20} placeholder="e.g. 081234567890" />
			</div>
			<div class="space-y-2">
				<Label.Root for="renter-email">Email <span class="text-muted-foreground">(optional)</span></Label.Root>
				<Input.Root id="renter-email" type="email" bind:value={email} placeholder="e.g. budi@example.com" />
			</div>
			<div class="space-y-2">
				<Label.Root for="renter-nik">NIK <span class="text-muted-foreground">(optional)</span></Label.Root>
				<Input.Root id="renter-nik" bind:value={nik} placeholder="National ID number" />
			</div>
			<div class="space-y-2">
				<Label.Root for="renter-notes">Notes <span class="text-muted-foreground">(optional)</span></Label.Root>
				<textarea
					id="renter-notes"
					bind:value={notes}
					rows={3}
					placeholder="Anything worth remembering"
					class="w-full rounded-none border border-input bg-transparent px-3 py-2 text-base outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-3 disabled:opacity-50 md:text-sm"
				></textarea>
			</div>
			{#if formError}
				<p class="text-sm text-destructive">{formError}</p>
			{/if}
			<Dialog.Footer>
				<Dialog.Close>
					{#snippet child({ props })}
						<Button variant="outline" type="button" {...props}>Cancel</Button>
					{/snippet}
				</Dialog.Close>
				<Button type="submit" disabled={saving}>
					{saving ? "Saving…" : editingId ? "Save changes" : "Create renter"}
				</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>

<Dialog.Root open={deleting !== null} onOpenChange={(o) => { if (!o) deleting = null; }}>
	<Dialog.Content class="sm:max-w-sm">
		<Dialog.Header>
			<Dialog.Title>Delete renter</Dialog.Title>
			<Dialog.Description>
				Are you sure you want to delete <span class="font-medium">{deleting?.name}</span>? This action cannot be undone.
			</Dialog.Description>
		</Dialog.Header>
		<Dialog.Footer>
			<Dialog.Close>
				{#snippet child({ props })}
					<Button variant="outline" {...props}>Cancel</Button>
				{/snippet}
			</Dialog.Close>
			<Button variant="destructive" onclick={() => void confirmDelete()} disabled={confirmingDelete}>
				{confirmingDelete ? "Deleting…" : "Delete"}
			</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
