import { parseZurichDateTime } from './zurich-day';
import type { VenueOption } from '../dashboard/contracts';

export const eventTitleMaxLength = 200;

export function isEventRequestId(value: string | null): value is string {
	return (
		value !== null &&
		/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
	);
}

export interface EventFormValues {
	title: string;
	startsAt: number;
	venueId: string;
	visibility: 0 | 1 | null;
}

const localDateTime = new Intl.DateTimeFormat('sv-SE', {
	timeZone: 'Europe/Zurich',
	dateStyle: 'short',
	timeStyle: 'short',
});

export function formatEventDateTime(startsAt: number) {
	return localDateTime.format(startsAt * 1000).replace(' ', 'T');
}

export function validateEventForm(
	form: URLSearchParams | null,
	venues: VenueOption[],
	currentStart?: number,
) {
	const title = form?.get('title')?.trim();
	if (!title || title.length > eventTitleMaxLength) {
		return { error: 'Enter an event title within the field limit.' } as const;
	}
	const venue = venues.find(({ id }) => id === form?.get('venue_id'));
	if (!venue) {
		return { error: 'Select an available venue.' } as const;
	}
	const localStart = form?.get('starts_at') ?? '';
	const startsAt =
		currentStart !== undefined && localStart === formatEventDateTime(currentStart)
			? currentStart
			: parseZurichDateTime(localStart);
	if (startsAt === undefined) {
		return {
			error: 'Enter a valid date and time. Choose a different time if the clocks change that day.',
		} as const;
	}
	const visibility = form?.get('public') ?? null;
	if (visibility !== null && visibility !== '0' && visibility !== '1') {
		return { error: 'Choose Draft or Public for visibility.' } as const;
	}
	return {
		title,
		startsAt,
		venueId: venue.id,
		visibility: visibility === null ? null : visibility === '1' ? 1 : 0,
	} satisfies EventFormValues;
}
