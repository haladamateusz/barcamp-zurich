import { Checkbox as KobalteCheckbox } from '@kobalte/core/checkbox';
import type { JSX } from '@solidjs/web';
import { createUniqueId, omit } from 'solid-js';
import './checkbox.css';

function VisibleInput(props: JSX.InputHTMLAttributes<HTMLInputElement>) {
	return <input {...omit(props, 'style')} />;
}

export function Checkbox(props: {
	id?: string;
	name: string;
	value?: string;
	checked?: boolean;
	defaultChecked?: boolean;
	required?: boolean;
	disabled?: boolean;
	onChange?: (checked: boolean) => void;
}) {
	const generatedId = `checkbox-${createUniqueId()}`;
	const id = () => props.id ?? generatedId;
	return (
		<KobalteCheckbox
			as="span"
			id={`${id()}-field`}
			class="ui-checkbox"
			checked={props.checked}
			defaultChecked={props.defaultChecked}
			name={props.name}
			value={props.value}
			required={props.required}
			disabled={props.disabled}
			onChange={props.onChange}
		>
			<KobalteCheckbox.Input as={VisibleInput} id={id()} />
		</KobalteCheckbox>
	);
}
