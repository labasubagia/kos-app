<script lang="ts">
	import { onMount } from "svelte";
	import { goto } from "$app/navigation";
	import { resolve } from "$app/paths";
	import { refresh, tenant, init } from "$lib/stores/auth.svelte";
	import { t } from "svelte-i18n";

	onMount(async () => {
		await init();
		await refresh();
		await goto($tenant ? resolve("dashboard") : resolve("create-tenant"));
	});
</script>

<div class="flex min-h-screen items-center justify-center text-muted-foreground">{$t("app.redirecting")}</div>
