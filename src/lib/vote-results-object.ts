import { DurableObject } from 'cloudflare:workers';
import { loadVoteResults } from './vote-results';

export class VoteResults extends DurableObject<Env> {
	private nextRead = 0;
	private lastBroadcast = { read: 0, message: '' };

	async fetch(request: Request): Promise<Response> {
		if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
			return new Response(null, { status: 426 });
		}
		const pollId = new URL(request.url).searchParams.get('poll');
		if (!pollId) return new Response(null, { status: 400 });
		const previousBroadcast = this.lastBroadcast.read;
		const results = await loadVoteResults(this.env.DB, pollId);
		if (!results) return new Response(null, { status: 404 });

		const [client, server] = Object.values(new WebSocketPair());
		this.ctx.acceptWebSocket(server);
		// A broadcast may have completed during the initial D1 read.
		server.send(
			this.lastBroadcast.read > previousBroadcast
				? this.lastBroadcast.message
				: JSON.stringify(results),
		);
		return new Response(null, { status: 101, webSocket: client });
	}

	async broadcast(pollId: string): Promise<void> {
		const read = ++this.nextRead;
		const results = await loadVoteResults(this.env.DB, pollId);
		if (!results || read < this.lastBroadcast.read) return;

		const message = JSON.stringify(results);
		this.lastBroadcast = { read, message };
		for (const socket of this.ctx.getWebSockets()) {
			if (socket.readyState === WebSocket.OPEN) socket.send(message);
		}
	}
}
