import { Hono } from 'hono';
import { authenticateDashboard, type DashboardIdentity } from '../lib/dashboard-auth';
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
import { ensurePollQrCodes, pollQrKey, removePollQrCodes } from '../lib/poll-qr-codes';
import {
	broadcastSpeakerPhotoChange,
	loadSpeakerForPhoto,
	prepareSpeakerPhoto,
	removeSpeakerPhoto,
	saveSpeakerPhoto,
} from '../lib/speaker-photo-upload';
import { loadVenues } from '../lib/venues';
import { refreshVoteResults } from '../lib/vote-results';
import { zurichDayBounds } from '../../shared/zurich-day';
import type {
	DashboardSession,
	EventRemoved,
	EventResponse,
	EventSaved,
	EventsResponse,
} from '../../shared/dashboard-contracts';
import { docsInitializer, swaggerPage, swaggerScript, swaggerStylesheet } from './docs';
import { dashboardOpenApi } from './openapi';
import { dashboardIdPattern } from './pages';
import {
	dashboardHeaders,
	dashboardSignInRequired,
	jsonError,
	methodNotAllowed,
} from './responses';

const resourceId = new RegExp(`^${dashboardIdPattern}$`, 'i');
type BackgroundContext = Pick<ExecutionContext, 'waitUntil'>;

async function saveEvent(
	request: Request,
	context: BackgroundContext,
	websiteOrigin: string,
	id?: string,
) {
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
	const created = await loadDashboardEvent(requestId);
	if (!created?.poll_id) throw new Error('Created event has no poll.');
	await ensurePollQrCodes(created.poll_id, websiteOrigin);
	return Response.json({ id: requestId } satisfies EventSaved, {
		status: 201,
		headers: dashboardHeaders,
	});
}

