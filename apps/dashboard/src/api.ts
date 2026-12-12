import { createEffect, createSignal } from 'solid-js';

export class DashboardError extends Error {
	constructor(
		readonly status: number,
		readonly detail?: string,
	) {
		super(detail ?? `Dashboard request returned ${status}`);
	}
}

export async function request<T>(
	path: string,
	method = 'GET',
	body?: URLSearchParams | FormData,
	signal?: AbortSignal,
): Promise<T> {
	const response = await fetch(path, {
		method,
		body,
		signal,
		headers: { Accept: 'application/json' },
	});
	if (!response.ok) {
		const problem = await response.json().catch(() => undefined);
		throw new DashboardError(response.status, problem?.error);
	}
	return response.status === 204 ? (undefined as T) : response.json();
}

export function createDashboardQuery<T>(path: string | (() => string)) {
	const [state, setState] = createSignal<{ loading: boolean; data?: T; error?: unknown }>({
		loading: true,
	});

	createEffect(
		() => (typeof path === 'string' ? path : path()),
		(url) => {
			const controller = new AbortController();
			setState({ loading: true });
			void request<T>(url, 'GET', undefined, controller.signal).then(
				(data) => {
					if (!controller.signal.aborted) setState({ loading: false, data });
				},
				(error: unknown) => {
					if (!controller.signal.aborted) setState({ loading: false, error });
				},
			);
			return () => controller.abort();
		},
	);

	return {
		get loading() {
			return state().loading;
		},
		get data() {
			return state().data;
		},
		get error() {
			return state().error;
		},
	};
}

export function errorMessage(error: unknown, fallback: string) {
	if (!(error instanceof DashboardError)) return fallback;
	if (error.detail) return error.detail;
	if (error.status === 403) return 'Sign in with a maintainer account to continue.';
	if (error.status === 404) return 'Event not found.';
	return fallback;
}

export function submitValues(form: HTMLFormElement) {
	const values = new URLSearchParams();
	for (const [key, value] of new FormData(form)) {
		if (typeof value === 'string') values.append(key, value);
	}
	return values;
}
