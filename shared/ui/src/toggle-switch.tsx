import { Switch } from '@kobalte/core/switch';
import { Show } from 'solid-js';
import './toggle-switch.css';

export function ToggleSwitch(props: {
	label: string;
	checked: boolean;
	onChange: (checked: boolean) => void;
	showLabel?: boolean;
	disabled?: boolean;
	busy?: boolean;
	descriptionId?: string;
	title?: string;
	class?: string;
}) {
	return (
		<Switch
			class={props.class ? `ui-switch ${props.class}` : 'ui-switch'}
			checked={props.checked}
			onChange={props.onChange}
			readOnly={props.disabled || props.busy}
			data-saving={props.busy ? '' : undefined}
			title={props.title}
		>
			<Show when={props.showLabel}>
				<span aria-hidden="true">{props.label}</span>
			</Show>
			<Switch.Input
				class="ui-switch-input"
				aria-label={props.label}
				aria-describedby={props.descriptionId}
				aria-disabled={props.disabled || props.busy ? 'true' : undefined}
				onKeyDown={(event) => {
					if (event.key === 'Enter') {
						event.preventDefault();
						event.currentTarget.click();
					}
				}}
				style={{
					inset: '0',
					width: '100%',
					height: '100%',
					clip: 'auto',
					'clip-path': 'none',
					margin: '0',
					opacity: '0',
					cursor: 'inherit',
				}}
			/>
			<Switch.Control class="switch-track" aria-hidden="true" />
		</Switch>
	);
}
