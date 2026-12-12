import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPlatformProxy, unstable_readConfig } from 'wrangler';

const configPath = fileURLToPath(new URL('../../wrangler.jsonc', import.meta.url));

export async function openDevelopmentStorage() {
	const config = unstable_readConfig({ config: configPath, env: 'dev' });
	const database = config.d1_databases.find(({ binding }) => binding === 'DB');
	const photos = config.r2_buckets.find(({ binding }) => binding === 'SPEAKER_PHOTOS');
	const qrCodes = config.r2_buckets.find(({ binding }) => binding === 'QR_CODES');
	const origin = config.vars.DASHBOARD_WEBSITE_ORIGIN;
	if (
		config.name !== 'barcamp-zurich-dev' ||
		database?.database_id !== '22142886-a182-4e79-b05c-b62b752dcdc3' ||
		photos?.bucket_name !== 'barcamp-zurich-dev-speaker-photos' ||
		qrCodes?.bucket_name !== 'barcamp-zurich-dev-qr-codes' ||
		photos.jurisdiction !== 'eu' ||
		qrCodes.jurisdiction !== 'eu' ||
		origin !== 'https://dev.barcamp.zuerich'
	) {
		throw new Error('Refusing to reset storage: the bindings do not match the dev resources.');
	}

	const directory = await mkdtemp(join(tmpdir(), 'barcamp-dev-storage-'));
	try {
		const proxyPath = join(directory, 'wrangler.json');
		await writeFile(
			proxyPath,
			JSON.stringify({
				name: config.name,
				account_id: config.account_id,
				compatibility_date: config.compatibility_date,
				d1_databases: [{ binding: 'DB', database_id: database.database_id, remote: true }],
				r2_buckets: [photos, qrCodes].map(({ binding, bucket_name, jurisdiction }) => ({
					binding,
					bucket_name,
					jurisdiction,
					remote: true,
				})),
				vars: { DASHBOARD_WEBSITE_ORIGIN: origin },
			}),
		);
		return await getPlatformProxy({ configPath: proxyPath, persist: false, envFiles: [] });
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
}
