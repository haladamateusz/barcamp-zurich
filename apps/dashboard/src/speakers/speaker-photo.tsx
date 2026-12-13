import { Notice } from '@barcamp-zurich/ui/notice';
import { ActionButton } from '@barcamp-zurich/ui/action-button';
import { useLocation, useNavigate, useParams } from '@solidjs/router';
import { createSignal, Match, Show, Switch } from 'solid-js';
import type { SpeakerForPhoto } from '../../../../shared/dashboard-contracts';
import {
	speakerPhotoAccept,
	speakerPhotoMaxBytes,
	speakerPhotoUrl,
	speakerPhotoWidthUrl,
} from '../../../../shared/speaker-photos';
import { createDashboardQuery, errorMessage, request } from '../api';
import { DashboardBreadcrumbs } from '../components/breadcrumbs';
import { DashboardOutcome } from '../components/outcome';
import { photoEditorHref, photoReturnHref, readSpeakerPhotoOrigin } from './photo-routes';
import { PhotoUploader } from '@barcamp-zurich/ui/photo-uploader';

type PhotoOrigin = ReturnType<typeof readSpeakerPhotoOrigin>;

interface PhotoProps {
	speaker: SpeakerForPhoto;
	origin: PhotoOrigin;
	endpoint: string;
}

function BackLinkText(origin: PhotoOrigin) {
	return origin && 'eventId' in origin
		? 'Back to event'
		: origin
			? 'Back to speaker'
			: 'Back to speakers';
}

function PhotoUpload(props: PhotoProps) {
	const navigate = useNavigate();
	const [error, setError] = createSignal('');
	const [pending, setPending] = createSignal(false);
	const photo = () => {
		const { photo_url, photo_version } = props.speaker;
		return photo_url && speakerPhotoWidthUrl(speakerPhotoUrl(photo_url, photo_version), 192);
	};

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
			aria-labelledby="photo-upload-heading"
		>
			<header class="photo-form-header">
				<h1 class="page-heading page-heading--dashboard-section" id="photo-upload-heading">
					Upload speaker photo
				</h1>
				<p>{props.speaker.name}</p>
			</header>
			<PhotoUploader
				name="photo"
				accept={speakerPhotoAccept}
				maxBytes={speakerPhotoMaxBytes}
				hint="JPEG, PNG or WebP up to 5 MB."
				currentPhoto={photo()}
				error={error()}
				required
			/>
			<div class="form-actions">
				<ActionButton
					variant="secondary"
					class="photo-form-action"
					href={photoReturnHref(props.origin)}
				>
					Cancel
				</ActionButton>
				<Show when={photo()}>
					<ActionButton
						variant="delete"
						class="photo-form-action"
						href={photoEditorHref(props.speaker.id, props.origin, true)}
					>
						Remove
					</ActionButton>
				</Show>
				<ActionButton class="photo-form-action" type="submit" disabled={pending()}>
					Save
				</ActionButton>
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
		<DashboardOutcome title="Remove photo" destructive>
			<p>
				Permanently remove the photo of <strong>{props.speaker.name}</strong>? It will be removed
				from all of this speaker’s talks.
			</p>
			<Show when={error()}>
				<Notice role="alert" tone="error" variant="inline">
					{error()}
				</Notice>
			</Show>
			<form class="confirmation-actions" onSubmit={remove}>
				<ActionButton variant="secondary" href={photoReturnHref(props.origin)}>
					Cancel
				</ActionButton>
				<ActionButton variant="delete" filled type="submit" disabled={pending()}>
					Remove photo
				</ActionButton>
			</form>
		</DashboardOutcome>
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
		<DashboardOutcome title="Photo unavailable">
			<p>{reason()}</p>
			<Show
				when={props.speaker.photo_url}
				fallback={
					<ActionButton href={photoReturnHref(props.origin)}>
						{BackLinkText(props.origin)}
					</ActionButton>
				}
			>
				<ActionButton variant="delete" href={photoEditorHref(props.speaker.id, props.origin, true)}>
					Remove photo
				</ActionButton>
			</Show>
		</DashboardOutcome>
	);
}

export function SpeakerPhoto(props: { remove?: boolean }) {
	const params = useParams();
	const location = useLocation();
	const origin = () =>
		readSpeakerPhotoOrigin(new URLSearchParams(location.search), params.speakerId);
	const endpoint = () =>
		`/api/speakers/${encodeURIComponent(params.speakerId ?? '')}/photo${location.search}`;
	const data = createDashboardQuery<SpeakerForPhoto>(endpoint);

	return (
		<Switch>
			<Match when={data.loading}>
				<DashboardBreadcrumbs
					items={[{ label: 'Speakers', href: '/speakers' }, { label: 'Photo' }]}
				/>
				<p role="status">Loading speaker photo…</p>
			</Match>
			<Match when={data.error}>
				<DashboardBreadcrumbs
					items={[{ label: 'Speakers', href: '/speakers' }, { label: 'Photo' }]}
				/>
				<DashboardOutcome title="Photo unavailable">
					<Notice role="alert" tone="error" variant="inline">
						{errorMessage(data.error, 'The speaker photo could not be loaded.')}
					</Notice>
					<ActionButton href={photoReturnHref(origin())}>{BackLinkText(origin())}</ActionButton>
				</DashboardOutcome>
			</Match>
			<Match when={data.data} keyed>
				{(speaker) => (
					<>
						<DashboardBreadcrumbs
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
									<DashboardOutcome title="No photo to remove">
										<ActionButton href={photoReturnHref(origin())}>
											{BackLinkText(origin())}
										</ActionButton>
									</DashboardOutcome>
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
