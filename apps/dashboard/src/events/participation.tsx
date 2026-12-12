import { createSignal, For, Show } from 'solid-js';
import type { DashboardEvent } from '../../../../shared/dashboard-contracts';
import { errorMessage, request } from '../api';

const switches = [
	{
		setting: 'talk_submissions_open',
		label: 'Talk submissions',
		path: '/submit-talk',
		linkLabel: 'Open talk submission page',
	},
	{ setting: 'voting_open', label: 'Voting', path: '/vote', linkLabel: 'Open voting page' },
] as const;

export function Participation(props: {
	event: DashboardEvent;
	canChange: boolean;
	websiteOrigin: string;
}) {
	const [values, setValues] = createSignal<Partial<DashboardEvent>>({});
	const [pending, setPending] = createSignal('');
	const [error, setError] = createSignal('');
	const participationLink = ({ setting, path }: (typeof switches)[number]) => {
		const event = props.event;
		return event.public === 1 && event.poll_id && (values()[setting] ?? event[setting]) === 1
			? new URL(`${path}/${event.poll_id}`, props.websiteOrigin).href
			: undefined;
	};

	async function toggle(setting: (typeof switches)[number]['setting'], enabled: boolean) {
		if (pending()) return;
		setPending(setting);
		setError('');
		try {
			await request<void>(
				`/api/events/${props.event.id}/settings`,
				'PATCH',
				new URLSearchParams({ [setting]: enabled ? '1' : '0' }),
			);
			setValues((previous) => ({ ...previous, [setting]: enabled ? 1 : 0 }));
		} catch (cause) {
			setError(errorMessage(cause, 'The switch could not be saved. Try again.'));
		} finally {
			setPending('');
		}
	}

	return (
		<section class="participation-controls" aria-labelledby="participation-heading">
			<h2 id="participation-heading">Participation controls</h2>
			<Show when={error()}>
				<p role="alert">{error()}</p>
			</Show>
			<div class="participation-switches">
				<For each={switches}>
					{({ setting, label }) => {
						const value = () => values()[setting] ?? props.event[setting];
						const reason = () =>
							!props.canChange
								? `${label} can’t be changed for past events.`
								: value() === null
									? 'No poll attached'
									: undefined;
						const reasonId = `${setting}-reason`;
						return (
							<div>
								<button
									type="button"
									role="switch"
									aria-checked={value() === 1}
									aria-label={label}
									aria-disabled={reason() || pending() ? true : undefined}
									data-saving={!reason() && pending() ? '' : undefined}
									aria-describedby={reason() ? reasonId : undefined}
									onClick={() => {
										if (!reason()) void toggle(setting, value() !== 1);
									}}
								>
									<span aria-hidden="true">
										{label}
										<span class="switch-state">
											{value() === null ? 'No poll attached' : value() === 1 ? 'Open' : 'Closed'}
										</span>
									</span>
									<span class="switch-track" aria-hidden="true"></span>
								</button>
								<Show when={reason() && value() !== null}>
									<p class="switch-state" id={reasonId}>
										{reason()}
									</p>
								</Show>
								<Show when={reason() && value() === null}>
									<span class="visually-hidden" id={reasonId}>
										{reason()}
									</span>
								</Show>
							</div>
						);
					}}
				</For>
			</div>
			<For each={switches}>
				{(control) => (
					<Show when={participationLink(control)}>
						{(link) => (
							<a class="dashboard-action dashboard-action--secondary" href={link()}>
								{control.linkLabel}
							</a>
						)}
					</Show>
				)}
			</For>
		</section>
	);
}
