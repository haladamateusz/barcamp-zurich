import { ActionButton } from './action-button';
import { Accordion } from '@kobalte/core/accordion';
import { createSignal, createUniqueId, For } from 'solid-js';
import './accordion.css';

type TextAccordionProps = { items: readonly { title: string; content: string }[] };

export function TextAccordion(props: TextAccordionProps) {
	const [openItems, setOpenItems] = createSignal<string[]>([]);

	return (
		<Accordion
			collapsible
			class="ui-accordion-interactive"
			value={openItems()}
			onChange={setOpenItems}
		>
			<For each={props.items}>
				{(item) => (
					<Accordion.Item class="ui-accordion-item" value={item.title} forceMount>
						<Accordion.Header class="ui-accordion-heading">
							<Accordion.Trigger as={ActionButton} unstyled class="ui-accordion-trigger">
								<span>{item.title}</span>
								<svg
									class="ui-accordion-chevron"
									viewBox="0 0 24 24"
									fill="none"
									stroke="currentColor"
									stroke-width="1.75"
									stroke-linecap="round"
									stroke-linejoin="round"
									aria-hidden="true"
								>
									<path d="m6 9 6 6 6-6" />
								</svg>
							</Accordion.Trigger>
						</Accordion.Header>
						<Accordion.Content class="ui-accordion-panel" inert={!openItems().includes(item.title)}>
							<div class="ui-accordion-panel-inner">
								<p>{item.content}</p>
							</div>
						</Accordion.Content>
					</Accordion.Item>
				)}
			</For>
		</Accordion>
	);
}

export function NativeTextAccordion(props: TextAccordionProps) {
	const group = `accordion-${createUniqueId()}`;
	return (
		<For each={props.items}>
			{(item) => (
				<details class="ui-accordion-item" name={group}>
					<summary class="ui-accordion-trigger">{item.title}</summary>
					<div class="ui-accordion-panel-inner">
						<p>{item.content}</p>
					</div>
				</details>
			)}
		</For>
	);
}
