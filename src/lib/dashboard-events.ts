import { env } from 'cloudflare:workers';

interface EventSummary {
	id: string;
	title: string;
	starts_at: number;
	venue: string;
	address: string;
	published: number;
}

export interface DashboardEvent extends EventSummary {
	talk_submissions_open: number;
}

export async function loadDashboardEvents(past: boolean) {
	const selection = past
		? 'starts_at < ?1 ORDER BY starts_at DESC'
		: 'starts_at >= ?1 ORDER BY starts_at ASC';
	const { results } = await env.DB.prepare(
		`SELECT id, title, starts_at, venue, address, published
		 FROM events WHERE ${selection}, id ASC`,
	)
		.bind(Math.floor(Date.now() / 1000))
		.all<EventSummary>();
	return results;
}

export async function loadDashboardEvent(id: string) {
	return env.DB.prepare(
		`SELECT id, title, starts_at, venue, address, published, talk_submissions_open
		 FROM events WHERE id = ?1`,
	)
		.bind(id)
		.first<DashboardEvent>();
}

export async function setDashboardEventSwitch(
	id: string,
	setting: 'published' | 'talk_submissions_open',
	enabled: boolean,
) {
	const statement =
		setting === 'published'
			? 'UPDATE events SET published = ?2 WHERE id = ?1'
			: 'UPDATE events SET talk_submissions_open = ?2 WHERE id = ?1';
	const { meta } = await env.DB.prepare(statement).bind(id, Number(enabled)).run();
	return meta.changes === 1;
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
