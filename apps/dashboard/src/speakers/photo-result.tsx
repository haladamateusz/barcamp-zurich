import { useLocation } from '@solidjs/router';
import { Show } from 'solid-js';

export function PhotoResult() {
	const location = useLocation();
	const result = () => new URLSearchParams(location.search).get('photo');
	return (
		<Show when={result() === 'saved' || result() === 'removed'}>
			<p role="status">Speaker photo {result() === 'saved' ? 'saved' : 'removed'}.</p>
		</Show>
	);
}
