import { defineMiddleware } from 'astro:middleware';
import { env } from 'cloudflare:workers';
import { legacyDashboardDestination } from './dashboard/pages';
import { authenticateDashboard } from './lib/dashboard-auth';

function isDashboardPath(path: string) {
	return path === '/dashboard' || path.startsWith('/dashboard/');
}

export const onRequest = defineMiddleware(async (context, next) => {
	const { pathname, hostname } = context.url;
	// Also check the matched route to cover URLs Astro normalizes or decodes.
	if (!isDashboardPath(pathname) && !isDashboardPath(context.routePattern)) return next();

	const identity = await authenticateDashboard(context.request, hostname);
	if (identity) context.locals.dashboardIdentity = identity;
	const { DASHBOARD_HOST, DASHBOARD_REDIRECT_LEGACY } = env;
	const { method } = context.request;
	const destination =
		identity &&
		DASHBOARD_HOST &&
		DASHBOARD_REDIRECT_LEGACY === 'true' &&
		(method === 'GET' || method === 'HEAD')
			? legacyDashboardDestination(context.url, DASHBOARD_HOST)
			: undefined;
	const response = identity
		? destination
			? context.redirect(destination.href, 307)
			: await next()
		: new Response('Sign in with a maintainer account to access the dashboard.', { status: 403 });

	const headers = new Headers(response.headers);
	headers.set('Cache-Control', 'private, no-store');
	headers.set('X-Robots-Tag', 'noindex');
	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers,
	});
});
