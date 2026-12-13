import { FileField, useFileFieldContext, type Details } from '@kobalte/core/file-field';
import { createEffect, createSignal, createUniqueId, Show } from 'solid-js';
import { EventIcon } from './event-icon';
import './photo-uploader.css';
import { Notice } from './notice';

function SelectedPhoto(props: { visible: boolean }) {
	const { acceptedFiles } = useFileFieldContext();
	const source = () => acceptedFiles[0]?.source;
	createEffect(source, (url) => {
		if (url) return () => URL.revokeObjectURL(url);
	});
	return (
		<img
			class="photo-preview"
			data-selected-photo=""
			src={source()}
			alt=""
			hidden={!props.visible}
		/>
	);
}

export function PhotoUploader(props: {
	name: string;
	accept: string;
	hint: string;
	currentPhoto?: string | null;
	error?: string;
	maxBytes?: number;
	required?: boolean;
}) {
	const id = `photo-upload-${createUniqueId()}`;
	const [filename, setFilename] = createSignal('');
	const [selectionError, setSelectionError] = createSignal('');
	const [dragging, setDragging] = createSignal(false);
	const hasPhoto = () => Boolean(filename() || props.currentPhoto);
	let input!: HTMLInputElement;
	let multipleDrop = false;

	function syncSelection({ acceptedFiles, rejectedFiles }: Details) {
		multipleDrop = false;
		const file = acceptedFiles[0];
		const errors = rejectedFiles.flatMap((rejection) => rejection.errors);
		if (errors.includes('TOO_MANY_FILES')) {
			setSelectionError('Drop one image at a time.');
			return;
		}
		setSelectionError(
			errors.includes('FILE_TOO_LARGE')
				? 'The photo exceeds the file size limit.'
				: errors.length
					? 'Choose a supported image type.'
					: '',
		);
		setFilename(file?.name ?? '');
		if (!file) {
			input.value = '';
		} else if (input.files?.[0] !== file) {
			// Kobalte tracks dropped files separately from the native form control.
			const transfer = new DataTransfer();
			transfer.items.add(file);
			input.files = transfer.files;
		}
	}

	return (
		<FileField
			class="photo-field"
			accept={props.accept}
			maxFileSize={props.maxBytes}
			required={props.required}
			validate={() => (multipleDrop ? ['TOO_MANY_FILES'] : null)}
			onFileChange={syncSelection}
		>
			<FileField.Dropzone
				class="photo-drop-zone"
				data-photo-drop-zone=""
				data-has-photo={hasPhoto() ? '' : undefined}
				data-photo-dragging={dragging() ? '' : undefined}
				role="presentation"
				tabindex={-1}
				aria-label=""
				onDragOver={(event) => setDragging(Boolean(event.dataTransfer?.types.includes('Files')))}
				onDragLeave={(event) => {
					if (
						!(event.relatedTarget instanceof Node) ||
						!event.currentTarget.contains(event.relatedTarget)
					) {
						setDragging(false);
					}
				}}
				onDrop={(event) => {
					setDragging(false);
					multipleDrop = (event.dataTransfer?.files.length ?? 0) > 1;
					if (event.dataTransfer?.files.length === 1) input.focus();
				}}
			>
				<div class="photo-placeholder" hidden={hasPhoto()}>
					<span class="photo-icon">
						<EventIcon name="photo" />
					</span>
					<strong class="photo-choose">Choose photo</strong>
					<p>or drag it here</p>
					<p class="photo-hint">{props.hint}</p>
				</div>
				<Show when={props.currentPhoto}>
					{(src) => (
						<img
							class="photo-preview"
							data-current-photo=""
							src={src()}
							alt=""
							hidden={Boolean(filename())}
						/>
					)}
				</Show>
				<SelectedPhoto visible={Boolean(filename())} />
				<FileField.HiddenInput
					name={props.name}
					aria-label="Choose photo"
					aria-describedby={`${id}-hint${selectionError() ? ` ${id}-selection-error` : ''}${props.error ? ` ${id}-error` : ''}`}
					onClick={(event) => event.stopPropagation()}
					onKeyDown={(event) => event.stopPropagation()}
					ref={(element) => {
						input = element;
					}}
					style={{
						inset: '0',
						width: '100%',
						height: '100%',
						clip: 'auto',
						'clip-path': 'none',
						margin: '0',
					}}
				/>
				<p class="photo-upload-hint" aria-hidden="true">
					<EventIcon name="upload" />
					<span>Click on the image to upload new</span>
				</p>
			</FileField.Dropzone>
			<p class="photo-filename" role="status" hidden={!filename()}>
				{filename()}
			</p>
			<span class="photo-accessible-hint" id={`${id}-hint`}>
				{props.hint}
			</span>
			<Notice
				class="photo-error"
				tone="error"
				variant="inline"
				id={`${id}-selection-error`}
				role="alert"
				hidden={!selectionError()}
			>
				{selectionError()}
			</Notice>
			<Show when={props.error}>
				<Notice class="photo-error" tone="error" variant="inline" id={`${id}-error`} role="alert">
					{props.error}
				</Notice>
			</Show>
		</FileField>
	);
}
