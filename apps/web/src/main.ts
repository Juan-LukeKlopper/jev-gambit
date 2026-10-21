/**
 * The entry point.
 *
 * Everything is wired together here: the API client, the state container,
 * the DOM interface and the board scene. The API base URL comes from
 * `VITE_API_BASE_URL` and defaults to the same origin, which is the only
 * correct value in production.
 */

import './styles/main.css';

import { JevsGambitApp } from './app.js';
import { ApiClient } from './api/client.js';
import { Store } from './state/store.js';
import { BoardMirror } from './ui/board-a11y.js';
import { collectPanels, Panels } from './ui/panels.js';

/**
 * The base URL of the API.
 *
 * Empty means "same origin", which is how the app is deployed: the web app
 * and the Worker answer on one origin.
 */
function resolveApiBaseUrl(): string {
  const configured: unknown = import.meta.env.VITE_API_BASE_URL;
  return typeof configured === 'string' ? configured : '';
}

function must<T extends Element>(id: string): T {
  const element = document.getElementById(id);
  if (element === null) {
    throw new Error(`The page is missing the element #${id}.`);
  }
  return element as unknown as T;
}

function boot(): void {
  const api = new ApiClient({ baseUrl: resolveApiBaseUrl() });
  const store = new Store();

  const landing = must<HTMLElement>('landing');
  const game = must<HTMLElement>('game');
  const playButton = must<HTMLButtonElement>('play-button');
  const landingNote = must<HTMLElement>('landing-note');

  const app = new JevsGambitApp({
    api,
    store,
    panels: new Panels(collectPanels(document), {
      onNewGame: () => {
        void app.newGame();
      },
      onRetry: () => {
        app.retry();
      },
    }),
    mirror: new BoardMirror(must<HTMLElement>('board-a11y'), {
      onActivate: (square) => {
        app.handleSquareActivated(square);
      },
      onCursorChange: (square) => {
        app.handleCursorMoved(square);
      },
    }),
    promotionRoot: must<HTMLElement>('promotion'),
    canvasParent: 'board-canvas',
  });

  const showLanding = (): void => {
    landing.hidden = false;
    game.hidden = true;
  };

  const showGame = (): void => {
    landing.hidden = true;
    game.hidden = false;
    // The board was measured while it was hidden and had no size at all.
    app.refreshViewport();
  };

  playButton.addEventListener('click', () => {
    void app.newGame();
  });

  store.subscribe((state) => {
    if (state.phase === 'landing' || state.phase === 'creating') {
      showLanding();
      playButton.disabled = state.phase === 'creating';
      playButton.textContent = state.phase === 'creating' ? 'Starting…' : 'Play';
      landingNote.textContent = state.error ?? 'You play White. Jev answers with its own choice.';
      return;
    }
    showGame();
  });

  app.mount();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    boot();
  });
} else {
  boot();
}
