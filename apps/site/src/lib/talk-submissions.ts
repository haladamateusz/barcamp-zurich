import { z } from 'astro/zod';
import { env } from 'cloudflare:workers';
import { zurichDayBounds } from '../../../../shared/zurich-day';

export const submissionAction = 'talk_submission';
const testSiteKey = '1x00000000000000000000AA';
const testSecret = '1x0000000000000000000000000000000AA';

const openEvent = `
	SELECT id FROM events
	WHERE public = 1 AND talk_submissions_open = 1
		AND starts_at >= ?1 AND starts_at < ?2
		AND unixepoch() >= ?1 AND unixepoch() < ?2
		AND id = (SELECT event_id FROM polls WHERE polls.id = ?3)
`;

export async function loadSubmissionEvent(pollId: string) {
	return env.DB.prepare(openEvent)
		.bind(...zurichDayBounds(new Date()), pollId)
		.first<{ id: string }>();
}

const socialUrl = z
	.string()
	.trim()
	.max(500)
	.transform((value, ctx) => {
		if (!value) return null;

		const url = /^https:\/\//i.test(value) ? URL.parse(value) : null;
		if (url?.protocol === 'https:' && !url.username && !url.password && url.href.length <= 500) {
			return url.href;
		}
		ctx.addIssue({ code: 'custom', message: 'Enter an HTTPS link of up to 500 characters.' });
		return z.NEVER;
	});

const publicationPermission = z
	.literal('1')
	.optional()
	.transform((value) => (value === '1' ? 1 : 0));

export const submissionSchema = z.strictObject({
	event_id: z.uuidv4().toLowerCase(),
	poll_id: z.uuidv4().toLowerCase(),
	submission_key: z.uuidv4().toLowerCase(),
	title: z
		.string()
		.trim()
		.min(1, 'Enter a talk title.')
		.max(200, 'Use 200 characters or fewer.')
		.regex(/^[^\p{Cc}]*$/u, 'Enter a title on one line.'),
	speaker: z
		.string()
		.trim()
		.min(1, 'Enter a speaker name.')
		.max(120, 'Use 120 characters or fewer.')
		.regex(/^[^\p{Cc}]*$/u, 'Enter a name on one line.'),
	company: z
		.string()
		.trim()
		.max(120, 'Use 120 characters or fewer.')
		.regex(/^[^\p{Cc}]*$/u, 'Enter a company name on one line.')
		.transform((value) => value || null)
		.default(null),
	social: socialUrl.default(null),
	allow_talk_publication: publicationPermission,
	allow_photo_publication: publicationPermission,
	'cf-turnstile-response': z.string().min(1).max(2048),
});

export function loadSubmissionSettings(hostname: string) {
	if (import.meta.env.DEV && ['localhost', '127.0.0.1', '[::1]'].includes(hostname)) {
		// Siteverify returns this fixed hostname and omits action and cdata for Cloudflare's test keys.
		return { siteKey: testSiteKey, secret: testSecret, hostname: 'example.com', localTest: true };
	}

	const { TURNSTILE_SITE_KEY, TURNSTILE_SECRET_KEY, TURNSTILE_HOSTNAME } = env as typeof env & {
		TURNSTILE_SITE_KEY?: string;
		TURNSTILE_SECRET_KEY?: string;
		TURNSTILE_HOSTNAME?: string;
	};
	const allowedHostnames = TURNSTILE_HOSTNAME?.split(',').map((entry) => entry.trim());
	if (!TURNSTILE_SITE_KEY || !TURNSTILE_SECRET_KEY || !allowedHostnames?.includes(hostname))
		return null;
	return { siteKey: TURNSTILE_SITE_KEY, secret: TURNSTILE_SECRET_KEY, hostname, localTest: false };
}

export async function verifyTurnstile(
	settings: NonNullable<ReturnType<typeof loadSubmissionSettings>>,
	token: string,
	submissionKey: string,
	ip: string | null,
) {
	if (settings.localTest && token !== 'XXXX.DUMMY.TOKEN.XXXX') return 'invalid';
	const body = new URLSearchParams({ secret: settings.secret, response: token });
	if (ip) body.set('remoteip', ip);
	const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
		method: 'POST',
		body,
		redirect: 'manual',
		signal: AbortSignal.timeout(8000),
	});
	if (!response.ok) return 'unavailable';

	const result = await response.json<{
		success?: boolean;
		hostname?: string;
		action?: string;
		cdata?: string;
		'error-codes'?: string[];
	}>();
	const errors = result['error-codes'] ?? [];
	if (
		errors.some((error) =>
			['internal-error', 'missing-input-secret', 'invalid-input-secret'].includes(error),
		)
	) {
		return 'unavailable';
	}
	if (result.success !== true || result.hostname !== settings.hostname) return 'invalid';
	if (settings.localTest) return 'verified';
	return result.action === submissionAction && result.cdata === submissionKey
		? 'verified'
		: 'invalid';
}

export async function saveTalk(submission: z.infer<typeof submissionSchema>) {
	const {
		event_id,
		poll_id,
		submission_key,
		title,
		speaker,
		company,
		social,
		allow_talk_publication,
		allow_photo_publication,
	} = submission;
	const parameters = [
		event_id,
		submission_key,
		title,
		speaker,
		company,
		social,
		allow_talk_publication,
		allow_photo_publication,
	];
	const newSpeakerId = crypto.randomUUID();
	// The foreign key is checked at commit, so only a successful talk insert can create a speaker.
	const [result] = await env.DB.batch([
		env.DB.prepare(
			`
			WITH submission_event AS (${openEvent})
			INSERT INTO talks (event_id, public_submission_key, title, speaker_id, company_name, social_url,
				allow_talk_publication, allow_photo_publication)
			SELECT id, ?5, ?6, coalesce((SELECT id FROM speakers WHERE name = ?7), ?12), ?8, ?9, ?10, ?11
			FROM submission_event WHERE id = ?4
			ON CONFLICT (public_submission_key) DO NOTHING
		`,
		).bind(...zurichDayBounds(new Date()), poll_id, ...parameters, newSpeakerId),
		env.DB.prepare(
			`
			INSERT INTO speakers (id, name, company, social)
			SELECT speaker_id, ?3, company_name, social_url FROM talks
			WHERE public_submission_key = ?1 AND speaker_id = ?2
		`,
		).bind(submission_key, newSpeakerId, speaker),
	]);
	if (result.meta.changes === 1) return 'created';

	// Compare the company and social link supplied with this talk when handling a retry.
	const previous = await env.DB.prepare(
		`
		SELECT event_id = ?1 AND title = ?3 AND speakers.name = ?4 AND company_name IS ?5 AND social_url IS ?6
			AND allow_talk_publication = ?7 AND allow_photo_publication = ?8
			AND event_id = (SELECT event_id FROM polls WHERE polls.id = ?9) AS same_submission
		FROM talks JOIN speakers ON speakers.id = talks.speaker_id WHERE public_submission_key = ?2
	`,
	)
		.bind(...parameters, poll_id)
		.first<{ same_submission: number }>();
	if (!previous) return 'closed';
	return previous.same_submission === 1 ? 'duplicate' : 'conflict';
}
