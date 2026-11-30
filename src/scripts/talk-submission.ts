export {};

interface Turnstile {
	render(container: HTMLElement, options: {
		sitekey: string;
		action: string;
		cData: string;
		size: 'compact' | 'normal';
		'response-field': false;
		callback(token: string): void;
		'expired-callback'(): void;
		'error-callback'(): void;
	}): string;
	reset(widgetId: string): void;
}

const form = document.querySelector<HTMLFormElement>('#talk-form');
const container = document.querySelector<HTMLElement>('#talk-verification');
const status = document.querySelector<HTMLElement>('#talk-status');
const success = document.querySelector<HTMLElement>('#talk-success');

if (form && container && status && success) {
	const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
	const key = form.querySelector<HTMLInputElement>('input[name="submission_key"]')!.value;
	const fields = ['title', 'speaker', 'social'] as const;
	let token = '';
	let sending = false;
	let widgetId: string;
	let turnstile: Turnstile;

	const showWidgetError = () => {
		token = '';
		button.disabled = true;
		if (!sending && !status.textContent) {
			status.textContent = 'Verification couldn’t load. Check your connection or reload the page.';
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
					button.disabled = sending;
				},
				'expired-callback'() {
					token = '';
					button.disabled = true;
					turnstile.reset(widgetId);
				},
				'error-callback': showWidgetError,
			});
		} catch {
			showWidgetError();
		}
	});
	document.head.appendChild(script);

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
		if (sending || !token) return;

		const body = new URLSearchParams();
		for (const [name, value] of new FormData(form)) {
			if (typeof value === 'string') body.set(name, value);
		}
		body.set('cf-turnstile-response', token);
		sending = button.disabled = true;
		status.textContent = 'Submitting your talk…';

		try {
			const response = await fetch(form.action, {
				method: 'POST', body, signal: AbortSignal.timeout(15_000),
			});
			if (response.status === 201 || response.status === 204) {
				form.hidden = true;
				success.hidden = false;
				success.querySelector('h2')?.focus();
				return;
			}

			const result: { message: string; fields?: Partial<Record<(typeof fields)[number], string>> } =
				await response.json();
			status.textContent = result.message;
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
			(firstInvalid ?? status).focus();
		} catch {
			status.textContent = 'We couldn’t confirm your submission. Please try again.';
			status.focus();
		} finally {
			sending = false;
			token = '';
			if (!form.hidden) turnstile.reset(widgetId);
		}
	});
}
