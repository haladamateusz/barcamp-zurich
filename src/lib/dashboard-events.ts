import { env } from 'cloudflare:workers';
import type { EventFormValues } from './dashboard-event-form';
import { venueAddress } from './venues';

interface EventSummary {
	id: string;
	title: string;
	starts_at: number;
	venue: string;
	address: string;
	public: number;
}

export interface DashboardEvent extends EventSummary {
	venue_id: string;
	talk_submissions_open: number;
	poll_id: string | null;
	voting_open: number | null;
}

const switchUpdates = {
	talk_submissions_open:
		'UPDATE events SET talk_submissions_open = ?2 WHERE id = ?1 AND starts_at >= ?3 RETURNING id',
	voting_open: `UPDATE polls SET voting_open = ?2 WHERE event_id = ?1
		AND EXISTS (SELECT 1 FROM events WHERE id = ?1 AND starts_at >= ?3) RETURNING id`,
};

export function isDashboardEventSwitch(setting: string): setting is keyof typeof switchUpdates {
	return Object.hasOwn(switchUpdates, setting);
}

export async function loadDashboardEvents(past: boolean) {
	const selection = past
		? 'starts_at < ?1 ORDER BY starts_at DESC'
		: 'starts_at >= ?1 ORDER BY starts_at ASC';
	const { results } = await env.DB.prepare(
		`SELECT events.id, events.title, starts_at, venues.title AS venue,
		        ${venueAddress} AS address, public
		 FROM events JOIN venues ON venues.id = events.venue_id
		 WHERE ${selection}, events.id ASC`,
	)
		.bind(Math.floor(Date.now() / 1000))
		.all<EventSummary>();
	return results;
}

export async function loadDashboardEvent(id: string) {
	return env.DB.prepare(
		`SELECT events.id, events.title, starts_at, venue_id, venues.title AS venue,
		        ${venueAddress} AS address, public, talk_submissions_open, polls.id AS poll_id, voting_open
		 FROM events JOIN venues ON venues.id = events.venue_id
		 LEFT JOIN polls ON polls.event_id = events.id WHERE events.id = ?1`,
	)
		.bind(id)
		.first<DashboardEvent>();
}

export async function setDashboardEventSwitch(
	id: string,
	setting: keyof typeof switchUpdates,
	enabled: boolean,
	todayStart: number,
) {
	return env.DB.prepare(switchUpdates[setting])
		.bind(id, Number(enabled), todayStart)
		.first<{ id: string }>();
}

export async function createDashboardEvent(
	id: string,
	{ title, startsAt, venueId, visibility }: EventFormValues,
) {
	await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO events (id, title, starts_at, venue_id, public)
			 VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (id) DO NOTHING`,
		).bind(id, title, startsAt, venueId, visibility ?? 0),
		env.DB.prepare(
			`INSERT INTO polls (event_id)
			 SELECT id FROM events WHERE id = ?1
			 ON CONFLICT (event_id) DO NOTHING`,
		).bind(id),
	]);
}

export async function updateDashboardEvent(
	id: string,
	{ title, startsAt, venueId, visibility }: EventFormValues,
) {
	const { meta } = await env.DB.prepare(
		`UPDATE events SET title = ?2, starts_at = ?3, venue_id = ?4, public = COALESCE(?5, public)
		 WHERE id = ?1`,
	)
		.bind(id, title, startsAt, venueId, visibility)
		.run();
	return meta.changes === 1;
}

export async function removeDashboardEvent(id: string) {
	const [, , , event] = await env.DB.batch<{ starts_at: number }>([
		env.DB.prepare(
			'DELETE FROM votes WHERE poll_id IN (SELECT id FROM polls WHERE event_id = ?1)',
		).bind(id),
		env.DB.prepare('DELETE FROM polls WHERE event_id = ?1').bind(id),
		env.DB.prepare('DELETE FROM talks WHERE event_id = ?1').bind(id),
		env.DB.prepare('DELETE FROM events WHERE id = ?1 RETURNING starts_at').bind(id),
	]);
	return event.results[0];
}
