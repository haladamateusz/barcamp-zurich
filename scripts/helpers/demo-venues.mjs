import { sqlString } from './local-poll.mjs';

// Fictional venue names with sample locations in the corresponding Zürich neighborhoods.
export const demoVenues = [
	{
		title: 'Atelier am Viadukt',
		street: 'Viaduktstrasse',
		houseNumber: 24,
		zip: '8005',
		latitude: 47.387,
		longitude: 8.525,
	},
	{
		title: 'Glashaus Oerlikon',
		street: 'Hofwiesenstrasse',
		houseNumber: 350,
		zip: '8050',
		latitude: 47.411,
		longitude: 8.542,
	},
	{
		title: 'Halle am Letten',
		street: 'Lettensteg',
		houseNumber: 2,
		zip: '8037',
		latitude: 47.387,
		longitude: 8.537,
	},
	{
		title: 'Limmat Studio',
		street: 'Limmatstrasse',
		houseNumber: 65,
		zip: '8005',
		latitude: 47.385,
		longitude: 8.532,
	},
	{
		title: 'Quartierraum Wiedikon',
		street: 'Birmensdorferstrasse',
		houseNumber: 71,
		zip: '8003',
		latitude: 47.371,
		longitude: 8.521,
	},
	{
		title: 'Werkraum Altstetten',
		street: 'Altstetterstrasse',
		houseNumber: 145,
		zip: '8048',
		latitude: 47.39,
		longitude: 8.485,
	},
	{
		title: 'Zollhaus Studio',
		street: 'Zollstrasse',
		houseNumber: 121,
		zip: '8005',
		latitude: 47.382,
		longitude: 8.534,
	},
];

function mapsUrl({ latitude, longitude }) {
	return sqlString(`https://www.google.com/maps/search/?api=1&query=${latitude}%2C${longitude}`);
}

function streetAddress({ street, houseNumber }) {
	return sqlString(`${street} ${houseNumber}`);
}

export const fillDemoVenues = demoVenues.map(
	(venue) => `UPDATE venues
    SET street = ${streetAddress(venue)},
        city = coalesce(city, 'Zürich'),
        zip = coalesce(zip, ${sqlString(venue.zip)}),
        latitude = coalesce(latitude, ${venue.latitude}),
        longitude = coalesce(longitude, ${venue.longitude}),
        google_maps_url = coalesce(google_maps_url, ${mapsUrl(venue)})
    WHERE title = ${sqlString(venue.title)}
      AND (city IS NULL OR city = 'Zürich')
      AND (street IS NULL OR street IN ('Zürich', ${sqlString(venue.street)}, ${streetAddress(venue)}))`,
);

export const insertDemoVenues = demoVenues.map(
	(venue) => `INSERT INTO venues (title, street, city, zip, latitude, longitude, google_maps_url)
    SELECT ${sqlString(venue.title)}, ${streetAddress(venue)}, 'Zürich', ${sqlString(venue.zip)},
           ${venue.latitude}, ${venue.longitude}, ${mapsUrl(venue)}
    WHERE NOT EXISTS (SELECT 1 FROM venues WHERE title = ${sqlString(venue.title)} AND city = 'Zürich')`,
);
