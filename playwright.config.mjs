import { defineConfig } from '@playwright/test';

export default defineConfig({
	testDir: './tests/e2e',
	timeout: 60_000,
	use: { reducedMotion: 'no-preference', trace: 'retain-on-failure' },
});
