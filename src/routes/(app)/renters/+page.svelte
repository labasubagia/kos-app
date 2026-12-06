<script lang="ts">
	import { onMount } from "svelte";
	import { Plus, Pencil, Trash2, X, Info } from "@lucide/svelte";
	import { tenant } from "$lib/stores/auth.svelte";
	import { createRenter, listRenterFilterOptions, listRentersPage, removeRenter, updateRenter } from "$lib/db";
	import * as Table from "$lib/components/ui/table";
	import EntityDialog from "$lib/components/app/entity-dialog.svelte";
	import * as Dialog from "$lib/components/ui/dialog";
	import * as Input from "$lib/components/ui/input";
	import * as Label from "$lib/components/ui/label";
	import { Button } from "$lib/components/ui/button";
	import { toast } from "svelte-sonner";
	import { t } from "svelte-i18n";
	import { Skeleton } from "$lib/components/ui/skeleton";

	import { Badge } from "$lib/components/ui/badge/index.js";
	import { FilterCombobox } from "$lib/components/ui/combobox/index.js";
	import { type SortState } from "$lib/sorting";
	import FilterBar from "$lib/components/app/filter-bar.svelte";
	import RenterDetailDialog from "$lib/components/renter-detail-dialog.svelte";
	import TablePagination from "$lib/components/app/table-pagination.svelte";
	import { createListPage, type PageRequest } from "$lib/list-page.svelte";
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

	// The race guard and page clamping live in createListPage; these are the
	// plain names the markup and query read.
	const list = createListPage<Renter>({
		onError: (message) => toast.error(message),
	});
	const renters = $derived(list.rows);
	const total = $derived(list.total);
	const page = $derived(list.page);
	const pageSize = $derived(list.pageSize);
	const loading = $derived(list.loading);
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
	const SORT_OPTIONS = $derived<{ key: SortKey; label: string; dir?: SortState<SortKey>["dir"] }[]>([
		{ key: "name", label: $t("field.name") },
		// Who owes most comes first: the owner's next call, not the alphabet.
		{ key: "arrears", label: $t("field.arrears"), dir: "desc" },
		{ key: "phone", label: $t("field.phone") },
		{ key: "email", label: $t("field.email") },
		{ key: "nik", label: $t("field.nik") },
	]);

	// ---- column visibility + detail ----
	const COLUMNS = $derived([
		{ key: "name", label: $t("field.name"), locked: true },
		{ key: "arrears", label: $t("field.arrears") },
		{ key: "phone", label: $t("field.phone") },
		{ key: "email", label: $t("field.email") },
		{ key: "nik", label: $t("field.nik") },
		{ key: "notes", label: $t("field.notes") },
	]);
	let visible = $state<Record<string, boolean>>({
		name: true,
		arrears: true,
		phone: true,
		email: true,
		nik: true,
		notes: true,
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
		[...new Set(filterOptions.map((r) => r.email).filter((v): v is string => !!v))].toSorted(),
	);
	const nikOptions = $derived([...new Set(filterOptions.map((r) => r.nik).filter((v): v is string => !!v))].toSorted());

	function hasActiveFilters() {
		return (
			searchName() !== "" || filterEmail !== "" || filterNik !== "" || searchNotes() !== "" || filterArrears !== ""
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
		sorts,
	});

	// Only the newest response may touch `renters`, so a slow query cannot
	// overwrite a newer one.
	const loadPage = (request: PageRequest) =>
		listRentersPage({ ...query, page: request.page, pageSize: request.pageSize });

	async function loadFilterOptions() {
		const { data } = await listRenterFilterOptions();
		filterOptions = (data ?? []) as typeof filterOptions;
	}

	$effect(() => {
		void list.load(loadPage);
	});

	// A filter or sort change starts again from the first page.
	const filterSignature = $derived(
		JSON.stringify([searchName(), filterEmail, filterNik, searchNotes(), filterArrears, sorts]),
	);
	let lastSignature = "";
	$effect(() => {
		if (filterSignature === lastSignature) return;
		lastSignature = filterSignature;
		// Only the filter/sort inputs are read here, so paging never re-triggers this.
		list.resetPage();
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
			formError = $t("renters.errors.namePhoneRequired");
			return;
		}
		if (trimmedPhone.length > 20) {
			formError = $t("renters.errors.phoneTooLong");
			return;
		}
		const tenantId = $tenant?.tenantId;
		if (!tenantId) {
			formError = $t("renters.errors.noTenant");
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
			const { error } = editingId ? await updateRenter(editingId, payload) : await createRenter(payload);
			if (error) {
				formError = error.message;
				return;
			}
			formOpen = false;
			toast.success(editingId ? $t("renters.updated") : $t("renters.created"));
			await Promise.all([list.load(loadPage), loadFilterOptions()]);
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
				toast.error($t("renters.errors.deleteBlocked"));
			} else {
				toast.error(error.message);
			}
			return;
		}
		deleting = null;
		toast.success($t("renters.deleted"));
		await Promise.all([list.load(loadPage), loadFilterOptions()]);
	}

	onMount(() => {
		void loadFilterOptions();
	});
