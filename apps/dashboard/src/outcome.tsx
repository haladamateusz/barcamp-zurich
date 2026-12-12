import { A } from '@solidjs/router';
import type { ParentProps } from 'solid-js';
import { eventIconPaths } from '../../../src/lib/event-icons';
import { errorMessage } from './api';
import '../../../src/styles/confirmation.css';

export function DashboardOutcome(props: ParentProps<{ title: string; destructive?: boolean }>) {
	return (
		<section class="confirmation dashboard-outcome" aria-labelledby="outcome-heading">
			<svg
				classList={{ 'destructive-icon': props.destructive }}
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="1.4"
				aria-hidden="true"
			>
				<circle cx="12" cy="12" r="10" />
				<path
					d={props.destructive ? eventIconPaths.trash : 'm8 8 8 8m0-8-8 8'}
					transform={props.destructive ? 'translate(6 6) scale(.5)' : undefined}
					stroke-width={props.destructive ? '2.4' : undefined}
					stroke-linecap="round"
					stroke-linejoin="round"
				/>
			</svg>
			<h1 class="page-heading" id="outcome-heading">
				{props.title}
			</h1>
			{props.children}
		</section>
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
			<p role="alert">{errorMessage(props.error, props.message)}</p>
			{props.back && (
				<A class="dashboard-action" href={props.back.href}>
					{props.back.label}
				</A>
			)}
		</DashboardOutcome>
	);
}
