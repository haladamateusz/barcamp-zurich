import { eventTitleMaxLength } from '../../shared/event-form';
import { speakerPhotoTypes } from '../../shared/speaker-photos';

type Schema = Record<string, unknown>;

const string = { type: 'string' };
const integer = { type: 'integer' };
const boolean = { type: 'boolean' };
const uuid = { type: 'string', format: 'uuid' };
const flag = { type: 'integer', enum: [0, 1] };
const formFlag = { type: 'string', enum: ['0', '1'] };
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const list = (items: Schema) => ({ type: 'array', items });
const nullable = (schema: Schema) => ({ anyOf: [schema, { type: 'null' }] });
const object = (properties: Record<string, Schema>, required = Object.keys(properties)) => ({
	type: 'object',
	properties,
	required,
});

const json = (description: string, schema: Schema) => ({
	description,
	content: { 'application/json': { schema } },
});
const errors = {
	403: {
		description: 'Cloudflare Access denied the request or the request origin was rejected.',
		content: {
			'application/json': { schema: ref('ApiError') },
			'text/plain': { schema: string },
		},
	},
	503: json('Dashboard temporarily unavailable.', ref('ApiError')),
};
const invalid = json('The submitted fields are invalid.', ref('ApiError'));
const missing = json('The requested resource could not be found.', ref('ApiError'));
const noContent = { description: 'The update was saved.' };

const form = (schema: Schema) => ({
	required: true,
	content: { 'application/x-www-form-urlencoded': { schema } },
});
const confirm = (description: string) => form(object({ confirm: { ...uuid, description } }));
const pathId = (name: string) => ({ name, in: 'path', required: true, schema: uuid });
const query = (name: string, schema: Schema, description: string) => ({
	name,
	in: 'query',
	schema,
	description,
});
const eventId = pathId('eventId');
const speakerId = pathId('speakerId');
const photoContext = [
	speakerId,
	query('eventId', uuid, 'Event linked to the talk. Supply eventId and talkId together.'),
	query('talkId', uuid, 'Talk linked to the speaker. Supply eventId and talkId together.'),
];

const eventForm = {
	title: { ...string, minLength: 1, maxLength: eventTitleMaxLength },
	starts_at: {
		...string,
		description: 'Local date and time in Europe/Zurich in YYYY-MM-DDTHH:mm format.',
		examples: ['2030-02-18T18:30'],
	},
	venue_id: uuid,
	public: { ...formFlag, description: '0 for draft, 1 for public.' },
};
const eventSummary = {
	id: uuid,
	title: string,
	starts_at: { ...integer, description: 'Unix timestamp in seconds.' },
	venue: string,
	address: string,
	public: flag,
};

