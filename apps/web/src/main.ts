/**
 * The entry point.
 *
 * Everything is wired together here: the API client, the state container,
 * the DOM interface, the timeline panel and the board scene. The API base
 * URL comes from `VITE_API_BASE_URL` and defaults to the same origin, which
 * is the only correct value in production.
 *
 * The order of business on boot is:
 *
 *  1. mount the board (it is measured while the landing screen is on show);
 *  2. ask the deployment what it can serve;
 *  3. restore the saved game if it can be restored - never create one.
 */

import './styles/main.css';

import { JevsGambitApp } from './app.js';
import { ApiClient } from './api/client.js';
import type { GambitApi } from './api/gambit-api.js';
import { StaticGambitApi } from './api/static-api.js';
import { CredentialVault } from './state/credentials.js';
import { Store } from './state/store.js';
import { BoardMirror } from './ui/board-a11y.js';
import { collectLanding, LandingScreen } from './ui/landing.js';
import { collectPanels, Panels } from './ui/panels.js';
import { TimelinePanel } from './ui/timeline/timeline-panel.js';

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

/** The static BYOK build is selected at build time with VITE_GAMBIT_MODE=static. */
function resolveApiMode(): 'server' | 'static' {
  const configured: unknown = import.meta.env.VITE_GAMBIT_MODE;
  return configured === 'static' ? 'static' : 'server';
}

function must<T extends Element>(id: string): T {
  const element = document.getElementById(id);
  if (element === null) {
    throw new Error(`The page is missing the element #${id}.`);
  }
  return element as unknown as T;
}

function boot(): void {
  const api: GambitApi =
    resolveApiMode() === 'static'
      ? new StaticGambitApi()
      : new ApiClient({ baseUrl: resolveApiBaseUrl() });
  if (api.mode === 'static') {
    // The static build keeps no game or session across reloads; the
    // server's "keep me signed in" token option does not apply.
    document.body.classList.add('static-byok');
  }
  const store = new Store();
  const vault = new CredentialVault();

  const landing = must<HTMLElement>('landing');
  const game = must<HTMLElement>('game');

  const landingScreen = new LandingScreen(collectLanding(document), {
    onSelectOption: (optionId) => {
      app.selectOption(optionId);
    },
    onSelectColor: (color) => {
      app.selectColor(color);
    },
    onSelectStyle: (style) => {
      app.selectStyle(style);
    },
    onSubmitKey: (apiKey, accountId) => {
      app.submitKey(apiKey, accountId);
    },
    onClearKey: () => {
      app.clearKey();
    },
    onKeepSignedInChange: (keep) => {
      app.setKeepSignedIn(keep);
    },
    onPlay: () => {
      void app.newGame();
    },
  });

  const timeline = new TimelinePanel(must<HTMLElement>('timeline-host'), {
    onSelectBranch: (branchId) => {
      void app.selectBranch(branchId);
    },
    onReturnToMainline: () => {
      void app.returnToMainline();
    },
    onPreviewAlternative: (moveId) => {
      app.previewAlternative(moveId);
    },
    onBranch: (moveId) => {
      void app.branchTo(moveId);
    },
  });

  const panels = new Panels(collectPanels(document), {
    onNewGame: () => {
      void app.newGame();
    },
    onRetry: () => {
      app.retry();
    },
    onResign: () => {
      panels.setResignConfirmVisible(true);
    },
    onConfirmResign: () => {
      panels.setResignConfirmVisible(false);
      void app.resign();
    },
    onCancelResign: () => {
      panels.setResignConfirmVisible(false);
    },
    onDownloadPgn: () => {
      app.downloadPgn();
    },
    onChangeOpponent: () => {
      app.changeOpponent();
    },
  });

  // The application and the panels refer to each other: the panels' callbacks
  // call the application, and the application is built with the panels. The
  // callbacks are closures over `app`, so they capture the binding rather than
  // its value - and none of them can fire before the constructor below has
  // returned, because every one of them is a user gesture.
  const app = new JevsGambitApp({
    api,
    store,
    panels,
    mirror: new BoardMirror(must<HTMLElement>('board-a11y'), {
      onActivate: (square) => {
        app.handleSquareActivated(square);
      },
      onCursorChange: (square) => {
        app.handleCursorMoved(square);
      },
    }),
    landing: landingScreen,
    timeline,
    vault,
    promotionRoot: must<HTMLElement>('promotion'),
    canvasParent: 'board-canvas',
    checkBadge: must<HTMLElement>('check-badge'),
  });

  let gameVisible = false;
  let landingVisible = true;
  let scrollOnNextGame = false;
  let previousPhase: string | null = null;

  // Focus moves with the view: entering a game puts keyboard focus on the
  // board grid (the accessible play surface), and returning to the landing
  // screen announces its heading instead of leaving focus on an element
  // that is now hidden.
  const focusBoard = (): void => {
    const grid = document.querySelector<HTMLElement>('.board-a11y__grid');
    if (grid !== null) {
      grid.focus({ preventScroll: true });
    }
  };

  const focusLanding = (): void => {
    const title = document.getElementById('landing-title');
    if (title !== null) {
      title.focus({ preventScroll: true });
    }
  };

  const showLanding = (): void => {
    const cameFromGame = gameVisible || !landingVisible;
    landing.hidden = false;
    game.hidden = true;
    gameVisible = false;
    landingVisible = true;
    if (cameFromGame) {
      window.scrollTo(0, 0);
      focusLanding();
    }
  };

  const showGame = (): void => {
    const firstShow = !gameVisible;
    const newlyStarted = scrollOnNextGame;
    scrollOnNextGame = false;
    landing.hidden = true;
    game.hidden = false;
    gameVisible = true;
    landingVisible = false;
    // The board was measured while it was hidden and had no size at all.
    app.refreshViewport();
    // On a phone the Play button sits below the landing content; without
    // this the board can open off-screen above the retained scroll position.
    if (firstShow || newlyStarted) {
      window.scrollTo(0, 0);
      focusBoard();
    }
  };

  store.subscribe((state) => {
    const wasPlaying = previousPhase === 'playing' || previousPhase === 'over';
    previousPhase = state.phase;
    if (state.phase === 'landing') {
      showLanding();
      return;
    }
    if (state.phase === 'creating') {
      // Starting a new game from inside a game keeps the board on screen
      // instead of flashing the landing setup questions again. The first
      // Play from landing keeps landing visible with its busy button.
      if (wasPlaying) {
        scrollOnNextGame = true;
        return;
      }
      showLanding();
      return;
    }
    showGame();
  });

  app.mount();
  void app.boot();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    boot();
  });
} else {
  boot();
}
