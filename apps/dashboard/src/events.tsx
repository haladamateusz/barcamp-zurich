import { A, useLocation, useParams } from '@solidjs/router';
import {
	createEffect,
	createResource,
	For,
	Match,
	onCleanup,
	onMount,
	Show,
	Switch,
} from 'solid-js';
import type {
	EventResponse,
	EventsResponse,
	EventSummary,
	EventTalk,
} from '../../../src/dashboard/contracts';
import { watchEventTalks } from '../../../src/dashboard/live-talks';
import { createStore, reconcile } from 'solid-js/store';
import { EventIcon, TalkCard } from './talk-card';
import { DashboardError, errorMessage, request } from './api';
import { EventBreadcrumbs } from './layout';
import { DashboardUnavailable } from './outcome';
import { PhotoResult } from './speaker-photo';
import { Participation } from './participation';
import { TalkList } from './talk-list';
import '../../../src/dashboard/event-directory.css';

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
					<time dateTime={start().toISOString()}>{eventDate.format(start())}</time>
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
	return <p role="alert">{errorMessage(props.error, props.message)}</p>;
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

function TimelineItem(props: { event: EventSummary }) {
	const start = () => new Date(props.event.starts_at * 1000);
	const titleId = `event-${props.event.id}`;
	return (
		<li>
			<time class="event-date" dateTime={start().toISOString()}>
				<span>{timelineDate.format(start())}</span> {timelineYear.format(start())}
			</time>
			<A class="event-details" href={`/events/${props.event.id}`} aria-labelledby={titleId}>
				<h3 id={titleId}>{props.event.title}</h3>
				<p class="event-location">
					<EventIcon name="pin" />
					<span>
						{props.event.venue}
						{props.event.address && ` · ${props.event.address}`}
					</span>
				</p>
				<p>
					<time dateTime={start().toISOString()}>{timelineTime.format(start())}</time>
				</p>
				{props.event.public === 0 && <p>Draft</p>}
			</A>
		</li>
	);
}

export function Events() {
	const location = useLocation();
	const past = () => new URLSearchParams(location.search).get('events') === 'past';
	const [data] = createResource(
		() => (past() ? 'past' : 'upcoming'),
		(view) => request<EventsResponse>(`/api/events?events=${view}`),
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
					<A class="dashboard-action create-event" href="/events/new">
						Create event
					</A>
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
					<Match when={data()}>
						{(result) =>
							result().events.length ? (
								<ol class="event-timeline" role="list">
									<For each={result().events}>{(event) => <TimelineItem event={event} />}</For>
								</ol>
							) : (
								<div class="events-empty">
									<p>{past() ? 'No past events' : 'No upcoming events'}</p>
								</div>
							)
						}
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
	onMount(() => {
		if (location.hash !== '#talks-heading') return;
		heading.focus({ preventScroll: true });
		heading.scrollIntoView();
	});
	createEffect(() => {
		const { event, talks, liveUntil } = props.details;
		setState('talks', reconcile(talks));
		if (liveUntil) {
			onCleanup(
				watchEventTalks(`/api/events/${event.id}/talks`, liveUntil, (next) =>
					setState('talks', reconcile(next)),
				),
			);
		}
	});
	return (
		<section class="event-talks" aria-labelledby="talks-heading">
			<header class="talks-header">
				<h2
					ref={(element) => {
						heading = element;
					}}
					id="talks-heading"
					tabIndex={-1}
				>
					Talks
				</h2>
				<Show when={props.details.event.public === 1 && state.talks.length > 0 && pollId()}>
					{(id) => (
						<a
							class="dashboard-action dashboard-action--secondary"
							href={new URL(`/vote/${id()}/results`, props.details.websiteOrigin).href}
						>
							Voting results
						</a>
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
								onPresented={(presented) =>
									setState('talks', (item) => item.id === talk.id, 'presented', presented)
								}
							/>
						)}
					</For>
				</TalkList>
			</Show>
		</section>
	);
}

export function EventUnavailable(props: { error: unknown }) {
	return (
		<>
			<EventBreadcrumbs />
			<DashboardUnavailable
				title={
					props.error instanceof DashboardError && props.error.status === 404
						? 'Event not found'
						: 'Event unavailable'
				}
				error={props.error}
				message="The event could not be loaded."
				back={{ href: '/events', label: 'Back to events' }}
			/>
		</>
	);
}

export function EventDetails() {
	const params = useParams();
	const [data] = createResource(
		() => params.eventId,
		(id) => request<EventResponse>(`/api/events/${encodeURIComponent(id)}`),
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
				<Match when={data()}>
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
											<h2 id="details-heading">Event details</h2>
											<div class="event-actions">
												<A
													class="dashboard-action dashboard-action--secondary"
													href={`/events/${result().event.id}/edit`}
												>
													Edit event
												</A>
												<A
													class="dashboard-action dashboard-action--secondary"
													href={`/events/${result().event.id}/remove`}
												>
													Remove event
												</A>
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
