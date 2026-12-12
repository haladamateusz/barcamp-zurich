import { speakerPhotoHref, speakerPhotoReturnHref } from '../../../../src/lib/speaker-photos';

// The legacy Astro routes and the Solid dashboard use the same relative paths.
export function photoEditorHref(...args: Parameters<typeof speakerPhotoHref>) {
	return speakerPhotoHref(...args).replace(/^\/dashboard/, '');
}

export function photoReturnHref(...args: Parameters<typeof speakerPhotoReturnHref>) {
	return speakerPhotoReturnHref(...args).replace(/^\/dashboard/, '');
}
