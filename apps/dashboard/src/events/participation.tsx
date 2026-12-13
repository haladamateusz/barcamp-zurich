import { Notice } from '@barcamp-zurich/ui/notice';
import { ExternalLink, ExternalLinkIcon } from '@barcamp-zurich/ui/external-link';
import { ActionButton } from '@barcamp-zurich/ui/action-button';
import { ToggleSwitch } from '@barcamp-zurich/ui/toggle-switch';
import { createSignal, For, Show } from 'solid-js';
import type { DashboardEvent } from '../../../../shared/dashboard-contracts';
import { errorMessage, request } from '../api';

const switches = [
	{
		setting: 'talk_submissions_open',
		label: 'Talk submissions',
		path: '/submit-talk',
		linkLabel: 'Open talk submission QR code',
		qrUnavailableMessage: 'Enable talk submissions to be able to access QR code',
	},
	{
		setting: 'voting_open',
		label: 'Voting',
		path: '/vote',
		linkLabel: 'Open voting QR code',
		qrUnavailableMessage: 'Enable voting to be able to access QR code',
	},
] as const;

export function Participation(props: {
	event: DashboardEvent;
	canChange: boolean;
	websiteOrigin: string;
}) {
	const [values, setValues] = createSignal<Partial<DashboardEvent>>({});
	const [pending, setPending] = createSignal('');
	const [error, setError] = createSignal('');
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
			<h2 class="dashboard-section-heading" id="participation-heading">
				Participation controls
			</h2>
			<Show when={error()}>
				<Notice role="alert" tone="error" variant="inline">
					{error()}
				</Notice>
			</Show>
			<div class="participation-switches">
				<For each={switches}>
					{(control) => {
						const { setting, label, path } = control;
						const value = () => values()[setting] ?? props.event[setting];
						const formLink = () => {
							const event = props.event;
							return event.public === 1 && event.poll_id && value() === 1
								? new URL(`${path}/${event.poll_id}`, props.websiteOrigin).href
								: undefined;
						};
						const formName = label.toLowerCase();
						const reason = () =>
							!props.canChange
								? `${label} can’t be changed for past events.`
								: value() === null
									? 'No poll attached'
									: undefined;
						const reasonId = `${setting}-reason`;
						return (
							<div>
								<div class="participation-row">
									<span class="participation-label">
										<Show
											when={formLink()}
											fallback={
												<>
													{label}
													{'\u00a0'}
													<span
														class="participation-form-unavailable"
														title={`Enable ${formName} to be able to access ${formName} url`}
													>
														<ExternalLinkIcon class="participation-form-icon" />
													</span>
												</>
											}
										>
											{(link) => (
												<ExternalLink href={link()} newTab rel="noopener noreferrer">
													{label}
												</ExternalLink>
											)}
										</Show>
										<span class="switch-state">
											{value() === null ? 'No poll attached' : value() === 1 ? 'Open' : 'Closed'}
										</span>
									</span>
									<Show
										when={formLink()}
										fallback={
											<span
												class="participation-qr"
												aria-disabled="true"
												role="link"
												aria-label={control.linkLabel}
												title={control.qrUnavailableMessage}
											>
												<QrIcon />
											</span>
										}
									>
										{(link) => (
											<ActionButton
												unstyled
												class="participation-qr"
												href={`${link()}/qr`}
												target="_blank"
												rel="noopener noreferrer"
												aria-label={control.linkLabel}
												title={control.linkLabel}
											>
												<QrIcon />
											</ActionButton>
										)}
									</Show>
									<ToggleSwitch
										class="participation-toggle"
										label={label}
										checked={value() === 1}
										disabled={!!reason()}
										busy={!reason() && !!pending()}
										title={props.canChange ? undefined : reason()}
										descriptionId={reason() ? reasonId : undefined}
										onChange={(checked) => void toggle(setting, checked)}
									/>
								</div>
								<Show when={reason()}>
									<span class="visually-hidden" id={reasonId}>
										{reason()}
									</span>
								</Show>
							</div>
						);
					}}
				</For>
			</div>
		</section>
	);
}

function QrIcon() {
	return (
		<svg
			width="20"
			height="20"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="1.75"
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"
		>
			<rect x="3" y="3" width="6" height="6" rx="1" />
			<rect x="15" y="3" width="6" height="6" rx="1" />
			<rect x="3" y="15" width="6" height="6" rx="1" />
			<path d="M15 15h2v2h-2zM21 15v3M15 21h3v-2h3v2M12 3v3M3 12h3M12 9v3h3M9 12v3M12 18v3M18 12h3" />
		</svg>
	);
}