async function changeSettings(request: Request, id: string, context: BackgroundContext) {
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
	context: BackgroundContext,
) {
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

async function removeEvent(request: Request, id: string, context: BackgroundContext) {
	const form = await readUrlEncodedForm(request, 256);
	if (form?.size !== 1 || form.get('confirm') !== id)
		return jsonError('Confirm removal to continue.', 400);
	const event = await loadDashboardEvent(id);
	if (!event) return jsonError('Event not found.', 404);
	const removed = await removeDashboardEvent(id);
	if (!removed) return jsonError('Event not found.', 404);
	refreshVoteResults(context, event.poll_id);
	if (event.poll_id) {
		context.waitUntil(
			removePollQrCodes(event.poll_id).catch((error) => {
				console.error('Could not remove poll QR codes', error);
			}),
		);
	}
	const past = removed.starts_at < Date.now() / 1000;
	return Response.json({ past } satisfies EventRemoved, { headers: dashboardHeaders });
}

async function handleSpeakerPhoto(
	request: Request,
	url: URL,
	id: string,
	context: BackgroundContext,
) {
	const { method } = request;
	const eventId = url.searchParams.get('eventId');
	const talkId = url.searchParams.get('talkId');
	const source =
		eventId && talkId && resourceId.test(eventId) && resourceId.test(talkId)
			? { eventId: eventId.toLowerCase(), talkId: talkId.toLowerCase() }
			: undefined;
	if (!source && (eventId !== null || talkId !== null)) {
		return jsonError('Open the photo from a valid talk link.', 400);
	}

	const speaker = await loadSpeakerForPhoto(id, source);
	if (!speaker) return jsonError('Speaker not found.', 404);
	if (method === 'GET' || method === 'HEAD') {
		return Response.json(speaker, { headers: dashboardHeaders });
	}

	if (method === 'PUT') {
		if (!speaker.photo_allowed)
			return jsonError('Photo publication is unavailable for this speaker or talk.', 403);
		const upload = await prepareSpeakerPhoto(request);
		if (upload.error) return jsonError(upload.error, upload.status);
		if (!(await saveSpeakerPhoto(speaker, source, upload.image, context))) {
			return jsonError(
				'The speaker photo or its availability changed. Review the current photo and try again.',
				409,
			);
		}
	} else {
		const fields = await readUrlEncodedForm(request, 256);
		if (fields?.size !== 1 || !fields.has('confirm'))
			return jsonError('Confirm removal to continue.', 400);
		if (
			!speaker.photo_url ||
			fields.get('confirm') !== (speaker.photo_version ?? speaker.id) ||
			!(await removeSpeakerPhoto(speaker))
		) {
			return jsonError(
				'The speaker photo changed. Review the current photo before removing it.',
				409,
			);
		}
	}
	context.waitUntil(broadcastSpeakerPhotoChange(speaker.id));
	return new Response(null, { status: 204, headers: dashboardHeaders });
}

async function readEvent(eventId: string, websiteOrigin: string, talksOnly = false) {
	const event = await loadDashboardEvent(eventId);
	if (!event) return jsonError('Event not found.', 404);

	const [todayStart, todayEnd] = zurichDayBounds(new Date());
	const canChangeParticipation = event.starts_at >= todayStart;
	const live = canChangeParticipation && event.starts_at < todayEnd;
	if (talksOnly && !live) return new Response(null, { status: 204, headers: dashboardHeaders });

	const talks = await loadTalks(event.id);
	const body = {
		event,
		talks,
		liveUntil: live ? todayEnd * 1000 : null,
		canChangeParticipation,
		websiteOrigin,
	} satisfies EventResponse;
	return Response.json(talksOnly ? talks : body, { headers: dashboardHeaders });
}

export function isDashboardApiPath(pathname: string) {
	return pathname.slice(0, '/api/'.length).toLowerCase() === '/api/';
}

function apiPath(request: Request) {
	const { pathname } = new URL(request.url);
	const [, , resource, idOrEmpty, action] = pathname.toLowerCase().split('/');

	// The existing speaker routes and UUID-based event routes accept either case.
	if (resource === 'speakers') {
		const path = pathname.toLowerCase();
		return action === undefined || action === '' ? path.replace(/\/$/, '') : path;
	}
	if (resource === 'events' && idOrEmpty) return pathname.toLowerCase();
	return pathname;
}

type DashboardApi = {
	Bindings: Env & { DASHBOARD_DISPLAY_NAMES?: string };
	Variables: { identity: DashboardIdentity; websiteOrigin: string };
};

function configuredDisplayName(namesJson: string | undefined, email: string) {
	if (!namesJson) return;

	try {
		const names: unknown = JSON.parse(namesJson);
		const key = email.trim().toLowerCase();
		if (!names || typeof names !== 'object' || !Object.hasOwn(names, key)) return;

		const name = (names as Record<string, unknown>)[key];
		return typeof name === 'string' ? name.trim() || undefined : undefined;
	} catch {
		// An invalid setting leaves the Access profile and username fallbacks available.
	}
}

export const dashboardApi = new Hono<DashboardApi>({ getPath: apiPath });

dashboardApi.use('*', async (c, next) => {
	const url = new URL(c.req.raw.url);
	const identity = await authenticateDashboard(c.req.raw, url.hostname);
	if (!identity) return dashboardSignInRequired();
	if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.req.header('Origin') !== url.origin) {
		return jsonError('Submit this request from the dashboard.', 403);
	}

	c.set('identity', identity);
	c.set('websiteOrigin', c.env.DASHBOARD_WEBSITE_ORIGIN || 'https://barcamp.zuerich');
	await next();
	for (const [name, value] of Object.entries(dashboardHeaders)) c.header(name, value);
});

dashboardApi.notFound(() => new Response('Not found', { status: 404, headers: dashboardHeaders }));
dashboardApi.onError((error) => {
	console.error('Could not serve the Solid dashboard API', error);
	return jsonError('Dashboard unavailable. Try again.', 503);
});

const eventPath = `/events/:eventId{${dashboardIdPattern}}` as const;
const speakerPath = `/speakers/:speakerId{${dashboardIdPattern}}` as const;
const talkPath = `${eventPath}/talks/:talkId{${dashboardIdPattern}}` as const;
const readOnly = () => methodNotAllowed('GET, HEAD');
const routes = dashboardApi.basePath('/api');

routes
	.get('/docs', swaggerPage)
	.get('/docs/swagger-ui.css', swaggerStylesheet)
	.get('/docs/swagger-ui.js', swaggerScript)
	.get(
		'/docs/init.js',
		() =>
			new Response(docsInitializer, {
				headers: { 'Content-Type': 'text/javascript; charset=utf-8' },
			}),
	)
	.get('/openapi.json', (c) => c.json(dashboardOpenApi));

