export {};

interface Turnstile {
	render(
		container: HTMLElement,
		options: {
			sitekey: string;
			action: string;
			cData: string;
			size: 'compact' | 'normal';
			'response-field': false;
			callback(token: string): void;
			'expired-callback'(): void;
			'error-callback'(): void;
		},
	): string;
	reset(widgetId: string): void;
}

function retryDelay(header: string | null) {
	const delay =
		header && /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header ?? '') - Date.now();
	return Number.isFinite(delay) ? Math.max(0, delay) : 60_000;
}

const form = document.querySelector<HTMLFormElement>('#talk-form');
const main = form?.closest('main');
const formFields = document.querySelector<HTMLElement>('#talk-fields');
const container = document.querySelector<HTMLElement>('#talk-verification');
const status = document.querySelector<HTMLElement>('#talk-status');
const submissionError = document.querySelector<HTMLElement>('#talk-error');
const success = document.querySelector<HTMLElement>('#talk-success');
const closed = document.querySelector<HTMLElement>('#talk-closed');
const retryMessage = document.querySelector<HTMLElement>('#talk-retry');
const retryCountdown = document.querySelector<HTMLElement>('#talk-retry-countdown');
const heading = document.querySelector<HTMLHeadingElement>('#talk-heading');
const headingLabel = heading?.querySelector('span');

if (
	form &&
	main &&
	formFields &&
	container &&
	status &&
	submissionError &&
	success &&
	closed &&
	retryMessage &&
	retryCountdown &&
	heading &&
	headingLabel
) {
	const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
	const key = form.querySelector<HTMLInputElement>('input[name="submission_key"]')!.value;
	const title = form.querySelector<HTMLInputElement>('#title')!;
	const speaker = form.querySelector<HTMLInputElement>('#speaker')!;
	const fields = ['title', 'speaker', 'company', 'social'] as const;
	let token = '';
	let sending = false;
	let retryAt = 0;
	let retryTimer: number | undefined;
	let widgetId: string;
	let turnstile: Turnstile;

	const canSubmit = () =>
		!sending &&
		!form.hidden &&
		performance.now() >= retryAt &&
		!!token &&
		!!title.value.trim() &&
		!!speaker.value.trim();
	const updateSubmitButton = () => {
		button.disabled = !canSubmit();
		container.hidden = formFields.hidden && !!token;
		if (formFields.hidden && performance.now() >= retryAt) {
			retryCountdown.textContent = token ? 'Try again now.' : 'Complete verification to try again.';
		}
	};

	const setRetryView = (active: boolean) => {
		formFields.hidden = active;
		retryMessage.hidden = !active;
		form.classList.toggle('is-rate-limited', active);
		heading.classList.toggle('is-rate-limited', active);
		main.classList.toggle('content-container--outcome', active);
		headingLabel.textContent = active ? 'Too many requests.' : 'Submit a talk';
		button.textContent = active ? 'Submit talk again' : 'Submit talk';
	};

	const showOutcome = (outcome: HTMLElement) => {
		heading.hidden = true;
		form.hidden = true;
		outcome.hidden = false;
		main.classList.add('content-container--outcome');
		outcome.querySelector('h1')?.focus();
	};

	const updateCountdown = () => {
		const remaining = Math.max(0, retryAt - performance.now());
		const seconds = Math.ceil(remaining / 1000);
		if (seconds) {
			retryCountdown.textContent = `Try again in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.`;
			retryTimer = window.setTimeout(updateCountdown, remaining - (seconds - 1) * 1000);
		}
		updateSubmitButton();
	};

	const showWidgetError = () => {
		token = '';
		updateSubmitButton();
		if (!sending && !submissionError.textContent) {
			submissionError.textContent =
				'Verification couldn’t load. Check your connection or reload the page.';
		}
	};

	const script = document.createElement('script');
	script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
	script.addEventListener('error', showWidgetError);
	script.addEventListener('load', () => {
		try {
			const api = (window as Window & { turnstile?: Turnstile }).turnstile;
			if (!api) {
				showWidgetError();
				return;
			}
			turnstile = api;
			widgetId = turnstile.render(container, {
				sitekey: container.dataset.sitekey!,
				action: container.dataset.action!,
				cData: key,
				size: container.clientWidth < 300 ? 'compact' : 'normal',
				'response-field': false,
				callback(value) {
					token = value;
					updateSubmitButton();
				},
				'expired-callback'() {
					token = '';
					updateSubmitButton();
					turnstile.reset(widgetId);
				},
				'error-callback': showWidgetError,
			});
		} catch {
			showWidgetError();
		}
	});
	document.head.appendChild(script);
	form.addEventListener('input', updateSubmitButton);
	form.addEventListener('change', updateSubmitButton);

	for (const name of fields) {
		const input = form.querySelector<HTMLInputElement>('#' + name)!;
		input.addEventListener('input', () => {
			input.removeAttribute('aria-invalid');
			input.removeAttribute('aria-describedby');
			form.querySelector<HTMLElement>('#' + name + '-error')!.hidden = true;
		});
	}

	form.addEventListener('submit', async (event) => {
		event.preventDefault();
		if (!canSubmit()) return;

		const body = new URLSearchParams();
		for (const [name, value] of new FormData(form)) {
			if (typeof value === 'string') body.set(name, value);
		}
		body.set('cf-turnstile-response', token);
		sending = true;
		updateSubmitButton();
		submissionError.textContent = '';
		status.textContent = 'Submitting your talk…';
		let rateLimited = false;

		try {
			const response = await fetch(form.action, {
				method: 'POST',
				body,
				signal: AbortSignal.timeout(15_000),
			});
			clearTimeout(retryTimer);
			if (response.status === 429) {
				rateLimited = true;
				retryAt = performance.now() + retryDelay(response.headers.get('Retry-After'));
				setRetryView(true);
				updateCountdown();
				heading.focus();
				return;
			}
			if (formFields.hidden) setRetryView(false);

			if (response.status === 201 || response.status === 204) {
				showOutcome(success);
				return;
			}

			const result: {
				code?: string;
				message: string;
				fields?: Partial<Record<(typeof fields)[number], string>>;
			} = await response.json();
			if (response.status === 409 && result.code === 'submissions_closed') {
				showOutcome(closed);
				return;
			}
			submissionError.textContent = result.message;
			let firstInvalid: HTMLInputElement | undefined;
			for (const name of fields) {
				const text = result.fields?.[name];
				if (!text) continue;
				const input = form.querySelector<HTMLInputElement>('#' + name)!;
				const error = form.querySelector<HTMLElement>('#' + name + '-error')!;
				error.textContent = text;
				error.hidden = false;
				input.setAttribute('aria-invalid', 'true');
				input.setAttribute('aria-describedby', error.id);
				firstInvalid ??= input;
			}
			(firstInvalid ?? submissionError).focus();
		} catch {
			clearTimeout(retryTimer);
			if (formFields.hidden) setRetryView(false);
			submissionError.textContent = 'We couldn’t confirm your submission. Please try again.';
			submissionError.focus();
		} finally {
			status.textContent = '';
			sending = false;
			// Rate-limited requests are rejected before their Turnstile token is verified.
			if (!rateLimited) token = '';
			updateSubmitButton();
			if (!form.hidden && !rateLimited) turnstile.reset(widgetId);
		}
	});
}
