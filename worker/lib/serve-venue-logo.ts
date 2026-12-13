import { env } from 'cloudflare:workers';
import { parseVenueLogoPath } from '../../shared/venue-logos';

export async function serveVenueLogo(request: Request, pathname: string) {
	const logo = parseVenueLogoPath(pathname);
	if (!logo) return null;
	if (request.method !== 'GET' && request.method !== 'HEAD') {
		return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
	}

	try {
		const venue = await env.DB.prepare(`SELECT 1 AS ok FROM venues WHERE logo_url = ?1`)
			.bind(logo.logoUrl)
			.first();
		if (!venue) return new Response(null, { status: 404 });

		const object = await env.VENUE_LOGOS.get(logo.key);
		if (!object) return new Response(null, { status: 404 });

		const headers = new Headers();
		object.writeHttpMetadata(headers);
		headers.set('Content-Type', 'image/svg+xml');
		headers.set('Cache-Control', 'public, max-age=86400');
		headers.set('ETag', object.httpEtag);
		return new Response(request.method === 'HEAD' ? null : object.body, { headers });
	} catch (error) {
		console.error('Could not serve venue logo', error);
		return new Response(null, { status: 503 });
	}
}
