import { defineConfig } from 'vite';
import solid from 'vite-plugin-solid';

export default defineConfig(({ command }) => ({
	base: command === 'build' ? '/__dash/' : '/',
	plugins: [solid()],
	build: {
		// Astro creates this asset tree before the workspace build runs.
		outDir: '../../dist/client/__dash',
		emptyOutDir: true,
	},
	server: {
		port: 5173,
		strictPort: true,
		proxy: {
			'/api': {
				target: 'http://localhost:4321',
				ws: true,
				configure(proxy) {
					proxy.on('proxyReqWs', (outgoing, incoming) => {
						if (incoming.headers.origin === `http://${incoming.headers.host}`) {
							outgoing.setHeader('Origin', 'http://dash.localhost:4321');
						}
					});
				},
				headers: { Host: 'dash.localhost:4321' },
			},
		},
	},
}));
