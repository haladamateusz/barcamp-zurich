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
