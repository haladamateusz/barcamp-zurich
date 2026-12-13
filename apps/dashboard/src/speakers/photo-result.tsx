import { Notice } from '@barcamp-zurich/ui/notice';
import { useLocation } from '@solidjs/router';
import { Show } from 'solid-js';

export function PhotoResult() {
	const location = useLocation();
	const result = () => new URLSearchParams(location.search).get('photo');
	return (
		<Show when={result() === 'saved' || result() === 'removed'}>
			<Notice role="status" variant="inline">
				Speaker photo {result() === 'saved' ? 'saved' : 'removed'}.
			</Notice>
		</Show>
	);
}
