import { Notice } from '@barcamp-zurich/ui/notice';
import { ActionButton } from '@barcamp-zurich/ui/action-button';
import type { ParentProps } from 'solid-js';
import { Confirmation } from '@barcamp-zurich/ui/confirmation';
import { errorMessage } from '../api';

export function DashboardOutcome(props: ParentProps<{ title: string; destructive?: boolean }>) {
	return (
		<Confirmation
			class="dashboard-outcome"
			heading={props.title}
			icon={props.destructive ? 'trash' : 'x'}
		>
			{props.children}
		</Confirmation>
	);
}

export function DashboardUnavailable(props: {
	title: string;
	error: unknown;
	message: string;
	back?: { href: string; label: string };
}) {
	return (
		<DashboardOutcome title={props.title}>
			<Notice role="alert" tone="error" variant="inline">
				{errorMessage(props.error, props.message)}
			</Notice>
			{props.back && <ActionButton href={props.back.href}>{props.back.label}</ActionButton>}
		</DashboardOutcome>
	);
}
