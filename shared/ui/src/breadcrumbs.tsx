import { Breadcrumbs as KobalteBreadcrumbs } from '@kobalte/core/breadcrumbs';
import { For, Show } from 'solid-js';
import './breadcrumbs.css';

export interface Breadcrumb {
	label: string;
	href?: string;
}

export function Breadcrumbs(props: { items: readonly Breadcrumb[] }) {
	return (
		<KobalteBreadcrumbs class="ui-breadcrumbs" translations={{ breadcrumbs: 'Breadcrumb' }}>
			<ol role="list">
				<For each={props.items}>
					{(item, index) => {
						const current = () => index() === props.items.length - 1;
						return (
							<li>
								<Show when={index() > 0}>
									<KobalteBreadcrumbs.Separator class="ui-breadcrumb-separator">
										<svg
											viewBox="0 0 16 16"
											fill="none"
											stroke="currentColor"
											stroke-width="1.5"
											stroke-linecap="round"
											stroke-linejoin="round"
										>
											<path d="m6 4 4 4-4 4" />
										</svg>
									</KobalteBreadcrumbs.Separator>
								</Show>
								<Show
									when={!current() && item.href}
									fallback={<span aria-current={current() ? 'page' : undefined}>{item.label}</span>}
								>
									{(href) => (
										<KobalteBreadcrumbs.Link href={href()}>{item.label}</KobalteBreadcrumbs.Link>
									)}
								</Show>
							</li>
						);
					}}
				</For>
			</ol>
		</KobalteBreadcrumbs>
	);
}
