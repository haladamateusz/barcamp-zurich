import { expect, test } from '@playwright/test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { http, HttpResponse } from 'msw';
import { withVotingWorker } from './worker.mjs';

test('validates Access assertions on Solid and only returns the verified maintainer’s first name', async ({
	request,
}, testInfo) => {
	const team = 'dashboard-test.cloudflareaccess.com';
	const issuer = `https://${team}`;
	const audience = 'dashboard-test-audience';
	const email = 'maintainer@example.test';
	const displayName = 'Dashboard Maintainer';
	const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true });
	const key = { ...(await exportJWK(publicKey)), kid: 'dashboard-test-key' };
	const signedToken = (aud, expires) =>
		new SignJWT({ email })
			.setProtectedHeader({ alg: 'RS256', kid: key.kid })
			.setIssuer(issuer)
			.setSubject('test-maintainer-id')
			.setAudience(aud)
			.setExpirationTime(expires)
			.sign(privateKey);
	const [valid, wrongAudience, expired] = await Promise.all([
		signedToken(audience, '5m'),
		signedToken('staging-audience', '5m'),
		signedToken(audience, Math.floor(Date.now() / 1000) - 60),
	]);
	const [header, claims, signature] = valid.split('.');
	const invalidSignature = `${header}.${claims}.${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;

	let identity = () => HttpResponse.json({ email, name: displayName, ip: '192.0.2.1' });
	let profileRequests = 0;
	let hasExpectedCookie = false;
	await withVotingWorker(
		async ({ url }) => {
			const dashboard = new URL(url);
			dashboard.hostname = 'localhost';
			const session = (token) =>
				request.get(new URL('/api/session', dashboard).href, {
					headers: { 'Cf-Access-Jwt-Assertion': token },
				});

			for (const path of ['/events', '/api/session', '/api/events', '/__dash/']) {
				const response = await request.get(new URL(path, dashboard).href);
				expect(response.status(), path).toBe(403);
				expect(response.headers()['cache-control']).toBe('private, no-store');
			}
			for (const token of ['invalid', wrongAudience, expired, invalidSignature]) {
				expect((await session(token)).status()).toBe(403);
			}
			const legacy = new URL('/dashboard/events', url).href;
			const deniedRedirect = await request.get(legacy, {
				headers: { 'Cf-Access-Jwt-Assertion': wrongAudience },
				maxRedirects: 0,
			});
			expect(deniedRedirect.status()).toBe(403);
			expect(profileRequests).toBe(0);

			const response = await session(valid);
			expect(response.status()).toBe(200);
			expect(response.headers()['cache-control']).toBe('private, no-store');
			expect(await response.json()).toEqual({
				firstName: 'Dashboard',
				websiteOrigin: 'https://barcamp.zuerich',
			});
			expect(profileRequests).toBe(1);
			expect(hasExpectedCookie).toBe(true);

			for (const profileResponse of [
				() => HttpResponse.json({ email }),
				() => HttpResponse.json({ email: 'other@example.test', name: displayName }),
				() => new HttpResponse(null, { status: 503 }),
			]) {
				identity = profileResponse;
				const fallback = await session(valid);
				expect(fallback.status()).toBe(200);
				expect(await fallback.json()).toEqual({ websiteOrigin: 'https://barcamp.zuerich' });
			}

			const headers = { 'Cf-Access-Jwt-Assertion': valid };
			const head = await request.head(new URL('/api/session', dashboard).href, { headers });
			expect(head.status()).toBe(200);
			expect(await head.text()).toBe('');

			const speakers = await request.get(new URL('/api/SPEAKERS/', dashboard).href, { headers });
			expect(speakers.status()).toBe(200);
			expect(await speakers.json()).toMatchObject({ speakers: [] });

			const id = crypto.randomUUID().toUpperCase();
			const event = await request.get(new URL(`/api/Events/${id}`, dashboard).href, { headers });
			expect(event.status()).toBe(404);
			expect(await event.json()).toEqual({ error: 'Event not found.' });
			const settings = await request.head(new URL(`/api/events/${id}/settings`, dashboard).href, {
				headers,
			});
			expect(settings.status()).toBe(405);
			expect(settings.headers()['allow']).toBe('PATCH');

			const unmatched = await request.get(new URL('/api/events/invalid-id', dashboard).href, {
				headers,
			});
			expect(unmatched.status()).toBe(404);
			expect(await unmatched.text()).toBe('Not found');
			expect(unmatched.headers()['cache-control']).toBe('private, no-store');
		},
		testInfo,
		{
			vars: {
				DASHBOARD_HOST: 'localhost',
				DASHBOARD_ACCESS_TEAM_DOMAIN: team,
				DASHBOARD_ACCESS_AUD: audience,
			},
			handlers: [
				http.get(`${issuer}/cdn-cgi/access/certs`, () => HttpResponse.json({ keys: [key] })),
				http.get(`${issuer}/cdn-cgi/access/get-identity`, ({ request }) => {
					profileRequests++;
					hasExpectedCookie = request.headers.get('cookie') === `CF_Authorization=${valid}`;
					return identity();
				}),
			],
		},
	);
});
