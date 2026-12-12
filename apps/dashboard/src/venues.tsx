import { createResource, For, Match, Show, Switch } from 'solid-js';
import type { VenueOption } from '../../../src/dashboard/contracts';
import { request } from './api';
import { Breadcrumbs } from './layout';
import { DashboardUnavailable } from './outcome';
import '../../../src/dashboard/directory.css';

export function Venues() {
	const [venues] = createResource(() => request<VenueOption[]>('/api/venues'));

	return (
		<>
			<Breadcrumbs items={[{ label: 'Venues' }]} />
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
				<Match when={venues()?.length === 0}>
					<p class="directory">No venues yet.</p>
				</Match>
				<Match when={venues()}>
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
