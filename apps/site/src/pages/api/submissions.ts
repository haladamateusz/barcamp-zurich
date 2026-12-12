import type { APIRoute } from 'astro';
import { z } from 'astro/zod';
import { env } from 'cloudflare:workers';
import { eventTalksChannel } from '../../../../../worker/lib/event-talks';
import { readUrlEncodedForm } from '../../../../../worker/lib/read-form';
import {
	loadSubmissionSettings,
	saveTalk,
	submissionSchema,
	verifyTurnstile,
} from '../../lib/talk-submissions';

const headers = { 'Cache-Control': 'no-store' };
const unavailable = 'Talk submissions are temporarily unavailable. Please try again shortly.';

function error(status: number, message: string, extraHeaders?: Record<string, string>) {
	return Response.json({ message }, { status, headers: { ...headers, ...extraHeaders } });
}

export const POST: APIRoute = async ({ request, url, locals }) => {
	if (request.headers.get('origin') !== url.origin) {
		return error(403, 'Submit this form from the talk submission page.');
	}

	const settings = loadSubmissionSettings(url.hostname);
	if (!settings) return error(503, unavailable);

	try {
		const ip = request.headers.get('CF-Connecting-IP');
		const { success } = await env.TALK_SUBMISSION_RATE_LIMIT.limit({ key: ip ?? 'unknown' });
		if (!success)
			return error(429, 'Too many attempts. Wait a minute and try again.', { 'Retry-After': '60' });

		const form = await readUrlEncodedForm(request, 8192);
		if (!form) return error(400, 'We couldn’t read the form. Check your entries and try again.');

		const parsed = submissionSchema.safeParse(Object.fromEntries(form));
		if (!parsed.success) {
			const { fieldErrors } = z.flattenError(parsed.error);
			const { title, speaker, company, social } = fieldErrors;
			if (title || speaker || company || social) {
				return Response.json(
					{
						message: 'Check the highlighted fields and try again.',
						fields: {
							title: title?.[0],
							speaker: speaker?.[0],
							company: company?.[0],
							social: social?.[0],
						},
					},
					{ status: 400, headers },
				);
			}
			if (fieldErrors['cf-turnstile-response'])
				return error(400, 'Complete the verification and try again.');
			return error(400, 'Reload the talk submission page and try again.');
		}

		const verification = await verifyTurnstile(
			settings,
			parsed.data['cf-turnstile-response'],
			parsed.data.submission_key,
			ip,
		);
		if (verification === 'unavailable') return error(503, unavailable);
		if (verification === 'invalid')
			return error(400, 'Verification failed. Complete the new check and try again.');

		switch (await saveTalk(parsed.data)) {
			case 'created':
				locals.cfContext.waitUntil(
					eventTalksChannel(parsed.data.event_id)
						.broadcastTalks()
						.catch((error) => console.error('Could not broadcast event talks', error)),
				);
				return new Response(null, { status: 201, headers });
			case 'duplicate':
				return new Response(null, { status: 204, headers });
			case 'closed':
				return Response.json(
					{ code: 'submissions_closed', message: 'Talk submissions are closed' },
					{ status: 409, headers },
				);
			case 'conflict':
				return error(409, 'This form already submitted a talk. Open a new form to submit another.');
		}
	} catch {
		return error(503, unavailable);
	}
};

export const ALL: APIRoute = () => error(405, 'Use POST to submit a talk.', { Allow: 'POST' });
