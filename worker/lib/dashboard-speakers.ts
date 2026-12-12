import { env } from 'cloudflare:workers';
import type {
	SpeakerPage,
	SpeakerProfile,
	SpeakerTalk,
	SpeakerSummary,
	SpeakerProfileResponse,
} from '../../shared/dashboard-contracts';
import { speakerPhotoEligibility } from './event-talks';
import { speakerPhotoPath } from '../../shared/speaker-photos';
import { zurichDayBounds } from '../../shared/zurich-day';

const batchSize = 30;

export async function loadDashboardSpeakers(params: URLSearchParams): Promise<SpeakerPage> {
	const afterName = params.get('afterName');
	const afterId = params.get('afterId');
	const after = afterName && afterId ? [afterName, afterId] : [];
	const [todayStart, tomorrowStart] = zurichDayBounds(new Date());
	const { results } = await env.DB.prepare(
		`SELECT speakers.id, speakers.name, speakers.photo_version,
		(SELECT count(*) FROM talks JOIN events ON events.id = talks.event_id
		 WHERE talks.speaker_id = speakers.id AND events.public = 1 AND events.starts_at < ?1)
		 AS talk_count,
		CASE WHEN speakers.photo_url = ?2 || speakers.id AND EXISTS (
			SELECT 1 FROM talks JOIN events ON events.id = talks.event_id
			WHERE talks.speaker_id = speakers.id AND ${speakerPhotoEligibility}
		) THEN speakers.photo_url END AS photo_url
	 FROM speakers
	 ${after.length ? 'WHERE (speakers.name COLLATE NOCASE, speakers.id) > (?6, ?7)' : ''}
	 ORDER BY speakers.name COLLATE NOCASE, speakers.id
	 LIMIT ?5`,
	)
		.bind(todayStart, speakerPhotoPath, todayStart, tomorrowStart, batchSize + 1, ...after)
		.all<SpeakerSummary>();
	const speakers = results.slice(0, batchSize);
	const last = results.length > batchSize ? speakers.at(-1) : undefined;
	return { speakers, next: last ? { name: last.name, id: last.id } : null };
}

export async function loadDashboardSpeaker(
	speakerId: string,
): Promise<Omit<SpeakerProfileResponse, 'websiteOrigin'> | null> {
	const speaker = await env.DB.prepare(
		`SELECT id, name, company, social, photo_version,
		CASE WHEN photo_url = ?2 || speakers.id THEN photo_url END AS photo_url,
		EXISTS (
			SELECT 1 FROM talks JOIN events ON events.id = talks.event_id
			WHERE talks.speaker_id = speakers.id AND ${speakerPhotoEligibility}
		) AS photo_allowed
	 FROM speakers WHERE id = ?1`,
	)
		.bind(speakerId, speakerPhotoPath, ...zurichDayBounds(new Date()))
		.first<SpeakerProfile>();
	if (!speaker) return null;
	const { results } = await env.DB.prepare(
		`SELECT talks.title, events.title AS event_title
	 FROM talks JOIN events ON events.id = talks.event_id
	 WHERE talks.speaker_id = ?
	 ORDER BY events.starts_at DESC, talks.title COLLATE NOCASE, talks.id`,
	)
		.bind(speakerId)
		.all<SpeakerTalk>();
	return { speaker, talks: results };
}
