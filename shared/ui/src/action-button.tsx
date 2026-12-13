import { Button } from '@kobalte/core/button';
import { omit, Show } from 'solid-js';
import type { JSX } from '@solidjs/web';
import './action-button.css';

type Appearance = {
	variant?: 'primary' | 'secondary' | 'delete';
	filled?: boolean;
	iconOnly?: boolean;
	unstyled?: boolean;
};

type ButtonProps = Omit<
	JSX.ButtonHTMLAttributes<HTMLButtonElement>,
	'disabled' | 'tabindex' | 'type'
> & {
	href?: undefined;
	disabled?: boolean;
	tabindex?: number | string;
	type?: 'button' | 'reset' | 'submit';
};
type LinkProps = JSX.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; type?: undefined };

export function ActionButton(props: Appearance & (ButtonProps | LinkProps)) {
	const others = omit(props, 'variant', 'filled', 'iconOnly', 'unstyled', 'class');
	const variant = () => props.variant ?? 'primary';
	const classes = () =>
		[
			'action-button',
			`action-button--${variant()}`,
			(props.filled ?? variant() === 'primary') && 'action-button--filled',
			props.iconOnly && 'action-button--icon',
			props.class,
		]
			.filter(Boolean)
			.join(' ');

	return (
		<Show
			when={props.href !== undefined}
			fallback={
				<Show
					when={props.unstyled}
					fallback={<Button {...(others as ButtonProps)} class={classes()} />}
				>
					<button type="button" {...(others as ButtonProps)} class={props.class} />
				</Show>
			}
		>
			<a {...(others as LinkProps)} class={props.unstyled ? props.class : classes()} />
		</Show>
	);
}
