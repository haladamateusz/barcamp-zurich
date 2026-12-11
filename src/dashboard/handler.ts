import { authenticateDashboard } from '../lib/dashboard-auth';
import { loadDashboardEvent, loadDashboardEvents } from '../lib/dashboard-events';
import { eventTalksChannel, loadTalks } from '../lib/event-talks';
import { isTodayInZurich, zurichDayBounds } from '../lib/zurich-day';
import type { EventResponse, EventsResponse } from './contracts';

export const dashboardAssetRoot = '/__dash';

const dashboardHeaders = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' };

export async function connectEventTalks(request: Request, url: URL, eventId: string) {
	if (request.method !== 'GET') {
		return new Response(null, { status: 405, headers: { ...dashboardHeaders, Allow: 'GET' } });
	}
	if (
		request.headers.get('Origin') !== url.origin ||
		!(await authenticateDashboard(request, url.hostname))
	) {
		return new Response(null, { status: 403, headers: dashboardHeaders });
	}

	try {
		const event = await loadDashboardEvent(eventId);
		if (!event || !isTodayInZurich(event.starts_at)) {
			return new Response(null, { status: 404, headers: dashboardHeaders });
		}
		return await eventTalksChannel(event.id).fetch(
			new Request(new URL('/event-talks', url), request),
		);
	} catch (error) {
		console.error('Could not connect to live event talks', error);
		return new Response(null, { status: 503, headers: dashboardHeaders });
	}
}

const eventPage = /^\/events\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/?$/i;

export function isDashboardAsset(path: string) {
	return path === dashboardAssetRoot || path.startsWith(dashboardAssetRoot + '/');
}

export async function handleSolidDashboard(request: Request, url: URL, env: Env) {
	const { pathname } = url;
	const talksEventId =
		pathname.startsWith('/api/') && pathname.endsWith('/talks')
			? eventPage.exec(pathname.slice(4, -6))?.[1]?.toLowerCase()
			: undefined;
	if (talksEventId && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
		return connectEventTalks(request, url, talksEventId);
	}

	if (!(await authenticateDashboard(request, url.hostname))) {
		return new Response('Sign in with a maintainer account to access the dashboard.', {
			status: 403,
			headers: dashboardHeaders,
		});
	}

	if (request.method !== 'GET' && request.method !== 'HEAD') {
		return new Response(null, {
			status: 405,
			headers: { ...dashboardHeaders, Allow: 'GET, HEAD' },
		});
	}

	const websiteOrigin = env.DASHBOARD_WEBSITE_ORIGIN || 'https://barcamp.zuerich';

	try {
		if (pathname === '/api/events') {
			const events = await loadDashboardEvents(url.searchParams.get('events') === 'past');
			return Response.json({ events, websiteOrigin } satisfies EventsResponse, {
				headers: dashboardHeaders,
			});
		}

		const eventId =
			talksEventId ??
			(pathname.startsWith('/api/') && eventPage.exec(pathname.slice(4))?.[1]?.toLowerCase());
		if (eventId) {
			const event = await loadDashboardEvent(eventId);
			if (event) {
				const [todayStart, todayEnd] = zurichDayBounds(new Date());
				const live = event.starts_at >= todayStart && event.starts_at < todayEnd;
				if (talksEventId && !live)
					return new Response(null, { status: 204, headers: dashboardHeaders });
				const talks = await loadTalks(event.id);
				const body = {
					event,
					talks,
					liveUntil: live ? todayEnd * 1000 : null,
					websiteOrigin,
				} satisfies EventResponse;
				return Response.json(talksEventId ? talks : body, { headers: dashboardHeaders });
			}
		}

		const page =
			pathname === '/' ||
			pathname === '/events' ||
			pathname === '/events/' ||
			eventPage.test(pathname);
		if (page || pathname.startsWith(dashboardAssetRoot + '/assets/')) {
			const assetUrl = new URL(page ? dashboardAssetRoot + '/' : pathname, url);
			const asset = await env.ASSETS.fetch(new Request(assetUrl, request));
			const headers = new Headers(asset.headers);
			for (const [name, value] of Object.entries(dashboardHeaders)) headers.set(name, value);
			return new Response(asset.body, { status: asset.status, headers });
		}

		return new Response('Not found', { status: 404, headers: dashboardHeaders });
	} catch (error) {
		console.error('Could not serve the Solid dashboard', error);
		return new Response('Dashboard unavailable', { status: 503, headers: dashboardHeaders });
	}
}
