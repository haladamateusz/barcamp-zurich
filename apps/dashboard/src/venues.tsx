import { For, Match, Show, Switch } from 'solid-js';
import type { VenueOption } from '../../../shared/dashboard-contracts';
import { createDashboardQuery } from './api';
import { DashboardBreadcrumbs } from './components/breadcrumbs';
import { DashboardUnavailable } from './components/outcome';

export function Venues() {
	const venues = createDashboardQuery<VenueOption[]>('/api/venues');

	return (
		<>
			<DashboardBreadcrumbs items={[{ label: 'Venues' }]} />
			<Show when={!venues.error}>
				<h1 class="page-heading page-heading--dashboard-section">Venues</h1>
			</Show>
			<Switch>
				<Match when={venues.loading}>
					<p class="directory" role="status">
						Loading venues…
					</p>
				</Match>
				<Match when={venues.error}>
					<DashboardUnavailable
						title="Venues unavailable"
						error={venues.error}
						message="Venues could not be loaded."
					/>
				</Match>
				<Match when={venues.data?.length === 0}>
					<p class="directory">No venues yet.</p>
				</Match>
				<Match when={venues.data}>
					{(entries) => (
						<ul class="directory">
							<For each={entries()}>
								{(venue) => (
									<li>
										<strong>{venue.title}</strong>
										{venue.address && <span>{venue.address}</span>}
									</li>
								)}
							</For>
						</ul>
					)}
				</Match>
			</Switch>
		</>
	);
}
