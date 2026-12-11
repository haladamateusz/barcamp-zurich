import { A, useLocation, useNavigate, useParams } from '@solidjs/router';
import {
	createResource,
	createSignal,
	Match,
	onCleanup,
	onMount,
	Show,
	Switch,
	type ParentProps,
} from 'solid-js';
import type { SpeakerForPhoto } from '../../../src/dashboard/contracts';
import { eventIconPaths } from '../../../src/lib/event-icons';
import {
	readSpeakerPhotoOrigin,
	speakerPhotoAccept,
	speakerPhotoUrl,
	speakerPhotoWidthUrl,
} from '../../../src/lib/speaker-photos';
import { attachPhotoInput } from '../../../src/scripts/photo-input';
import { errorMessage, request } from './api';
import { Breadcrumbs } from './layout';
import { photoEditorHref, photoReturnHref } from './photo-routes';
import { EventIcon } from './talk-card';
import '../../../src/dashboard/speaker-photo-form.css';
import '../../../src/styles/confirmation.css';

type PhotoOrigin = ReturnType<typeof readSpeakerPhotoOrigin>;

interface PhotoProps {
	speaker: SpeakerForPhoto;
	origin: PhotoOrigin;
	endpoint: string;
}

export function PhotoResult() {
	const location = useLocation();
	const result = () => new URLSearchParams(location.search).get('photo');
	onMount(() => {
		if (result() && location.hash === '#talks-heading') {
			document.getElementById('talks-heading')?.scrollIntoView();
		}
	});
	return (
		<Show when={result() === 'saved' || result() === 'removed'}>
			<p role="status">Speaker photo {result() === 'saved' ? 'saved' : 'removed'}.</p>
		</Show>
	);
}

function BackLinkText(origin: PhotoOrigin) {
	return origin && 'eventId' in origin
		? 'Back to event'
		: origin
			? 'Back to speaker'
			: 'Back to speakers';
}

function PhotoOutcome(props: ParentProps<{ title: string; destructive?: boolean }>) {
	return (
		<section class="confirmation photo-outcome" aria-labelledby="photo-outcome-heading">
			<svg
				classList={{ 'destructive-icon': props.destructive }}
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="1.4"
				aria-hidden="true"
			>
				<circle cx="12" cy="12" r="10" />
				<path
					d={props.destructive ? eventIconPaths.trash : 'm8 8 8 8m0-8-8 8'}
					transform={props.destructive ? 'translate(6 6) scale(.5)' : undefined}
					stroke-width={props.destructive ? '2.4' : undefined}
					stroke-linecap="round"
					stroke-linejoin="round"
				/>
			</svg>
			<h1 class="page-heading" id="photo-outcome-heading">
				{props.title}
			</h1>
			{props.children}
		</section>
	);
}

function PhotoUpload(props: PhotoProps) {
	const navigate = useNavigate();
	const [error, setError] = createSignal('');
	const [pending, setPending] = createSignal(false);
	const photo = () => {
		const { photo_url, photo_version } = props.speaker;
		return photo_url && speakerPhotoWidthUrl(speakerPhotoUrl(photo_url, photo_version), 192);
	};
	let field!: HTMLDivElement;
	onMount(() => onCleanup(attachPhotoInput(field)));

	async function upload(event: SubmitEvent & { currentTarget: HTMLFormElement }) {
		event.preventDefault();
		if (pending()) return;
		const body = new FormData(event.currentTarget);
		setPending(true);
		setError('');
		try {
			await request<void>(props.endpoint, 'PUT', body);
			navigate(photoReturnHref(props.origin, 'saved'), { replace: true });
		} catch (cause) {
			setError(errorMessage(cause, 'The photo could not be saved. Try again.'));
		} finally {
			setPending(false);
		}
	}

	return (
		<form
			class="photo-form"
			enctype="multipart/form-data"
			onSubmit={upload}
			aria-label="Upload photo"
		>
			<p class="speaker-name">{props.speaker.name}</p>
			<div
				class="photo-field"
				data-photo-field
				ref={(element) => {
					field = element;
				}}
			>
				<div class="photo-drop-zone" data-photo-drop-zone data-has-photo={photo() ? '' : undefined}>
					<div class="photo-placeholder" data-photo-placeholder hidden={Boolean(photo())}>
						<span class="photo-icon">
							<EventIcon name="photo" />
						</span>
						<strong class="photo-choose">Choose photo</strong>
						<p>or drag it here</p>
						<p class="photo-hint">JPEG, PNG or WebP up to 5 MB.</p>
					</div>
					<Show when={photo()}>
						{(src) => <img class="photo-preview" data-current-photo src={src()} alt="" />}
					</Show>
					<img class="photo-preview" data-selected-photo alt="" hidden />
					<input
						type="file"
						name="photo"
						accept={speakerPhotoAccept}
						aria-label="Choose photo"
						aria-describedby={
							error() ? 'photo-hint photo-drop-error photo-error' : 'photo-hint photo-drop-error'
						}
						required
					/>
					<p class="photo-upload-hint" aria-hidden="true">
						<EventIcon name="upload" />
						<span>Click on the image to upload new</span>
					</p>
				</div>
				<p class="photo-filename" data-photo-name role="status" hidden></p>
				<span class="photo-accessible-hint" id="photo-hint">
					JPEG, PNG or WebP up to 5 MB.
				</span>
				<p id="photo-drop-error" class="photo-error" role="alert" hidden></p>
				<Show when={error()}>
					<p class="photo-error" id="photo-error" role="alert">
						{error()}
					</p>
				</Show>
			</div>
			<div class="form-actions">
				<A
					class="dashboard-action dashboard-action--secondary photo-form-action"
					href={photoReturnHref(props.origin)}
				>
					Cancel
				</A>
				<Show when={photo()}>
					<A
						class="dashboard-action dashboard-action--danger-outline photo-form-action"
						href={photoEditorHref(props.speaker.id, props.origin, true)}
					>
						Remove
					</A>
				</Show>
				<button class="dashboard-action photo-form-action" type="submit" disabled={pending()}>
					Save
				</button>
			</div>
		</form>
	);
}

