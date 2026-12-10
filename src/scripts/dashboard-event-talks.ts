import type { EventTalk } from '../lib/event-talks';
import { speakerPhotoAction, speakerPhotoHref, speakerPhotoSources } from '../lib/speaker-photos';
import type { mountTalkList } from './talk-list';

const fallbackInterval = 5000;
const reconcileInterval = 30_000;

export function refreshEventTalks(
	section: HTMLElement,
	list: ReturnType<typeof mountTalkList>,
	endpoint: string,
) {
	const template = section.querySelector<HTMLTemplateElement>('[data-talk-card]')!;
	const results = section.querySelector<HTMLElement>('[data-talk-results]')!;
	const empty = section.querySelector<HTMLElement>('[data-talk-empty]')!;
	const error = section.querySelector<HTMLElement>('[data-talk-error]')!;
	const votingResults = section.querySelector<HTMLAnchorElement>('[data-voting-results]');
	const expiresAt = Number(section.dataset.liveUntil);
	const eventId = section.dataset.eventId!;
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

	function render(talks: EventTalk[]) {
		error.hidden = true;
		empty.hidden = talks.length > 0;
		results.hidden = talks.length === 0;
		if (votingResults) votingResults.hidden = results.hidden;

		list.setRows((current) => {
			const byId = new Map(current.map((row) => [row.slot.dataset.talkId, row]));
			return talks.map((talk) => {
				const existing = byId.get(talk.id);
				const slot =
					existing?.slot ?? (template.content.firstElementChild!.cloneNode(true) as HTMLLIElement);
				const card = existing?.card ?? (slot.firstElementChild as HTMLElement);
				slot.dataset.talkId = talk.id;
				slot.id = `talk-${talk.id}`;
				const title = card.querySelector('h3')!;
				title.id = `talk-title-${talk.id}`;
				title.textContent = talk.title;
				card.querySelector<HTMLInputElement>('[name="talk_id"]')!.value = talk.id;
				const presented = card.querySelector<HTMLButtonElement>('[name="presented"]')!;
				presented.value = talk.presented === 1 ? '0' : '1';
				presented.setAttribute('aria-checked', String(talk.presented === 1));
				presented.setAttribute('aria-describedby', title.id);
				card.querySelector('[data-speaker-name]')!.textContent = talk.speaker_name;
				card.querySelector<HTMLElement>('[data-talk-publication-denied]')!.hidden =
					talk.allow_talk_publication !== 0;
				card.querySelector<HTMLElement>('[data-photo-publication-denied]')!.hidden =
					talk.allow_photo_publication !== 0;
				const image = card.querySelector('img')!;
				const { src, srcset } = speakerPhotoSources(talk.speaker_photo_url);
				if (srcset) image.srcset = srcset;
				else image.removeAttribute('srcset');
				if (image.getAttribute('src') !== src) image.src = src;
				const talkPath = `${endpoint}/${encodeURIComponent(talk.id)}`;
				const upload = card.querySelector<HTMLAnchorElement>('[data-upload-photo]')!;
				const disabledUpload = card.querySelector<HTMLButtonElement>(
					'[data-upload-photo-disabled]',
				)!;
				const photoAction = speakerPhotoAction(talk);
				upload.href = speakerPhotoHref(talk.speaker_id, { eventId, talkId: talk.id });
				upload.title = photoAction.label;
				upload.setAttribute('aria-label', photoAction.label);
				upload.hidden = photoAction.disabled;
				disabledUpload.hidden = !photoAction.disabled;
				card.querySelector<HTMLAnchorElement>('[data-remove-talk]')!.href = `${talkPath}/remove`;
				return { slot, card };
			});
		});
	}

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
	window.addEventListener('pageshow', (event) => {
		if (event.persisted) sync();
	});
}
