import astro from '@astrojs/cloudflare/entrypoints/server';
import { authenticateDashboard } from './lib/dashboard-auth';
import { loadDashboardEvent } from './lib/dashboard-events';
import { eventTalksChannel } from './lib/event-talks';
import { readPollId } from './lib/talk-voting';
import { loadVoteResults } from './lib/vote-results';
import { isTodayInZurich } from './lib/zurich-day';

export { VoteResults } from './lib/vote-results-object';

const dashboardTalksPath = /^\/dashboard\/events\/([0-9a-f-]{36})\/talks$/;
const dashboardHeaders = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' };

async function connectEventTalks(request: Request, url: URL, eventId: string) {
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

export default {
	async fetch(request, env, ctx) {
		const url = new URL(request.url);
		const upgrade = request.headers.get('Upgrade')?.toLowerCase() === 'websocket';
		const eventId = upgrade ? dashboardTalksPath.exec(url.pathname)?.[1] : undefined;
		if (eventId) return connectEventTalks(request, url, eventId);
		const legacyVote = url.pathname === '/vote' || url.pathname === '/vote/';
		const legacyResults = url.pathname === '/vote/results' || url.pathname === '/vote/results/';
		if (legacyVote || legacyResults) {
			const headers = { 'Cache-Control': 'no-store' };
			const pollId = readPollId(url.searchParams);
			if (!pollId) {
				return new Response('Open a poll link to continue.', {
					status: pollId === null ? 404 : 400,
					headers,
				});
			}
			return new Response(null, {
				status: 307,
				headers: { ...headers, Location: `/vote/${pollId}${legacyResults ? '/results' : ''}` },
			});
		}
		if (url.pathname !== '/vote/results/live') return astro.fetch(request, env, ctx);

		const headers = { 'Cache-Control': 'no-store' };
		if (request.method !== 'GET') {
			return new Response(null, { status: 405, headers: { ...headers, Allow: 'GET' } });
		}

		const pollId = readPollId(url.searchParams);
		if (!pollId) return new Response(null, { status: 400, headers });

		try {
			if (upgrade) {
				url.searchParams.set('poll', pollId);
				return await env.VOTE_RESULTS.getByName(pollId).fetch(new Request(url, request));
			}

			const results = await loadVoteResults(env.DB, pollId);
			return results
				? Response.json(results, { headers })
				: new Response(null, { status: 404, headers });
		} catch (error) {
			console.error('Could not load live vote results', error);
			return new Response(null, { status: 503, headers });
		}
	},
} satisfies ExportedHandler<Env>;
