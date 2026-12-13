// @ts-check
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import solid from '@astrojs/solid-js';

export default defineConfig({
	integrations: [solid()],
	vite: {
		environments: {
			ssr: {
				// Prebundle Solid before the first request so workerd doesn't reload mid-render.
				optimizeDeps: { include: ['solid-js', '@solidjs/web'] },
			},
		},
	},
	adapter: cloudflare({
		configPath: process.env.CLOUDFLARE_VITE_WRANGLER_CONFIG_PATH ?? '../../wrangler.jsonc',
		persistState: { path: fileURLToPath(new URL('../../.wrangler/state', import.meta.url)) },
	}),
	output: 'server',
	outDir: '../../dist',
	publicDir: '../../public',
	session: false,
});
