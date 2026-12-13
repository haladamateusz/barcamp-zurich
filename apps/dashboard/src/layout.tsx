import { useLocation } from '@solidjs/router';
import type { ParentProps } from 'solid-js';
import { Navbar, type NavbarLink } from '@barcamp-zurich/ui/navbar';
import type { DashboardSession } from '../../../shared/dashboard-contracts';
import { createDashboardQuery } from './api';

function DashboardNavbar() {
	const location = useLocation();
	const session = createDashboardQuery<DashboardSession>('/api/session');
	const path = () => location.pathname.replace(/\/$/, '') || '/events';

	function current(href: string, includeChildren = false): NavbarLink['current'] {
		if (path() === href) return 'page';
		if (includeChildren && path().startsWith(`${href}/`)) return 'location';
	}

	const links = (): NavbarLink[] => {
		const items: NavbarLink[] = [
			{ href: '/events', label: 'Events', current: current('/events', true) },
			{ href: '/speakers', label: 'Speakers', current: current('/speakers', true) },
			{ href: '/venues', label: 'Venues', current: current('/venues') },
		];
		const origin = session.data?.websiteOrigin;
		if (origin) {
			items.push({
				href: new URL('/placeholder', origin).href,
				label: 'Placeholder',
				newTab: true,
			});
		}
		return items;
	};

	return (
		<Navbar
			links={links()}
			accountLabel={session.data?.maskedEmail}
			homeLabel="barcamp Zürich dashboard home"
			navigationLabel="Dashboard navigation"
			mobileNavigationLabel="Dashboard navigation"
			headerClass="dashboard-header"
		/>
	);
}

export function DashboardLayout(props: ParentProps) {
	const location = useLocation();
	const details = () => /^\/events\/[0-9a-f-]{36}\/?$/i.test(location.pathname);
	return (
		<>
			<DashboardNavbar />
			<main
				id="main"
				class={[
					'content-container content-container--narrow content-container--below-navbar',
					{ 'dashboard-content--wide': details() },
				]}
				tabindex={-1}
			>
				{props.children}
			</main>
		</>
	);
}
