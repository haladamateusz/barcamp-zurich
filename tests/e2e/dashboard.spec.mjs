import { expect, test } from '@playwright/test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { createTestHarness } from 'wrangler';

test('the built dashboard requires a signed assertion for its Access application', async () => {
	const teamDomain = 'dashboard-test.cloudflareaccess.com';
	const issuer = `https://${teamDomain}`;
	const audience = 'dashboard-test-audience';
	const email = 'maintainer@example.test';
	const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true });
	const testKey = { ...(await exportJWK(publicKey)), kid: 'dashboard-test-key' };

	const network = setupServer(
		http.get(`${issuer}/cdn-cgi/access/certs`, () => HttpResponse.json({ keys: [testKey] })),
	);
	const worker = createTestHarness({
		workers: [
			{
				configPath: './dist/server/wrangler.json',
				prebuiltWorkerDir: './dist/server',
				vars: {
					DASHBOARD_ACCESS_TEAM_DOMAIN: teamDomain,
					DASHBOARD_ACCESS_AUD: audience,
					DASHBOARD_LOCAL_AUTH: 'true',
				},
			},
		],
	});

	network.listen();
	try {
		const { url } = await worker.listen();
		const signedToken = (aud, expires) =>
			new SignJWT({ email })
				.setProtectedHeader({ alg: 'RS256', kid: testKey.kid })
				.setIssuer(issuer)
				.setSubject('test-maintainer-id')
				.setAudience(aud)
				.setExpirationTime(expires)
				.sign(privateKey);
		const requestDashboard = (token) =>
			fetch(new URL('/dashboard', url), {
				headers: { 'Cf-Access-Jwt-Assertion': token },
			});

		for (const path of ['/dashboard', '/dashboard/', '/dashboard/api/future-endpoint']) {
			const response = await fetch(new URL(path, url));
			expect(response.status).toBe(403);
			expect(response.headers.get('cache-control')).toBe('private, no-store');
		}

		const [valid, wrongAudience, expired] = await Promise.all([
			signedToken(audience, '5m'),
			signedToken('staging-audience', '5m'),
			signedToken(audience, Math.floor(Date.now() / 1000) - 60),
		]);
		const [claimHeader, claimBody, signature] = valid.split('.');
		const modifiedSignature = (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1);
		const invalidSignature = [claimHeader, claimBody, modifiedSignature].join('.');

		for (const token of ['invalid', wrongAudience, expired, invalidSignature]) {
			expect((await requestDashboard(token)).status).toBe(403);
		}

		const response = await requestDashboard(valid);
		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toBe('private, no-store');
		expect(await response.text()).toContain(email);
	} finally {
		network.close();
		await worker.close();
	}
});
