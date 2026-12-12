import { DOMImplementation, DOMParser, XMLSerializer } from '@xmldom/xmldom';
import QRCodeStyling from 'qr-code-styling';

const svgNamespace = 'http://www.w3.org/2000/svg';
const qrSize = 600;
// Reserve at least four modules of clear space, even for a version 1 code.
const qrMargin = 84;
const qrBlue = '#258dd0';
const qrBackground = 'transparent';
const imageOptions = {
	saveAsBlob: false,
	hideBackgroundDots: true,
	imageSize: 0.2,
	margin: 6,
};
export const pollQrKinds = ['vote', 'submit-talk'] as const;
export type PollQrKind = (typeof pollQrKinds)[number];

// The library only reads image dimensions before embedding the original SVG data URI.
// Workers have no browser Image, so read the bundled SVG's viewBox without rasterizing it.
class SvgImage {
	width = 0;
	height = 0;
	onload?: () => void;

	set src(value: string) {
		const prefix = 'data:image/svg+xml,';
		if (!value.startsWith(prefix)) throw new Error('QR logos must be embedded SVGs.');
		const svg = new DOMParser().parseFromString(
			decodeURIComponent(value.slice(prefix.length)),
			'image/svg+xml',
		).documentElement;
		const viewBox = svg
			?.getAttribute('viewBox')
			?.trim()
			.split(/[\s,]+/)
			.map(Number);
		const width = viewBox?.[2];
		const height = viewBox?.[3];
		if (
			!width ||
			!height ||
			!Number.isFinite(width) ||
			!Number.isFinite(height) ||
			width < 0 ||
			height < 0
		)
			throw new Error('QR logos require a valid SVG viewBox.');
		this.width = width;
		this.height = height;
		this.onload?.();
	}
}

// Keep each XML document local to the generator; no browser or native canvas is needed.
class SvgDom {
	window = {
		document: new DOMImplementation().createDocument(svgNamespace, 'svg', null),
		XMLSerializer,
		Image: SvgImage,
	};
}

export function pollQrKey(pollId: string, kind: PollQrKind) {
	return `polls/${pollId}/${kind}.svg`;
}

export async function generatePollQr(data: string, logo: string) {
	const qr = new QRCodeStyling({
		jsdom: SvgDom,
		type: 'svg',
		width: qrSize,
		height: qrSize,
		margin: qrMargin,
		image: `data:image/svg+xml,${encodeURIComponent(logo)}`,
		imageOptions,
		qrOptions: { errorCorrectionLevel: 'H' },
		dotsOptions: { type: 'extra-rounded', color: qrBlue },
		cornersSquareOptions: { type: 'extra-rounded', color: qrBlue },
		cornersDotOptions: { type: 'extra-rounded', color: qrBlue },
		backgroundOptions: { color: qrBackground },
	});
	qr.update({ data });
	const output = await qr.getRawData('svg');
	if (!output) throw new Error('QR generation returned no SVG.');
	return output instanceof Blob ? output.text() : output.toString();
}

async function pollQrDesignHash(logo: string) {
	const design = { logo, qrSize, qrMargin, qrBlue, qrBackground, imageOptions };
	const digest = await crypto.subtle.digest(
		'SHA-256',
		new TextEncoder().encode(JSON.stringify(design)),
	);
	return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function readPollQrCode(
	bucket: R2Bucket,
	pollId: string,
	kind: PollQrKind,
	websiteOrigin: string,
	logo: string,
) {
	const stored = await bucket.get(pollQrKey(pollId, kind));
	if (!stored) return null;
	if (stored.customMetadata?.designHash === (await pollQrDesignHash(logo))) return stored.text();

	// Serve the current design for older codes. Event creation and repair handle storage writes.
	await stored.body.cancel();
	const target = stored.customMetadata?.target ?? new URL(`/${kind}/${pollId}`, websiteOrigin).href;
	return generatePollQr(target, logo);
}

export async function ensurePollQrCodes(
	bucket: R2Bucket,
	pollId: string,
	websiteOrigin: string,
	logo: string,
) {
	const designHash = await pollQrDesignHash(logo);
	const saved = await Promise.all(
		pollQrKinds.map(async (kind) => {
			const key = pollQrKey(pollId, kind);
			const target = new URL(`/${kind}/${pollId}`, websiteOrigin).href;
			const stored = await bucket.head(key);
			if (
				stored?.customMetadata?.target === target &&
				stored.customMetadata.designHash === designHash
			)
				return 0;
			await bucket.put(key, await generatePollQr(target, logo), {
				httpMetadata: { contentType: 'image/svg+xml; charset=utf-8' },
				customMetadata: { target, designHash },
			});
			return 1;
		}),
	);
	return saved.reduce<number>((total, count) => total + count, 0);
}
