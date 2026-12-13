import { Alert } from '@kobalte/core/alert';
import type { JSX } from '@solidjs/web';
import { merge, omit, Show } from 'solid-js';
import './notice.css';

export function Notice(
	props: JSX.HTMLAttributes<HTMLDivElement> & {
		tone?: 'info' | 'error';
		variant?: 'panel' | 'inline';
	},
) {
	const attributes = merge(omit(props, 'tone', 'variant', 'class'), {
		get class() {
			return ['ui-notice', props.class];
		},
		get 'data-tone'() {
			return props.tone ?? 'info';
		},
		get 'data-variant'() {
			return props.variant ?? 'panel';
		},
	});
	return (
		<Show when={props.role === 'alert'} fallback={<div {...attributes} />}>
			<Alert {...attributes} />
		</Show>
	);
}
