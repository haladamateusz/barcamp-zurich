import { defineMiddleware } from 'astro:middleware';
import { env } from 'cloudflare:workers';
import { legacyDashboardDestination } from '../../../worker/dashboard/pages';
import { authenticateDashboard } from '../../../worker/lib/dashboard-auth';

function isDashboardPath(path: string) {
	return path === '/dashboard' || path.startsWith('/dashboard/');
}

export const onRequest = defineMiddleware(async (context, next) => {
	const { pathname, hostname } = context.url;
	// Also check the matched route to cover URLs Astro normalizes or decodes.
	if (!isDashboardPath(pathname) && !isDashboardPath(context.routePattern)) return next();

	const identity = await authenticateDashboard(context.request, hostname);
	const headers = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' };
	if (!identity) {
		return new Response('Sign in with a maintainer account to access the dashboard.', {
			status: 403,
			headers,
		});
	}

	const devOrigin = import.meta.env.DEV
		? (env as typeof env & { DASHBOARD_DEV_ORIGIN?: string }).DASHBOARD_DEV_ORIGIN
		: undefined;
	const destination = legacyDashboardDestination(context.url, env.DASHBOARD_HOST, devOrigin);
	if (destination) {
		const { method } = context.request;
		if (method !== 'GET' && method !== 'HEAD') {
			return new Response('Open the dashboard page to continue.', {
				status: 405,
				headers: { ...headers, Allow: 'GET, HEAD' },
			});
		}
		return new Response(null, {
			status: 307,
			headers: { ...headers, Location: destination.href },
		});
	}

	const response = await next();
	const responseHeaders = new Headers(response.headers);
	for (const [name, value] of Object.entries(headers)) responseHeaders.set(name, value);
	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers: responseHeaders,
	});
});