</script>

<svelte:head><title>{$t("renters.title")}</title></svelte:head>

<div class="space-y-6">
	<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
		<div>
			<h1 class="text-3xl font-bold tracking-tight">{$t("renters.title")}</h1>
			<p class="text-sm text-muted-foreground">{$t("renters.subtitle")}</p>
		</div>
	</div>

	<FilterBar
		activeFilters={hasActiveFilters()}
		activeCount={(searchName() ? 1 : 0) +
			(filterEmail ? 1 : 0) +
			(filterNik ? 1 : 0) +
			(searchNotes() ? 1 : 0) +
			(filterArrears ? 1 : 0)}
		onClear={clearFilters}
		bind:sorts
		sortOptions={SORT_OPTIONS}
		bind:visible
		columns={COLUMNS}
		storageKey="kos.columns.renters"
	>
		{#snippet searchField()}
			<Input.Root
				id="filter-name"
				bind:value={nameInput}
				placeholder={$t("renters.searchPlaceholder")}
				aria-label={$t("renters.searchAria")}
			/>
		{/snippet}
		{#snippet fields()}
			<div>
				<Label.Root class="text-sm font-medium">{$t("field.email")}</Label.Root>
				<FilterCombobox
					bind:value={filterEmail}
					items={[{ value: "", label: $t("renters.allEmails") }, ...emailOptions.map((e) => ({ value: e, label: e }))]}
					placeholder={$t("renters.allEmails")}
				/>
			</div>
			<div>
				<Label.Root class="text-sm font-medium">{$t("field.nik")}</Label.Root>
				<FilterCombobox
					bind:value={filterNik}
					items={[{ value: "", label: $t("renters.allNik") }, ...nikOptions.map((n) => ({ value: n, label: n }))]}
					placeholder={$t("renters.allNik")}
				/>
			</div>
			<div>
				<Label.Root for="filter-notes" class="text-sm font-medium">{$t("renters.notesContain")}</Label.Root>
				<Input.Root id="filter-notes" bind:value={notesInput} placeholder={$t("renters.notesContainPlaceholder")} />
			</div>
			<div>
				<Label.Root class="text-sm font-medium">{$t("field.arrears")}</Label.Root>
				<FilterCombobox
					bind:value={filterArrears}
					items={[
						{ value: "", label: $t("common.allRenters") },
						{ value: "arrears", label: $t("renters.hasArrears") },
						{ value: "clear", label: $t("renters.noArrears") },
					]}
					placeholder={$t("common.allRenters")}
				/>
			</div>
		{/snippet}
		{#snippet actions()}
			<Button size="sm" onclick={openCreate}><Plus class="h-4 w-4" /> {$t("renters.add")}</Button>
		{/snippet}
	</FilterBar>

	<div class="rounded-2xl border bg-card">
		<Table.Root>
			<Table.Header>
				<Table.Row>
					{#if visible.name !== false}<Table.Head>{$t("field.name")}</Table.Head>{/if}
					{#if visible.arrears !== false}<Table.Head class="text-right">{$t("field.arrears")}</Table.Head>{/if}
					{#if visible.phone !== false}<Table.Head>{$t("field.phone")}</Table.Head>{/if}
					{#if visible.email !== false}<Table.Head>{$t("field.email")}</Table.Head>{/if}
					{#if visible.nik !== false}<Table.Head>{$t("field.nik")}</Table.Head>{/if}
					{#if visible.notes !== false}<Table.Head>{$t("field.notes")}</Table.Head>{/if}
					<Table.Head class="w-32 text-right">{$t("field.actions")}</Table.Head>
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
							<p class="text-sm font-medium text-foreground">{$t("renters.filteredTitle")}</p>
							<p class="text-sm">{$t("list.filteredText")}</p>
							<Button variant="outline" size="sm" class="mt-2" onclick={clearFilters}>
								<X class="h-4 w-4 mr-2" />
								{$t("list.clearFilters")}
							</Button>
						</Table.Cell>
					</Table.Row>
				{:else if total === 0}
					<Table.Row>
						<Table.Cell colspan={columnCount} class="h-24 text-center text-muted-foreground">
							<p class="text-sm font-medium text-foreground">{$t("renters.emptyTitle")}</p>
							<p class="text-sm">{$t("renters.emptyText")}</p>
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
									<Button variant="ghost" size="sm" onclick={() => (detail = r)} title={$t("action.details")}>
										<Info class="h-4 w-4" />
									</Button>
									<Button variant="ghost" size="sm" onclick={() => openEdit(r)} title={$t("action.edit")}>
										<Pencil class="h-4 w-4" />
									</Button>
									<Button
										variant="ghost"
										size="sm"
										onclick={() => (deleting = r)}
										title={$t("action.delete")}
										class="text-destructive hover:text-destructive"
									>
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
			<TablePagination bind:page={list.page} bind:pageSize={list.pageSize} {total} />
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

<EntityDialog
	bind:open={formOpen}
	title={editingId ? $t("renters.edit") : $t("renters.add")}
	description={editingId ? $t("renters.editDescription") : $t("renters.addDescription")}
	error={formError}
	submitting={saving}
	isEdit={!!editingId}
	layout="form"
	saveLabel={$t("renters.saveLabel")}
	createLabel={$t("renters.createLabel")}
	onsubmit={save}
>
	{#snippet fields()}
		<div class="space-y-2">
			<Label.Root for="renter-name">{$t("field.name")}</Label.Root>
			<Input.Root id="renter-name" bind:value={name} placeholder={$t("renters.namePlaceholder")} />
		</div>
		<div class="space-y-2">
			<Label.Root for="renter-phone">{$t("field.phone")}</Label.Root>
			<Input.Root id="renter-phone" bind:value={phone} maxlength={20} placeholder={$t("renters.phonePlaceholder")} />
		</div>
		<div class="space-y-2">
			<Label.Root for="renter-email"
				>{$t("field.email")} <span class="text-muted-foreground">{$t("common.optional")}</span></Label.Root
			>
			<Input.Root id="renter-email" type="email" bind:value={email} placeholder={$t("renters.emailPlaceholder")} />
		</div>
		<div class="space-y-2">
			<Label.Root for="renter-nik"
				>{$t("field.nik")} <span class="text-muted-foreground">{$t("common.optional")}</span></Label.Root
			>
			<Input.Root id="renter-nik" bind:value={nik} placeholder={$t("renters.nikPlaceholder")} />
		</div>
		<div class="space-y-2">
			<Label.Root for="renter-notes"
				>{$t("field.notes")} <span class="text-muted-foreground">{$t("common.optional")}</span></Label.Root
			>
			<textarea
				id="renter-notes"
				bind:value={notes}
				rows={3}
				placeholder={$t("renters.notesPlaceholder")}
				class="w-full rounded-none border border-input bg-transparent px-3 py-2 text-base outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-3 disabled:opacity-50 md:text-sm"
			></textarea>
		</div>
	{/snippet}
</EntityDialog>

<Dialog.Root
	open={deleting !== null}
	onOpenChange={(o) => {
		if (!o) deleting = null;
	}}
>
	<Dialog.Content class="sm:max-w-sm">
		<Dialog.Header>
			<Dialog.Title>{$t("renters.deleteTitle")}</Dialog.Title>
			<Dialog.Description>
				{$t("renters.deleteBody", { values: { name: deleting?.name ?? "" } })}
			</Dialog.Description>
		</Dialog.Header>
		<Dialog.Footer>
			<Dialog.Close>
				{#snippet child({ props })}
					<Button variant="outline" {...props}>{$t("common.cancel")}</Button>
				{/snippet}
			</Dialog.Close>
			<Button variant="destructive" onclick={() => void confirmDelete()} disabled={confirmingDelete}>
				{confirmingDelete ? $t("common.deleting") : $t("action.delete")}
			</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
