export const speakerPhotoPath = '/dashboard/speaker-photos/';
export const speakerPhotoPlaceholder = '/avatar.svg';
export const speakerPhotoTypes = ['image/jpeg', 'image/png', 'image/webp'];
export const speakerPhotoAccept = speakerPhotoTypes.join(',');
export const speakerPhotoMaxBytes = 5 * 1024 * 1024;
export const speakerPhotoWidths = [64, 128, 192] as const;
export const speakerPhotoPermissionDeniedLabel = 'Speaker refused permission to post their photo';

export interface SpeakerPhotoSource {
	eventId: string;
	talkId: string;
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
