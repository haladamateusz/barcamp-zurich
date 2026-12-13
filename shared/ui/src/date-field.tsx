import { ActionButton } from './action-button';
import { DatePicker } from '@kobalte/core/date-picker';
import { createUniqueId, Show } from 'solid-js';
import './fields.css';

export function DateField(props: {
	label: string;
	name: string;
	defaultValue?: string;
	required?: boolean;
	invalid?: boolean;
	onSelect?: () => void;
	triggerRef?: (button: HTMLButtonElement) => void;
}) {
	const labelId = `date-label-${createUniqueId()}`;
	const valueId = `date-value-${createUniqueId()}`;
	return (
		<DatePicker
			class="ui-field"
			selectionMode="single"
			name={props.name}
			defaultValue={props.defaultValue ? new Date(`${props.defaultValue}T12:00`) : undefined}
			required={props.required}
			onChange={props.onSelect}
			validationState={props.invalid ? 'invalid' : undefined}
			locale="en-GB"
		>
			<span id={labelId}>{props.label}</span>
			<DatePicker.Trigger
				as={ActionButton}
				unstyled
				class="ui-field-control ui-field-trigger"
				aria-labelledby={labelId}
				aria-describedby={valueId}
				aria-invalid={props.invalid ? 'true' : undefined}
				ref={props.triggerRef}
			>
				<DatePicker.Value id={valueId}>Choose a date</DatePicker.Value>
				<svg
					class="ui-field-icon"
					viewBox="0 0 16 16"
					width="16"
					height="16"
					fill="none"
					stroke="currentColor"
					aria-hidden="true"
				>
					<rect x="2.5" y="3.5" width="11" height="10" rx="1" />
					<path d="M2.5 6.5h11M5.5 2v3M10.5 2v3" />
				</svg>
			</DatePicker.Trigger>
			<DatePicker.Portal>
				<DatePicker.Content class="ui-field-popup ui-date-popup">
					<DatePicker.Calendar>
						<DatePicker.CalendarHeader class="ui-calendar-header">
							<DatePicker.CalendarPrevTrigger as={ActionButton} unstyled class="ui-calendar-button">
								‹
							</DatePicker.CalendarPrevTrigger>
							<DatePicker.CalendarHeading />
							<DatePicker.CalendarNextTrigger as={ActionButton} unstyled class="ui-calendar-button">
								›
							</DatePicker.CalendarNextTrigger>
						</DatePicker.CalendarHeader>
						<DatePicker.CalendarBody>
							<DatePicker.CalendarGrid class="ui-calendar-grid">
								<DatePicker.CalendarGridHeader>
									<DatePicker.CalendarGridHeaderRow>
										{(day) => (
											<DatePicker.CalendarGridHeaderCell>{day()}</DatePicker.CalendarGridHeaderCell>
										)}
									</DatePicker.CalendarGridHeaderRow>
								</DatePicker.CalendarGridHeader>
								<DatePicker.CalendarGridBody>
									{(week) => (
										<DatePicker.CalendarGridBodyRow weekIndex={week()}>
											{(date) => (
												<Show when={date()} fallback={<td />}>
													{(day) => (
														<DatePicker.CalendarGridBodyCell date={day()}>
															<DatePicker.CalendarGridBodyCellTrigger
																as={ActionButton}
																unstyled
																class="ui-calendar-button"
															/>
														</DatePicker.CalendarGridBodyCell>
													)}
												</Show>
											)}
										</DatePicker.CalendarGridBodyRow>
									)}
								</DatePicker.CalendarGridBody>
							</DatePicker.CalendarGrid>
						</DatePicker.CalendarBody>
					</DatePicker.Calendar>
				</DatePicker.Content>
			</DatePicker.Portal>
		</DatePicker>
	);
}
