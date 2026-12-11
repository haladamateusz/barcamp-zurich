import { createSignal, Show } from 'solid-js';
import type { EventTalk } from '../../../src/dashboard/contracts';
import { eventIconPaths } from '../../../src/lib/event-icons';
import {
	speakerPhotoAction,
	speakerPhotoHref,
	speakerPhotoSources,
} from '../../../src/lib/speaker-photos';
import { errorMessage, request } from './api';
import '../../../src/dashboard/switch-track.css';
import '../../../src/dashboard/talk-card.css';

export function EventIcon(props: { name: keyof typeof eventIconPaths }) {
	return (
		<svg
			class="event-icon"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="1.6"
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"
		>
			<path d={eventIconPaths[props.name]} />
			{props.name === 'pin' && <circle cx="12" cy="10" r="2.5" />}
			{props.name === 'eye' && <circle cx="12" cy="12" r="2.5" />}
		</svg>
	);
}

export function TalkCard(props: {
	talk: EventTalk;
	eventId: string;
	websiteOrigin: string;
	onPresented: (presented: 0 | 1) => void;
	onRemove: () => void;
}) {
	const [busy, setBusy] = createSignal(false);
	const [error, setError] = createSignal('');
	let confirmation!: HTMLDialogElement;
	const endpoint = () => `/api/events/${props.eventId}/talks/${props.talk.id}`;
	const titleId = () => `talk-title-${props.talk.id}`;
	const sources = () => speakerPhotoSources(props.talk.speaker_photo_url);
	const photoAction = () => speakerPhotoAction(props.talk);
	const uploadLink = () =>
		new URL(
			speakerPhotoHref(props.talk.speaker_id, { eventId: props.eventId, talkId: props.talk.id }),
			props.websiteOrigin,
		).href;

	async function save(method: 'PATCH' | 'DELETE') {
		if (busy()) return;
		setBusy(true);
		setError('');
		const presented = props.talk.presented ? 0 : 1;
		try {
			const fields = new URLSearchParams([
				method === 'PATCH' ? ['presented', String(presented)] : ['confirm', props.talk.id],
			]);
			await request<void>(endpoint(), method, fields);
			if (method === 'PATCH') props.onPresented(presented);
			else {
				confirmation.close();
				props.onRemove();
			}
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
					<div class="talk-presented">
						<button
							type="button"
							role="switch"
							aria-checked={props.talk.presented === 1}
							aria-describedby={titleId()}
							disabled={busy()}
							onClick={() => save('PATCH')}
						>
							Presented <span class="switch-track" aria-hidden="true"></span>
						</button>
					</div>
					<div class="talk-actions">
						<Show
							when={!photoAction().disabled}
							fallback={
								<button
									class="talk-icon-button"
									type="button"
									disabled
									aria-label={photoAction().label}
									title={photoAction().label}
								>
									<EventIcon name="photo" />
								</button>
							}
						>
							<a
								class="talk-icon-button"
								href={uploadLink()}
								aria-label={photoAction().label}
								title={photoAction().label}
							>
								<EventIcon name="photo" />
							</a>
						</Show>
						<button
							class="talk-icon-button talk-icon-button--danger"
							type="button"
							aria-label="Remove talk"
							title="Remove talk"
							disabled={busy()}
							onClick={() => {
								setError('');
								confirmation.showModal();
							}}
						>
							<EventIcon name="trash" />
						</button>
					</div>
				</div>
			</article>
			<Show when={error()}>
				<p role="alert">{error()}</p>
			</Show>
			<dialog
				ref={(element) => {
					confirmation = element;
				}}
				class="talk-confirmation"
				aria-labelledby={`remove-${props.talk.id}`}
			>
				<h2 id={`remove-${props.talk.id}`}>Remove talk</h2>
				<p>
					Permanently remove <strong>{props.talk.title}</strong>? This also deletes any votes for
					this talk.
				</p>
				<Show when={error()}>
					<p role="alert">{error()}</p>
				</Show>
				<div class="form-actions">
					<button
						class="dashboard-action dashboard-action--secondary"
						type="button"
						autofocus
						onClick={() => confirmation.close()}
					>
						Cancel
					</button>
					<button
						class="dashboard-action dashboard-action--danger"
						type="button"
						disabled={busy()}
						onClick={() => save('DELETE')}
					>
						Remove talk
					</button>
				</div>
			</dialog>
		</li>
	);
}
