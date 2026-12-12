import type { EventSummary } from '../../../../shared/dashboard-contracts';
import { Breadcrumbs, type Breadcrumb } from '../layout';

export function EventBreadcrumbs(props: { event?: EventSummary; action?: string }) {
	const items = () => {
		const event = props.event;
		const past = event && event.starts_at < Date.now() / 1000;
		const result: Breadcrumb[] = [
			{ label: 'Events', href: past ? '/events?events=past' : '/events' },
		];
		if (event) result.push({ label: event.title, href: `/events/${event.id}` });
		if (props.action) result.push({ label: props.action });
		return result;
	};
	return <Breadcrumbs items={items()} />;
}
