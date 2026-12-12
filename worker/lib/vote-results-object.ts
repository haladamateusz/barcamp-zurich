import { DurableObject } from 'cloudflare:workers';
import { loadVoteResults } from './vote-results';

export class VoteResults extends DurableObject<Env> {
	private nextRead = 0;
	private lastBroadcast = { read: 0, message: null as string | null };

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
		// A broadcast may have completed during the initial D1 read.
		const message =
			this.lastBroadcast.read > previousBroadcast
				? this.lastBroadcast.message
				: results && JSON.stringify(results);
		return message === null ? new Response(null, { status: 404 }) : this.upgrade(message);
	}

	async broadcast(pollId: string): Promise<void> {
		const read = ++this.nextRead;
		const results = await loadVoteResults(this.env.DB, pollId);
		if (read < this.lastBroadcast.read) return;

		const message = results && JSON.stringify(results);
		this.lastBroadcast = { read, message };
		if (message !== null) this.send(message);
		else for (const socket of this.ctx.getWebSockets()) socket.close(4004, 'Poll unavailable');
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
