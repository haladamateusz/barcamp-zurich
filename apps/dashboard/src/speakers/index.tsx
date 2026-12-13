import { ExternalLink } from '@barcamp-zurich/ui/external-link';
import { ActionButton } from '@barcamp-zurich/ui/action-button';
import { useParams } from '@solidjs/router';
import { createEffect, flush, createSignal, For, Match, Show, Switch } from 'solid-js';
import type { SpeakerPage, SpeakerProfileResponse } from '../../../../shared/dashboard-contracts';
import {
	speakerPhotoPlaceholder,
	speakerPhotoUrl,
	speakerPhotoWidths,
	speakerPhotoWidthUrl,
} from '../../../../shared/speaker-photos';
import { createDashboardQuery, DashboardError, errorMessage, request } from '../api';
import { DashboardBreadcrumbs } from '../components/breadcrumbs';
import { DashboardUnavailable } from '../components/outcome';
import { photoEditorHref } from './photo-routes';
import { PhotoResult } from './photo-result';
import { TalkList } from '../components/talk-list';

function SpeakerImage(props: { photo: string | null; avatar?: boolean }) {
	const size = () => (props.avatar ? 96 : 128);
	const srcset = () => {
		const photo = props.photo;
		return photo
			? speakerPhotoWidths
					.map((width) => `${speakerPhotoWidthUrl(photo, width)} ${width}w`)
					.join(', ')
			: undefined;
	};
	return (
		<img
			class={{
				'speaker-avatar': props.avatar,
				'speaker-photo': !props.avatar,
				'speaker-photo--placeholder': !props.avatar && !props.photo,
				'speaker-avatar--placeholder': props.avatar && !props.photo,
			}}
			src={props.photo ? speakerPhotoWidthUrl(props.photo, 128) : speakerPhotoPlaceholder}
			srcset={srcset()}
			sizes={srcset() ? (props.avatar ? '6rem' : 'auto, 9.5rem') : undefined}
			width={size()}
			height={size()}
			alt=""
			loading={props.avatar ? 'eager' : 'lazy'}
			decoding="async"
		/>
	);
}

export function Speakers() {
	const initial = createDashboardQuery<SpeakerPage>('/api/speakers');
	const [appended, setAppended] = createSignal<SpeakerPage['speakers']>([]);
	const [nextPage, setNextPage] = createSignal<SpeakerPage['next'] | undefined>();
	const [loading, setLoading] = createSignal(false);
	const [status, setStatus] = createSignal('');
	const next = () => {
		const cursor = nextPage();
		return cursor === undefined && !initial.error ? initial.data?.next : cursor;
	};
	const speakers = () => [...(initial.data?.speakers ?? []), ...appended()];
	let more!: HTMLButtonElement;
	let grid!: HTMLUListElement;

	async function loadMore() {
		const cursor = next();
		if (!cursor || loading()) return;
		const moveFocus = document.activeElement === more;
		setLoading(true);
		setStatus('Loading speakers…');
		try {
			const params = new URLSearchParams({ afterName: cursor.name, afterId: cursor.id });
			const page = await request<SpeakerPage>(`/api/speakers?${params}`);
			const firstNew = speakers().length;
			setAppended((rows) => [...rows, ...page.speakers]);
			if (moveFocus && page.speakers.length) {
				flush();
				grid.children[firstNew]?.querySelector('a')?.focus();
			}
			setNextPage(page.next);
			setStatus(
				page.speakers.length
					? `${page.speakers.length} more ${page.speakers.length === 1 ? 'speaker' : 'speakers'} loaded.`
					: 'No more speakers.',
			);
		} catch (cause) {
			setStatus(errorMessage(cause, 'Could not load more speakers. Try again.'));
		} finally {
			setLoading(false);
		}
	}

	createEffect(
		() => next(),
		(cursor) => {
			// Re-observe after appending, but leave a failed request for the maintainer to retry.
			if (!cursor || !more || typeof IntersectionObserver === 'undefined') return;
			const observer = new IntersectionObserver(
				([entry]) => {
					if (entry.isIntersecting && document.activeElement !== more && !loading()) {
						observer.unobserve(more);
						void loadMore();
					}
				},
				{ rootMargin: '0px 0px 160px' },
			);
			observer.observe(more);
			return () => observer.disconnect();
		},
	);

	return (
		<>
			<DashboardBreadcrumbs items={[{ label: 'Speakers' }]} />
			<Show
				when={!initial.error}
				fallback={
					<DashboardUnavailable
						title="Speakers unavailable"
						error={initial.error}
						message="Speakers could not be loaded."
					/>
				}
			>
				<section class="speaker-directory" aria-labelledby="speakers-heading">
					<h1 class="page-heading page-heading--dashboard-section" id="speakers-heading">
						Speakers
					</h1>
					<PhotoResult />
					<Switch>
						<Match when={initial.loading}>
							<p class="speaker-empty" role="status">
								Loading speakers…
							</p>
						</Match>
						<Match when={initial.data?.speakers.length === 0}>
							<p class="speaker-empty">No speakers yet.</p>
						</Match>
						<Match when={initial.data}>
							<ul
								class="speaker-grid"
								role="list"
								ref={(element) => {
									grid = element;
								}}
							>
								<For each={speakers()}>
									{(speaker) => (
										<li class="speaker-card">
											<a class="speaker-card-link" href={`/speakers/${speaker.id}`}>
												<SpeakerImage
													photo={
														speaker.photo_url
															? speakerPhotoUrl(speaker.photo_url, speaker.photo_version)
															: null
													}
												/>
												<div class="speaker-info">
													<h2>{speaker.name}</h2>
													<p>
														{speaker.talk_count}&nbsp;{speaker.talk_count === 1 ? 'talk' : 'talks'}
													</p>
												</div>
											</a>
										</li>
									)}
								</For>
							</ul>
							<div class="speaker-pagination">
								<p role="status">{status()}</p>
								<Show when={next()}>
									<ActionButton
										type="button"
										variant="secondary"
										aria-disabled={loading() ? 'true' : 'false'}
										ref={(element) => {
											more = element;
										}}
										onClick={loadMore}
									>
										Load more speakers
									</ActionButton>
								</Show>
							</div>
						</Match>
					</Switch>
				</section>
			</Show>
		</>
	);
}

