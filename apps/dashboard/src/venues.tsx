import { For, Match, Show, Switch } from 'solid-js';
import type { VenueOption } from '../../../shared/dashboard-contracts';
import { isVenueLogoUrl, venueLogoUrls } from '../../../shared/venue-logos';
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
						<ul class="directory directory--venues">
							<For each={entries()}>
								{(venue) => {
									const logos = isVenueLogoUrl(venue.logo_url)
										? venueLogoUrls(venue.logo_url)
										: null;
									return (
										<li>
											{logos && (
												<div class="venue-logo" aria-hidden="true">
													<img
														class="logo-light"
														src={logos.light}
														alt=""
														width="2076"
														height="425"
													/>
													<img
														class="logo-dark"
														src={logos.dark}
														alt=""
														width="2076"
														height="425"
													/>
												</div>
											)}
											<div class="venue-copy">
												<strong>{venue.title}</strong>
												{venue.address && <span>{venue.address}</span>}
											</div>
										</li>
									);
								}}
							</For>
						</ul>
					)}
				</Match>
			</Switch>
		</>
	);
}