routes
	.get('/session', async (c) => {
		const { email, loadDisplayName } = c.var.identity;
		const displayName =
			configuredDisplayName(c.env.DASHBOARD_DISPLAY_NAMES, email) ?? (await loadDisplayName());
		const firstName = displayName?.split(/\s+/, 1)[0];
		const username = firstName ? undefined : email.trim().split('@', 1)[0];
		return c.json({
			firstName,
			username,
			websiteOrigin: c.var.websiteOrigin,
		} satisfies DashboardSession);
	})
	.all('/session', readOnly)
	.get('/venues', async (c) => c.json(await loadVenues()))
	.all('/venues', readOnly)
	.get('/speakers', async (c) =>
		c.json(await loadDashboardSpeakers(new URL(c.req.url).searchParams)),
	)
	.all('/speakers', readOnly)
	.get(speakerPath, async (c) => {
		const profile = await loadDashboardSpeaker(c.req.param('speakerId'));
		if (!profile) return jsonError('Speaker not found.', 404);
		return c.json({ ...profile, websiteOrigin: c.var.websiteOrigin });
	})
	.all(speakerPath, readOnly)
	.on(['GET', 'PUT', 'DELETE'], `${speakerPath}/photo`, (c) =>
		handleSpeakerPhoto(c.req.raw, new URL(c.req.url), c.req.param('speakerId'), c.executionCtx),
	)
	.all(`${speakerPath}/photo`, () => methodNotAllowed('GET, HEAD, PUT, DELETE'));

routes
	.get('/events', async (c) => {
		const events = await loadDashboardEvents(c.req.query('events') === 'past');
		return c.json({ events, websiteOrigin: c.var.websiteOrigin } satisfies EventsResponse);
	})
	.post('/events', (c) => saveEvent(c.req.raw, c.executionCtx, c.var.websiteOrigin))
	.all('/events', () => methodNotAllowed('GET, HEAD, POST'))
	.get(eventPath, (c) => readEvent(c.req.param('eventId'), c.var.websiteOrigin))
	.patch(eventPath, (c) =>
		saveEvent(c.req.raw, c.executionCtx, c.var.websiteOrigin, c.req.param('eventId')),
	)
	.delete(eventPath, (c) => removeEvent(c.req.raw, c.req.param('eventId'), c.executionCtx))
	.all(eventPath, () => methodNotAllowed('GET, HEAD, PATCH, DELETE'))
	.post(`${eventPath}/qr-codes`, async (c) => {
		const event = await loadDashboardEvent(c.req.param('eventId'));
		if (!event) return jsonError('Event not found.', 404);
		if (!event.poll_id) return jsonError('No poll attached to this event.', 409);
		await ensurePollQrCodes(event.poll_id, c.var.websiteOrigin);
		const base = `/api/events/${event.id}/qr-codes`;
		return c.json({ vote: `${base}/vote`, submitTalk: `${base}/submit-talk` });
	})
	.all(`${eventPath}/qr-codes`, () => methodNotAllowed('POST'))
	.get(`${eventPath}/qr-codes/:kind{vote|submit-talk}`, async (c) => {
		const event = await loadDashboardEvent(c.req.param('eventId'));
		if (!event?.poll_id) return jsonError('Poll not found.', 404);
		const kind = c.req.param('kind');
		if (kind !== 'vote' && kind !== 'submit-talk') return jsonError('QR code not found.', 404);
		const object = await c.env.QR_CODES.get(pollQrKey(event.poll_id, kind));
		if (!object) return jsonError('QR code not found. Generate the event QR codes first.', 404);
		return new Response(object.body, {
			headers: {
				'Content-Type': 'image/svg+xml; charset=utf-8',
				'Content-Disposition': `inline; filename="${kind}-${event.poll_id}.svg"`,
				'X-Content-Type-Options': 'nosniff',
			},
		});
	})
	.all(`${eventPath}/qr-codes/:kind{vote|submit-talk}`, readOnly)
	.get(`${eventPath}/talks`, (c) => readEvent(c.req.param('eventId'), c.var.websiteOrigin, true))
	.all(`${eventPath}/talks`, readOnly)
	.patch(`${eventPath}/settings`, (c) =>
		changeSettings(c.req.raw, c.req.param('eventId'), c.executionCtx),
	)
	.all(`${eventPath}/settings`, () => methodNotAllowed('PATCH'))
	.on(['PATCH', 'DELETE'], talkPath, (c) =>
		changeTalk(c.req.raw, c.req.param('eventId'), c.req.param('talkId'), c.executionCtx),
	)
	.all(talkPath, () => methodNotAllowed('PATCH, DELETE'));
