import { authenticateDashboard } from '../lib/dashboard-auth';
import { loadDashboardSpeaker, loadDashboardSpeakers } from '../lib/dashboard-speakers';
import { isEventRequestId, validateEventForm } from '../lib/dashboard-event-form';
import {
	createDashboardEvent,
	isDashboardEventSwitch,
	loadDashboardEvent,
	loadDashboardEvents,
	removeDashboardEvent,
	setDashboardEventSwitch,
	updateDashboardEvent,
} from '../lib/dashboard-events';
import {
	eventTalksChannel,
	loadTalks,
	removeEventTalk,
	setTalkPresented,
} from '../lib/event-talks';
import { readUrlEncodedForm } from '../lib/read-form';
import { serveSpeakerPhoto } from '../lib/serve-speaker-photo';
import { loadVenues } from '../lib/venues';
import { refreshVoteResults } from '../lib/vote-results';
import { isTodayInZurich, zurichDayBounds } from '../lib/zurich-day';
import type {
	DashboardSession,
	EventRemoved,
	EventResponse,
	EventSaved,
	EventsResponse,
} from './contracts';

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

const eventIdPattern = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const eventPage = new RegExp(`^/events/(?:new|${eventIdPattern}(?:/(?:edit|remove))?)/?$`, 'i');
const eventApi = new RegExp(`^/api/events/(${eventIdPattern})(?:/(talks|settings))?$`, 'i');

const talkApi = new RegExp(`^/api/events/(${eventIdPattern})/talks/(${eventIdPattern})$`, 'i');
const speakerPage = new RegExp(`^/speakers(?:/(${eventIdPattern}))?/?$`, 'i');
const photoPage = new RegExp(`^/dashboard/speaker-photos/(${eventIdPattern})$`, 'i');

function jsonError(message: string, status: number) {
	return Response.json({ error: message }, { status, headers: dashboardHeaders });
}

function methodNotAllowed(allow: string) {
	return new Response(null, { status: 405, headers: { ...dashboardHeaders, Allow: allow } });
}

async function saveEvent(request: Request, context: ExecutionContext, id?: string) {
	const form = await readUrlEncodedForm(request, 8192);
	const requestId = id ?? form?.get('request_id') ?? null;
	if (!id && !isEventRequestId(requestId))
		return jsonError('The form could not be read. Try again.', 400);
	const current = id ? await loadDashboardEvent(id) : null;
	if (id && !current) return jsonError('Event not found.', 404);
	const venues = await loadVenues();
	const details = validateEventForm(form, venues, current?.starts_at);
	if (details.error) return jsonError(details.error, 400);
	if (id) {
		if (!(await updateDashboardEvent(id, details))) return jsonError('Event not found.', 404);
		refreshVoteResults(context, current?.poll_id);
		return Response.json({ id } satisfies EventSaved, { headers: dashboardHeaders });
	}
	if (!requestId) return jsonError('The form could not be read. Try again.', 400);
	await createDashboardEvent(requestId, details);
	return Response.json({ id: requestId } satisfies EventSaved, {
		status: 201,
		headers: dashboardHeaders,
	});
}

async function changeSettings(request: Request, id: string, context: ExecutionContext) {
	const form = await readUrlEncodedForm(request, 256);
	const [[setting, value] = []] = form ?? [];
	if (
		form?.size !== 1 ||
		!setting ||
		!isDashboardEventSwitch(setting) ||
		(value !== '0' && value !== '1')
	) {
		return jsonError('The switch could not be saved. Try again.', 400);
	}
	const [todayStart] = zurichDayBounds(new Date());
	const updated = await setDashboardEventSwitch(id, setting, value === '1', todayStart);
	if (!updated) return jsonError('The switch is unavailable for this event.', 409);
	if (setting === 'voting_open') refreshVoteResults(context, updated.id);
	return new Response(null, { status: 204, headers: dashboardHeaders });
}

async function changeTalk(
	request: Request,
	eventId: string,
	talkId: string,
	context: ExecutionContext,
) {
	if (request.method !== 'PATCH' && request.method !== 'DELETE') {
		return methodNotAllowed('PATCH, DELETE');
	}
	const form = await readUrlEncodedForm(request, 256);
	if (request.method === 'PATCH') {
		const value = form?.get('presented');
		if (form?.size !== 1 || (value !== '0' && value !== '1')) {
			return jsonError('The presented status could not be saved. Try again.', 400);
		}
		if (!(await setTalkPresented(eventId, talkId, value === '1'))) {
			return jsonError('Talk not found.', 404);
		}
	} else {
		if (form?.size !== 1 || form.get('confirm') !== talkId) {
			return jsonError('Confirm removal to continue.', 400);
		}
		const removed = await removeEventTalk(eventId, talkId);
		if (!removed) return jsonError('Talk not found.', 404);
		refreshVoteResults(context, removed.pollId);
	}
	context.waitUntil(
		eventTalksChannel(eventId)
			.broadcastTalks()
			.catch((error) => console.error('Could not broadcast event talks', error)),
	);
	return new Response(null, { status: 204, headers: dashboardHeaders });
}

