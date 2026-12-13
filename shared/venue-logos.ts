export const venueLogoPath = '/venue-logos/';
export type VenueLogoTheme = 'light' | 'dark';

const venueLogoFile = new RegExp(
	`^${venueLogoPath.replaceAll('/', '\\/')}(.+)-(light|dark)\\.svg$`,
);

export function isVenueLogoUrl(logoUrl: string | null | undefined): logoUrl is string {
	return Boolean(logoUrl?.startsWith(venueLogoPath) && logoUrl.length > venueLogoPath.length);
}

export function venueLogoUrls(logoUrl: string) {
	return {
		light: `${logoUrl}-light.svg`,
		dark: `${logoUrl}-dark.svg`,
	};
}

export function venueLogoKey(logoUrl: string, theme: VenueLogoTheme) {
	if (!isVenueLogoUrl(logoUrl)) {
		throw new Error('Venue logos must use the /venue-logos/ path.');
	}
	return `${logoUrl.slice(venueLogoPath.length)}-${theme}.svg`;
}

export function parseVenueLogoPath(pathname: string) {
	const match = venueLogoFile.exec(pathname);
	if (!match) return null;
	const [, stem, theme] = match;
	if (!stem || (theme !== 'light' && theme !== 'dark')) return null;
	const logoUrl = `${venueLogoPath}${stem}`;
	return {
		logoUrl,
		theme,
		key: venueLogoKey(logoUrl, theme),
	};
}
