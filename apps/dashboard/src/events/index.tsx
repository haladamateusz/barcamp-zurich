import { Notice } from '@barcamp-zurich/ui/notice';
import { ActionButton } from '@barcamp-zurich/ui/action-button';
import { useLocation, useParams } from '@solidjs/router';
import {
	createEffect,
	createStore,
	For,
	Match,
	onSettled,
	reconcile,
	Show,
	Switch,
} from 'solid-js';
import type {
	EventResponse,
	EventsResponse,
	EventSummary,
	EventTalk,
} from '../../../../shared/dashboard-contracts';
import { watchEventTalks } from './live-talks';
import { TalkCard } from './talk-card';
import { EventIcon } from '@barcamp-zurich/ui/event-icon';
import { createDashboardQuery, errorMessage } from '../api';
import { EventBreadcrumbs } from './event-breadcrumbs';
import { EventUnavailable } from './event-unavailable';
import { PhotoResult } from '../speakers/photo-result';
import { Participation } from './participation';
import { TalkList } from '../components/talk-list';

const eventDate = new Intl.DateTimeFormat('en-GB', {
	timeZone: 'Europe/Zurich',
	dateStyle: 'long',
	timeStyle: 'short',
});

function EventFacts(props: { event: EventSummary }) {
	const start = () => new Date(props.event.starts_at * 1000);
	return (
		<dl class="event-facts">
			<div>
				<dt>
					<EventIcon name="calendar" />
					<span class="visually-hidden">Starts</span>
				</dt>
				<dd>
					<time datetime={start().toISOString()}>{eventDate.format(start())}</time>
				</dd>
			</div>
			<div>
				<dt>
					<EventIcon name="pin" />
					<span class="visually-hidden">Location</span>
				</dt>
				<dd>
					{props.event.venue}
					{props.event.address && (
						<>
							<br />
							{props.event.address}
						</>
					)}
				</dd>
			</div>
			<div>
				<dt>
					<EventIcon name="eye" />
					<span class="visually-hidden">Visibility</span>
				</dt>
				<dd>{props.event.public === 1 ? 'Public' : 'Draft'}</dd>
			</div>
		</dl>
	);
}

function ErrorMessage(props: { error: unknown; message: string }) {
	return (
		<Notice role="alert" tone="error" variant="inline">
			{errorMessage(props.error, props.message)}
		</Notice>
	);
}

const timelineDate = new Intl.DateTimeFormat('en-GB', {
	timeZone: 'Europe/Zurich',
	day: 'numeric',
	month: 'short',
});
const timelineYear = new Intl.DateTimeFormat('en-GB', {
	timeZone: 'Europe/Zurich',
	year: 'numeric',
});
const timelineTime = new Intl.DateTimeFormat('en-GB', {
	timeZone: 'Europe/Zurich',
	timeStyle: 'short',
});

function TimelineItem(props: { event: EventSummary; index: number }) {
	const start = () => new Date(props.event.starts_at * 1000);
	const titleId = () => `event-${props.event.id}`;
	return (
		<li style={{ '--timeline-index': props.index }}>
			<time class="event-date" datetime={start().toISOString()}>
				<span>{timelineDate.format(start())}</span> {timelineYear.format(start())}
			</time>
			<a class="event-details" href={`/events/${props.event.id}`} aria-labelledby={titleId()}>
				<h3 id={titleId()}>{props.event.title}</h3>
				<p class="event-location">
					<EventIcon name="pin" />
					<span>
						{props.event.venue}
						{props.event.address && ` · ${props.event.address}`}
					</span>
				</p>
				<p>
					<time datetime={start().toISOString()}>{timelineTime.format(start())}</time>
				</p>
				{props.event.public === 0 && <p>Draft</p>}
			</a>
		</li>
	);
}

