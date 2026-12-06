<script lang="ts">
	import { onMount } from "svelte";
	import { tenant, user } from "$lib/stores/auth.svelte";
	import { inviteMember, listMembers, removeMember } from "$lib/db";
	import * as Card from "$lib/components/ui/card";
	import * as Input from "$lib/components/ui/input";
	import * as Label from "$lib/components/ui/label";
	import * as Table from "$lib/components/ui/table";
	import { Skeleton } from "$lib/components/ui/skeleton";
	import RowActions, { actionsColumnClass } from "$lib/components/app/row-actions.svelte";
	import RowActionsSkeleton from "$lib/components/app/row-actions-skeleton.svelte";
	import { Badge } from "$lib/components/ui/badge";
	import { Button } from "$lib/components/ui/button";
	import { toast } from "svelte-sonner";
	import { t } from "svelte-i18n";
	import { LoaderCircle, Trash2, UserPlus } from "@lucide/svelte";

	type Member = { user_id: string; email: string; role: "owner" | "admin" };

	let isOwner = $derived($tenant?.role === "owner");
	let members = $state<Member[]>([]);
	let loading = $state(true);
	let inviteEmail = $state("");
	let inviting = $state(false);
	let removingId = $state<string | null>(null);

	// Only the newest response may touch `members`, so a slow mount fetch cannot
	// overwrite rows added after it.
	let membersSeq = 0;

	async function loadMembers() {
		const seq = ++membersSeq;
		try {
			const { data, error } = await listMembers($tenant?.tenantId ?? "");
			if (seq !== membersSeq) return;
			if (error) {
				toast.error(error.message);
				members = [];
			} else {
				members = Array.isArray(data) ? data : [];
			}
		} finally {
			// The newest load owns the flag, so a superseded response cannot clear it.
			if (seq === membersSeq) loading = false;
		}
	}

	onMount(() => {
		if ($tenant?.tenantId) {
			loadMembers();
		}
	});

	async function invite() {
		const email = inviteEmail.trim();
		if (!email) {
			toast.error($t("members.emailRequired"));
			return;
		}
		inviting = true;
		const { error } = await inviteMember(email);
		inviting = false;
		if (error) {
			toast.error(error.message);
			return;
		}
		toast.success($t("members.invited", { values: { email } }));
		inviteEmail = "";
		await loadMembers();
	}

	async function remove(m: Member) {
		removingId = m.user_id;
		const { error } = await removeMember(m.user_id, $tenant?.tenantId ?? "");
		removingId = null;
		if (error) {
			toast.error(error.message);
			return;
		}
		toast.success($t("members.removed", { values: { email: m.email } }));
		await loadMembers();
	}
</script>

<svelte:head><title>{$t("members.title")}</title></svelte:head>

<div class="mx-auto max-w-3xl space-y-6">
	<div>
		<h1 class="text-3xl font-bold tracking-tight">{$t("members.title")}</h1>
		<p class="text-sm text-muted-foreground">{$t("members.subtitle")}</p>
	</div>

	<Card.Root>
		<Card.Header>
			<Card.Title>{$t("members.title")}</Card.Title>
			<Card.Description>{$t("members.cardDescription")}</Card.Description>
		</Card.Header>
		<Card.Content class="space-y-4">
			{#if isOwner}
				<form
					onsubmit={(e) => {
						e.preventDefault();
						invite();
					}}
					class="space-y-2"
				>
					<!-- The helper sits outside this row: sm:items-end would otherwise align
					     the button to the paragraph instead of the field's bottom edge. -->
					<div class="flex flex-col gap-2 sm:flex-row sm:items-end">
						<div class="flex-1 space-y-2">
							<Label.Root for="invite-email">{$t("members.inviteLabel")}</Label.Root>
							<Input.Root
								id="invite-email"
								type="email"
								bind:value={inviteEmail}
								placeholder={$t("members.emailPlaceholder")}
								aria-describedby="invite-email-help"
								required
							/>
						</div>
						<Button type="submit" disabled={inviting}>
							{#if inviting}
								{$t("members.inviting")}
							{:else}
								<UserPlus class="size-4" /> {$t("members.invite")}
							{/if}
						</Button>
					</div>
					<!-- Lives outside the row: sm:items-end would otherwise align the button
					     to this paragraph instead of the field's bottom edge. -->
					<p id="invite-email-help" class="text-xs text-muted-foreground">
						{$t("members.inviteHelp")}
					</p>
				</form>
			{/if}

			{#if loading}
				<Table.Root>
					<Table.Header>
						<Table.Row>
							<Table.Head>{$t("field.email")}</Table.Head>
							<Table.Head>{$t("members.role")}</Table.Head>
							{#if isOwner}
								<Table.Head class={actionsColumnClass(1)}>{$t("field.actions")}</Table.Head>
							{/if}
						</Table.Row>
					</Table.Header>
					<Table.Body>
						{#each [1, 2, 3] as _}
							<Table.Row>
								<Table.Cell><Skeleton class="h-4 w-48" /></Table.Cell>
								<Table.Cell><Skeleton class="h-4 w-20" /></Table.Cell>
								{#if isOwner}
									<Table.Cell><RowActionsSkeleton count={1} /></Table.Cell>
								{/if}
							</Table.Row>
						{/each}
					</Table.Body>
				</Table.Root>
			{:else if members.length === 0}
				<div class="flex flex-col items-center gap-1 p-10 text-center">
					<p class="text-sm font-medium">{$t("members.emptyTitle")}</p>
					<p class="text-sm text-muted-foreground">{$t("members.emptyText")}</p>
				</div>
			{:else}
				<Table.Root>
					<Table.Header>
						<Table.Row>
							<Table.Head>{$t("field.email")}</Table.Head>
							<Table.Head>{$t("members.role")}</Table.Head>
							{#if isOwner}
								<Table.Head class={actionsColumnClass(1)}>{$t("field.actions")}</Table.Head>
							{/if}
						</Table.Row>
					</Table.Header>
					<Table.Body>
						{#each members as m (m.user_id)}
							<Table.Row>
								<Table.Cell>{m.email}</Table.Cell>
								<Table.Cell>
									<Badge variant={m.role === "owner" ? "default" : "secondary"}>
										{$t(m.role === "owner" ? "status.role.owner" : "status.role.admin")}
									</Badge>
								</Table.Cell>
								{#if isOwner}
									<Table.Cell>
										<RowActions
											actions={m.role === "admin" && m.user_id !== $user?.id
												? [
														{
															label: $t("members.remove"),
															ariaLabel: $t("members.removeAria", { values: { email: m.email } }),
															icon: removingId === m.user_id ? LoaderCircle : Trash2,
															iconClass: removingId === m.user_id ? "animate-spin" : undefined,
															tone: "destructive",
															disabled: removingId === m.user_id,
															onclick: () => remove(m),
														},
													]
												: []}
										/>
									</Table.Cell>
								{/if}
							</Table.Row>
						{/each}
					</Table.Body>
				</Table.Root>
			{/if}
		</Card.Content>
	</Card.Root>
</div>
