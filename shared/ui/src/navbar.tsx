import { For, onSettled, Show } from 'solid-js';
import { attachMobileMenu } from '../../browser/mobile-menu';
import '../../styles/navbar.css';
import './navbar.css';
import { ExternalLink } from './external-link';

export type NavbarLink = {
	href: string;
	label: string;
	current?: 'page' | 'location';
	newTab?: boolean;
};
type SocialLink = NavbarLink & { platform: 'luma' | 'meetup' | 'linkedin' };
type NavbarProps = {
	links: readonly NavbarLink[];
	socialLinks?: readonly SocialLink[];
	accountLabel?: string;
	homeLabel?: string;
	navigationLabel?: string;
	mobileNavigationLabel?: string;
	headerClass?: string;
};

function NavItems(props: { links: readonly NavbarLink[] }) {
	return (
		<For each={props.links} keyed={(link) => link.href}>
			{(link) => (
				<li>
					<Show
						when={link().newTab}
						fallback={
							<a href={link().href} aria-current={link().current}>
								{link().label}
							</a>
						}
					>
						<ExternalLink
							class="navbar-external-link"
							href={link().href}
							aria-current={link().current}
							newTab
						>
							{link().label}
						</ExternalLink>
					</Show>
				</li>
			)}
		</For>
	);
}

export function Navbar(props: NavbarProps) {
	let navbar!: HTMLDivElement;
	let menu!: HTMLDetailsElement;
	const socialLinks = () => props.socialLinks ?? [];

	onSettled(() => {
		const detachMobileMenu = attachMobileMenu(menu);
		const listeners = new AbortController();
		const syncScrollState = () => navbar.toggleAttribute('data-at-top', window.scrollY <= 16);

		syncScrollState();
		window.addEventListener('pageshow', syncScrollState, { signal: listeners.signal });
		window.addEventListener(
			'scroll',
			() => {
				navbar.toggleAttribute('data-scroll-animated', true);
				syncScrollState();
			},
			{ passive: true, signal: listeners.signal },
		);

		return () => {
			listeners.abort();
			detachMobileMenu();
		};
	});

	// Render the top-of-page state before the scroll listeners are attached.
	return (
		<div
			class="site-navbar"
			data-site-navbar=""
			data-at-top=""
			ref={(element) => {
				navbar = element;
			}}
		>
			<header class={['site-header', props.headerClass]}>
				<a class="brand" href="/" aria-label={props.homeLabel ?? 'barcamp Zürich home'}>
					{/* Crop the export's empty canvas while preserving the original artwork. */}
					<svg
						class="brand-logo"
						viewBox="22 342 1876 432"
						width="220"
						height="51"
						aria-hidden="true"
					>
						<image
							class="logo-light"
							href="/logo-horizontal-light-mode.svg"
							width="1920"
							height="1080"
						/>
						<image
							class="logo-dark"
							href="/logo-horizontal-dark-mode.svg"
							width="1920"
							height="1080"
						/>
					</svg>
				</a>

				<nav class="desktop-nav" aria-label={props.navigationLabel ?? 'Main navigation'}>
					<ul>
						<NavItems links={props.links} />
					</ul>
				</nav>
				<Show when={socialLinks().length}>
					<div class="desktop-socials">
						<div class="social-icons">
							<For each={socialLinks()}>
								{(link) => (
									<a href={link.href} aria-label={link.label} title={link.label}>
										<span class={`social-icon social-icon--${link.platform}`} aria-hidden="true" />
									</a>
								)}
							</For>
						</div>
					</div>
				</Show>
				<Show when={props.accountLabel}>
					{(label) => (
						<p class="desktop-account-label" title={label()}>
							{label()}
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
					<nav class="mobile-panel" aria-label={props.mobileNavigationLabel ?? 'Mobile navigation'}>
						<ul>
							<NavItems links={props.links} />
						</ul>
						<Show when={socialLinks().length}>
							<hr class="mobile-separator" />
							<ul class="mobile-socials" aria-label="Social platforms">
								<NavItems links={socialLinks()} />
							</ul>
						</Show>
						<Show when={props.accountLabel}>
							{(label) => (
								<>
									<hr class="mobile-separator" />
									<p class="mobile-account-label">{label()}</p>
								</>
							)}
						</Show>
					</nav>
				</details>
			</header>
			<div class="mobile-menu-backdrop" aria-hidden="true" />
		</div>
	);
}
