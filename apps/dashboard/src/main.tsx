import { createRouter } from '@solidjs/router';
import { render } from '@solidjs/web';
import { EditEvent, NewEvent, RemoveEvent } from './events/event-forms';
import { EventDetails, Events } from './events';
import { DashboardLayout } from './layout';
import { RemoveTalk } from './events/remove-talk';
import { SpeakerPhoto } from './speakers/speaker-photo';
import { SpeakerDetails, Speakers } from './speakers';
import { Venues } from './venues';

// Keep the stylesheet order independent of how the route modules are imported.
import '../../../shared/styles/global.css';
import './styles/switch-track.css';
import './styles/talk-card.css';
import '../../../shared/styles/navbar.css';
import './styles/breadcrumbs.css';
import '../../../shared/styles/confirmation.css';
import './styles/speaker-photo-form.css';
import './styles/event-directory.css';
import './styles/event-form.css';
import './styles/speaker-directory.css';
import './styles/speaker-profile.css';
import './styles/directory.css';
import './styles/dashboard.css';

const Router = createRouter({
	routes: [
		{ path: ['/', '/events'], component: Events },
		{ path: '/speakers', component: Speakers },
		{ path: '/speakers/:speakerId', component: SpeakerDetails },
		{ path: '/speakers/:speakerId/edit', component: () => <SpeakerPhoto /> },
		{ path: '/speakers/:speakerId/edit/remove', component: () => <SpeakerPhoto remove /> },
		{ path: '/venues', component: Venues },
		{ path: '/events/new', component: NewEvent },
		{ path: '/events/:eventId', component: EventDetails },
		{ path: '/events/:eventId/edit', component: EditEvent },
		{ path: '/events/:eventId/remove', component: RemoveEvent },
		{ path: '/events/:eventId/talks/:talkId/remove', component: RemoveTalk },
	],
});

function App() {
	return (
		<>
			<a class="skip-link" href="#main">
				Skip to content
			</a>
			<Router>{(props) => <DashboardLayout {...props} />}</Router>
		</>
	);
}

render(App, document.getElementById('app')!);
