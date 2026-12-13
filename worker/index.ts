import astro from '@astrojs/cloudflare/entrypoints/server';
import { connectEventTalks, handleSolidDashboard, isDashboardAsset } from './dashboard/handler';
import { readPollId } from './lib/talk-voting';
import { serveVenueLogo } from './lib/serve-venue-logo';
import { loadVoteResults } from './lib/vote-results';

export { VoteResults } from './lib/vote-results-object';

const dashboardTalksPath = /^\/dashboard\/events\/([0-9a-f-]{36})\/talks$/;
export default {
	async fetch(request, env, ctx) {
		const url = new URL(request.url);
		const venueLogo = await serveVenueLogo(request, url.pathname);
		if (venueLogo) return venueLogo;
		if (url.hostname === env.DASHBOARD_HOST) return handleSolidDashboard(request, url, env, ctx);
		if (isDashboardAsset(url.pathname)) return new Response(null, { status: 404 });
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
