import { DashboardError } from '../api';
import { DashboardUnavailable } from '../components/outcome';
import { EventBreadcrumbs } from './event-breadcrumbs';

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
