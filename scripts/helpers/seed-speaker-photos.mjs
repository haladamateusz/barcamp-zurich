import { speakerPhotoKey, speakerPhotoPath } from '../../src/lib/speaker-photos.ts';
import { openLocalStorage } from './local-poll.mjs';

export async function seedSpeakerPhotos(todayStart) {
	const { env, dispose } = await openLocalStorage();
	try {
		const { results: speakers } = await env.DB.prepare(
			`SELECT id FROM speakers WHERE photo_url = ?1 || id
			AND EXISTS (
				SELECT 1 FROM talks JOIN events ON events.id = talks.event_id
				WHERE talks.speaker_id = speakers.id AND talks.allow_photo_publication = 1
				AND events.starts_at < ?2
			)`,
		)
			.bind(speakerPhotoPath, todayStart)
			.all();
		const bucket = env.SPEAKER_PHOTOS;
		const results = await Promise.allSettled(
			speakers.map(async ({ id }) => {
				const key = speakerPhotoKey(id);
				if (await bucket.head(key)) return false;

				const url = new URL('https://i.pravatar.cc/400');
				url.searchParams.set('u', id);
				const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
				const contentType = response.headers.get('content-type');
				if (!response.ok || !contentType?.startsWith('image/')) {
					throw new Error(`Pravatar did not return an image for ${id} (HTTP ${response.status}).`);
				}
				await bucket.put(key, await response.arrayBuffer(), { httpMetadata: { contentType } });
				return true;
			}),
		);
		const uploaded = results.filter((result) => result.status === 'fulfilled' && result.value);
		const failed = results.filter((result) => result.status === 'rejected');
		console.log(`Stored ${uploaded.length} new speaker photos in local R2.`);
		if (failed.length > 0) {
			throw new AggregateError(
				failed.map(({ reason }) => reason),
				`Could not seed ${failed.length} speaker photos. Rerun the seed to retry missing photos.`,
			);
		}
	} finally {
		await dispose();
	}
}
