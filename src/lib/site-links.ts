export const meetupGroupUrl = 'https://www.meetup.com/barcamp-zurich/';
export const meetupEventsUrl = `${meetupGroupUrl}events/`;
export const linkedInUrl = 'https://www.linkedin.com/company/barcamp-zurich';

export const attendanceLinks = {
	rsvp: { href: meetupEventsUrl, label: 'RSVP on Meetup' },
	follow: { href: meetupGroupUrl, label: 'Follow on Meetup' },
};

export type AttendanceLink = (typeof attendanceLinks)[keyof typeof attendanceLinks];
