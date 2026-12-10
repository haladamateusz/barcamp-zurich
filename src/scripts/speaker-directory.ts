const grid = document.querySelector<HTMLUListElement>('[data-speaker-grid]');
const more = document.querySelector<HTMLAnchorElement>('[data-more-speakers]');
const speakerStatus = document.querySelector<HTMLElement>('[data-speaker-status]');

if (grid && more && speakerStatus) {
	mountSpeakerDirectory(grid, more, speakerStatus);
}

function mountSpeakerDirectory(
	grid: HTMLUListElement,
	more: HTMLAnchorElement,
	status: HTMLElement,
) {
	let loading = false;
	const observer =
		'IntersectionObserver' in window
			? new IntersectionObserver(
					([entry]) => {
						if (entry.isIntersecting && document.activeElement !== more) void loadMore();
					},
					{ rootMargin: '0px 0px 160px' },
				)
			: undefined;

	async function loadMore() {
		if (loading || more.hidden) return;
		loading = true;
		observer?.unobserve(more);
		more.setAttribute('aria-disabled', 'true');
		status.textContent = 'Loading speakers…';

		try {
			const response = await fetch(more.href);
			if (!response.ok) throw new Error('Could not load the next page');
			const page = new DOMParser().parseFromString(await response.text(), 'text/html');
			if (!page.getElementById('speakers-heading'))
				throw new Error('Expected the speaker directory');
			const cards = Array.from(page.querySelectorAll<HTMLElement>('[data-speaker-grid] > li'));
			const nextHref = page.querySelector('[data-more-speakers]')?.getAttribute('href');
			const moveFocus = document.activeElement === more;
			for (const card of cards) grid.appendChild(card);
			status.textContent = cards.length
				? `${cards.length} more ${cards.length === 1 ? 'speaker' : 'speakers'} loaded.`
				: 'No more speakers.';

			if (moveFocus) {
				const focusTarget = cards[0]?.querySelector('a') ?? status;
				if (focusTarget === status) status.tabIndex = -1;
				focusTarget.focus();
			}

			if (nextHref) {
				more.href = nextHref;
				observer?.observe(more);
			} else {
				more.hidden = true;
			}
		} catch {
			status.textContent = 'Could not load more speakers. Try again.';
		} finally {
			loading = false;
			more.removeAttribute('aria-disabled');
		}
	}

	more.addEventListener('click', (event) => {
		if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
		event.preventDefault();
		void loadMore();
	});
	observer?.observe(more);
}
