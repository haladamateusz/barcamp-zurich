import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { demoVenues } from '../scripts/helpers/demo-venues.mjs';
import { openLocalStorage } from '../scripts/helpers/local-poll.mjs';

test(
	'local seed repairs QR codes and recreates demo venues after purge',
	{ timeout: 60_000 },
	async (t) => {
		const directory = await mkdtemp(join(tmpdir(), 'barcamp-local-data-'));
		const previousPath = process.env.BARCAMP_LOCAL_PERSIST_PATH;
		process.env.BARCAMP_LOCAL_PERSIST_PATH = directory;
		t.after(async () => {
			if (previousPath === undefined) delete process.env.BARCAMP_LOCAL_PERSIST_PATH;
			else process.env.BARCAMP_LOCAL_PERSIST_PATH = previousPath;
			await rm(directory, { recursive: true, force: true });
		});

		// Exercise the scripts with deterministic local images and no Pravatar dependency.
		const fetch = globalThis.fetch;
		t.mock.method(globalThis, 'fetch', (input, init) => {
			const url = new URL(input instanceof Request ? input.url : input);
			if (url.hostname !== 'i.pravatar.cc') return fetch(input, init);
			return Promise.resolve(
				new Response('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>', {
					headers: { 'Content-Type': 'image/svg+xml' },
				}),
			);
		});

		await import('../scripts/seed-demo-data.mjs?initial');
		let versions;
		let repairedKey;
		{
			const { env, dispose } = await openLocalStorage();
			try {
				const { results: polls } = await env.DB.prepare('SELECT id FROM polls').all();
				assert.ok(polls.length > 0);
				const { objects } = await env.QR_CODES.list();
				assert.equal(objects.length, polls.length * 2);
				versions = new Map(objects.map(({ key, version }) => [key, version]));
				for (const { id } of polls) {
					for (const kind of ['vote', 'submit-talk']) {
						const object = await env.QR_CODES.get(`polls/${id}/${kind}.svg`);
						assert.equal(object.customMetadata.target, `http://localhost:4321/${kind}/${id}`);
						assert.equal(object.httpMetadata.contentType, 'image/svg+xml; charset=utf-8');
						assert.match(await object.text(), /<svg/);
					}
				}
				assert.ok((await env.SPEAKER_PHOTOS.list()).objects.length > 0);
				repairedKey = objects[0].key;
				await env.QR_CODES.delete(repairedKey);
			} finally {
				await dispose();
			}
		}

		await import('../scripts/seed-demo-data.mjs?repeat');
		{
			const { env, dispose } = await openLocalStorage();
			try {
				const { objects } = await env.QR_CODES.list();
				assert.equal(objects.length, versions.size);
				for (const { key, version } of objects) {
					if (key === repairedKey) assert.notEqual(version, versions.get(key));
					else assert.equal(version, versions.get(key));
				}
				// Purge also removes files whose poll no longer exists.
				await env.QR_CODES.put('orphan.svg', '<svg/>');
			} finally {
				await dispose();
			}
		}

		await import('../scripts/purge-demo-data.mjs');
		const { env, dispose } = await openLocalStorage();
		try {
			for (const table of ['events', 'polls', 'talks', 'votes', 'speakers', 'venues']) {
				assert.equal(
					await env.DB.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first('count'),
					0,
				);
			}
			assert.equal((await env.QR_CODES.list()).objects.length, 0);
			assert.equal((await env.SPEAKER_PHOTOS.list()).objects.length, 0);
		} finally {
			await dispose();
		}

		await import('../scripts/seed-demo-data.mjs?after-purge');
		const storage = await openLocalStorage();
		try {
			const { results: venues } = await storage.env.DB.prepare(
				'SELECT title FROM venues ORDER BY title',
			).all();
			assert.deepEqual(
				venues.map(({ title }) => title),
				demoVenues.map(({ title }) => title).sort(),
			);
			const { results: events } = await storage.env.DB.prepare(
				'SELECT events.id, venues.id AS venue_id FROM events LEFT JOIN venues ON events.venue_id = venues.id',
			).all();
			assert.ok(events.length > 0);
			assert.ok(events.every(({ venue_id }) => venue_id));
		} finally {
			await storage.dispose();
		}
	},
);
