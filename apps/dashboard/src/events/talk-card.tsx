import { Notice } from '@barcamp-zurich/ui/notice';
import { ActionButton } from '@barcamp-zurich/ui/action-button';
import { ToggleSwitch } from '@barcamp-zurich/ui/toggle-switch';
import { createSignal, Show } from 'solid-js';
import type { EventTalk } from '../../../../shared/dashboard-contracts';
import { speakerPhotoAction, speakerPhotoSources } from '../../../../shared/speaker-photos';
import { errorMessage, request } from '../api';
import { EventIcon } from '@barcamp-zurich/ui/event-icon';
import { photoEditorHref } from '../speakers/photo-routes';

export function TalkCard(props: {
	talk: EventTalk;
	eventId: string;
	onPresented: (presented: 0 | 1) => void;
}) {
	const [busy, setBusy] = createSignal(false);
	const [error, setError] = createSignal('');
	const talkPath = () => `/events/${props.eventId}/talks/${props.talk.id}`;
	const titleId = () => `talk-title-${props.talk.id}`;
	const sources = () => speakerPhotoSources(props.talk.speaker_photo_url);
	const photoAction = () => speakerPhotoAction(props.talk);
	const uploadLink = () =>
		photoEditorHref(props.talk.speaker_id, { eventId: props.eventId, talkId: props.talk.id });

	async function togglePresented() {
		if (busy()) return;
		setBusy(true);
		setError('');
		const presented = props.talk.presented ? 0 : 1;
		try {
			const fields = new URLSearchParams({ presented: String(presented) });
			await request<void>(`/api${talkPath()}`, 'PATCH', fields);
			props.onPresented(presented);
		} catch (cause) {
			setError(errorMessage(cause, 'The talk could not be updated. Try again.'));
		} finally {
			setBusy(false);
		}
	}

	return (
		<li id={`talk-${props.talk.id}`}>
			<article class="talk-card">
				<div class="talk-avatar">
					<img
						src={sources().src}
						srcset={sources().srcset || undefined}
						width="64"
						height="64"
						alt=""
						loading="lazy"
					/>
				</div>
				<div class="talk-copy">
					<h3 id={titleId()}>{props.talk.title}</h3>
					<p>
						{props.talk.speaker_name}
						<Show when={props.talk.allow_talk_publication === 0}>
							<span
								class="talk-consent"
								role="img"
								aria-label="Do not publish the talk title or speaker name"
								title="Do not publish the talk title or speaker name"
							>
								<EventIcon name="eye-off" />
							</span>
						</Show>
						<Show when={props.talk.allow_photo_publication === 0}>
							<span
								class="talk-consent"
								role="img"
								aria-label="Do not publish the speaker’s photo"
								title="Do not publish the speaker’s photo"
							>
								<EventIcon name="camera-off" />
							</span>
						</Show>
					</p>
				</div>
				<div class="talk-controls">
					<div class="talk-actions">
						<Show when={!photoAction().disabled}>
							<ActionButton
								variant="secondary"
								iconOnly
								href={uploadLink()}
								aria-label={photoAction().label}
								title={photoAction().label}
							>
								<EventIcon name="photo" />
							</ActionButton>
						</Show>
						<ActionButton
							variant="delete"
							iconOnly
							class="talk-icon-button--danger"
							href={`${talkPath()}/remove`}
							aria-label="Remove talk"
							title="Remove talk"
						>
							<EventIcon name="trash" />
						</ActionButton>
					</div>
					<div class="talk-presented">
						<ToggleSwitch
							label="Presented"
							showLabel
							checked={props.talk.presented === 1}
							descriptionId={titleId()}
							busy={busy()}
							onChange={togglePresented}
						/>
					</div>
				</div>
			</article>
			<Show when={error()}>
				<Notice role="alert" tone="error" variant="inline">
					{error()}
				</Notice>
			</Show>
		</li>
	);
}
