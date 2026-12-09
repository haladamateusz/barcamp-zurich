import { env } from 'cloudflare:workers';

export function eventTalksChannel(eventId: string) {
	return env.VOTE_RESULTS.getByName(`event-talks:${eventId}`);
}

const talkTitleOrder = new Intl.Collator('en', { sensitivity: 'base' });

export interface EventTalk {
	id: string;
	title: string;
	speaker_name: string;
}

export async function loadTalks(eventId: string) {
	const { results } = await env.DB.prepare(
		`SELECT id, title, speaker_name FROM talks WHERE event_id = ?1 ORDER BY rowid`,
	)
		.bind(eventId)
		.all<EventTalk>();
	return results.sort((a, b) => talkTitleOrder.compare(a.title, b.title));
}
