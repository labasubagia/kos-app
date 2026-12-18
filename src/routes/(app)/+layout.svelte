<script lang="ts">
	import { onMount } from "svelte";
	import { fade, slide } from "svelte/transition";
	import {
		Building2,
		MapPin,
		Users,
		FileText,
		Receipt,
		Wallet,
		LayoutDashboard,
		CircleDollarSign,
		Settings,
		DoorOpen,
		ChartGantt,
		X,
		ChartLine,
		UserCog,
		EllipsisVertical,
		LogOut,
		ChevronDown,
	} from "@lucide/svelte";
	import { resolve } from "$app/paths";
	import { page } from "$app/state";
	import type { Path } from "$app/types";
	import { t } from "svelte-i18n";
	import { tenant, user, businessToday, requireAuth, refresh, signOut } from "$lib/stores/auth.svelte";
	import { Button } from "$lib/components/ui/button";
	import * as DropdownMenu from "$lib/components/ui/dropdown-menu";
	import ThemeSwitcher from "$lib/components/theme-switcher.svelte";
	import LanguageSwitcher from "$lib/components/language-switcher.svelte";
	import { groupOfRoute, navGroups, visibleNavGroups } from "$lib/nav";
	import { Avatar, AvatarFallback } from "$lib/components/ui/avatar";
	import * as Separator from "$lib/components/ui/separator";
	import type { LayoutProps } from "./$types";
	import type { LucideIcon } from "@lucide/svelte";

	let { children }: LayoutProps = $props();
	let ready = $state(false);
	let mobileSidebarOpen = $state(false);
	let sidebarEl: HTMLElement | null = $state(null);

	onMount(() => {
		// Send the visitor back to the page they opened (`/bills?period=…`), not to a
		// fixed one: requireAuth puts this path in `?redirect=` and login navigates
		// it. The path stays absolute, base included.
		const target = `${page.url.pathname}${page.url.search}${page.url.hash}`;
		void requireAuth(target).then((ok) => {
			if (ok) ready = true;
		});
	});

	// `labelKey` rather than `label`: the name is looked up per render, so the
	// sidebar follows a language switch without a reload. The groups and the role
	// filter live in `$lib/nav` so they can be proved without a browser; only the
	// icons stay here, because they are components.
	const NAV_ICONS: Record<string, LucideIcon> = {
		dashboard: LayoutDashboard,
		finance: ChartLine,
		locations: MapPin,
		buildings: Building2,
		rooms: DoorOpen,
		timeline: ChartGantt,
		renters: Users,
		contracts: FileText,
		bills: Receipt,
		payments: Wallet,
		expenses: CircleDollarSign,
		members: UserCog,
		settings: Settings,
	};

	const sidebarGroups = $derived(visibleNavGroups(navGroups, $tenant?.role));

	// One group is open at a time (#441), so the menu never grows past the height
	// of the window. The open group follows the page: on a load, a click on a link
	// and a back/forward move, the group that holds the current page opens. A
	// heading toggles it, and a closed menu stays closed until the next navigation.
	// Null means every group is closed, which the effect below never leaves for
	// long: it writes the page's group before the browser paints the shell.
	let openGroup = $state<string | null>(null);

	// `isActive` reads the pathname, so this follows the route as well as the role.
	const currentGroup = $derived(groupOfRoute(sidebarGroups, isActive));

	$effect(() => {
		// The pathname is read on purpose: a link to another page of the same group
		// (`Go to Payments`) must open that group again, and the derived value alone
		// would not change. A click on a heading changes no pathname, so a group the
		// reader closed stays closed.
		void page.url.pathname;
		openGroup = currentGroup;
	});

	// Tag <html> while the app shell is mounted: app.css then stops the document
	// from scrolling on desktop, so only the shell's <main> scrolls and a tall
	// page cannot grow a second scrollbar next to it.
	$effect(() => {
		document.documentElement.classList.add("app-shell");
		return () => document.documentElement.classList.remove("app-shell");
	});

	// Close the mobile drawer whenever the route changes.
	$effect(() => {
		void page.url.pathname;
		mobileSidebarOpen = false;
	});

	// Close the mobile drawer when crossing into the desktop breakpoint.
	$effect(() => {
		const mq = window.matchMedia("(min-width: 1024px)");
		const ac = new AbortController();
		mq.addEventListener(
			"change",
			(e) => {
				if (e.matches) mobileSidebarOpen = false;
			},
			{ signal: ac.signal },
		);
		return () => ac.abort();
	});

	// Lock background scroll while the drawer is open.
	$effect(() => {
		if (!mobileSidebarOpen) return;
		const previous = document.body.style.overflow;
		document.body.style.overflow = "hidden";
		return () => {
			document.body.style.overflow = previous;
		};
	});

	// Move focus into the drawer and trap Tab while it is open on mobile.
	$effect(() => {
		if (!mobileSidebarOpen || !sidebarEl) return;
		const trigger = document.activeElement as HTMLElement | null;
		const focusable = Array.from(sidebarEl.querySelectorAll<HTMLElement>("a[href], button:not([disabled])"));
		const first = focusable[0];
		const last = focusable[focusable.length - 1];
		first?.focus();
		const trap = (e: KeyboardEvent) => {
			if (e.key !== "Tab" || focusable.length === 0) return;
			if (e.shiftKey && document.activeElement === first) {
				e.preventDefault();
				last?.focus();
			} else if (!e.shiftKey && document.activeElement === last) {
				e.preventDefault();
				first?.focus();
			}
		};
		sidebarEl.addEventListener("keydown", trap);
		return () => {
			sidebarEl?.removeEventListener("keydown", trap);
			trigger?.focus();
		};
	});

	function isActive(route: Path) {
		// `resolve` returns the base-prefixed pathname (absolute on the client, e.g.
		// `/kos-app/dashboard` on GitHub Pages), so it matches `page.url.pathname`
		// in every deployment — unlike `import.meta.env.BASE_URL`, which is the
		// relative `"./"` in static builds.
		const href = resolve(route);
		return page.url.pathname === href || page.url.pathname.startsWith(href + "/");
	}

	function toggleGroup(labelKey: string) {
		openGroup = openGroup === labelKey ? null : labelKey;
	}

	// The group slides open and closed. A reader who asks the device for less motion
	// gets the final state at once, because the height jump is the motion here.
	function groupMotion(): number {
		return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 160;
	}

	function toggleMobileSidebar() {
		mobileSidebarOpen = !mobileSidebarOpen;
	}

	function closeMobileSidebar() {
		mobileSidebarOpen = false;
	}

	function handleWindowKeydown(event: KeyboardEvent) {
		if (event.key !== "Escape") return;
		// An open account menu takes the Escape first: closing the drawer behind it
		// at the same time throws the reader out of the app shell on mobile.
		if (document.querySelector('[data-slot="dropdown-menu-content"][data-state="open"]')) return;
		closeMobileSidebar();
	}

	function initials(email: string | undefined) {
		if (!email) return "?";
		return email.slice(0, 2).toUpperCase();
	}

	function handleSignOut() {
		void signOut();
	}
