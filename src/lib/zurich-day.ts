export const dayInZurich = new Intl.DateTimeFormat('en-CA', {
	timeZone: 'Europe/Zurich',
	dateStyle: 'short',
});

const offsetInZurich = new Intl.DateTimeFormat('en', {
	timeZone: 'Europe/Zurich',
	timeZoneName: 'longOffset',
});

function zurichMidnight(day: string) {
	const utcMidnight = new Date(`${day}T00:00:00Z`);
	// Zürich's clock changes occur after both local and UTC midnight.
	const offset = offsetInZurich
		.formatToParts(utcMidnight)
		.find(({ type }) => type === 'timeZoneName')!
		.value.slice(3);
	return Date.parse(`${day}T00:00:00${offset}`) / 1000;
}

export function zurichDayBounds(now: Date) {
	const day = dayInZurich.format(now);
	const nextDay = new Date(`${day}T00:00:00Z`);
	nextDay.setUTCDate(nextDay.getUTCDate() + 1);
	return [zurichMidnight(day), zurichMidnight(nextDay.toISOString().slice(0, 10))];
}
