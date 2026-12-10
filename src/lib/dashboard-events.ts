import { env } from 'cloudflare:workers';
import type { EventFormValues } from './dashboard-event-form';
import { venueAddress } from './venues';
import { dayInZurich } from './zurich-day';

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
		'UPDATE events SET talk_submissions_open = ?2 WHERE id = ?1 AND starts_at >= ?3',
	voting_open: `UPDATE polls SET voting_open = ?2 WHERE event_id = ?1
		AND EXISTS (SELECT 1 FROM events WHERE id = ?1 AND starts_at >= ?3)`,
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
	const { meta } = await env.DB.prepare(switchUpdates[setting])
		.bind(id, Number(enabled), todayStart)
		.run();
	return meta.changes === 1;
}

export async function createDashboardEvent(
	id: string,
	{ title, startsAt, venueId, visibility }: EventFormValues,
) {
	const day = dayInZurich.format(startsAt * 1000);
	try {
		await env.DB.batch([
			env.DB.prepare(
				`INSERT INTO events (id, title, starts_at, venue_id, public)
				 VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (id) DO NOTHING`,
			).bind(id, title, startsAt, venueId, visibility ?? 0),
			env.DB.prepare(
				`INSERT INTO polls (day, event_id)
				 SELECT ?1, id FROM events WHERE id = ?2 AND starts_at = ?3
				 AND NOT EXISTS (SELECT 1 FROM polls WHERE event_id = ?2)`,
			).bind(day, id, startsAt),
		]);
		return 'saved';
	} catch (error) {
		if (isTakenPollDay(error)) return 'date-taken';
		throw error;
	}
}

function isTakenPollDay(error: unknown) {
	return error instanceof Error && error.message.includes('UNIQUE constraint failed: polls.day');
}

export async function updateDashboardEvent(
	id: string,
	{ title, startsAt, venueId, visibility }: EventFormValues,
) {
	const day = dayInZurich.format(startsAt * 1000);
	try {
		const [, update] = await env.DB.batch([
			// The poll date is part of voter identity once votes have been recorded.
			env.DB.prepare(
				`UPDATE polls SET day = ?2 WHERE event_id = ?1 AND day <> ?2
				 AND NOT EXISTS (SELECT 1 FROM votes WHERE poll_id = polls.id)`,
			).bind(id, day),
			env.DB.prepare(
				`UPDATE events SET title = ?2, starts_at = ?3, venue_id = ?4, public = COALESCE(?6, public)
				 WHERE id = ?1 AND NOT EXISTS (
					 SELECT 1 FROM polls WHERE event_id = ?1 AND day <> ?5
				 )`,
			).bind(id, title, startsAt, venueId, day, visibility),
		]);
		if (update.meta.changes === 1) return 'saved';
		return (await loadDashboardEvent(id)) ? 'date-locked' : 'missing';
	} catch (error) {
		if (isTakenPollDay(error)) return 'date-taken';
		throw error;
	}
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
