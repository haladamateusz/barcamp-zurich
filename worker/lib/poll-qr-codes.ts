import { env } from 'cloudflare:workers';
import {
	ensurePollQrCodes as storePollQrCodes,
	pollQrKey,
	pollQrKinds,
	readPollQrCode as readStoredPollQrCode,
	type PollQrKind,
} from '../../shared/poll-qr-codes';
import logo from '../../public/logo.svg?raw';

export type { PollQrKind } from '../../shared/poll-qr-codes';

export async function ensurePollQrCodes(pollId: string, websiteOrigin: string) {
	return storePollQrCodes(env.QR_CODES, pollId, websiteOrigin, logo);
}

export async function readPollQrCode(pollId: string, kind: PollQrKind) {
	const websiteOrigin = env.DASHBOARD_WEBSITE_ORIGIN || 'https://barcamp.zuerich';
	return readStoredPollQrCode(env.QR_CODES, pollId, kind, websiteOrigin, logo);
}

export async function removePollQrCodes(pollId: string) {
	await env.QR_CODES.delete(pollQrKinds.map((kind) => pollQrKey(pollId, kind)));
}
