// @ts-check
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';

export default defineConfig({
	adapter: cloudflare({
		configPath: process.env.CLOUDFLARE_VITE_WRANGLER_CONFIG_PATH ?? '../../wrangler.jsonc',
		persistState: { path: fileURLToPath(new URL('../../.wrangler/state', import.meta.url)) },
	}),
	output: 'server',
	outDir: '../../dist',
	publicDir: '../../public',
	session: false,
});
