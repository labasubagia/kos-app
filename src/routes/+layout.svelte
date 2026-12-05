<script lang="ts">
	import "../app.css";
	import { ModeWatcher } from "mode-watcher";
	import { Toaster } from "$lib/components/ui/sonner";
	import type { LayoutProps } from "./$types";

	let { children }: LayoutProps = $props();
</script>

<!-- Two jobs: it injects the pre-paint script that sets the `dark` class before the
     first frame (so a dark-mode reload never flashes white), and it keeps the class
     in sync with the stored preference and the OS. It lives in the root layout, not
     the app shell, so /login, /signup and /create-tenant follow the theme too. -->
<ModeWatcher track />

{@render children()}

<Toaster closeButton richColors />
