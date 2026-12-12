export const eventTitleMaxLength = 200;

const localDateTime = new Intl.DateTimeFormat('sv-SE', {
	timeZone: 'Europe/Zurich',
	dateStyle: 'short',
	timeStyle: 'short',
});

export function formatEventDateTime(startsAt: number) {
	return localDateTime.format(startsAt * 1000).replace(' ', 'T');
}
