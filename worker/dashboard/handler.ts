import { authenticateDashboard } from '../lib/dashboard-auth';
import { loadDashboardEvent } from '../lib/dashboard-events';
import { eventTalksChannel } from '../lib/event-talks';
import { serveSpeakerPhoto } from '../lib/serve-speaker-photo';
import { isTodayInZurich } from '../../shared/zurich-day';
import { dashboardApi, isDashboardApiPath } from './api';
import { dashboardIdPattern, isDashboardPage } from './pages';
import {
	dashboardHeaders,
	dashboardSignInRequired,
	jsonError,
	methodNotAllowed,
} from './responses';

export const dashboardAssetRoot = '/__dash';

const liveTalkPath = new RegExp(`^/api/events/(${dashboardIdPattern})/talks$`, 'i');
const photoPage = new RegExp(`^/dashboard/speaker-photos/(${dashboardIdPattern})$`, 'i');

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

export function isDashboardAsset(path: string) {
	return path === dashboardAssetRoot || path.startsWith(dashboardAssetRoot + '/');
}

export async function handleSolidDashboard(
	request: Request,
	url: URL,
	env: Env,
	context: ExecutionContext,
) {
	const { pathname } = url;
	if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
		const eventId = liveTalkPath.exec(pathname)?.[1];
		if (eventId) return connectEventTalks(request, url, eventId.toLowerCase());
	}
	if (isDashboardApiPath(pathname)) return dashboardApi.fetch(request, env, context);
	if (!(await authenticateDashboard(request, url.hostname))) return dashboardSignInRequired();

	const readOnly = request.method === 'GET' || request.method === 'HEAD';

	try {
		const photoId = photoPage.exec(pathname)?.[1];
		if (photoId) {
			if (!readOnly) return methodNotAllowed('GET, HEAD');
			const photo = await serveSpeakerPhoto(photoId.toLowerCase(), url);
			const headers = new Headers(photo.headers);
			for (const [name, value] of Object.entries(dashboardHeaders)) headers.set(name, value);
			return new Response(photo.body, { status: photo.status, headers });
		}
		if (!readOnly) return methodNotAllowed('GET, HEAD');

		const page = isDashboardPage(pathname);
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
		return jsonError('Dashboard unavailable. Try again.', 503);
	}
}
