import { DurableObject } from 'cloudflare:workers';
import { loadVoteResults } from './vote-results';

export class VoteResults extends DurableObject<Env> {
	private nextRead = 0;
	private lastBroadcast = { read: 0, message: '' };

	async fetch(request: Request): Promise<Response> {
		if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
			return new Response(null, { status: 426 });
		}
		const url = new URL(request.url);
		if (url.pathname === '/event-talks') return this.upgrade('refresh');

		const pollId = url.searchParams.get('poll');
		if (!pollId) return new Response(null, { status: 400 });
		const previousBroadcast = this.lastBroadcast.read;
		const results = await loadVoteResults(this.env.DB, pollId);
		if (!results) return new Response(null, { status: 404 });

		// A broadcast may have completed during the initial D1 read.
		return this.upgrade(
			this.lastBroadcast.read > previousBroadcast
				? this.lastBroadcast.message
				: JSON.stringify(results),
		);
	}

	async broadcast(pollId: string): Promise<void> {
		const read = ++this.nextRead;
		const results = await loadVoteResults(this.env.DB, pollId);
		if (!results || read < this.lastBroadcast.read) return;

		const message = JSON.stringify(results);
		this.lastBroadcast = { read, message };
		this.send(message);
	}

	broadcastTalks(): void {
		this.send('refresh');
	}

	private upgrade(message: string): Response {
		const [client, server] = Object.values(new WebSocketPair());
		this.ctx.acceptWebSocket(server);
		server.send(message);
		return new Response(null, { status: 101, webSocket: client });
	}

	private send(message: string): void {
		for (const socket of this.ctx.getWebSockets()) {
			if (socket.readyState === WebSocket.OPEN) socket.send(message);
		}
	}
}
