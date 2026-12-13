import { Notice } from '@barcamp-zurich/ui/notice';
import { ActionButton } from '@barcamp-zurich/ui/action-button';
import { DateField } from '@barcamp-zurich/ui/date-field';
import { TextInput } from '@barcamp-zurich/ui/fields';
import { SelectField } from '@barcamp-zurich/ui/select-field';
import { useNavigate, useParams } from '@solidjs/router';
import { createEffect, createSignal, Match, Show, Switch } from 'solid-js';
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

const visibilityOptions = [
	{ value: '0', label: 'Draft' },
	{ value: '1', label: 'Public' },
];

function EventForm(props: { event?: DashboardEvent }) {
	const navigate = useNavigate();
	const venues = createDashboardQuery<VenueOption[]>('/api/venues');
	const [loadingDots, setLoadingDots] = createSignal(0);
	const [pending, setPending] = createSignal(false);
	const [error, setError] = createSignal('');
	const [venue, setVenue] = createSignal(() => props.event?.venue_id ?? '');
	const [visibility, setVisibility] = createSignal(() => (props.event?.public === 1 ? '1' : '0'));
	const [missingVenue, setMissingVenue] = createSignal(false);
	const [missingDate, setMissingDate] = createSignal(false);
	const requestId = crypto.randomUUID();
	const initialStart = () => (props.event ? formatEventDateTime(props.event.starts_at) : '');
	const venueOptions = () =>
		(venues.data ?? []).map(({ id, title, address }) => ({
			value: id,
			label: address ? `${title} · ${address}` : title,
		}));
	let dateTrigger: HTMLButtonElement | undefined;
	let venueTrigger: HTMLButtonElement | undefined;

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
		if (!body.get('venue_id')) {
			setMissingVenue(true);
			setError('Select an available venue.');
			venueTrigger?.focus();
			return;
		}
		const date = body.get('start_date');
		const time = body.get('start_time');
		if (!date || !time) {
			setMissingDate(!date);
			setError('Enter an event start date and time.');
			if (!date) dateTrigger?.focus();
			return;
		}
		body.set('starts_at', `${date}T${time}`);
		body.delete('start_date');
		body.delete('start_time');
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
					<Notice role="alert" tone="error" variant="inline">
						{error()}
					</Notice>
				</Show>
				<TextInput
					label="Event title"
					name="title"
					defaultValue={props.event?.title ?? ''}
					maxLength={eventTitleMaxLength}
					required
				/>
				<SelectField
					label="Venue"
					name="venue_id"
					options={venueOptions()}
					value={venue()}
					onChange={(value) => {
						setVenue(value);
						if (missingVenue()) setError('');
						setMissingVenue(false);
					}}
					placeholder={
						venues.loading ? `Loading venues${'.'.repeat(loadingDots())}` : 'Select a venue'
					}
					invalid={missingVenue()}
					busy={venues.loading}
					disabled={venues.loading || !!venues.error || !venues.data?.length}
					triggerRef={(button) => (venueTrigger = button)}
				/>
				<Switch>
					<Match when={venues.error}>
						<Notice role="alert" tone="error" variant="inline">
							Venues could not be loaded.
						</Notice>
					</Match>
					<Match when={!venues.loading && !venues.data?.length}>
						<p role="status">Add a venue before saving an event.</p>
					</Match>
				</Switch>
				<div class="event-start-fields">
					<DateField
						label="Start date"
						name="start_date"
						defaultValue={initialStart().slice(0, 10)}
						required
						invalid={missingDate()}
						onSelect={() => {
							if (missingDate()) setError('');
							setMissingDate(false);
						}}
						triggerRef={(button) => (dateTrigger = button)}
					/>
					<TextInput
						label="Start time (Zürich time)"
						type="time"
						name="start_time"
						defaultValue={initialStart().slice(11)}
						required
					/>
				</div>
				<SelectField
					label="Visibility"
					name="public"
					options={visibilityOptions}
					value={visibility()}
					onChange={setVisibility}
				/>
				<div class="form-actions">
					<ActionButton
						variant="secondary"
						href={props.event ? `/events/${props.event.id}` : '/events'}
					>
						Cancel
					</ActionButton>
					<ActionButton
						type="submit"
						disabled={pending() || venues.loading || !!venues.error || !venues.data?.length}
					>
						{props.event ? 'Save changes' : 'Create event'}
					</ActionButton>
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
						<Notice role="alert" tone="error" variant="inline">
							{error()}
						</Notice>
					</Show>
					<div class="confirmation-actions">
						<ActionButton variant="secondary" href={`/events/${props.event.id}`}>
							Cancel
						</ActionButton>
						<ActionButton variant="delete" filled type="submit" disabled={pending()}>
							Remove event
						</ActionButton>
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
