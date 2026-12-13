import { Notice } from '@barcamp-zurich/ui/notice';
import { ActionButton } from '@barcamp-zurich/ui/action-button';
import { useNavigate, useParams } from '@solidjs/router';
import { createSignal, Match, Show, Switch } from 'solid-js';
import type {
	EventResponse,
	EventSummary,
	EventTalk,
} from '../../../../shared/dashboard-contracts';
import { createDashboardQuery, DashboardError, errorMessage, request } from '../api';
import { EventBreadcrumbs } from './event-breadcrumbs';
import { DashboardOutcome, DashboardUnavailable } from '../components/outcome';

function RemoveTalkForm(props: { event: EventSummary; talk: EventTalk }) {
	const navigate = useNavigate();
	const [pending, setPending] = createSignal(false);
	const [error, setError] = createSignal('');
	const eventHref = () => `/events/${props.event.id}`;

	async function remove(event: SubmitEvent) {
		event.preventDefault();
		if (pending()) return;
		setPending(true);
		setError('');
		try {
			const id = props.talk.id;
			await request<void>(
				`/api${eventHref()}/talks/${id}`,
				'DELETE',
				new URLSearchParams({ confirm: id }),
			);
			navigate(`${eventHref()}#talks-heading`, { replace: true });
		} catch (cause) {
			setError(errorMessage(cause, 'The talk could not be removed. Try again.'));
		} finally {
			setPending(false);
		}
	}

	return (
		<DashboardOutcome title="Remove talk" destructive>
			<p>
				Permanently remove <strong>{props.talk.title}</strong>?<br />
				This also deletes any votes for this talk.
			</p>
			<Show when={error()}>
				<Notice role="alert" tone="error" variant="inline">
					{error()}
				</Notice>
			</Show>
			<form class="confirmation-actions" onSubmit={remove}>
				<ActionButton variant="secondary" href={`${eventHref()}#talks-heading`}>
					Cancel
				</ActionButton>
				<ActionButton variant="delete" filled type="submit" disabled={pending()}>
					Remove talk
				</ActionButton>
			</form>
		</DashboardOutcome>
	);
}

export function RemoveTalk() {
	const params = useParams();
	const details = createDashboardQuery<EventResponse>(
		() => `/api/events/${encodeURIComponent(params.eventId!)}`,
	);
	return (
		<Switch>
			<Match when={details.loading}>
				<EventBreadcrumbs action="Remove talk" />
				<p role="status">Loading talk…</p>
			</Match>
			<Match when={details.error}>
				<EventBreadcrumbs action="Remove talk" />
				<DashboardUnavailable
					title={
						details.error instanceof DashboardError && details.error.status === 404
							? 'Event not found'
							: 'Talk unavailable'
					}
					error={details.error}
					message="The talk could not be loaded."
					back={{ href: '/events', label: 'Back to events' }}
				/>
			</Match>
			<Match when={details.data}>
				{(result) => (
					<>
						<EventBreadcrumbs event={result().event} action="Remove talk" />
						<Show
							when={result().talks.find(({ id }) => id === params.talkId?.toLowerCase())}
							fallback={
								<DashboardOutcome title="Talk not found">
									<ActionButton href={`/events/${result().event.id}#talks-heading`}>
										Back to event
									</ActionButton>
								</DashboardOutcome>
							}
						>
							{(talk) => <RemoveTalkForm event={result().event} talk={talk()} />}
						</Show>
					</>
				)}
			</Match>
		</Switch>
	);
}
