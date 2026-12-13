export function attachMobileMenu(menu: HTMLDetailsElement) {
	const summary = menu.querySelector<HTMLElement>('summary')!;
	const panel = menu.querySelector<HTMLElement>('.mobile-panel')!;
	const desktop = window.matchMedia('(min-width: 64rem)');
	const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
	let closingTimer: ReturnType<typeof setTimeout> | undefined;
	menu.classList.add('is-enhanced');
	menu.toggleAttribute('data-expanded', menu.open);
	panel.inert = !menu.open;
	summary.setAttribute('aria-expanded', String(menu.open));

	function setOpen(open: boolean, immediate = false) {
		clearTimeout(closingTimer);
		summary.setAttribute('aria-expanded', String(open));
		panel.inert = !open;
		if (open) {
			menu.open = true;
			// Establish the starting pose after native details reveals its content.
			void panel.offsetWidth;
			menu.setAttribute('data-expanded', '');
		} else {
			menu.removeAttribute('data-expanded');
			if (immediate || reducedMotion.matches) menu.open = false;
			else
				closingTimer = setTimeout(() => {
					menu.open = false;
				}, 180);
		}
	}
	const onSummaryClick = (event: MouseEvent) => {
		event.preventDefault();
		setOpen(!menu.hasAttribute('data-expanded'));
	};
	const onMenuClick = (event: MouseEvent) => {
		if (event.target instanceof Element && event.target.closest('a')) setOpen(false);
	};
	const onKeyDown = (event: KeyboardEvent) => {
		if (event.key === 'Escape' && menu.open) {
			setOpen(false);
			summary.focus();
		}
	};
	const onOutsideClick = (event: MouseEvent) => {
		if (menu.open && event.target instanceof Node && !menu.contains(event.target)) setOpen(false);
	};
	const onBreakpoint = () => setOpen(false, true);
	summary.addEventListener('click', onSummaryClick);
	menu.addEventListener('click', onMenuClick);
	document.addEventListener('keydown', onKeyDown);
	document.addEventListener('click', onOutsideClick);
	desktop.addEventListener('change', onBreakpoint);

	return () => {
		clearTimeout(closingTimer);
		summary.removeEventListener('click', onSummaryClick);
		menu.removeEventListener('click', onMenuClick);
		document.removeEventListener('keydown', onKeyDown);
		document.removeEventListener('click', onOutsideClick);
		desktop.removeEventListener('change', onBreakpoint);
	};
}
