import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { speakerPhotoEligibility } from '../../../lib/event-talks';
import {
	speakerPhotoKey,
	speakerPhotoPath,
	speakerPhotoPlaceholder,
	speakerPhotoWidths,
} from '../../../lib/speaker-photos';
import { zurichDayBounds } from '../../../lib/zurich-day';

export const GET: APIRoute = async ({ params, url, redirect }) => {
	const speakerId = params.speakerId;
	if (!speakerId || !/^[0-9a-f-]{36}$/.test(speakerId)) {
		return new Response(null, { status: 404 });
	}

	const requestedWidth = url.searchParams.get('w') ?? String(speakerPhotoWidths[0]);
	const width = speakerPhotoWidths.find((size) => String(size) === requestedWidth);
	if (!width) return new Response(null, { status: 400 });
	const version = url.searchParams.get('v');
	if (version !== null && !/^[0-9a-f-]{36}$/.test(version)) {
		return new Response(null, { status: 404 });
	}

	try {
		const speaker = await env.DB.prepare(
			`SELECT id FROM speakers WHERE id = ?1 AND photo_url = ?2 AND photo_version IS ?5
			AND EXISTS (
				SELECT 1 FROM talks JOIN events ON events.id = talks.event_id
				WHERE talks.speaker_id = ?1 AND ${speakerPhotoEligibility}
			)`,
		)
			.bind(speakerId, `${speakerPhotoPath}${speakerId}`, ...zurichDayBounds(new Date()), version)
			.first();
		if (!speaker) return new Response(null, { status: 404 });

		const photo = await env.SPEAKER_PHOTOS.get(speakerPhotoKey(speakerId, version));
		if (photo) {
			return (
				await env.IMAGES.input(photo.body)
					.transform({ width, fit: 'scale-down' })
					.output({ format: 'image/webp' })
			).response();
		}
	} catch (error) {
		console.error('Could not serve speaker photo', error);
	}

	return redirect(speakerPhotoPlaceholder, 302);
};
