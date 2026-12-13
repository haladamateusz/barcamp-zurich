import type { ClientRequest, IncomingMessage } from 'node:http';
import { defineConfig } from 'vite';
import solid from '@solidjs/vite-plugin';

export default defineConfig(({ command }) => ({
	base: command === 'build' ? '/__dash/' : '/',
	plugins: [solid()],
	publicDir: '../../public',
	// Keep public logo URLs at the site root so Cloudflare serves dist/client copies.
	experimental: {
		renderBuiltUrl(filename, { type }) {
			if (type === 'public') return `/${filename}`;
		},
	},
	build: {
		// Astro creates this asset tree before the workspace build runs.
		outDir: '../../dist/client/__dash',
		emptyOutDir: true,
		copyPublicDir: false,
	},
	server: {
		port: 5173,
		strictPort: true,
		proxy: {
			'/venue-logos/': {
				target: 'http://localhost:4321',
			},
			'/dashboard/speaker-photos/': {
				target: 'http://localhost:4321',
				headers: { Host: 'dash.localhost:4321' },
			},
			'/api': {
				target: 'http://localhost:4321',
				ws: true,
				configure(proxy) {
					const forwardLocalOrigin = (outgoing: ClientRequest, incoming: IncomingMessage) => {
						const { host, origin } = incoming.headers;
						if (
							origin === `http://${host}` &&
							['localhost:5173', '127.0.0.1:5173', '[::1]:5173'].includes(host ?? '')
						) {
							outgoing.setHeader('Origin', 'http://dash.localhost:4321');
						}
					};
					proxy.on('proxyReq', forwardLocalOrigin);
					proxy.on('proxyReqWs', forwardLocalOrigin);
				},
				headers: { Host: 'dash.localhost:4321' },
			},
		},
	},
}));
