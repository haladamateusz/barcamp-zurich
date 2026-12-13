import { Breadcrumbs, type Breadcrumb } from '@barcamp-zurich/ui/breadcrumbs';

const dashboard: Breadcrumb = { label: 'Dashboard' };

export function DashboardBreadcrumbs(props: { items: readonly Breadcrumb[] }) {
	return <Breadcrumbs items={[dashboard, ...props.items]} />;
}
