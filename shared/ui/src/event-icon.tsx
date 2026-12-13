import './event-icon.css';
import { eventIconPaths } from '../../event-icons';

export function EventIcon(props: { name: keyof typeof eventIconPaths }) {
	return (
		<svg
			class="event-icon"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="1.6"
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"
		>
			<path d={eventIconPaths[props.name]} />
			{props.name === 'pin' && <circle cx="12" cy="10" r="2.5" />}
			{props.name === 'eye' && <circle cx="12" cy="12" r="2.5" />}
		</svg>
	);
}
