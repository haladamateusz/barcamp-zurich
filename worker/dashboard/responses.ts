export const dashboardHeaders = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' };

export function dashboardSignInRequired() {
	return new Response('Sign in with a maintainer account to access the dashboard.', {
		status: 403,
		headers: dashboardHeaders,
	});
}

export function jsonError(message: string, status: number) {
	return Response.json({ error: message }, { status, headers: dashboardHeaders });
}

export function methodNotAllowed(allow: string) {
	return new Response(null, { status: 405, headers: { ...dashboardHeaders, Allow: allow } });
}
