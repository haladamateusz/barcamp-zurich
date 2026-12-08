import astro from '@astrojs/cloudflare/entrypoints/server';
import { readPollId } from './lib/talk-voting';
import { loadVoteResults } from './lib/vote-results';

export { VoteResults } from './lib/vote-results-object';

export default {
	async fetch(request, env, ctx) {
		const url = new URL(request.url);
		if (url.pathname !== '/vote/results/live') return astro.fetch(request, env, ctx);

		const headers = { 'Cache-Control': 'no-store' };
		if (request.method !== 'GET') {
			return new Response(null, { status: 405, headers: { ...headers, Allow: 'GET' } });
		}

		const pollId = readPollId(url.searchParams);
		if (!pollId) return new Response(null, { status: 400, headers });

		try {
			if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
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
