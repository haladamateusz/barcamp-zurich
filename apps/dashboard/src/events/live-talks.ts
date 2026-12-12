import type { EventTalk } from '../../../../shared/dashboard-contracts';

const fallbackInterval = 5000;
const reconcileInterval = 30_000;

export function watchEventTalks(
	endpoint: string,
	expiresAt: number,
	render: (talks: EventTalk[]) => void,
) {
	const socketUrl = new URL(endpoint, window.location.href);
	socketUrl.protocol = socketUrl.protocol === 'https:' ? 'wss:' : 'ws:';
	let socket: WebSocket | undefined;
	let fallback: number | undefined;
	let reconnect: number | undefined;
	let delay = 1000;
	let refreshing = false;
	let refreshAgain = false;
	let stopped = false;
	let previous = '';
	let lastRefresh = 0;

	function active() {
		return !document.hidden && !stopped && Date.now() < expiresAt;
	}

	async function refresh() {
		if (!active()) return;
		if (refreshing) {
			refreshAgain = true;
			return;
		}

		refreshing = true;
		try {
			const response = await fetch(endpoint, {
				redirect: 'manual',
				signal: AbortSignal.timeout(10_000),
			});
			if (response.type === 'opaqueredirect' || [204, 401, 403, 404].includes(response.status)) {
				stopped = true;
				disconnect();
				return;
			}
			if (!response.ok) return;

			const snapshot = await response.text();
			if (!active()) return;
			if (snapshot !== previous) {
				render(JSON.parse(snapshot) as EventTalk[]);
				previous = snapshot;
			}
			lastRefresh = Date.now();
		} catch {
			// Keep the last list visible and retry on the next refresh.
		} finally {
			refreshing = false;
			if (refreshAgain) {
				refreshAgain = false;
				void refresh();
			}
		}
	}

	function connect() {
		if (!active()) return;
		const connection = new WebSocket(socketUrl);
		socket = connection;
		connection.addEventListener('message', ({ data }) => {
			if (socket !== connection || data !== 'refresh') return;
			delay = 1000;
			void refresh();
		});
		connection.addEventListener('close', () => {
			if (socket !== connection || !active()) return;
			socket = undefined;
			void refresh();
			reconnect = window.setTimeout(connect, delay);
			delay = Math.min(delay * 2, 30_000);
		});
	}

	function disconnect() {
		window.clearInterval(fallback);
		window.clearTimeout(reconnect);
		const connection = socket;
		socket = undefined;
		connection?.close();
	}

	function sync() {
		disconnect();
		if (!active()) return;
		connect();
		fallback = window.setInterval(() => {
			if (!active()) disconnect();
			else if (
				socket?.readyState !== WebSocket.OPEN ||
				Date.now() - lastRefresh >= reconcileInterval
			)
				void refresh();
		}, fallbackInterval);
	}

	sync();
	document.addEventListener('visibilitychange', sync);
	window.addEventListener('pagehide', disconnect);
	function resume(event: PageTransitionEvent) {
		if (event.persisted) sync();
	}
	window.addEventListener('pageshow', resume);

	return () => {
		stopped = true;
		disconnect();
		document.removeEventListener('visibilitychange', sync);
		window.removeEventListener('pagehide', disconnect);
		window.removeEventListener('pageshow', resume);
	};
}