</script>

<svelte:window onkeydown={handleWindowKeydown} />

<div class="flex min-h-screen bg-background lg:h-screen lg:overflow-hidden">
	<aside
		id="app-sidebar"
		bind:this={sidebarEl}
		aria-label={$t("app.navigation")}
		role={mobileSidebarOpen ? "dialog" : undefined}
		aria-modal={mobileSidebarOpen ? "true" : undefined}
		class="fixed inset-y-0 left-0 z-40 w-64 flex-col border-r border-sidebar-border bg-sidebar transition-transform duration-200 {mobileSidebarOpen
			? 'flex translate-x-0'
			: 'invisible -translate-x-full pointer-events-none lg:visible lg:flex lg:translate-x-0 lg:pointer-events-auto'}"
	>
		<div class="flex items-center gap-3 px-4 py-5">
			<div
				class="flex h-10 w-10 shrink-0 items-center justify-center bg-primary text-sm font-bold text-primary-foreground"
			>
				K
			</div>
			<div class="min-w-0 flex-1">
				<p class="truncate text-sm font-semibold leading-tight">{$tenant?.tenantName ?? $t("app.name")}</p>
				<!-- The role alone: "owner workspace" named the schema's word for the customer's
				     boarding house (#181). The name above already says which one. -->
				<p class="text-xs text-muted-foreground capitalize">{$tenant?.role ?? ""}</p>
			</div>
			<button
				type="button"
				aria-label={$t("app.closeMenu")}
				class="p-1 text-muted-foreground hover:text-foreground lg:hidden"
				onclick={closeMobileSidebar}
			>
				<X class="h-5 w-5" />
			</button>
		</div>
		<Separator.Root />
		<nav class="soft-scrollbar flex-1 overflow-y-auto p-3">
			{#each sidebarGroups as group, index (group.labelKey)}
				{@const isOpen = openGroup === group.labelKey}
				<!-- The heading of the group that holds the current page keeps a mark, so a
				     reader who opens another group still sees where the page sits. -->
				{@const holdsPage = currentGroup === group.labelKey}
				<div class="pb-1 last:pb-0">
					<!-- The heading is the control: it opens its own group and closes the
					     open one, so the list never shows two groups at once. The count is
					     read from the list, so a screen reader never hears it twice. -->
					<button
						type="button"
						id="nav-group-{index}"
						aria-expanded={isOpen}
						aria-controls={isOpen ? `nav-group-${index}-list` : undefined}
						data-holds-page={holdsPage ? "true" : undefined}
						onclick={() => toggleGroup(group.labelKey)}
						class="relative flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-xs font-semibold uppercase tracking-wide outline-none transition-colors focus-visible:ring-2 focus-visible:ring-sidebar-ring {holdsPage
							? 'text-foreground'
							: 'text-muted-foreground hover:text-foreground'}"
					>
						{#if holdsPage}
							<span class="absolute inset-y-0 left-0 w-0.5 bg-primary" aria-hidden="true"></span>
						{/if}
						<ChevronDown
							class="h-3.5 w-3.5 shrink-0 transition-transform duration-150 motion-reduce:transition-none {isOpen
								? ''
								: '-rotate-90'} {holdsPage ? 'text-primary' : ''}"
						/>
						<span class="flex-1 text-left">{$t(group.labelKey)}</span>
						<span class="text-[10px] tabular-nums opacity-70" aria-hidden="true">{group.items.length}</span>
					</button>
					{#if isOpen}
						<ul
							id="nav-group-{index}-list"
							aria-labelledby="nav-group-{index}"
							transition:slide={{ duration: groupMotion() }}
						>
							{#each group.items as item (item.route)}
								{@const Icon = NAV_ICONS[item.route]}
								<li class="pb-1 last:pb-0">
									<a
										href={resolve(item.route)}
										onclick={closeMobileSidebar}
										aria-current={isActive(item.route) ? "page" : undefined}
										class="group flex items-center gap-3 px-3 py-2 text-sm font-medium transition-all duration-150 {isActive(
											item.route,
										)
											? 'bg-primary text-primary-foreground'
											: 'text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground'}"
									>
										<Icon class="h-4 w-4 shrink-0 {isActive(item.route) ? '' : 'opacity-70 group-hover:opacity-100'}" />
										{$t(item.labelKey)}
									</a>
								</li>
							{/each}
						</ul>
					{/if}
				</div>
			{/each}
		</nav>
		<Separator.Root />
		<div class="p-3">
			<!-- The account: one row — avatar, email and a kebab that opens the
			     account menu above it (language, theme, sign out). -->
			<DropdownMenu.Root>
				<DropdownMenu.Trigger>
					{#snippet child({ props })}
						<button
							{...props}
							type="button"
							aria-label={$t("app.accountMenu")}
							class="flex w-full items-center gap-3 rounded-md px-1 py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
						>
							<Avatar class="h-9 w-9">
								<AvatarFallback>{initials($user?.email)}</AvatarFallback>
							</Avatar>
							<span class="min-w-0 flex-1 truncate text-sm font-medium">{$user?.email}</span>
							<!-- The hover highlight covers the kebab alone: the row is the trigger,
							     but lighting up email and avatar too read as two targets. -->
							<span
								class="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
							>
								<EllipsisVertical class="h-4 w-4" />
							</span>
						</button>
					{/snippet}
				</DropdownMenu.Trigger>
				<DropdownMenu.Content side="top" align="start" class="w-56">
					<LanguageSwitcher variant="menu" />
					<ThemeSwitcher variant="menu" />
					<DropdownMenu.Separator />
					<DropdownMenu.Item
						variant="destructive"
						onclick={() => {
							closeMobileSidebar();
							handleSignOut();
						}}
					>
						<LogOut class="h-4 w-4" />
						{$t("app.signOut")}
					</DropdownMenu.Item>
				</DropdownMenu.Content>
			</DropdownMenu.Root>
		</div>
	</aside>
	<div class="flex min-w-0 flex-1 flex-col lg:pl-64">
		<header class="flex items-center gap-3 border-b bg-background/80 px-4 py-3 backdrop-blur lg:hidden">
			<button
				type="button"
				aria-label={$t("app.openMenu")}
				aria-controls="app-sidebar"
				aria-expanded={mobileSidebarOpen}
				class="-ml-2 p-2"
				onclick={toggleMobileSidebar}
			>
				<svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"
					><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h16" /></svg
				>
			</button>
			<p class="min-w-0 truncate font-semibold">{$tenant?.tenantName ?? $t("app.name")}</p>
		</header>
		{#if mobileSidebarOpen}
			<button
				type="button"
				tabindex="-1"
				aria-hidden="true"
				class="fixed inset-0 z-30 border-none bg-black/50 lg:hidden"
				onclick={closeMobileSidebar}
			></button>
		{/if}
		<main
			class="soft-scrollbar flex-1 overflow-y-auto p-4 [scrollbar-gutter:stable] lg:p-8"
			transition:fade={{ duration: 120 }}
		>
			{#if ready}
				{#if $businessToday}
					<div data-testid="app-ready">{@render children()}</div>
				{:else}
					<div class="flex h-full flex-col items-center justify-center gap-2 text-center">
						<p class="font-medium">{$t("app.businessDate.title")}</p>
						<p class="max-w-md text-sm text-muted-foreground">{$t("app.businessDate.body")}</p>
						<Button variant="outline" size="sm" onclick={() => void refresh()}>{$t("app.businessDate.retry")}</Button>
					</div>
				{/if}
			{:else}
				<div class="flex h-full items-center justify-center text-muted-foreground">{$t("app.loading")}</div>
			{/if}
		</main>
	</div>
</div>
