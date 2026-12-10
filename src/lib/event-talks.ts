import { env } from 'cloudflare:workers';
import { speakerPhotoPath, speakerPhotoUrl } from './speaker-photos';
import { zurichDayBounds } from './zurich-day';

export function eventTalksChannel(eventId: string) {
	return env.VOTE_RESULTS.getByName(`event-talks:${eventId}`);
}

const talkTitleOrder = new Intl.Collator('en', { sensitivity: 'base' });

export interface EventTalk {
	id: string;
	title: string;
	speaker_id: string;
	speaker_name: string;
	presented: 0 | 1;
	allow_talk_publication: 0 | 1;
	allow_photo_publication: 0 | 1;
	speaker_photo_url: string | null;
	speaker_photo_exists: boolean;
	speaker_photo_upload_allowed: 0 | 1;
}

// Parameters 3 and 4 are the start and end of today's Zürich calendar day.
export const speakerPhotoEligibility = `talks.allow_photo_publication = 1 AND (
	events.starts_at < ?3 OR events.starts_at >= ?4 OR EXISTS (
		SELECT 1 FROM talks AS previous_talk
		JOIN events AS previous_event ON previous_event.id = previous_talk.event_id
		WHERE previous_talk.speaker_id = talks.speaker_id AND previous_event.starts_at < ?3
	)
)`;

export async function loadTalks(eventId: string) {
	const { results } = await env.DB.prepare(
		`SELECT talks.id, talks.title, talks.speaker_id, speakers.name AS speaker_name,
			talks.presented, talks.allow_talk_publication, talks.allow_photo_publication,
			CASE WHEN speakers.photo_url = ?2 || speakers.id THEN speakers.photo_url END AS photo_url,
			speakers.photo_version, (${speakerPhotoEligibility}) AS speaker_photo_upload_allowed
		FROM talks JOIN speakers ON speakers.id = talks.speaker_id
		JOIN events ON events.id = talks.event_id
		WHERE talks.event_id = ?1 ORDER BY talks.rowid`,
	)
		.bind(eventId, speakerPhotoPath, ...zurichDayBounds(new Date()))
		.all<
			Omit<EventTalk, 'speaker_photo_url' | 'speaker_photo_exists'> & {
				photo_url: string | null;
				photo_version: string | null;
			}
		>();
	return results
		.map(({ photo_url, photo_version, ...talk }): EventTalk => ({
			...talk,
			speaker_photo_exists: Boolean(photo_url),
			speaker_photo_url:
				talk.speaker_photo_upload_allowed && photo_url
					? speakerPhotoUrl(photo_url, photo_version)
					: null,
		}))
		.sort((a, b) => talkTitleOrder.compare(a.title, b.title));
}

export async function setTalkPresented(eventId: string, talkId: string, presented: boolean) {
	const talk = await env.DB.prepare(
		'UPDATE talks SET presented = ?3 WHERE event_id = ?1 AND id = ?2 RETURNING id',
	)
		.bind(eventId, talkId, Number(presented))
		.first<{ id: string }>();
	return talk !== null;
}

export function loadTalkForRemoval(eventId: string, talkId: string) {
	return env.DB.prepare(
		`SELECT events.title AS event_title, events.starts_at, talks.title AS talk_title
		 FROM events LEFT JOIN talks ON talks.event_id = events.id AND talks.id = ?2
		 WHERE events.id = ?1`,
	)
		.bind(eventId, talkId)
		.first<{ event_title: string; starts_at: number; talk_title: string | null }>();
}

export async function removeEventTalk(eventId: string, talkId: string) {
	const [poll, , talk] = await env.DB.batch<{ id: string }>([
		env.DB.prepare('SELECT id FROM polls WHERE event_id = ?1').bind(eventId),
		env.DB.prepare(
			`DELETE FROM votes WHERE talk_id IN (
				SELECT id FROM talks WHERE event_id = ?1 AND id = ?2
			)`,
		).bind(eventId, talkId),
		env.DB.prepare('DELETE FROM talks WHERE event_id = ?1 AND id = ?2').bind(eventId, talkId),
	]);
	return talk.meta.changes === 1 ? { pollId: poll.results[0]?.id } : null;
}
