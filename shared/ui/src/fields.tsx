import { TextField } from '@kobalte/core/text-field';
import { createUniqueId, Show } from 'solid-js';
import './fields.css';

export function TextInput(props: {
	label: string;
	name: string;
	id?: string;
	class?: string;
	type?: 'text' | 'url' | 'time';
	defaultValue?: string;
	maxLength?: number;
	required?: boolean;
	optional?: boolean;
	autocomplete?: string;
	placeholder?: string;
	errorId?: string;
}) {
	const generatedId = `text-field-${createUniqueId()}`;
	const id = () => props.id ?? generatedId;
	const labelId = () => `${id()}-label`;
	return (
		<TextField
			id={`${id()}-field`}
			class={['ui-field', props.class]}
			name={props.name}
			defaultValue={props.defaultValue}
			required={props.required}
		>
			<label id={labelId()} for={id()}>
				{props.label}
				<Show when={props.optional}>
					{' '}
					<small class="ui-field-optional">(optional)</small>
				</Show>
			</label>
			<TextField.Input
				id={id()}
				type={props.type ?? 'text'}
				maxlength={props.maxLength}
				autocomplete={props.autocomplete}
				placeholder={props.placeholder}
				class="ui-field-control"
				aria-labelledby={labelId()}
			/>
			<Show when={props.errorId}>
				{(errorId) => <p class="ui-field-error" id={errorId()} hidden />}
			</Show>
		</TextField>
	);
}
