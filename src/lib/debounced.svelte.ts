/**
 * Debounce a text source for the list queries. Typing in a filter input would
 * otherwise fire one PostgREST request per keystroke.
 *
 * Must be called during component init (it sets up an `$effect`). Read the
 * returned getter inside a `$derived` or query effect to track the value.
 */
export function debouncedValue(read: () => string, ms = 300): () => string {
	let value = $state(read());
	$effect(() => {
		const next = read();
		const timer = setTimeout(() => (value = next), ms);
		return () => clearTimeout(timer);
	});
	return () => value;
}
