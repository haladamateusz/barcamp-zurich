import { env } from 'cloudflare:workers';
import { createRemoteJWKSet, jwtVerify } from 'jose';

let cachedKeys: { issuer: string; resolve: ReturnType<typeof createRemoteJWKSet> } | undefined;

export interface DashboardIdentity {
	email: string;
	displayName?: string;
}

async function getDisplayName(issuer: string, token: string, email: string) {
	try {
		const response = await fetch(new URL('/cdn-cgi/access/get-identity', issuer), {
			headers: { Cookie: `CF_Authorization=${token}` },
			redirect: 'manual',
			cache: 'no-store',
			signal: AbortSignal.timeout(1500),
		});
		if (!response.ok) return;

		const profile = await response.json<{ email?: unknown; name?: unknown } | null>();
		if (profile?.email === email && typeof profile.name === 'string') {
			return profile.name.trim() || undefined;
		}
	} catch {
		// Profile data is optional. The verified assertion still provides the email.
	}
}

export async function authenticateDashboard(
	request: Request,
	hostname: string,
	{ includeProfile }: { includeProfile: boolean },
): Promise<DashboardIdentity | null> {
	const { DASHBOARD_LOCAL_AUTH, DASHBOARD_ACCESS_TEAM_DOMAIN, DASHBOARD_ACCESS_AUD } =
		env as typeof env & {
			DASHBOARD_LOCAL_AUTH?: string;
			DASHBOARD_ACCESS_TEAM_DOMAIN?: string;
			DASHBOARD_ACCESS_AUD?: string;
		};

	if (
		import.meta.env.DEV &&
		DASHBOARD_LOCAL_AUTH === 'true' &&
		['localhost', '127.0.0.1', '[::1]'].includes(hostname)
	) {
		return { email: 'maintainer@example.test', displayName: 'Local maintainer' };
	}

	const token = request.headers.get('Cf-Access-Jwt-Assertion');
	const teamDomain = DASHBOARD_ACCESS_TEAM_DOMAIN?.trim();
	const audience = DASHBOARD_ACCESS_AUD?.trim();
	if (
		!token ||
		!audience ||
		!teamDomain ||
		!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(teamDomain)
	) {
		return null;
	}

	const issuer = `https://${teamDomain}`;
	if (cachedKeys?.issuer !== issuer) {
		cachedKeys = { issuer, resolve: createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer)) };
	}

	try {
		const { payload } = await jwtVerify(token, cachedKeys.resolve, {
			algorithms: ['RS256'],
			issuer,
			audience,
			requiredClaims: ['exp', 'sub'],
		});

		if (!payload.sub || typeof payload.email !== 'string' || !payload.email.trim()) return null;
		const email = payload.email;
		const displayName = includeProfile ? await getDisplayName(issuer, token, email) : undefined;
		return { email, displayName };
	} catch {
		return null;
	}
}
