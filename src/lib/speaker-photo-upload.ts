import { env } from 'cloudflare:workers';
import { eventTalksChannel, speakerPhotoEligibility } from './event-talks';
import { readMultipartForm } from './read-form';
import { speakerPhotoKey, speakerPhotoPath, type SpeakerPhotoSource } from './speaker-photos';
import { zurichDayBounds } from './zurich-day';

const maxPhotoBytes = 5 * 1024 * 1024;
const photoTypes = ['image/jpeg', 'image/png', 'image/webp'];
export const speakerPhotoAccept = photoTypes.join(',');

const photoSourceFilter = '(?1 IS NULL OR (talks.event_id = ?1 AND talks.id = ?2))';

export function loadSpeakerForPhoto(speakerId: string, source?: SpeakerPhotoSource) {
	return env.DB.prepare(
		`SELECT speakers.id, speakers.name,
			CASE WHEN speakers.photo_url = ?6 || speakers.id THEN speakers.photo_url END AS photo_url,
			speakers.photo_version,
			MAX(COALESCE(talks.allow_photo_publication, 0)) AS allow_photo_publication,
			MAX(COALESCE((${speakerPhotoEligibility}), 0)) AS photo_allowed
		FROM speakers
		LEFT JOIN talks ON talks.speaker_id = speakers.id AND ${photoSourceFilter}
		LEFT JOIN events ON events.id = talks.event_id
		WHERE speakers.id = ?5 AND (?1 IS NULL OR talks.id IS NOT NULL)
		GROUP BY speakers.id`,
	)
		.bind(
			source?.eventId ?? null,
			source?.talkId ?? null,
			...zurichDayBounds(new Date()),
			speakerId,
			speakerPhotoPath,
		)
		.first<{
			allow_photo_publication: 0 | 1;
			id: string;
			name: string;
			photo_url: string | null;
			photo_version: string | null;
			photo_allowed: 0 | 1;
		}>();
}

type SpeakerForPhoto = NonNullable<Awaited<ReturnType<typeof loadSpeakerForPhoto>>>;

export async function broadcastSpeakerPhotoChange(speakerId: string) {
	try {
		const { results } = await env.DB.prepare(
			`SELECT DISTINCT events.id FROM events JOIN talks ON talks.event_id = events.id
			WHERE talks.speaker_id = ? AND events.starts_at >= ? AND events.starts_at < ?`,
		)
			.bind(speakerId, ...zurichDayBounds(new Date()))
			.all<{ id: string }>();
		await Promise.all(results.map(({ id }) => eventTalksChannel(id).broadcastTalks()));
	} catch (error) {
		console.error('Could not broadcast speaker photo change', error);
	}
}

export async function prepareSpeakerPhoto(request: Request) {
	const fields = await readMultipartForm(request, maxPhotoBytes + 8192);
	const photo = fields?.get('photo');
	if (!fields || fields.getAll('photo').length !== 1 || !(photo instanceof File) || !photo.size) {
		return { error: 'Choose one JPEG, PNG or WebP image up to 5 MB.', status: 400 } as const;
	}
	if (photo.size > maxPhotoBytes) {
		return { error: 'Choose an image that is 5 MB or smaller.', status: 413 } as const;
	}

	try {
		const info = await env.IMAGES.info(photo.stream());
		if (!photoTypes.includes(info.format) || !('width' in info)) {
			return { error: 'Choose a JPEG, PNG or WebP image.', status: 422 } as const;
		}
		if (info.width * info.height > 24_000_000) {
			return { error: 'Choose an image under 24 megapixels.', status: 422 } as const;
		}

		const result = await env.IMAGES.input(photo.stream())
			.transform({ width: 1024, height: 1024, fit: 'scale-down' })
			.output({ format: 'image/webp', anim: false });
		const response = result.response();
		if (!response.ok) throw new Error(`Image conversion returned HTTP ${response.status}`);
		return { image: await response.arrayBuffer() };
	} catch (error) {
		console.error('Could not process speaker photo', error);
		return {
			error: 'This image could not be processed. Try another JPEG, PNG or WebP image.',
			status: 422,
		} as const;
	}
}

export async function saveSpeakerPhoto(
	speaker: SpeakerForPhoto,
	source: SpeakerPhotoSource | undefined,
	image: ArrayBuffer,
	context: ExecutionContext,
) {
	const version = crypto.randomUUID();
	const key = speakerPhotoKey(speaker.id, version);
	const bucket = env.SPEAKER_PHOTOS;
	await bucket.put(key, image, { httpMetadata: { contentType: 'image/webp' } });

	// Recheck eligibility after processing the file. Only publish a version once its object exists.
	const result = await env.DB.prepare(
		`UPDATE speakers SET photo_url = ?7, photo_version = ?8
		WHERE id = ?5 AND photo_version IS ?6 AND EXISTS (
			SELECT 1 FROM talks JOIN events ON events.id = talks.event_id
			WHERE talks.speaker_id = ?5 AND ${photoSourceFilter}
			AND ${speakerPhotoEligibility}
		)`,
	)
		.bind(
			source?.eventId ?? null,
			source?.talkId ?? null,
			...zurichDayBounds(new Date()),
			speaker.id,
			speaker.photo_version,
			`${speakerPhotoPath}${speaker.id}`,
			version,
		)
		.run();
	const saved = result.meta.changes === 1;
	const obsoleteKey = saved
		? speaker.photo_url && speakerPhotoKey(speaker.id, speaker.photo_version)
		: key;
	if (obsoleteKey) {
		context.waitUntil(
			bucket
				.delete(obsoleteKey)
				.catch((error) => console.error('Could not remove old speaker photo', error)),
		);
	}
	return saved;
}

export async function removeSpeakerPhoto(speaker: SpeakerForPhoto) {
	if (!speaker.photo_url) return false;

	// Each upload has its own key, so deleting this version cannot delete a new replacement.
	await env.SPEAKER_PHOTOS.delete(speakerPhotoKey(speaker.id, speaker.photo_version));
	const result = await env.DB.prepare(
		`UPDATE speakers SET photo_url = NULL, photo_version = NULL
		WHERE id = ?1 AND photo_url = ?2 AND photo_version IS ?3`,
	)
		.bind(speaker.id, speaker.photo_url, speaker.photo_version)
		.run();
	return result.meta.changes === 1;
}
