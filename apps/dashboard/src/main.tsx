import { A, Route, Router } from '@solidjs/router';
import { render } from 'solid-js/web';
import '../../../src/styles/global.css';
import { EventDetails, Events } from './events';
import './styles.css';

function App() {
	return (
		<>
			<a class="skip-link" href="#main">
				Skip to content
			</a>
			<Router
				root={(props) => (
					<main
						id="main"
						class="content-container content-container--narrow dashboard"
						tabIndex={-1}
					>
						<nav aria-label="Dashboard navigation">
							<A href="/events">Barcamp Zürich Dashboard</A>
						</nav>
						{props.children}
					</main>
				)}
			>
				<Route path={['/', '/events']} component={Events} />
				<Route path="/events/:eventId" component={EventDetails} />
			</Router>
		</>
	);
}

render(App, document.getElementById('app')!);
