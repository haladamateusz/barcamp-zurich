import { defineMiddleware } from 'astro:middleware';
import { authenticateDashboard } from './lib/dashboard-auth';

function isDashboardPath(path: string) {
	return path === '/dashboard' || path.startsWith('/dashboard/');
}

export const onRequest = defineMiddleware(async (context, next) => {
	const { pathname, hostname } = context.url;
	// Also check the matched route to cover URLs Astro normalizes or decodes.
	if (!isDashboardPath(pathname) && !isDashboardPath(context.routePattern)) return next();

	const identity = await authenticateDashboard(context.request, hostname, {
		includeProfile: context.routePattern === '/dashboard',
	});
	if (identity) context.locals.dashboardIdentity = identity;
	const response = identity
		? await next()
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