export function Events() {
	const location = useLocation();
	const past = () => new URLSearchParams(location.search).get('events') === 'past';
	const data = createDashboardQuery<EventsResponse>(
		() => `/api/events?events=${past() ? 'past' : 'upcoming'}`,
	);

	return (
		<>
			<EventBreadcrumbs />
			<section class="events" aria-labelledby="events-heading">
				<header class="events-header">
					<h1 class="page-heading page-heading--dashboard-section" id="events-heading">
						Events
					</h1>
					<nav class="event-switcher" aria-label="Event views">
						<a href="/events" aria-current={past() ? undefined : 'page'}>
							Upcoming
						</a>
						<a href="/events?events=past" aria-current={past() ? 'page' : undefined}>
							Past
						</a>
					</nav>
					<ActionButton class="create-event" href="/events/new">
						Create event
					</ActionButton>
				</header>
				<Switch>
					<Match when={data.loading}>
						<div class="events-empty">
							<p role="status">Loading events…</p>
						</div>
					</Match>
					<Match when={data.error}>
						<div class="events-empty">
							<ErrorMessage error={data.error} message="Events could not be loaded." />
						</div>
					</Match>
					<Match when={data.data}>
						{(result) => (
							<Show
								when={result().events.length}
								fallback={
									<div class="events-empty">
										<p>{past() ? 'No past events' : 'No upcoming events'}</p>
									</div>
								}
							>
								<ol class="event-timeline" role="list">
									<For each={result().events}>
										{(event, index) => <TimelineItem event={event} index={index()} />}
									</For>
								</ol>
							</Show>
						)}
					</Match>
				</Switch>
			</section>
		</>
	);
}

function Talks(props: { details: EventResponse }) {
	const location = useLocation();
	let heading!: HTMLHeadingElement;
	const [state, setState] = createStore<{ talks: EventTalk[] }>({ talks: [] });
	const pollId = () => props.details.event.poll_id;
	onSettled(() => {
		if (location.hash !== '#talks-heading') return;
		heading.focus({ preventScroll: true });
		heading.scrollIntoView();
	});
	const updateTalks = (talks: EventTalk[]) => setState(reconcile({ talks }));
	createEffect(
		() => props.details,
		({ event, talks, liveUntil }) => {
			updateTalks(talks);
			if (liveUntil) {
				return watchEventTalks(`/api/events/${event.id}/talks`, liveUntil, updateTalks);
			}
		},
	);
	return (
		<section class="event-talks" aria-labelledby="talks-heading">
			<header class="talks-header">
				<h2
					ref={(element) => {
						heading = element;
					}}
					class="dashboard-section-heading"
					id="talks-heading"
					tabindex={-1}
				>
					Talks
				</h2>
				<Show when={props.details.event.public === 1 && state.talks.length > 0 && pollId()}>
					{(id) => (
						<ActionButton
							variant="secondary"
							href={new URL(`/vote/${id()}/results`, props.details.websiteOrigin).href}
						>
							Voting results
						</ActionButton>
					)}
				</Show>
			</header>
			<PhotoResult />
			<Show
				when={state.talks.length}
				fallback={<p>No talks have been assigned to this event yet.</p>}
			>
				<TalkList count={state.talks.length} label="Talks assigned to this event">
					<For each={state.talks}>
						{(talk) => (
							<TalkCard
								talk={talk}
								eventId={props.details.event.id}
								onPresented={(presented) => {
									setState((draft) => {
										const updated = draft.talks.find((item) => item.id === talk.id);
										if (updated) updated.presented = presented;
									});
								}}
							/>
						)}
					</For>
				</TalkList>
			</Show>
		</section>
	);
}

export function EventDetails() {
	const params = useParams();
	const data = createDashboardQuery<EventResponse>(
		() => `/api/events/${encodeURIComponent(params.eventId!)}`,
	);
	return (
		<>
			<Switch>
				<Match when={data.loading}>
					<p role="status">Loading event…</p>
				</Match>
				<Match when={data.error}>
					<EventUnavailable error={data.error} />
				</Match>
				<Match when={data.data}>
					{(result) => (
						<>
							<EventBreadcrumbs event={result().event} />
							<section aria-labelledby="event-heading">
								<h1 class="page-heading" id="event-heading">
									{result().event.title}
								</h1>
								<div class="event-cards">
									<section class="event-overview" aria-labelledby="details-heading">
										<header class="event-card-header">
											<h2 class="dashboard-section-heading" id="details-heading">
												Event details
											</h2>
											<div class="event-actions">
												<ActionButton
													variant="secondary"
													iconOnly
													href={`/events/${result().event.id}/edit`}
													aria-label="Edit event"
													title="Edit event"
												>
													<EventIcon name="edit" />
												</ActionButton>
												<ActionButton
													variant="delete"
													iconOnly
													href={`/events/${result().event.id}/remove`}
													aria-label="Remove event"
													title="Remove event"
												>
													<EventIcon name="trash" />
												</ActionButton>
											</div>
										</header>
										<EventFacts event={result().event} />
									</section>
									<Participation
										event={result().event}
										canChange={result().canChangeParticipation}
										websiteOrigin={result().websiteOrigin}
									/>
								</div>
								<Talks details={result()} />
							</section>
						</>
					)}
				</Match>
			</Switch>
		</>
	);
}