async function removeEvent(request: Request, id: string, context: ExecutionContext) {
	const form = await readUrlEncodedForm(request, 256);
	if (form?.size !== 1 || form.get('confirm') !== id)
		return jsonError('Confirm removal to continue.', 400);
	const event = await loadDashboardEvent(id);
	if (!event) return jsonError('Event not found.', 404);
	const removed = await removeDashboardEvent(id);
	if (!removed) return jsonError('Event not found.', 404);
	refreshVoteResults(context, event.poll_id);
	const past = removed.starts_at < Date.now() / 1000;
	return Response.json({ past } satisfies EventRemoved, { headers: dashboardHeaders });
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
	const [, rawEventId, eventAction] = eventApi.exec(pathname) ?? [];
	const eventId = rawEventId?.toLowerCase();
	if (
		eventId &&
		eventAction === 'talks' &&
		request.headers.get('Upgrade')?.toLowerCase() === 'websocket'
	) {
		return connectEventTalks(request, url, eventId);
	}

	const identity = await authenticateDashboard(request, url.hostname);
	if (!identity) {
		return new Response('Sign in with a maintainer account to access the dashboard.', {
			status: 403,
			headers: dashboardHeaders,
		});
	}

	const { method } = request;
	const readOnly = method === 'GET' || method === 'HEAD';
	if (!readOnly && pathname.startsWith('/api/') && request.headers.get('Origin') !== url.origin) {
		return jsonError('Submit this request from the dashboard.', 403);
	}

	const websiteOrigin = env.DASHBOARD_WEBSITE_ORIGIN || 'https://barcamp.zuerich';

	try {
		const photoId = photoPage.exec(pathname)?.[1];
		if (photoId) {
			if (!readOnly) return methodNotAllowed('GET, HEAD');
			const photo = await serveSpeakerPhoto(photoId.toLowerCase(), url);
			const headers = new Headers(photo.headers);
			for (const [name, value] of Object.entries(dashboardHeaders)) headers.set(name, value);
			return new Response(photo.body, { status: photo.status, headers });
		}
		const [, talkEventId, talkId] = talkApi.exec(pathname) ?? [];
		if (talkEventId && talkId) {
			return await changeTalk(request, talkEventId.toLowerCase(), talkId.toLowerCase(), context);
		}
		if (pathname === '/api/session') {
			if (!readOnly) return methodNotAllowed('GET, HEAD');
			const firstName = (await identity.loadDisplayName())?.split(/\s+/, 1)[0];
			return Response.json({ firstName, websiteOrigin } satisfies DashboardSession, {
				headers: dashboardHeaders,
			});
		}
		const speakerPath = pathname.startsWith('/api/') && speakerPage.exec(pathname.slice(4));
		if (speakerPath) {
			if (!readOnly) return methodNotAllowed('GET, HEAD');
			const id = speakerPath[1]?.toLowerCase();
			if (!id) {
				return Response.json(await loadDashboardSpeakers(url.searchParams), {
					headers: dashboardHeaders,
				});
			}
			const profile = await loadDashboardSpeaker(id);
			if (!profile) return jsonError('Speaker not found.', 404);
			return Response.json({ ...profile, websiteOrigin }, { headers: dashboardHeaders });
		}
		if (pathname === '/api/venues') {
			if (!readOnly) return methodNotAllowed('GET, HEAD');
			return Response.json(await loadVenues(), { headers: dashboardHeaders });
		}
		if (pathname === '/api/events') {
			if (method === 'POST') return await saveEvent(request, context);
			if (!readOnly) return methodNotAllowed('GET, HEAD, POST');
			const events = await loadDashboardEvents(url.searchParams.get('events') === 'past');
			return Response.json({ events, websiteOrigin } satisfies EventsResponse, {
				headers: dashboardHeaders,
			});
		}
		if (eventId) {
			if (eventAction === 'settings') {
				return method === 'PATCH'
					? await changeSettings(request, eventId, context)
					: methodNotAllowed('PATCH');
			}
			if (!eventAction && method === 'PATCH') return await saveEvent(request, context, eventId);
			if (!eventAction && method === 'DELETE') return await removeEvent(request, eventId, context);
			if (!readOnly)
				return methodNotAllowed(eventAction ? 'GET, HEAD' : 'GET, HEAD, PATCH, DELETE');

			const event = await loadDashboardEvent(eventId);
			if (!event) return jsonError('Event not found.', 404);
			const [todayStart, todayEnd] = zurichDayBounds(new Date());
			const canChangeParticipation = event.starts_at >= todayStart;
			const live = canChangeParticipation && event.starts_at < todayEnd;
			if (eventAction === 'talks' && !live)
				return new Response(null, { status: 204, headers: dashboardHeaders });
			const talks = await loadTalks(event.id);
			const body = {
				event,
				talks,
				liveUntil: live ? todayEnd * 1000 : null,
				canChangeParticipation,
				websiteOrigin,
			} satisfies EventResponse;
			return Response.json(eventAction === 'talks' ? talks : body, { headers: dashboardHeaders });
		}
		if (!readOnly) return methodNotAllowed('GET, HEAD');

		const page =
			pathname === '/' ||
			pathname === '/events' ||
			pathname === '/events/' ||
			pathname === '/venues' ||
			pathname === '/venues/' ||
			eventPage.test(pathname) ||
			speakerPage.test(pathname);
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
