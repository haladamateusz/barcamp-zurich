import { ActionButton } from './action-button';
import { Select } from '@kobalte/core/select';
import { createMemo, createUniqueId } from 'solid-js';
import './fields.css';

export interface SelectOption {
	value: string;
	label: string;
}

export function SelectField(props: {
	label: string;
	name: string;
	options: SelectOption[];
	value: string;
	onChange: (value: string) => void;
	placeholder?: string;
	invalid?: boolean;
	disabled?: boolean;
	busy?: boolean;
	triggerRef?: (button: HTMLButtonElement) => void;
}) {
	const labelId = `select-label-${createUniqueId()}`;
	const selectedOption = createMemo(() => props.options.find(({ value }) => value === props.value));
	return (
		<Select<SelectOption>
			class="ui-field"
			options={props.options}
			optionValue="value"
			optionTextValue="label"
			value={selectedOption() ?? null}
			onChange={(option) => {
				if (option) props.onChange(option.value);
			}}
			disallowEmptySelection
			placeholder={props.placeholder}
			validationState={props.invalid ? 'invalid' : undefined}
			disabled={props.disabled}
			sameWidth
			gutter={4}
			itemComponent={(item) => (
				<Select.Item item={item.item} class="ui-select-option">
					<Select.ItemLabel>{item.item.rawValue.label}</Select.ItemLabel>
					<Select.ItemIndicator aria-hidden="true">✓</Select.ItemIndicator>
				</Select.Item>
			)}
		>
			<span id={labelId}>{props.label}</span>
			<input
				type="hidden"
				name={props.name}
				value={selectedOption()?.value ?? ''}
				disabled={props.disabled}
			/>
			<Select.Trigger
				as={ActionButton}
				unstyled
				class="ui-field-control ui-field-trigger"
				aria-labelledby={labelId}
				aria-busy={props.busy ? 'true' : undefined}
				aria-invalid={props.invalid ? 'true' : undefined}
				ref={props.triggerRef}
			>
				<Select.Value<SelectOption>>
					{() => selectedOption()?.label ?? props.placeholder}
				</Select.Value>
				<Select.Icon class="ui-field-icon" aria-hidden="true">
					<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor">
						<path d="m4 6 4 4 4-4" />
					</svg>
				</Select.Icon>
			</Select.Trigger>
			<Select.Portal>
				<Select.Content class="ui-field-popup">
					<Select.Listbox class="ui-select-options" />
				</Select.Content>
			</Select.Portal>
		</Select>
	);
}
