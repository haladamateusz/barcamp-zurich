async function readFormBody(request: Request, maxBytes: number) {
	if (!request.body) return null;

	const reader = request.body.getReader();
	const buffer = new Uint8Array(maxBytes);
	let length = 0;

	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			if (length + value.length > buffer.length) {
				await reader.cancel();
				return null;
			}
			buffer.set(value, length);
			length += value.length;
		}
	} finally {
		reader.releaseLock();
	}

	return buffer.subarray(0, length);
}

export async function readUrlEncodedForm(
	request: Request,
	maxBytes: number,
	repeatedField?: string,
) {
	const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
	if (type !== 'application/x-www-form-urlencoded') return null;
	const body = await readFormBody(request, maxBytes);
	if (!body) return null;

	const fields = new URLSearchParams(new TextDecoder().decode(body));
	for (const field of fields.keys()) {
		if (field !== repeatedField && fields.getAll(field).length !== 1) return null;
	}
	return fields;
}

export async function readMultipartForm(request: Request, maxBytes: number) {
	const contentType = request.headers.get('content-type');
	if (contentType?.split(';')[0].trim().toLowerCase() !== 'multipart/form-data') return null;
	const body = await readFormBody(request, maxBytes);
	if (!body) return null;

	try {
		return await new Response(body, { headers: { 'Content-Type': contentType } }).formData();
	} catch {
		return null;
	}
}
