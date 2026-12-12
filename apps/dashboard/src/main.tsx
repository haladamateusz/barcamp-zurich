import { Route, Router } from '@solidjs/router';
import { render } from 'solid-js/web';
import '../../../src/styles/global.css';
import { EditEvent, NewEvent, RemoveEvent } from './event-forms';
import { EventDetails, Events } from './events';
import { DashboardLayout } from './layout';
import { RemoveTalk } from './remove-talk';
import { SpeakerPhoto } from './speaker-photo';
import { SpeakerDetails, Speakers } from './speakers';
import { Venues } from './venues';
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
