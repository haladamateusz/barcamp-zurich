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
): Promise<T> {
	const response = await fetch(path, { method, body, headers: { Accept: 'application/json' } });
	if (!response.ok) {
		const problem = await response.json().catch(() => undefined);
		throw new DashboardError(response.status, problem?.error);
	}
	return response.status === 204 ? (undefined as T) : response.json();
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
