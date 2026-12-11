import { A, useLocation, useParams } from '@solidjs/router';
import {
	createEffect,
	createResource,
	createSignal,
	For,
	Match,
	onCleanup,
	Switch,
} from 'solid-js';
import type {
	EventResponse,
	EventsResponse,
	EventSummary,
	EventTalk,
} from '../../../src/dashboard/contracts';
import { watchEventTalks } from '../../../src/dashboard/live-talks';

class DashboardError extends Error {
	constructor(readonly status: number) {
		super(`Dashboard request returned ${status}`);
	}
}

async function load<T>(path: string): Promise<T> {
	const response = await fetch(path, { headers: { Accept: 'application/json' } });
	if (!response.ok) throw new DashboardError(response.status);
	return response.json();
}

const eventDate = new Intl.DateTimeFormat('en-GB', {
	timeZone: 'Europe/Zurich',
	dateStyle: 'long',
	timeStyle: 'short',
});

function EventFacts(props: { event: EventSummary }) {
	const start = () => new Date(props.event.starts_at * 1000);
	return (
		<>
			<p>
				<time dateTime={start().toISOString()}>{eventDate.format(start())}</time>
			</p>
			<p>
				{props.event.venue}
				{props.event.address && ` · ${props.event.address}`}
			</p>
			<p>{props.event.public === 1 ? 'Public' : 'Draft'}</p>
		</>
	);
}

function ErrorMessage(props: { error: unknown; message: string }) {
	return (
		<p role="alert">
			{props.error instanceof DashboardError && props.error.status === 403
				? 'Sign in with a maintainer account to continue.'
				: props.error instanceof DashboardError && props.error.status === 404
					? 'Event not found.'
					: props.message}
		</p>
	);
}

export function Events() {
	const location = useLocation();
	const past = () => new URLSearchParams(location.search).get('events') === 'past';
	const [data] = createResource(
		() => (past() ? 'past' : 'upcoming'),
		(view) => load<EventsResponse>(`/api/events?events=${view}`),
	);

	return (
		<section aria-labelledby="events-heading">
			<h1 class="page-heading" id="events-heading">
				Events
			</h1>
			<nav class="dashboard-filters" aria-label="Event views">
				<A href="/events" aria-current={past() ? undefined : 'page'}>
					Upcoming
				</A>
				<A href="/events?events=past" aria-current={past() ? 'page' : undefined}>
					Past
				</A>
			</nav>
			<Switch>
				<Match when={data.loading}>
					<p role="status">Loading events…</p>
				</Match>
				<Match when={data.error}>
					<ErrorMessage error={data.error} message="Events could not be loaded." />
				</Match>
				<Match when={data()}>
					{(result) => (
						<>
							<a
								class="dashboard-action"
								href={new URL('/dashboard/events?create=1', result().websiteOrigin).href}
							>
								Create event
							</a>
							<ol class="event-list" role="list">
								<For
									each={result().events}
									fallback={<li>{past() ? 'No past events' : 'No upcoming events'}</li>}
								>
									{(event) => (
										<li class="dashboard-card">
											<h2>
												<A href={`/events/${event.id}`}>{event.title}</A>
											</h2>
											<EventFacts event={event} />
										</li>
									)}
								</For>
							</ol>
						</>
					)}
				</Match>
			</Switch>
		</section>
	);
}

function Talks(props: { details: EventResponse }) {
	const [talks, setTalks] = createSignal<EventTalk[]>([]);
	createEffect(() => {
		const { event, talks: initial, liveUntil } = props.details;
		setTalks(initial);
		if (liveUntil) {
			onCleanup(watchEventTalks(`/api/events/${event.id}/talks`, liveUntil, setTalks));
		}
	});
	return (
		<section aria-labelledby="talks-heading">
			<h2 id="talks-heading">Talks</h2>
			<ol class="event-list" role="list">
				<For each={talks()} fallback={<li>No talks yet</li>}>
					{(talk) => (
						<li class="dashboard-card">
							<h3>{talk.title}</h3>
							<p>{talk.speaker_name}</p>
							{talk.presented === 1 && <p>Presented</p>}
						</li>
					)}
				</For>
			</ol>
		</section>
	);
}

export function EventDetails() {
	const params = useParams();
	const [data] = createResource(
		() => params.eventId,
		(id) => load<EventResponse>(`/api/events/${encodeURIComponent(id)}`),
	);
	return (
		<>
			<A href="/events">Back to events</A>
			<Switch>
				<Match when={data.loading}>
					<p role="status">Loading event…</p>
				</Match>
				<Match when={data.error}>
					<ErrorMessage error={data.error} message="The event could not be loaded." />
				</Match>
				<Match when={data()}>
					{(result) => (
						<section aria-labelledby="event-heading">
							<h1 class="page-heading" id="event-heading">
								{result().event.title}
							</h1>
							<EventFacts event={result().event} />
							<a
								class="dashboard-action"
								href={
									new URL(`/dashboard/events/${result().event.id}`, result().websiteOrigin).href
								}
							>
								Manage event
							</a>
							<Talks details={result()} />
						</section>
					)}
				</Match>
			</Switch>
		</>
	);
}
