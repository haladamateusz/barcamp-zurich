import { env } from 'cloudflare:workers';

import type { VenueOption } from '../../shared/dashboard-contracts';

export type { VenueOption } from '../../shared/dashboard-contracts';

export const venueAddress = `concat_ws(', ', nullif(venues.street, ''),
	nullif(trim(concat_ws(' ', venues.zip, venues.city)), ''))`;

export async function loadVenues() {
	const { results } = await env.DB.prepare(
		`SELECT id, title, ${venueAddress} AS address, logo_url
		 FROM venues ORDER BY title COLLATE NOCASE, address COLLATE NOCASE, id`,
	).all<VenueOption>();
	return results;
}
