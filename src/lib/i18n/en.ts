/**
 * The English catalog: the source of truth for every message key. `id.ts` is
 * typed against it, so a missing or misspelled key fails `npm run check`.
 *
 * Keys are nested; `svelte-i18n` reads dots as paths, so read them as
 * `$t("app.nav.rooms")`. Messages may use ICU (plurals, `{name}` placeholders).
 */
export const en = {
	app: {
		name: "Kos App",
		navigation: "Navigation",
		openMenu: "Open menu",
		closeMenu: "Close menu",
		signOut: "Sign out",
		loading: "Loading…",
		nav: {
			dashboard: "Dashboard",
			finance: "Finance",
			locations: "Locations",
			buildings: "Buildings",
			rooms: "Rooms",
			timeline: "Timeline",
			renters: "Renters",
			contracts: "Contracts",
			bills: "Bills",
			payments: "Payments",
			expenses: "Expenses",
			members: "Members",
			settings: "Settings",
		},
		businessDate: {
			title: "Could not load the business date",
			body: "The server did not answer business_today(), so no page can name this month.",
			retry: "Retry",
		},
	},
	theme: {
		label: "Theme",
		system: "System",
		light: "Light",
		dark: "Dark",
		rowAria: "Theme: {name}",
	},
	language: {
		label: "Language",
		description: "Menu language for this browser, on every page of the app",
	},
	auth: {
		email: "Email",
		password: "Password",
		signIn: {
			title: "Sign in",
			description: "Access your boarding house",
			submit: "Sign in",
			submitting: "Signing in…",
			newHere: "New here?",
			createAccount: "Create account",
		},
		signUp: {
			pageTitle: "Create account",
			title: "Create your account",
			description: "Name your boarding house and start managing it",
			submit: "Create account",
			submitting: "Creating…",
			haveAccount: "Already have an account? Sign in",
		},
		createTenant: {
			title: "Create your boarding house",
			description: "Name the boarding house you manage",
			submit: "Create boarding house",
			submitting: "Creating…",
		},
		boardingHouse: "Boarding house name",
		boardingHousePlaceholder: "e.g. Pondok Sejahtera",
		errors: {
			credentialsRequired: "Email and password required",
			invalidCredentials: "Valid email and password (at least 6 characters) required",
			boardingHouseRequired: "Boarding house name required",
			confirmEmail: "Confirm your email, then sign in to name your boarding house",
			tenantFailed: "Account created, but the boarding house failed: {message}",
		},
	},
	common: {
		saveChanges: "Save changes",
		saving: "Saving…",
		noChanges: "No changes",
		nameRequired: "Name required",
		save: "Save",
		create: "Create",
		cancel: "Cancel",
		close: "Close",
		details: "Details",
		allMonths: "All months",
	},
	list: {
		filter: "Filter",
		filteredTitle: "Nothing matches your filters",
		filteredText: "Try adjusting or clearing the filters.",
		filteredNote: "{count, plural, one {# row matches} other {# rows match}} the current filters",
		clearFilters: "Clear filters",
		clearAllFilters: "Clear all filters",
		pagination: {
			summary: "{from}–{to} of {total}",
			noRows: "No rows",
			pageOf: "Page {page} of {pages}",
			previous: "Previous",
			next: "Next",
			previousPage: "Previous page",
			nextPage: "Next page",
			rowsPerPage: "Rows per page",
			perPage: "{size} per page",
		},
		sort: {
			button: "Sort",
			applied: "Applied sorts (priority order)",
			add: "Add sort column",
			clear: "Clear all sorts",
			moveUp: "Move up",
			moveDown: "Move down",
			remove: "Remove sort",
		},
		columns: {
			button: "Columns",
			show: "Show columns",
			alwaysShown: "{label} is always shown",
			fixed: "fixed",
			showAll: "Show all columns",
		},
	},
	picker: {
		previousYear: "Previous year",
		nextYear: "Next year",
		pickDate: "Pick a date",
		pickRange: "Pick a date range",
	},
	billing: {
		perMonth: "/mo",
		ongoing: "ongoing",
		dueOn: "due {date}",
		selectedPeriod: "Selected period",
		currentPeriod: "Current period",
		arrears: "Arrears",
		incoming: "Incoming",
		total: "Total",
		notDueYet: "Not due yet",
	},
	status: {
		bill: { unpaid: "Unpaid", partial: "Partial", paid: "Paid" },
		due: { paid: "Paid", upcoming: "Not due yet", incoming: "Incoming", arrears: "Arrears" },
		room: { available: "Available", reserved: "Reserved", occupied: "Occupied", maintenance: "Maintenance" },
		contract: { active: "Active", closed: "Closed" },
		method: { cash: "Cash", transfer: "Transfer" },
		expense: { water: "Water", electricity: "Electricity", maintenance: "Maintenance", other: "Other" },
		roomType: { regular: "Regular", vip: "VIP" },
		role: { owner: "Owner", admin: "Admin" },
	},
	chart: {
		cashFlow: "Monthly cash flow",
		hint: "Hover, click or focus the chart for exact values",
		empty: "No months to plot",
	},
	settings: {
		title: "Settings",
		subtitle: "Manage your boarding house settings",
		boardingHouse: {
			title: "Boarding house",
			description: "Boarding house name and billing rules",
			name: "Boarding house name",
			namePlaceholder: "Enter boarding house name",
		},
		incoming: {
			label: "Incoming window (days)",
			note: "A bill shows as incoming this many days before its due date. It becomes an arrear on the due date itself.",
			unavailable: "Not available for this boarding house yet — it appears after the next database update.",
		},
		grace: {
			label: "Grace days",
			note: "Days after the due date before a late fee applies.",
		},
		lateFee: {
			label: "Late fee per period (IDR)",
			note: "Added to a bill when the previous period is past its grace window.",
		},
		ownerOnly: "Only the owner can change boarding house settings.",
		members: {
			title: "Members",
			description: "Invite or remove the admins who share this boarding house",
			manage: "Manage members",
		},
		appearance: {
			title: "Appearance",
			description: "Theme for this browser, on every page of the app",
			systemNote: "System follows this device's light or dark setting and changes with it.",
		},
		errors: {
			nameTooLong: "Name too long (max {max} characters)",
			incomingWindow: "Incoming window must be a whole number between 0 and {max}",
			graceDays: "Grace days must be a whole number between 0 and {max}",
			lateFee: "Late fee must be zero or more",
			updated: "Boarding house updated",
		},
	},
} as const;

/**
 * The catalog's shape with the literals widened to `string`, so a translation
 * can supply any wording but not a different set of keys.
 */
export type Messages<T = typeof en> = {
	[K in keyof T]: T[K] extends string ? string : Messages<T[K]>;
};
