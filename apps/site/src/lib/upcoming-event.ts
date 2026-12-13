import { env } from 'cloudflare:workers';
import { venueAddress } from '../../../../worker/lib/venues';

export interface UpcomingEvent {
	title: string;
	starts_at: number;
	venue: string;
	street: string;
	address: string;
	google_maps_url: string | null;
	logo_url: string | null;
}

export async function loadUpcomingEvent() {
	return env.DB.prepare(
		`
		SELECT events.title, starts_at, venues.title AS venue, venues.street,
		       ${venueAddress} AS address, google_maps_url, venues.logo_url
		FROM events JOIN venues ON venues.id = events.venue_id
		WHERE public = 1 AND starts_at >= ?1
		ORDER BY starts_at ASC, events.rowid ASC
		LIMIT 1
	`,
	)
		.bind(Math.floor(Date.now() / 1000))
		.first<UpcomingEvent>();
}
