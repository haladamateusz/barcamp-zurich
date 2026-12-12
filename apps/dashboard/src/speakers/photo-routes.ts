import type { SpeakerPhotoSource } from '../../../../src/lib/speaker-photos';

type SpeakerPhotoOrigin = SpeakerPhotoSource | { speakerId: string };

export function readSpeakerPhotoOrigin(
	searchParams: URLSearchParams,
	speakerId?: string,
): SpeakerPhotoOrigin | undefined {
	const eventId = searchParams.get('eventId');
	const talkId = searchParams.get('talkId');
	if (eventId && talkId) return { eventId, talkId };
	if (speakerId && searchParams.get('from') === 'profile') return { speakerId };
}

export function photoEditorHref(speakerId: string, origin?: SpeakerPhotoOrigin, remove = false) {
	const edit = `/speakers/${encodeURIComponent(speakerId)}/edit`;
	const path = remove ? `${edit}/remove` : edit;
	if (!origin) return path;
	const params = 'eventId' in origin ? new URLSearchParams({ ...origin }) : 'from=profile';
	return `${path}?${params}`;
}

export function photoReturnHref(origin?: SpeakerPhotoOrigin, result?: 'saved' | 'removed') {
	const query = result ? `?photo=${result}` : '';
	if (!origin) return `/speakers${query}`;
	if ('eventId' in origin) {
		return `/events/${encodeURIComponent(origin.eventId)}${query}#talks-heading`;
	}
	return `/speakers/${encodeURIComponent(origin.speakerId)}${query}`;
}
