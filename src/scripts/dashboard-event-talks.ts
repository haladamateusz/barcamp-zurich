import type { EventTalk } from '../dashboard/contracts';
import { watchEventTalks } from '../dashboard/live-talks';
import { speakerPhotoAction, speakerPhotoHref, speakerPhotoSources } from '../lib/speaker-photos';
import type { mountTalkList } from './talk-list';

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
	const eventId = section.dataset.eventId!;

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

	watchEventTalks(endpoint, Number(section.dataset.liveUntil), render);
}
