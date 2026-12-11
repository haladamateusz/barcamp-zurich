export const speakerPhotoPath = '/dashboard/speaker-photos/';
export const speakerPhotoPlaceholder = '/avatar.svg';
export const speakerPhotoTypes = ['image/jpeg', 'image/png', 'image/webp'];
export const speakerPhotoAccept = speakerPhotoTypes.join(',');
export const speakerPhotoWidths = [64, 128, 192] as const;
export const speakerPhotoPermissionDeniedLabel = 'Speaker refused permission to post their photo';

export interface SpeakerPhotoSource {
	eventId: string;
	talkId: string;
}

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

export function speakerPhotoHref(speakerId: string, origin?: SpeakerPhotoOrigin, remove = false) {
	const edit = `/dashboard/speakers/${encodeURIComponent(speakerId)}/edit`;
	const path = remove ? `${edit}/remove` : edit;
	if (!origin) return path;
	const params = 'eventId' in origin ? new URLSearchParams({ ...origin }) : 'from=profile';
	return `${path}?${params}`;
}

export function speakerPhotoReturnHref(origin?: SpeakerPhotoOrigin, result?: 'saved' | 'removed') {
	const query = result ? `?photo=${result}` : '';
	if (!origin) return `/dashboard/speakers${query}`;
	if ('eventId' in origin) {
		return `/dashboard/events/${encodeURIComponent(origin.eventId)}${query}#talks-heading`;
	}
	return `/dashboard/speakers/${encodeURIComponent(origin.speakerId)}${query}`;
}

export function speakerPhotoAction(talk?: {
	speaker_photo_upload_allowed: 0 | 1;
	speaker_photo_exists: boolean;
}) {
	if (talk?.speaker_photo_upload_allowed) return { label: 'Change speaker photo', disabled: false };
	if (talk?.speaker_photo_exists) return { label: 'Manage photo', disabled: false };
	return { label: speakerPhotoPermissionDeniedLabel, disabled: true };
}

export function speakerPhotoKey(speakerId: string, version?: string | null) {
	return `speakers/${speakerId}${version ? `/${version}` : ''}`;
}

export function speakerPhotoUrl(photoUrl: string, version: string | null) {
	return version ? `${photoUrl}?v=${version}` : photoUrl;
}

export function speakerPhotoWidthUrl(photoUrl: string, width: number) {
	return `${photoUrl}${photoUrl.includes('?') ? '&' : '?'}w=${width}`;
}

export function speakerPhotoSources(photoUrl?: string | null) {
	if (!photoUrl) return { src: speakerPhotoPlaceholder, srcset: '' };
	return {
		src: speakerPhotoWidthUrl(photoUrl, speakerPhotoWidths[0]),
		srcset: speakerPhotoWidths
			.map((width) => `${speakerPhotoWidthUrl(photoUrl, width)} ${width / 64}x`)
			.join(', '),
	};
}
