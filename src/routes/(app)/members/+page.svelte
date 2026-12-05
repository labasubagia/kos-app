<script lang="ts">
	import { onMount } from "svelte";
	import { tenant, user } from "$lib/stores/auth.svelte";
	import { inviteMember, listMembers, removeMember } from "$lib/db";
	import * as Card from "$lib/components/ui/card";
	import * as Input from "$lib/components/ui/input";
	import * as Label from "$lib/components/ui/label";
	import * as Table from "$lib/components/ui/table";
	import { Skeleton } from "$lib/components/ui/skeleton";
	import { Badge } from "$lib/components/ui/badge";
	import { Button } from "$lib/components/ui/button";
	import { toast } from "svelte-sonner";
	import { t } from "svelte-i18n";
	import { Trash2, UserPlus } from "@lucide/svelte";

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
			toast.error("Email required");
			return;
		}
		inviting = true;
		const { error } = await inviteMember(email);
		inviting = false;
		if (error) {
			toast.error(error.message);
			return;
		}
		toast.success(`Invited ${email}`);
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
		toast.success(`Removed ${m.email}`);
		await loadMembers();
	}
</script>

<svelte:head><title>Members</title></svelte:head>

<div class="mx-auto max-w-3xl space-y-6">
	<div>
		<h1 class="text-3xl font-bold tracking-tight">Members</h1>
		<p class="text-sm text-muted-foreground">Who can sign in to this boarding house</p>
	</div>

	<Card.Root>
		<Card.Header>
			<Card.Title>Members</Card.Title>
			<Card.Description>People with access to this tenant</Card.Description>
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
							<Label.Root for="invite-email">Invite admin by email</Label.Root>
							<Input.Root
								id="invite-email"
								type="email"
								bind:value={inviteEmail}
								placeholder="admin@example.com"
								aria-describedby="invite-email-help"
								required
							/>
						</div>
						<Button type="submit" disabled={inviting}>
							{#if inviting}
								Inviting…
							{:else}
								<UserPlus class="size-4" /> Invite
							{/if}
						</Button>
					</div>
					<!-- Lives outside the row: sm:items-end would otherwise align the button
					     to this paragraph instead of the field's bottom edge. -->
					<p id="invite-email-help" class="text-xs text-muted-foreground">
						The address must already have an account. They sign in with it to join this boarding house.
					</p>
				</form>
			{/if}

			{#if loading}
				<Table.Root>
					<Table.Header>
						<Table.Row>
							<Table.Head>Email</Table.Head>
							<Table.Head>Role</Table.Head>
							{#if isOwner}
								<Table.Head class="w-16 text-right">Actions</Table.Head>
							{/if}
						</Table.Row>
					</Table.Header>
					<Table.Body>
						{#each [1, 2, 3] as _}
							<Table.Row>
								<Table.Cell><Skeleton class="h-4 w-48" /></Table.Cell>
								<Table.Cell><Skeleton class="h-4 w-20" /></Table.Cell>
								{#if isOwner}
									<Table.Cell class="w-16 text-right"><Skeleton class="h-4 w-16" /></Table.Cell>
								{/if}
							</Table.Row>
						{/each}
					</Table.Body>
				</Table.Root>
			{:else if members.length === 0}
				<div class="flex flex-col items-center gap-1 p-10 text-center">
					<p class="text-sm font-medium">No members yet</p>
					<p class="text-sm text-muted-foreground">Invite an admin to collaborate.</p>
				</div>
			{:else}
				<Table.Root>
					<Table.Header>
						<Table.Row>
							<Table.Head>Email</Table.Head>
							<Table.Head>Role</Table.Head>
							{#if isOwner}
								<Table.Head class="w-16 text-right">Actions</Table.Head>
							{/if}
						</Table.Row>
					</Table.Header>
					<Table.Body>
						{#each members as m (m.user_id)}
							<Table.Row>
								<Table.Cell>{m.email}</Table.Cell>
								<Table.Cell>
									<Badge variant={m.role === "owner" ? "default" : "secondary"}>{m.role}</Badge>
								</Table.Cell>
								{#if isOwner}
									<Table.Cell class="text-right">
										{#if m.role === "admin" && m.user_id !== $user?.id}
											<Button
												variant="ghost"
												size="icon-sm"
												disabled={removingId === m.user_id}
												aria-label={`Remove ${m.email}`}
												onclick={() => remove(m)}
											>
												{#if removingId === m.user_id}
													Removing…
												{:else}
													<Trash2 class="size-4 text-destructive" />
												{/if}
											</Button>
										{/if}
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
