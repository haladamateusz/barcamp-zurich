import { createResource, For, Match, Switch } from 'solid-js';
import type { VenueOption } from '../../../src/dashboard/contracts';
import { errorMessage, request } from './api';
import { Breadcrumbs } from './layout';
import '../../../src/dashboard/directory.css';

export function Venues() {
	const [venues] = createResource(() => request<VenueOption[]>('/api/venues'));

	return (
		<>
			<Breadcrumbs items={[{ label: 'Venues' }]} />
			<h1 class="page-heading page-heading--dashboard-section">Venues</h1>
			<Switch>
				<Match when={venues.loading}>
					<p class="directory" role="status">
						Loading venues…
					</p>
				</Match>
				<Match when={venues.error}>
					<p class="directory" role="alert">
						{errorMessage(venues.error, 'Venues could not be loaded.')}
					</p>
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
