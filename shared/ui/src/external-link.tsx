import { Link } from '@kobalte/core/link';
import type { JSX } from '@solidjs/web';
import { omit, Show } from 'solid-js';
import './external-link.css';

export function ExternalLinkIcon(props: { class?: string }) {
	return (
		<svg
			class={['ui-external-link-icon', props.class]}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="1.75"
			aria-hidden="true"
		>
			<path
				stroke-linecap="round"
				stroke-linejoin="round"
				d="M13.5 6H18m0 0v4.5M18 6l-7.5 7.5M10.5 7.5H7.125A1.125 1.125 0 0 0 6 8.625v8.25a1.125 1.125 0 0 0 1.125 1.125h8.25a1.125 1.125 0 0 0 1.125-1.125V13.5"
			/>
		</svg>
	);
}

export function ExternalLink(
	props: Omit<JSX.AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'target'> & {
		href: string;
		newTab?: boolean;
	},
) {
	const attributes = omit(props, 'newTab', 'class', 'rel', 'children');

	return (
		<Link
			{...attributes}
			class={['ui-external-link', props.class]}
			target={props.newTab ? '_blank' : undefined}
			rel={props.rel ?? (props.newTab ? 'noopener' : undefined)}
		>
			{props.children}
			{'\u00a0'}
			<ExternalLinkIcon />
			<Show when={props.newTab}>
				<span class="ui-external-link-announcement"> (opens in a new tab)</span>
			</Show>
		</Link>
	);
}
