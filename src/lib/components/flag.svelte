<script lang="ts">
	/**
	 * A small flag for an app locale, used wherever the language switch shows the
	 * current choice or lists the options. Inline SVGs rather than emoji flags:
	 * Windows renders flag emoji as bare country codes ("ID", "GB"), which reads
	 * as broken text inside a control. Unknown locales render nothing, so the
	 * caller decides the fallback.
	 */
	let { locale, class: className = "h-4 w-6" }: { locale: string; class?: string } = $props();
</script>

<!-- aria-hidden: the accessible name comes from the control around the flag,
     never from the graphic itself. -->
{#if locale === "id"}
	<span
		class="ring-border inline-flex shrink-0 overflow-hidden rounded-[2px] ring-1 [&_svg]:block [&_svg]:h-full [&_svg]:w-full {className}"
		aria-hidden="true"
	>
		<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 40">
			<rect width="60" height="20" fill="#CE1126" />
			<rect y="20" width="60" height="20" fill="#fff" />
		</svg>
	</span>
{:else if locale === "en"}
	<span
		class="ring-border inline-flex shrink-0 overflow-hidden rounded-[2px] ring-1 [&_svg]:block [&_svg]:h-full [&_svg]:w-full {className}"
		aria-hidden="true"
	>
		<!-- Simplified Union Jack: the usual three-cross layout at small sizes. -->
		<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 40">
			<rect width="60" height="40" fill="#012169" />
			<path d="M0,0 60,40M60,0 0,40" stroke="#fff" stroke-width="8" />
			<path d="M0,0 60,40M60,0 0,40" stroke="#C8102E" stroke-width="4" />
			<path d="M30,0 V40M0,20 H60" stroke="#fff" stroke-width="13" />
			<path d="M30,0 V40M0,20 H60" stroke="#C8102E" stroke-width="7" />
		</svg>
	</span>
{/if}
