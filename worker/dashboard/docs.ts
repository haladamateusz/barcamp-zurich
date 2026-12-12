const docsPage = `<!doctype html>
<html lang="en">
	<head>
		<meta charset="utf-8">
		<meta name="viewport" content="width=device-width, initial-scale=1">
		<title>Dashboard API · Barcamp Zürich</title>
		<link rel="stylesheet" href="/api/docs/swagger-ui.css">
		<script src="/api/docs/swagger-ui.js" defer></script>
		<script src="/api/docs/init.js" defer></script>
	</head>
	<body>
		<main id="swagger-ui"></main>
		<noscript>Open the <a href="/api/openapi.json">OpenAPI specification</a>.</noscript>
	</body>
</html>`;

export const docsInitializer = `SwaggerUIBundle({
	url: '/api/openapi.json',
	dom_id: '#swagger-ui',
	deepLinking: true,
	validatorUrl: null,
	queryConfigEnabled: false
});`;

export function swaggerPage() {
	return new Response(docsPage, {
		headers: {
			'Content-Type': 'text/html; charset=utf-8',
			'Content-Security-Policy':
				"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
		},
	});
}

export async function swaggerStylesheet() {
	const { default: stylesheet } = await import('swagger-ui-dist/swagger-ui.css?raw');
	return new Response(stylesheet, { headers: { 'Content-Type': 'text/css; charset=utf-8' } });
}

export async function swaggerScript() {
	const { default: script } = await import('swagger-ui-dist/swagger-ui-bundle.js?raw');
	return new Response(script, { headers: { 'Content-Type': 'text/javascript; charset=utf-8' } });
}
