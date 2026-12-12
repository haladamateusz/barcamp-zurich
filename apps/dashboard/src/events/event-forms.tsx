import { useNavigate, useParams } from '@solidjs/router';
import { createEffect, createSignal, For, Match, Show, Switch } from 'solid-js';
import type {
	DashboardEvent,
	EventRemoved,
	EventResponse,
	EventSaved,
	VenueOption,
} from '../../../../shared/dashboard-contracts';
import { eventTitleMaxLength, formatEventDateTime } from '../../../../shared/event-form';
import { createDashboardQuery, errorMessage, request, submitValues } from '../api';
import { EventUnavailable } from './event-unavailable';
import { EventBreadcrumbs } from './event-breadcrumbs';
import { DashboardOutcome } from '../components/outcome';

function EventForm(props: { event?: DashboardEvent }) {
	const navigate = useNavigate();
	const venues = createDashboardQuery<VenueOption[]>('/api/venues');
	const [loadingDots, setLoadingDots] = createSignal(0);
	const [pending, setPending] = createSignal(false);
	const [error, setError] = createSignal('');
	const requestId = crypto.randomUUID();

	createEffect(
		() => venues.loading,
		(loading) => {
			if (!loading || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
			const timer = window.setInterval(() => setLoadingDots((dots) => (dots + 1) % 4), 350);
			return () => window.clearInterval(timer);
		},
	);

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
						defaultValue={props.event?.title ?? ''}
						maxlength={eventTitleMaxLength}
						required
					/>
				</label>
				<label>
					Venue
					<select
						name="venue_id"
						required
						aria-busy={venues.loading ? 'true' : 'false'}
						disabled={venues.loading || !!venues.error || !venues.data?.length}
					>
						<option value="" disabled defaultSelected={venues.loading || !props.event?.venue_id}>
							{venues.loading ? `Loading venues${'.'.repeat(loadingDots())}` : 'Select a venue'}
						</option>
						<For each={venues.error ? [] : venues.data}>
							{(venue) => (
								<option value={venue.id} defaultSelected={venue.id === props.event?.venue_id}>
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
					<Match when={!venues.loading && !venues.data?.length}>
						<p role="status">Add a venue before saving an event.</p>
					</Match>
				</Switch>
				<label>
					Start date and time
					<input
						type="datetime-local"
						name="starts_at"
						required
						defaultValue={props.event ? formatEventDateTime(props.event.starts_at) : ''}
					/>
				</label>
				<label>
					Visibility
					<select name="public">
						<option value="0" defaultSelected={props.event?.public !== 1}>
							Draft
						</option>
						<option value="1" defaultSelected={props.event?.public === 1}>
							Public
						</option>
					</select>
				</label>
				<div class="form-actions">
					<a
						class="dashboard-action dashboard-action--secondary"
						href={props.event ? `/events/${props.event.id}` : '/events'}
					>
						Cancel
					</a>
					<button
						class="dashboard-action"
						type="submit"
						disabled={pending() || venues.loading || !!venues.error || !venues.data?.length}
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
						<a
							class="dashboard-action dashboard-action--secondary"
							href={`/events/${props.event.id}`}
						>
							Cancel
						</a>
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
	const data = createDashboardQuery<EventResponse>(
		() => `/api/events/${encodeURIComponent(params.eventId!)}`,
	);
	return (
		<Switch>
			<Match when={data.loading}>
				<p role="status">Loading event…</p>
			</Match>
			<Match when={data.error}>
				<EventUnavailable error={data.error} />
			</Match>
			<Match when={data.data}>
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
