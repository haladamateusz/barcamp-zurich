import { A, useLocation } from '@solidjs/router';
import { createResource, For, onCleanup, onMount, Show, type ParentProps } from 'solid-js';
import type { DashboardSession, EventSummary } from '../../../src/dashboard/contracts';
import { attachMobileMenu } from '../../../src/scripts/mobile-menu';
import { request } from './api';
import '../../../src/styles/navbar.css';
import '../../../src/dashboard/breadcrumbs.css';

function DashboardNavbar() {
	const location = useLocation();
	const [session] = createResource(() =>
		request<DashboardSession>('/api/session').catch(() => undefined),
	);
	const firstName = () => session()?.firstName;
	const websiteOrigin = () => session()?.websiteOrigin;

	let menu!: HTMLDetailsElement;
	onMount(() => onCleanup(attachMobileMenu(menu)));

	function MenuItems() {
		const path = () => location.pathname.replace(/\/$/, '');
		return (
			<ul>
				<li>
					<A
						href="/events"
						aria-current={
							!path() || path() === '/events'
								? 'page'
								: path().startsWith('/events/')
									? 'location'
									: undefined
						}
					>
						Events
					</A>
				</li>
				<li>
					<A
						href="/speakers"
						aria-current={
							path() === '/speakers'
								? 'page'
								: path().startsWith('/speakers/')
									? 'location'
									: undefined
						}
					>
						Speakers
					</A>
				</li>
				<li>
					<A href="/venues" aria-current={path() === '/venues' ? 'page' : undefined}>
						Venues
					</A>
				</li>
			</ul>
		);
	}

	return (
		<>
			<header class="site-header">
				<a class="brand" href={websiteOrigin() ?? '/events'} aria-label="barcamp Zürich home">
					<svg
						class="brand-logo"
						viewBox="22 342 1876 432"
						width="220"
						height="51"
						aria-hidden="true"
					>
						<image
							class="logo-light"
							href="/logo%20horizontal%20light%20mode.svg"
							width="1920"
							height="1080"
						/>
						<image
							class="logo-dark"
							href="/logo%20horizontal%20dark%20mode.svg"
							width="1920"
							height="1080"
						/>
					</svg>
				</a>
				<nav class="desktop-nav" aria-label="Dashboard navigation">
					<MenuItems />
				</nav>
				<Show when={firstName()}>
					{(name) => (
						<p class="desktop-first-name" title={name()}>
							{name()}
						</p>
					)}
				</Show>
				<details
					class="mobile-menu"
					ref={(element) => {
						menu = element;
					}}
				>
					<summary aria-label="Navigation menu">
						<span class="menu-label">Menu</span>
						<svg
							width="20"
							height="20"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="1.5"
							stroke-linecap="round"
							aria-hidden="true"
						>
							<path class="menu-line-top" d="M4 8h16" />
							<path class="menu-line-bottom" d="M4 16h16" />
						</svg>
					</summary>
					<nav class="mobile-panel" aria-label="Dashboard navigation">
						<MenuItems />
						<Show when={firstName()}>
							{(name) => (
								<>
									<hr class="mobile-separator" />
									<p class="mobile-first-name">{name()}</p>
								</>
							)}
						</Show>
					</nav>
				</details>
			</header>
			<div class="mobile-menu-backdrop" aria-hidden="true"></div>
		</>
	);
}

interface Breadcrumb {
	label: string;
	href?: string;
}

export function Breadcrumbs(props: { items: Breadcrumb[] }) {
	const items = () => [{ label: 'Dashboard' }, ...props.items] as Breadcrumb[];
	return (
		<nav class="dashboard-breadcrumbs" aria-label="Breadcrumb">
			<ol role="list">
				<For each={items()}>
					{(item, index) => {
						const current = () => index() === items().length - 1;
						return (
							<li>
								<Show when={index() > 0}>
									<span aria-hidden="true">›</span>
								</Show>
								<Show
									when={!current() && item.href}
									fallback={<span aria-current={current() ? 'page' : undefined}>{item.label}</span>}
								>
									{(href) => <A href={href()}>{item.label}</A>}
								</Show>
							</li>
						);
					}}
				</For>
			</ol>
		</nav>
	);
}

export function EventBreadcrumbs(props: { event?: EventSummary; action?: string }) {
	const items = () => {
		const event = props.event;
		const past = event && event.starts_at < Date.now() / 1000;
		const result: Breadcrumb[] = [
			{ label: 'Events', href: past ? '/events?events=past' : '/events' },
		];
		if (event) result.push({ label: event.title, href: `/events/${event.id}` });
		if (props.action) result.push({ label: props.action });
		return result;
	};
	return <Breadcrumbs items={items()} />;
}

export function DashboardLayout(props: ParentProps) {
	const location = useLocation();
	const details = () => /^\/events\/[0-9a-f-]{36}\/?$/i.test(location.pathname);
	const removal = () => /^\/events\/[0-9a-f-]{36}\/remove\/?$/i.test(location.pathname);
	return (
		<>
			<DashboardNavbar />
			<main
				id="main"
				class="content-container content-container--narrow content-container--below-navbar"
				classList={{
					'dashboard-content--wide': details(),
					'content-container--outcome dashboard-outcome': removal(),
				}}
				tabIndex={-1}
			>
				{props.children}
			</main>
		</>
	);
}