export const dashboardOpenApi = {
	openapi: '3.1.0',
	info: {
		title: 'Barcamp Zürich dashboard API',
		version: '1.0.0',
		description:
			'Sign in through Cloudflare Access before opening this page on the dashboard hostname. Try it out uses your browser session. GET operations also accept HEAD. The event talk list also supports same-origin WebSocket upgrades for live refresh notifications.',
	},
	servers: [{ url: '/api' }],
	security: [{ CloudflareAccess: [] }],
	tags: [
		{ name: 'Session' },
		{ name: 'Events' },
		{ name: 'Talks' },
		{ name: 'Venues' },
		{ name: 'Speakers' },
	],
	paths: {
		'/session': {
			get: {
				tags: ['Session'],
				summary: 'Get the current dashboard session',
				responses: { 200: json('The active session.', ref('DashboardSession')), ...errors },
			},
		},
		'/events': {
			get: {
				tags: ['Events'],
				summary: 'List events',
				parameters: [
					query('events', { type: 'string', enum: ['upcoming', 'past'] }, 'Defaults to upcoming.'),
				],
				responses: { 200: json('Event list.', ref('EventsResponse')), ...errors },
			},
			post: {
				tags: ['Events'],
				summary: 'Create an event, a closed poll, and both participation QR codes in R2',
				requestBody: form(
					object(
						{
							...eventForm,
							request_id: { ...uuid, description: 'Client-generated lowercase version 4 UUID.' },
						},
						['title', 'starts_at', 'venue_id', 'request_id'],
					),
				),
				responses: { 201: json('Event created.', ref('EventSaved')), 400: invalid, ...errors },
			},
		},
		'/events/{eventId}/qr-codes': {
			parameters: [eventId],
			post: {
				tags: ['Events'],
				summary: 'Generate missing participation QR codes and store them in R2',
				description:
					'Uses the poll UUID and configured public website origin. Existing matching codes are reused. Also runs automatically when creating an event.',
				responses: {
					200: json('Links to the stored SVGs.', object({ vote: string, submitTalk: string })),
					404: missing,
					409: json('No poll attached to this event.', ref('ApiError')),
					...errors,
				},
			},
		},
		'/events/{eventId}/qr-codes/{kind}': {
			parameters: [
				eventId,
				{
					name: 'kind',
					in: 'path',
					required: true,
					schema: { type: 'string', enum: ['vote', 'submit-talk'] },
				},
			],
			get: {
				tags: ['Events'],
				summary: 'Read a stored participation QR code',
				responses: {
					200: {
						description: 'Blue rounded QR code with the Barcamp lion.',
						content: { 'image/svg+xml': { schema: string } },
					},
					404: missing,
					...errors,
				},
			},
		},
		'/events/{eventId}': {
			parameters: [eventId],
			get: {
				tags: ['Events'],
				summary: 'Get an event and its talks',
				responses: { 200: json('Event details.', ref('EventResponse')), 404: missing, ...errors },
			},
			patch: {
				tags: ['Events'],
				summary: 'Update event details',
				requestBody: form(object(eventForm, ['title', 'starts_at', 'venue_id'])),
				responses: {
					200: json('Event updated.', ref('EventSaved')),
					400: invalid,
					404: missing,
					...errors,
				},
			},
			delete: {
				tags: ['Events'],
				summary: 'Remove an event, its talks, poll, and votes',
				requestBody: confirm('Must match eventId.'),
				responses: {
					200: json('Event removed.', ref('EventRemoved')),
					400: invalid,
					404: missing,
					...errors,
				},
			},
		},
		'/events/{eventId}/settings': {
			parameters: [eventId],
			patch: {
				tags: ['Events'],
				summary: 'Open or close voting or talk submissions',
				description: 'Send exactly one field. Use 1 to open or 0 to close.',
				requestBody: form({
					oneOf: [
						{ ...object({ talk_submissions_open: formFlag }), additionalProperties: false },
						{ ...object({ voting_open: formFlag }), additionalProperties: false },
					],
				}),
				responses: {
					204: noContent,
					400: invalid,
					409: json('The setting cannot be changed for this event.', ref('ApiError')),
					...errors,
				},
			},
		},
		'/events/{eventId}/talks': {
			parameters: [eventId],
			get: {
				tags: ['Talks'],
				summary: 'List talks for an event taking place today in Zürich',
				responses: {
					200: json('Assigned talks.', list(ref('EventTalk'))),
					204: { description: 'The event is outside today’s Zürich calendar day.' },
					404: missing,
					...errors,
				},
			},
		},
		'/events/{eventId}/talks/{talkId}': {
			parameters: [eventId, pathId('talkId')],
			patch: {
				tags: ['Talks'],
				summary: 'Update whether a talk was presented',
				requestBody: form(object({ presented: formFlag })),
				responses: { 204: noContent, 400: invalid, 404: missing, ...errors },
			},
			delete: {
				tags: ['Talks'],
				summary: 'Remove a talk and its votes',
				requestBody: confirm('Must match talkId.'),
				responses: { 204: { description: 'Talk removed.' }, 400: invalid, 404: missing, ...errors },
			},
		},
		'/venues': {
			get: {
				tags: ['Venues'],
				summary: 'List venues',
				responses: { 200: json('Available venues.', list(ref('VenueOption'))), ...errors },
			},
		},
		'/speakers': {
			get: {
				tags: ['Speakers'],
				summary: 'List speakers',
				parameters: [
					query('afterName', string, 'Name from the previous page’s next cursor.'),
					query('afterId', uuid, 'ID from the same cursor. Supply both cursor fields together.'),
				],
				responses: { 200: json('Page of speakers.', ref('SpeakerPage')), ...errors },
			},
		},
		'/speakers/{speakerId}': {
			parameters: [speakerId],
			get: {
				tags: ['Speakers'],
				summary: 'Get a speaker and their talks',
				responses: {
					200: json('Speaker profile.', ref('SpeakerProfileResponse')),
					404: missing,
					...errors,
				},
			},
		},
		'/speakers/{speakerId}/photo': {
			parameters: photoContext,
			get: {
				tags: ['Speakers'],
				summary: 'Get speaker photo status and publication permissions',
				responses: {
					200: json('Photo status and permissions.', ref('SpeakerForPhoto')),
					400: invalid,
					404: missing,
					...errors,
				},
			},
			put: {
				tags: ['Speakers'],
				summary: 'Upload or replace a speaker photo',
				requestBody: {
					required: true,
					content: {
						'multipart/form-data': {
							schema: object({
								photo: { type: 'string', format: 'binary', description: 'Image up to 5 MB.' },
							}),
							encoding: { photo: { contentType: speakerPhotoTypes.join(', ') } },
						},
					},
				},
				responses: {
					204: noContent,
					400: invalid,
					404: missing,
					409: json('The photo or its availability changed during the upload.', ref('ApiError')),
					413: json('The image exceeds 5 MB.', ref('ApiError')),
					422: json(
						'The image format, dimensions, or contents could not be accepted.',
						ref('ApiError'),
					),
					...errors,
				},
			},
			delete: {
				tags: ['Speakers'],
				summary: 'Remove a speaker photo',
				requestBody: confirm('Current photo_version, or speakerId for an older unversioned photo.'),
				responses: {
					204: { description: 'Photo removed.' },
					400: invalid,
					404: missing,
					409: json('The photo changed or has already been removed.', ref('ApiError')),
					...errors,
				},
			},
		},
	},
	components: {
		securitySchemes: {
			CloudflareAccess: {
				type: 'apiKey',
				in: 'cookie',
				name: 'CF_Authorization',
				description:
					'Cloudflare sets this cookie when you sign in. Swagger uses your browser session.',
			},
		},
		schemas: {
			ApiError: object({ error: string }),
			DashboardSession: object({ maskedEmail: string, websiteOrigin: string }, ['websiteOrigin']),
			EventSummary: object(eventSummary),
			DashboardEvent: object({
				...eventSummary,
				venue_id: uuid,
				talk_submissions_open: flag,
				poll_id: nullable(uuid),
				voting_open: nullable(flag),
			}),
			EventsResponse: object({ events: list(ref('EventSummary')), websiteOrigin: string }),
			EventResponse: object({
				event: ref('DashboardEvent'),
				talks: list(ref('EventTalk')),
				liveUntil: nullable({ ...integer, description: 'Unix timestamp in milliseconds.' }),
				canChangeParticipation: boolean,
				websiteOrigin: string,
			}),
			EventSaved: object({ id: uuid }),
			EventRemoved: object({ past: boolean }),
			EventTalk: object({
				id: uuid,
				title: string,
				speaker_id: uuid,
				speaker_name: string,
				presented: flag,
				allow_talk_publication: flag,
				allow_photo_publication: flag,
				speaker_photo_url: nullable(string),
				speaker_photo_exists: boolean,
				speaker_photo_upload_allowed: flag,
			}),
			VenueOption: object({
				id: uuid,
				title: string,
				address: string,
				logo_url: nullable(string),
			}),
			SpeakerSummary: object({
				id: uuid,
				name: string,
				talk_count: integer,
				photo_url: nullable(string),
				photo_version: nullable(uuid),
			}),
			SpeakerPage: object({
				speakers: list(ref('SpeakerSummary')),
				next: nullable(object({ name: string, id: uuid })),
			}),
			SpeakerProfile: object({
				id: uuid,
				name: string,
				company: nullable(string),
				social: nullable(string),
				photo_url: nullable(string),
				photo_version: nullable(uuid),
				photo_allowed: flag,
			}),
			SpeakerTalk: object({ title: string, event_title: string }),
			SpeakerProfileResponse: object({
				speaker: ref('SpeakerProfile'),
				talks: list(ref('SpeakerTalk')),
				websiteOrigin: string,
			}),
			SpeakerForPhoto: object({
				id: uuid,
				name: string,
				photo_url: nullable(string),
				photo_version: nullable(uuid),
				allow_photo_publication: flag,
				photo_allowed: flag,
			}),
		},
	},
};
