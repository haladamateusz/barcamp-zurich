import { Show, type ParentProps } from 'solid-js';
import { eventIconPaths } from '../../event-icons';
import '../../styles/confirmation.css';
import { ActionButton } from './action-button';

const icons = {
	check: 'm7.5 12 3 3 6-6',
	clock: 'M12 6.5V12l3.5 2',
	trash: eventIconPaths.trash,
	x: 'm8 8 8 8m0-8-8 8',
};

export function Confirmation(
	props: ParentProps<{
		id?: string;
		class?: string;
		hidden?: boolean;
		heading: string;
		icon?: keyof typeof icons;
		actionHref?: string;
		actionLabel?: string;
		actionVariant?: 'primary' | 'delete';
	}>,
) {
	const destructive = () => props.icon === 'trash';
	return (
		<section
			id={props.id}
			class={['confirmation', props.class]}
			hidden={props.hidden}
			aria-label={props.heading}
		>
			<svg
				class={{ 'destructive-icon': destructive() }}
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="1.4"
				aria-hidden="true"
			>
				<circle cx="12" cy="12" r="10" />
				<path
					d={icons[props.icon ?? 'check']}
					transform={destructive() ? 'translate(6 6) scale(.5)' : undefined}
					stroke-width={destructive() ? '2.4' : undefined}
					stroke-linecap="round"
					stroke-linejoin="round"
				/>
			</svg>
			<h1 class="page-heading" tabindex={-1}>
				{props.heading}
			</h1>
			{props.children}
			<Show when={props.actionLabel && props.actionHref}>
				{(href) => (
					<ActionButton class="confirmation-action" href={href()} variant={props.actionVariant}>
						{props.actionLabel}
					</ActionButton>
				)}
			</Show>
		</section>
	);
}
