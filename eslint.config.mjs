import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import astro from 'eslint-plugin-astro';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
	globalIgnores([
		'**/.astro/',
		'**/.wrangler/',
		'dist/',
		'playwright-report/',
		'test-results/',
		'worker-configuration.d.ts',
	]),
	js.configs.recommended,
	{
		files: ['**/*.ts', '**/*.tsx'],
		extends: [tseslint.configs.recommended],
	},
	{
		files: ['*.mjs', 'apps/site/*.mjs', 'scripts/**/*.mjs', 'tests/**/*.mjs'],
		languageOptions: { globals: globals.node },
	},
	{
		files: ['tests/e2e/**/*.spec.mjs', 'tests/e2e/fixtures/helpers.mjs'],
		languageOptions: { globals: globals.browser },
	},
	astro.configs.recommended,
	astro.configs['jsx-a11y-recommended'],
	{
		files: ['**/*.astro'],
		rules: { 'astro/jsx-a11y/label-has-associated-control': ['error', { depth: 3 }] },
	},
);
