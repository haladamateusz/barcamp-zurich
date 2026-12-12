import { createSignal, onCleanup, onMount, type ParentProps } from 'solid-js';

const visibleRows = 5;

export function TalkList(props: ParentProps<{ count: number; label: string }>) {
	const [height, setHeight] = createSignal<number>();
	const overflow = () => props.count > visibleRows;
	let list!: HTMLUListElement;

	onMount(() => {
		function measure() {
			const lastVisible = list.children[visibleRows - 1];
			if (!overflow() || !lastVisible) return;
			setHeight(
				Math.ceil(lastVisible.getBoundingClientRect().bottom - list.getBoundingClientRect().top),
			);
		}

		const resize = new ResizeObserver(measure);
		function observeRows() {
			resize.disconnect();
			resize.observe(list);
			for (const row of Array.from(list.children).slice(0, visibleRows)) resize.observe(row);
			measure();
		}

		// Live updates can replace or reorder the first five rows without changing the count.
		const mutation = new MutationObserver(observeRows);
		mutation.observe(list, { childList: true });
		observeRows();
		onCleanup(() => {
			mutation.disconnect();
			resize.disconnect();
		});
	});

	return (
		<div
			class="dashboard-talk-list"
			classList={{ 'dashboard-talk-list--scroll': overflow() }}
			role="region"
			aria-label={props.label}
			tabIndex={overflow() ? 0 : undefined}
			style={{ 'max-block-size': overflow() && height() ? `${height()}px` : undefined }}
		>
			<ul
				ref={(element) => {
					list = element;
				}}
				role="list"
			>
				{props.children}
			</ul>
		</div>
	);
}
