import { d1Local, openLocalStorage } from './helpers/local-poll.mjs';
import { purgeDemoData } from './helpers/purge-demo-data.mjs';

d1Local(['migrations', 'apply', 'DB']);

const { env, dispose } = await openLocalStorage();
try {
	await purgeDemoData(env);
} finally {
	await dispose();
}