export function SpeakerDetails() {
	const params = useParams();
	const profile = createDashboardQuery<SpeakerProfileResponse>(
		() => `/api/speakers/${encodeURIComponent(params.speakerId!)}`,
	);
	return (
		<Switch>
			<Match when={profile.loading}>
				<p role="status">Loading speaker…</p>
			</Match>
			<Match when={profile.error}>
				<DashboardBreadcrumbs
					items={[{ label: 'Speakers', href: '/speakers' }, { label: 'Speaker' }]}
				/>
				<DashboardUnavailable
					title={
						profile.error instanceof DashboardError && profile.error.status === 404
							? 'Speaker not found'
							: 'Speaker unavailable'
					}
					error={profile.error}
					message="The speaker could not be loaded."
					back={{ href: '/speakers', label: 'Back to speakers' }}
				/>
			</Match>
			<Match when={profile.data}>
				{(result) => {
					const speaker = () => result().speaker;
					const photo = () => {
						const { photo_allowed, photo_url, photo_version } = speaker();
						return photo_allowed === 1 && photo_url
							? speakerPhotoUrl(photo_url, photo_version)
							: null;
					};
					const social = () => {
						const value = speaker().social;
						const url = value && URL.parse(value);
						return url &&
							['http:', 'https:'].includes(url.protocol) &&
							!url.username &&
							!url.password
							? url.href
							: null;
					};
					return (
						<>
							<DashboardBreadcrumbs
								items={[{ label: 'Speakers', href: '/speakers' }, { label: speaker().name }]}
							/>
							<header class="speaker-profile">
								<SpeakerImage photo={photo()} avatar />
								<div class="speaker-details">
									<h1 class="page-heading page-heading--dashboard-section">{speaker().name}</h1>
									<Show when={speaker().company}>{(company) => <p>{company()}</p>}</Show>
									<Show when={social()}>
										{(href) => <ExternalLink href={href()}>{speaker().social}</ExternalLink>}
									</Show>
								</div>
								<Show when={speaker().photo_allowed === 1}>
									<ActionButton
										class="speaker-photo-action"
										href={photoEditorHref(speaker().id, { speakerId: speaker().id })}
									>
										Change photo
									</ActionButton>
								</Show>
							</header>
							<PhotoResult />
							<section class="speaker-talks" aria-labelledby="speaker-talks-heading">
								<h2 class="dashboard-section-heading" id="speaker-talks-heading">
									Assigned talks
								</h2>
								<Show
									when={result().talks.length}
									fallback={<p>No talks have been assigned to this speaker yet.</p>}
								>
									<TalkList count={result().talks.length} label="Talks assigned to this speaker">
										<For each={result().talks}>
											{(talk) => (
												<li>
													<div class="speaker-talk">
														<h3>{talk.title}</h3>
														<p>{talk.event_title}</p>
													</div>
												</li>
											)}
										</For>
									</TalkList>
								</Show>
							</section>
						</>
					);
				}}
			</Match>
		</Switch>
	);
}
