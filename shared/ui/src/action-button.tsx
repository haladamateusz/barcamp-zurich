import { Button } from '@kobalte/core/button';
import { omit } from 'solid-js';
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

	if (others.href !== undefined) {
		return <a {...others} class={props.unstyled ? props.class : classes()} />;
	}
	if (props.unstyled) return <button type="button" {...others} class={props.class} />;
	return <Button {...others} class={classes()} />;
}
