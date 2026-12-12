import { env } from 'cloudflare:workers';
import { loadPoll, parsePollId } from '../../../../worker/lib/talk-voting';
import { pollQrKey, type PollQrKind } from '../../../../worker/lib/poll-qr-codes';

export interface ParticipationQrPage {
	status: number;
	heading: string;
	description?: string;
	eventTitle?: string;
	qr?: string;
	icon?: 'clock' | 'x';
}

export async function loadParticipationQrPage(
	value: string,
	kind: PollQrKind,
): Promise<ParticipationQrPage> {
	const unavailable = {
		heading: 'QR code unavailable',
		description: 'This QR code is not available. Please check with the event organizers.',
		icon: 'x',
	} as const;
	const pollId = parsePollId(value);
	if (!pollId) return { ...unavailable, status: 400 };
	try {
		const poll = await loadPoll(pollId);
		if (!poll) return { ...unavailable, status: 404 };
		const open = kind === 'vote' ? poll.voting_open : poll.talk_submissions_open;
		if (open !== 1) {
			return {
				status: 200,
				heading: kind === 'vote' ? 'Voting is closed' : 'Talk submissions are closed',
				description:
					'Please check with the event organizers for the next opportunity to take part.',
				icon: 'clock',
			};
		}
		const object = await env.QR_CODES.get(pollQrKey(pollId, kind));
		if (!object) return { ...unavailable, status: 503 };
		return {
			status: 200,
			heading: kind === 'vote' ? 'Scan to vote' : 'Scan to submit a talk',
			eventTitle: poll.title,
			qr: `data:image/svg+xml;base64,${btoa(await object.text())}`,
		};
	} catch (error) {
		console.error('Could not load participation QR code', error);
		return { ...unavailable, status: 503 };
	}
}
