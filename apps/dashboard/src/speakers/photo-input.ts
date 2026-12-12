export function attachPhotoInput(field: HTMLElement) {
	const listeners = new AbortController();
	const { signal } = listeners;
	const zone = field.querySelector<HTMLElement>('[data-photo-drop-zone]')!;
	const input = zone.querySelector<HTMLInputElement>('input')!;
	const placeholder = zone.querySelector<HTMLElement>('[data-photo-placeholder]')!;
	const current = zone.querySelector<HTMLImageElement>('[data-current-photo]');
	const preview = zone.querySelector<HTMLImageElement>('[data-selected-photo]')!;
	const filename = field.querySelector<HTMLElement>('[data-photo-name]')!;
	const dropError = field.querySelector<HTMLElement>('#photo-drop-error')!;
	let previewUrl: string | undefined;
	let dragDepth = 0;
	const previewTypes = input.accept.split(',');

	function updateSelection() {
		if (previewUrl) URL.revokeObjectURL(previewUrl);
		const file = input.files?.[0];
		previewUrl = file && previewTypes.includes(file.type) ? URL.createObjectURL(file) : undefined;
		if (previewUrl) preview.src = previewUrl;
		else preview.removeAttribute('src');
		preview.hidden = !previewUrl;
		if (current) current.hidden = Boolean(previewUrl);
		const hasPhoto = Boolean(current || previewUrl);
		zone.toggleAttribute('data-has-photo', hasPhoto);
		placeholder.hidden = hasPhoto;
		filename.textContent = file?.name ?? '';
		filename.hidden = !file;
		dropError.hidden = true;
	}

	input.addEventListener('change', updateSelection, { signal });

	zone.addEventListener(
		'dragenter',
		(event) => {
			if (!event.dataTransfer?.types.includes('Files')) return;
			event.preventDefault();
			dragDepth++;
			zone.setAttribute('data-dragging', '');
		},
		{ signal },
	);
	zone.addEventListener(
		'dragover',
		(event) => {
			if (!event.dataTransfer?.types.includes('Files')) return;
			event.preventDefault();
			event.dataTransfer.dropEffect = 'copy';
		},
		{ signal },
	);
	zone.addEventListener(
		'dragleave',
		() => {
			dragDepth = Math.max(0, dragDepth - 1);
			if (!dragDepth) zone.removeAttribute('data-dragging');
		},
		{ signal },
	);
	zone.addEventListener(
		'drop',
		(event) => {
			const files = event.dataTransfer?.files;
			if (!files?.length && !event.dataTransfer?.types.includes('Files')) return;
			event.preventDefault();
			dragDepth = 0;
			zone.removeAttribute('data-dragging');
			if (files?.length !== 1) {
				dropError.textContent = 'Drop one image at a time.';
				dropError.hidden = false;
				return;
			}
			input.files = files;
			updateSelection();
			input.focus();
		},
		{ signal },
	);
	updateSelection();

	return () => {
		listeners.abort();
		if (previewUrl) URL.revokeObjectURL(previewUrl);
	};
}
