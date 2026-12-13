export interface EventSummary {
	id: string;
	title: string;
	starts_at: number;
	venue: string;
	address: string;
	public: number;
}

export interface DashboardEvent extends EventSummary {
	venue_id: string;
	talk_submissions_open: number;
	poll_id: string | null;
	voting_open: number | null;
}

export interface EventsResponse {
	events: EventSummary[];
	websiteOrigin: string;
}

export interface EventResponse {
	event: DashboardEvent;
	talks: EventTalk[];
	liveUntil: number | null;
	canChangeParticipation: boolean;
	websiteOrigin: string;
}

export interface EventTalk {
	id: string;
	title: string;
	speaker_id: string;
	speaker_name: string;
	presented: 0 | 1;
	allow_talk_publication: 0 | 1;
	allow_photo_publication: 0 | 1;
	speaker_photo_url: string | null;
	speaker_photo_exists: boolean;
	speaker_photo_upload_allowed: 0 | 1;
}

export interface VenueOption {
	id: string;
	title: string;
	address: string;
	logo_url: string | null;
}

export interface EventSaved {
	id: string;
}

export interface EventRemoved {
	past: boolean;
}

export interface DashboardSession {
	maskedEmail?: string;
	websiteOrigin: string;
}

export interface SpeakerSummary {
	id: string;
	name: string;
	talk_count: number;
	photo_url: string | null;
	photo_version: string | null;
}

export interface SpeakerProfile {
	id: string;
	name: string;
	company: string | null;
	social: string | null;
	photo_url: string | null;
	photo_version: string | null;
	photo_allowed: 0 | 1;
}

export interface SpeakerTalk {
	title: string;
	event_title: string;
}

export interface SpeakerPage {
	speakers: SpeakerSummary[];
	next: { name: string; id: string } | null;
}

export interface SpeakerProfileResponse {
	speaker: SpeakerProfile;
	talks: SpeakerTalk[];
	websiteOrigin: string;
}

export interface SpeakerForPhoto {
	id: string;
	name: string;
	photo_url: string | null;
	photo_version: string | null;
	allow_photo_publication: 0 | 1;
	photo_allowed: 0 | 1;
}