function PhotoRemoval(props: PhotoProps) {
	const navigate = useNavigate();
	const [error, setError] = createSignal('');
	const [pending, setPending] = createSignal(false);

	async function remove(event: SubmitEvent) {
		event.preventDefault();
		if (pending()) return;
		setPending(true);
		setError('');
		try {
			const confirm = props.speaker.photo_version ?? props.speaker.id;
			await request<void>(props.endpoint, 'DELETE', new URLSearchParams({ confirm }));
			navigate(photoReturnHref(props.origin, 'removed'), { replace: true });
		} catch (cause) {
			setError(errorMessage(cause, 'The photo could not be removed. Try again.'));
		} finally {
			setPending(false);
		}
	}

	return (
		<PhotoOutcome title="Remove photo" destructive>
			<p>
				Permanently remove the photo of <strong>{props.speaker.name}</strong>? It will be removed
				from all of this speaker’s talks.
			</p>
			<Show when={error()}>
				<p role="alert">{error()}</p>
			</Show>
			<form class="photo-confirm-actions" onSubmit={remove}>
				<A
					class="dashboard-action dashboard-action--secondary"
					href={photoReturnHref(props.origin)}
				>
					Cancel
				</A>
				<button
					class="dashboard-action dashboard-action--danger"
					type="submit"
					disabled={pending()}
				>
					Remove photo
				</button>
			</form>
		</PhotoOutcome>
	);
}

function PhotoUnavailable(props: PhotoProps) {
	const reason = () =>
		props.speaker.allow_photo_publication
			? 'For today’s event, photos are available for speakers who gave a talk on a previous day.'
			: props.origin && 'eventId' in props.origin
				? 'The speaker did not give photo publication consent for this talk.'
				: 'No talks for this speaker have photo publication consent.';
	return (
		<PhotoOutcome title="Photo unavailable">
			<p>{reason()}</p>
			<Show
				when={props.speaker.photo_url}
				fallback={
					<A class="dashboard-action" href={photoReturnHref(props.origin)}>
						{BackLinkText(props.origin)}
					</A>
				}
			>
				<A
					class="dashboard-action dashboard-action--danger-outline"
					href={photoEditorHref(props.speaker.id, props.origin, true)}
				>
					Remove photo
				</A>
			</Show>
		</PhotoOutcome>
	);
}

export function SpeakerPhoto(props: { remove?: boolean }) {
	const params = useParams();
	const location = useLocation();
	const origin = () =>
		readSpeakerPhotoOrigin(new URLSearchParams(location.search), params.speakerId);
	const endpoint = () =>
		`/api/speakers/${encodeURIComponent(params.speakerId ?? '')}/photo${location.search}`;
	const [data] = createResource(endpoint, (path) => request<SpeakerForPhoto>(path));

	return (
		<Switch>
			<Match when={data.loading}>
				<Breadcrumbs items={[{ label: 'Speakers', href: '/speakers' }, { label: 'Photo' }]} />
				<p role="status">Loading speaker photo…</p>
			</Match>
			<Match when={data.error}>
				<Breadcrumbs items={[{ label: 'Speakers', href: '/speakers' }, { label: 'Photo' }]} />
				<PhotoOutcome title="Photo unavailable">
					<p role="alert">{errorMessage(data.error, 'The speaker photo could not be loaded.')}</p>
					<A class="dashboard-action" href={photoReturnHref(origin())}>
						{BackLinkText(origin())}
					</A>
				</PhotoOutcome>
			</Match>
			<Match when={data()} keyed>
				{(speaker) => (
					<>
						<Breadcrumbs
							items={[
								{ label: 'Speakers', href: '/speakers' },
								{ label: speaker.name, href: `/speakers/${speaker.id}` },
								{ label: 'Photo', href: photoEditorHref(speaker.id, origin()) },
								...(props.remove ? [{ label: 'Remove' }] : []),
							]}
						/>
						{props.remove ? (
							<Show
								when={speaker.photo_url}
								fallback={
									<PhotoOutcome title="No photo to remove">
										<A class="dashboard-action" href={photoReturnHref(origin())}>
											{BackLinkText(origin())}
										</A>
									</PhotoOutcome>
								}
							>
								<PhotoRemoval speaker={speaker} origin={origin()} endpoint={endpoint()} />
							</Show>
						) : speaker.photo_allowed === 1 ? (
							<PhotoUpload speaker={speaker} origin={origin()} endpoint={endpoint()} />
						) : (
							<PhotoUnavailable speaker={speaker} origin={origin()} endpoint={endpoint()} />
						)}
					</>
				)}
			</Match>
		</Switch>
	);
}
