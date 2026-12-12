import { Route, Router } from '@solidjs/router';
import { render } from 'solid-js/web';
import { EditEvent, NewEvent, RemoveEvent } from './events/event-forms';
import { EventDetails, Events } from './events';
import { DashboardLayout } from './layout';
import { RemoveTalk } from './events/remove-talk';
import { SpeakerPhoto } from './speakers/speaker-photo';
import { SpeakerDetails, Speakers } from './speakers';
import { Venues } from './venues';

// Keep the stylesheet order independent of how the route modules are imported.
import '../../../src/styles/global.css';
import '../../../src/dashboard/switch-track.css';
import '../../../src/dashboard/talk-card.css';
import '../../../src/styles/navbar.css';
import '../../../src/dashboard/breadcrumbs.css';
import '../../../src/styles/confirmation.css';
import '../../../src/dashboard/speaker-photo-form.css';
import '../../../src/dashboard/event-directory.css';
import '../../../src/dashboard/event-form.css';
import '../../../src/dashboard/speaker-directory.css';
import '../../../src/dashboard/speaker-profile.css';
import '../../../src/dashboard/directory.css';
import './styles.css';

function App() {
	return (
		<>
			<a class="skip-link" href="#main">
				Skip to content
			</a>
			<Router root={DashboardLayout}>
				<Route path={['/', '/events']} component={Events} />
				<Route path="/speakers" component={Speakers} />
				<Route path="/speakers/:speakerId" component={SpeakerDetails} />
				<Route path="/speakers/:speakerId/edit" component={() => <SpeakerPhoto />} />
				<Route path="/speakers/:speakerId/edit/remove" component={() => <SpeakerPhoto remove />} />
				<Route path="/venues" component={Venues} />
				<Route path="/events/new" component={NewEvent} />
				<Route path="/events/:eventId" component={EventDetails} />
				<Route path="/events/:eventId/edit" component={EditEvent} />
				<Route path="/events/:eventId/remove" component={RemoveEvent} />
				<Route path="/events/:eventId/talks/:talkId/remove" component={RemoveTalk} />
			</Router>
		</>
	);
}

render(App, document.getElementById('app')!);
