import { env } from 'cloudflare:workers';
import {
	ensurePollQrCodes as storePollQrCodes,
	pollQrKey,
	pollQrKinds,
} from '../../shared/poll-qr-codes';
import logo from '../../public/logo.svg?raw';

export { pollQrKey, type PollQrKind } from '../../shared/poll-qr-codes';

export async function ensurePollQrCodes(pollId: string, websiteOrigin: string) {
	return storePollQrCodes(env.QR_CODES, pollId, websiteOrigin, logo);
}

export async function removePollQrCodes(pollId: string) {
	await env.QR_CODES.delete(pollQrKinds.map((kind) => pollQrKey(pollId, kind)));
}
