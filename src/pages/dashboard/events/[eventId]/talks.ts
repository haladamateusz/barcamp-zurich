import type { APIRoute } from 'astro';
import { loadDashboardEvent } from '../../../../lib/dashboard-events';
import { loadTalks } from '../../../../lib/event-talks';
import { isTodayInZurich } from '../../../../lib/zurich-day';

export const prerender = false;

export const GET: APIRoute = async ({ params }) => {
	if (!params.eventId) return new Response(null, { status: 404 });

	try {
		const event = await loadDashboardEvent(params.eventId);
		if (!event) return new Response(null, { status: 404 });

		if (!isTodayInZurich(event.starts_at)) {
			return new Response(null, { status: 204 });
		}

		return Response.json(await loadTalks(event.id));
	} catch (error) {
		console.error('Could not refresh dashboard event talks', error);
		return new Response(null, { status: 503 });
	}
};
