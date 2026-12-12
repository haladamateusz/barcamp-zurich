import { A, useNavigate, useParams } from '@solidjs/router';
import {
	createEffect,
	createResource,
	createSignal,
	For,
	Match,
	onCleanup,
	Show,
	Switch,
} from 'solid-js';
import type {
	DashboardEvent,
	EventRemoved,
	EventResponse,
	EventSaved,
	VenueOption,
} from '../../../src/dashboard/contracts';
import { eventTitleMaxLength, formatEventDateTime } from '../../../src/lib/dashboard-event-form';
import { errorMessage, request, submitValues } from './api';
import { EventUnavailable } from './events';
import { EventBreadcrumbs } from './layout';
import { DashboardOutcome } from './outcome';
import '../../../src/dashboard/event-form.css';

function EventForm(props: { event?: DashboardEvent }) {
	const navigate = useNavigate();
	const [venues] = createResource(() => request<VenueOption[]>('/api/venues'));
	const [loadingDots, setLoadingDots] = createSignal(0);
	const [pending, setPending] = createSignal(false);
	const [error, setError] = createSignal('');
	const requestId = crypto.randomUUID();

	createEffect(() => {
		if (!venues.loading || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
		const timer = window.setInterval(() => setLoadingDots((dots) => (dots + 1) % 4), 350);
		onCleanup(() => window.clearInterval(timer));
	});

	async function save(event: SubmitEvent & { currentTarget: HTMLFormElement }) {
		event.preventDefault();
		if (pending()) return;
		const body = submitValues(event.currentTarget);
		setPending(true);
		setError('');
		try {
			const id = props.event?.id;
			const result = await request<EventSaved>(
				id ? `/api/events/${id}` : '/api/events',
				id ? 'PATCH' : 'POST',
				body,
			);
			navigate(`/events/${result.id}`, { replace: true });
		} catch (cause) {
			setError(errorMessage(cause, 'The event could not be saved. Try again.'));
		} finally {
			setPending(false);
		}
	}

	return (
		<>
			<EventBreadcrumbs event={props.event} action={props.event ? 'Edit' : 'Create'} />
			<h1 class="page-heading">{props.event ? 'Edit event' : 'Create event'}</h1>
			<form class="event-form" onSubmit={save}>
				<Show when={!props.event}>
					<input type="hidden" name="request_id" value={requestId} />
				</Show>
				<Show when={error()}>
					<p class="form-error" role="alert">
						{error()}
					</p>
				</Show>
				<label>
					Event title
					<input
						name="title"
						value={props.event?.title ?? ''}
						maxLength={eventTitleMaxLength}
						required
					/>
				</label>
				<label>
					Venue
					<select
						name="venue_id"
						required
						aria-busy={venues.loading}
						disabled={venues.loading || !!venues.error || !venues()?.length}
					>
						<option value="" disabled selected={venues.loading || !props.event?.venue_id}>
							{venues.loading ? `Loading venues${'.'.repeat(loadingDots())}` : 'Select a venue'}
						</option>
						<For each={venues.error ? [] : venues()}>
							{(venue) => (
								<option value={venue.id} selected={venue.id === props.event?.venue_id}>
									{venue.address ? `${venue.title} · ${venue.address}` : venue.title}
								</option>
							)}
						</For>
					</select>
				</label>
				<Switch>
					<Match when={venues.error}>
						<p class="form-error" role="alert">
							Venues could not be loaded.
						</p>
					</Match>
					<Match when={!venues.loading && !venues()?.length}>
						<p role="status">Add a venue before saving an event.</p>
					</Match>
				</Switch>
				<label>
					Start date and time
					<input
						type="datetime-local"
						name="starts_at"
						required
						value={props.event ? formatEventDateTime(props.event.starts_at) : ''}
					/>
				</label>
				<label>
					Visibility
					<select name="public" value={String(props.event?.public ?? 0)}>
						<option value="0">Draft</option>
						<option value="1">Public</option>
					</select>
				</label>
				<div class="form-actions">
					<A
						class="dashboard-action dashboard-action--secondary"
						href={props.event ? `/events/${props.event.id}` : '/events'}
					>
						Cancel
					</A>
					<button
						class="dashboard-action"
						type="submit"
						disabled={pending() || venues.loading || !!venues.error || !venues()?.length}
					>
						{props.event ? 'Save changes' : 'Create event'}
					</button>
				</div>
			</form>
		</>
	);
}

export function NewEvent() {
	return <EventForm />;
}

function RemoveEventForm(props: { event: DashboardEvent }) {
	const navigate = useNavigate();
	const [pending, setPending] = createSignal(false);
	const [error, setError] = createSignal('');
	async function remove(event: SubmitEvent) {
		event.preventDefault();
		if (pending()) return;
		const id = props.event.id;
		setPending(true);
		setError('');
		try {
			const result = await request<EventRemoved>(
				`/api/events/${id}`,
				'DELETE',
				new URLSearchParams({ confirm: id }),
			);
			navigate(result.past ? '/events?events=past' : '/events', { replace: true });
		} catch (cause) {
			setError(errorMessage(cause, 'The event could not be removed. Try again.'));
		} finally {
			setPending(false);
		}
	}

	return (
		<>
			<EventBreadcrumbs event={props.event} action="Remove" />
			<DashboardOutcome title="Remove event" destructive>
				<p>
					Remove <strong>{props.event.title}</strong> and its talks, poll, and votes?
				</p>
				<form onSubmit={remove}>
					<Show when={error()}>
						<p class="form-error" role="alert">
							{error()}
						</p>
					</Show>
					<div class="confirmation-actions">
						<A
							class="dashboard-action dashboard-action--secondary"
							href={`/events/${props.event.id}`}
						>
							Cancel
						</A>
						<button
							class="dashboard-action dashboard-action--danger"
							type="submit"
							disabled={pending()}
						>
							Remove event
						</button>
					</div>
				</form>
			</DashboardOutcome>
		</>
	);
}

function ExistingEvent(props: { remove?: boolean }) {
	const params = useParams();
	const [data] = createResource(
		() => params.eventId,
		(id) => request<EventResponse>(`/api/events/${encodeURIComponent(id)}`),
	);
	return (
		<Switch>
			<Match when={data.loading}>
				<p role="status">Loading event…</p>
			</Match>
			<Match when={data.error}>
				<EventUnavailable error={data.error} />
			</Match>
			<Match when={data()}>
				{(result) =>
					props.remove ? (
						<RemoveEventForm event={result().event} />
					) : (
						<EventForm event={result().event} />
					)
				}
			</Match>
		</Switch>
	);
}

export const EditEvent = () => <ExistingEvent />;
export const RemoveEvent = () => <ExistingEvent remove />;
