import { env } from 'cloudflare:workers';

export interface DashboardEvent {
	title: string;
	starts_at: number;
	venue: string;
	address: string;
	published: number;
}

export async function loadDashboardEvents(past: boolean) {
	const selection = past
		? 'starts_at < ?1 ORDER BY starts_at DESC'
		: 'starts_at >= ?1 ORDER BY starts_at ASC';
	const { results } = await env.DB.prepare(
		`SELECT title, starts_at, venue, address, published FROM events WHERE ${selection}, id ASC`,
	)
		.bind(Math.floor(Date.now() / 1000))
		.all<DashboardEvent>();
	return results;
}

export async function createDashboardEvent(
	id: string,
	title: string,
	startsAt: number,
	venue: string,
	address: string,
) {
	await env.DB.prepare(
		`INSERT INTO events (id, title, starts_at, venue, address)
		 VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (id) DO NOTHING`,
	)
		.bind(id, title, startsAt, venue, address)
		.run();
}
