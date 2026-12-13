import type { JSX } from '@solidjs/web';
import { omit, type ParentProps } from 'solid-js';
import './scroll-list.css';

type ScrollListProps = ParentProps<
	Omit<JSX.HTMLAttributes<HTMLDivElement>, 'role' | 'aria-label' | 'tabindex'> & {
		label: string;
		scrollable: boolean;
		focusable?: boolean;
		listRef?: (element: HTMLUListElement) => void;
	}
>;

export function ScrollList(props: ScrollListProps) {
	const attributes = omit(
		props,
		'label',
		'scrollable',
		'focusable',
		'listRef',
		'class',
		'children',
	);
	return (
		<div
			{...attributes}
			class={['ui-scroll-list', props.class]}
			data-scrollable={props.scrollable ? '' : undefined}
			role="region"
			aria-label={props.label}
			tabindex={(props.focusable ?? props.scrollable) ? 0 : undefined}
		>
			{/* Safari can omit list semantics when list-style is none. */}
			<ul role="list" ref={props.listRef}>
				{props.children}
			</ul>
		</div>
	);
}
