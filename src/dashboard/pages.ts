export const dashboardIdPattern = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const eventPage = new RegExp(
	`^/events/(?:new|${dashboardIdPattern}(?:/(?:edit|remove|talks/${dashboardIdPattern}/remove))?)/?$`,
	'i',
);
const speakerPage = new RegExp(
	`^/speakers(?:/${dashboardIdPattern}(?:/edit(?:/remove)?)?)?/?$`,
	'i',
);

export function isDashboardPage(pathname: string) {
	return (
		pathname === '/' ||
		pathname === '/events' ||
		pathname === '/events/' ||
		pathname === '/venues' ||
		pathname === '/venues/' ||
		eventPage.test(pathname) ||
		speakerPage.test(pathname)
	);
}

export function legacyDashboardDestination(url: URL, dashboardHost: string, devOrigin?: string) {
	if (!dashboardHost || url.hostname === dashboardHost) return;
	const legacyPage = /^\/dashboard(?:\/(.*))?$/.exec(url.pathname);
	if (!legacyPage) return;
	const pathname = legacyPage[1] ? `/${legacyPage[1].replace(/\/$/, '')}` : '/events';
	if (!isDashboardPage(pathname)) return;

	const destination = new URL(devOrigin ?? url.origin);
	if (!devOrigin) destination.hostname = dashboardHost;
	destination.pathname = pathname;
	destination.search = url.search;
	if (pathname === '/events' && destination.searchParams.get('create') === '1') {
		destination.pathname = '/events/new';
		destination.searchParams.delete('create');
	}
	return destination;
}
