import type { APIRoute } from 'astro';
import { serveSpeakerPhoto } from '../../../../../../worker/lib/serve-speaker-photo';

export const GET: APIRoute = ({ params, url }) => serveSpeakerPhoto(params.speakerId, url);
