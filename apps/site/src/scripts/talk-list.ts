export const talkResultMotion = { duration: 280, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' };

interface TalkListRow {
	slot: HTMLLIElement;
	card: HTMLElement;
}

export function mountTalkList(viewport: HTMLElement) {
	const list = viewport.querySelector('ul')!;
	const visibleRows = Number(viewport.dataset.talkList);
	const fitViewport = viewport.hasAttribute('data-fit-viewport');
	const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
	const moves = new Map<HTMLElement, Animation>();
	// Keep the next row ready while the browser scrolls between snap points.
	const buffer = 1;
	let rows = readRows();
	let rowSize = 0;
	let stride = 0;
	let firstMounted = 0;
	let endMounted = rows.length;
	let measuredWidth = 0;
	let measuredHeight = 0;

	function readRows(): TalkListRow[] {
		return Array.from(list.children, (slot) => ({
			slot: slot as HTMLLIElement,
			card: slot.firstElementChild as HTMLElement,
		}));
	}

	function showRow(index: number, visible: boolean) {
		const { slot, card } = rows[index];
		if (visible) {
			if (!slot.contains(card)) slot.appendChild(card);
			slot.removeAttribute('aria-hidden');
		} else {
			if (card.contains(document.activeElement)) viewport.focus({ preventScroll: true });
			card.remove();
			slot.setAttribute('aria-hidden', 'true');
		}
	}

	function draw() {
		if (!stride) return;
		const top = Math.max(0, viewport.scrollTop);
		const bottom = top + viewport.clientHeight;
		const first = Math.max(0, Math.floor(top / stride) - buffer);
		const end = Math.min(rows.length, Math.ceil(bottom / stride) + buffer);
		if (first === firstMounted && end === endMounted) return;
		for (let i = firstMounted; i < endMounted; i++) {
			if (i < first || i >= end) showRow(i, false);
		}
		for (let i = first; i < end; i++) {
			if (i < firstMounted || i >= endMounted) showRow(i, true);
		}
		firstMounted = first;
		endMounted = end;
	}

	function measure(position = stride ? viewport.scrollTop / stride : 0) {
		if (!fitViewport) viewport.toggleAttribute('data-overflow', rows.length > visibleRows);
		viewport.removeAttribute('data-virtual');
		viewport.style.removeProperty('--talk-row-size');

		// Measure natural card heights so full titles still fit at narrow widths.
		rows.forEach((_, index) => showRow(index, true));
		firstMounted = 0;
		endMounted = rows.length;
		measuredWidth = list.clientWidth;
		const overflow = fitViewport
			? viewport.scrollHeight > viewport.clientHeight
			: rows.length > visibleRows;
		if (fitViewport) viewport.toggleAttribute('data-overflow', overflow);
		viewport.toggleAttribute('data-scrollable', fitViewport || overflow);
		if (!overflow) {
			viewport.removeAttribute('tabindex');
			measuredHeight = viewport.clientHeight;
			stride = 0;
			for (const { slot } of rows) {
				slot.removeAttribute('aria-posinset');
				slot.removeAttribute('aria-setsize');
			}
			return;
		}
		viewport.tabIndex = 0;
		rowSize = Math.ceil(
			rows.reduce((max, { card }) => Math.max(max, card.getBoundingClientRect().height), 0),
		);
		stride = rowSize + parseFloat(getComputedStyle(list).rowGap);
		viewport.style.setProperty('--talk-row-size', `${rowSize}px`);
		viewport.setAttribute('data-virtual', '');
		measuredHeight = viewport.clientHeight;
		rows.forEach(({ slot }, index) => {
			slot.setAttribute('aria-posinset', String(index + 1));
			slot.setAttribute('aria-setsize', String(rows.length));
		});
		viewport.scrollTop = position * stride;
		draw();
	}

	function cancelMoves() {
		for (const move of moves.values()) move.cancel();
		moves.clear();
	}

	measure();
	viewport.addEventListener('scroll', draw, { passive: true });
	reducedMotion.addEventListener('change', cancelMoves);
	const resize = new ResizeObserver(() => {
		if (
			list.clientWidth !== measuredWidth ||
			(fitViewport && viewport.clientHeight !== measuredHeight)
		)
			measure();
	});
	resize.observe(list);
	if (fitViewport) resize.observe(viewport);
	void document.fonts.ready.then(() => measure());

	return {
		setRows(update: (current: readonly TalkListRow[]) => TalkListRow[]) {
			const position = stride ? viewport.scrollTop / stride : 0;
			const previousTops = new Map<HTMLLIElement, number>();
			if (!reducedMotion.matches) {
				for (const { slot, card } of rows) {
					const element = slot.contains(card) ? card : slot;
					previousTops.set(slot, element.getBoundingClientRect().top);
				}
			}
			// Read the current visual positions before interrupting any in-flight moves.
			cancelMoves();
			const nextRows = update(rows);
			const nextSlots = new Set(nextRows.map(({ slot }) => slot));
			for (const { slot } of rows) {
				if (!nextSlots.has(slot)) slot.remove();
			}
			let next = list.firstElementChild;
			for (const { slot } of nextRows) {
				if (slot === next) next = next.nextElementSibling;
				else list.insertBefore(slot, next);
			}
			rows = nextRows;
			measure(position);

			const offsets = rows.slice(firstMounted, endMounted).flatMap(({ slot, card }) => {
				const top = previousTops.get(slot);
				return top === undefined ? [] : [{ card, offset: top - card.getBoundingClientRect().top }];
			});
			for (const { card, offset } of offsets) {
				if (Math.abs(offset) < 1) continue;
				const move = card.animate(
					[{ transform: `translateY(${offset}px)` }, { transform: 'translateY(0)' }],
					talkResultMotion,
				);
				moves.set(card, move);
				move.onfinish = () => {
					moves.delete(card);
				};
			}
		},
		reveal(index: number) {
			if (!stride) return;
			const top = viewport.scrollTop;
			const rowTop = index * stride;
			if (rowTop >= top && rowTop + rowSize <= top + viewport.clientHeight) return;
			const start =
				rowTop < top
					? index
					: Math.max(0, Math.ceil((rowTop + rowSize - viewport.clientHeight) / stride));
			viewport.scrollTop = start * stride;
			draw();
		},
	};
}
