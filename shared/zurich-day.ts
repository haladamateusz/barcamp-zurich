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

export function isTodayInZurich(timestamp: number) {
	const [start, end] = zurichDayBounds(new Date());
	return timestamp >= start && timestamp < end;
}

export function parseZurichDateTime(value: string) {
	if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return;
	const wallTime = Date.parse(`${value}Z`);
	if (!Number.isFinite(wallTime) || new Date(wallTime).toISOString().slice(0, 16) !== value) return;

	const offsetAt = (time: number) =>
		offsetInZurich.formatToParts(time).find(({ type }) => type === 'timeZoneName')!.value;
	// A local time can occur zero or two times when Zürich switches clocks.
	const offsets = new Set([offsetAt(wallTime - 86_400_000), offsetAt(wallTime + 86_400_000)]);
	const matches: number[] = [];
	for (const offset of offsets) {
		const time = Date.parse(`${value}${offset.slice(3)}`);
		if (Number.isFinite(time) && offsetAt(time) === offset) matches.push(time);
	}
	if (matches.length === 1) return matches[0] / 1000;
}
