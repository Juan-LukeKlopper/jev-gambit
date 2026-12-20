/**
 * The end-of-game screen.
 *
 * A finished game deserves a clear, human answer - and the celebration must
 * never pretend the opponent was someone it was not. The screen is a modal
 * dialog with a short result sentence, the real provider attribution, two
 * actions ("Play again" and "Review board") and an optional canvas
 * celebration powered by {@link WinParticles}.
 *
 * The dialog is deliberately self-contained: it builds its own DOM from the
 * frozen class names the stylesheet targets, handles its own focus
 * restoration and Escape key, and never makes the page behind it inert. The
 * document and window are injectable so the whole behaviour can be tested on
 * Node with a tiny DOM double.
 */

import type { Color, GameStatus, ProviderId } from '@jevs-gambit/contracts';

import { REDUCED_MOTION_QUERY } from '../game/motion.js';
import { WinParticles } from './win-particles.js';
import type { ParticleFrameHost, WinParticleOutcome } from './win-particles.js';

/** How the game ended for the player. */
export type WinOutcome = WinParticleOutcome;

/** The provider that played, in the deployment's own words. */
export interface GameOverAttribution {
  readonly providerId: ProviderId;
  readonly label: string;
  readonly shortName: string;
}

/** Everything the dialog shows. */
export interface WinScreenContent {
  readonly outcome: WinOutcome;
  readonly kicker: string;
  readonly title: string;
  readonly reason: string;
  readonly attribution: string;
}

/** What the dialog tells the application when the player chooses an action. */
export interface WinScreenCallbacks {
  /** The player asked for a fresh game. */
  readonly onPlayAgain: () => void;
  /** The player dismissed the dialog to look at the board. */
  readonly onReview?: () => void;
}

/** How the dialog reaches the browser. */
export interface WinScreenOptions {
  /** Defaults to the global `document`. */
  readonly document?: Document;
  /** Defaults to the global `window`. */
  readonly window?: Window;
  readonly onPlayAgain: () => void;
  readonly onReview?: () => void;
  /** Force reduced motion; defaults to the system preference. */
  readonly reducedMotion?: boolean;
  /** Injectable frame scheduler, for tests. Defaults to the window's. */
  readonly requestAnimationFrame?: (callback: FrameRequestCallback) => number;
  readonly cancelAnimationFrame?: (handle: number) => void;
  /** Injectable randomness for the particles, for tests. */
  readonly random?: () => number;
}

/** Who won, from the player's point of view. */
export function winOutcomeFor(status: Pick<GameStatus, 'result'>, humanColor: Color): WinOutcome {
  if (status.result === 'draw') {
    return 'draw';
  }
  if (status.result === 'white' || status.result === 'black') {
    return status.result === humanColor ? 'win' : 'loss';
  }
  return 'draw';
}

/**
 * Words for a finished game.
 *
 * The result and termination are named in plain language. The opponent is
 * always the provider the server actually called, labelled the way the
 * deployment labels it - so the deterministic mock is never called Jev.
 */
export function describeGameOver(
  status: GameStatus,
  humanColor: Color,
  attribution: GameOverAttribution,
): WinScreenContent {
  const outcome = winOutcomeFor(status, humanColor);
  const kind = status.termination?.kind ?? null;
  const shortName = attribution.shortName;
  const opponent = attribution.label;
  const attributionLine =
    attribution.providerId === 'mock'
      ? `Opponent: ${opponent} - the free deterministic demo, not a real model.`
      : `Opponent: ${opponent}.`;

  let kicker = 'Game over';
  let title = outcome === 'win' ? 'You win' : outcome === 'loss' ? `${shortName} wins` : 'Draw';
  let reason =
    outcome === 'win'
      ? `The game ended and you win against ${opponent}.`
      : outcome === 'loss'
        ? `The game ended and ${opponent} wins.`
        : 'The game ended in a draw.';

  switch (kind) {
    case 'checkmate':
      kicker = 'Checkmate';
      if (outcome === 'win') {
        title = 'You win by checkmate';
        reason = `You checkmated ${opponent}.`;
      } else if (outcome === 'loss') {
        title = `${shortName} wins by checkmate`;
        reason = `${opponent} checkmated you.`;
      } else {
        title = 'Checkmate';
        reason = `${opponent} delivered checkmate, so the game is over.`;
      }
      break;
    case 'resignation':
      kicker = 'Resignation';
      if (outcome === 'win') {
        title = 'You win by resignation';
        reason = `${opponent} resigned, so you win.`;
      } else if (outcome === 'loss') {
        title = 'You resigned';
        reason = `You resigned, so ${opponent} wins.`;
      } else {
        title = 'Game resigned';
        reason = 'The game ended by resignation.';
      }
      break;
    case 'stalemate':
      kicker = 'Stalemate';
      title = 'Draw by stalemate';
      reason = 'Stalemate: the side to move has no legal move and is not in check.';
      break;
    case 'insufficient-material':
      kicker = 'Insufficient material';
      title = 'Draw by insufficient material';
      reason = 'Neither side has enough material left to force checkmate.';
      break;
    case 'threefold-repetition':
      kicker = 'Repetition';
      title = 'Draw by repetition';
      reason = 'The same position occurred three times.';
      break;
    case 'fivefold-repetition':
      kicker = 'Repetition';
      title = 'Draw by repetition';
      reason = 'The same position occurred five times, so the game ended automatically.';
      break;
    case 'fifty-move-rule':
      kicker = 'Fifty-move rule';
      title = 'Draw by the fifty-move rule';
      reason = 'Fifty moves passed with no pawn move and no capture.';
      break;
    case 'seventy-five-move-rule':
      kicker = 'Seventy-five-move rule';
      title = 'Draw by the seventy-five-move rule';
      reason =
        'Seventy-five moves passed with no pawn move and no capture, so the game ended automatically.';
      break;
    case 'timeout':
      kicker = 'Time';
      if (outcome === 'win') {
        title = 'You win on time';
        reason = `${opponent} ran out of time.`;
      } else if (outcome === 'loss') {
        title = `${shortName} wins on time`;
        reason = 'You ran out of time.';
      } else {
        title = 'Draw on time';
        reason = 'Time ran out with no winner.';
      }
      break;
    case 'abandoned':
      kicker = 'Abandoned';
      if (outcome === 'win') {
        title = 'You win';
        reason = `The game was abandoned, so you win against ${opponent}.`;
      } else if (outcome === 'loss') {
        title = 'Game abandoned';
        reason = `The game was abandoned, so ${opponent} wins.`;
      } else {
        title = 'Draw';
        reason = 'The game was abandoned.';
      }
      break;
    case 'move-limit':
      kicker = 'Move limit';
      if (outcome === 'win') {
        title = 'You win at the move limit';
        reason = `The game reached the supported move limit, so you win against ${opponent}.`;
      } else if (outcome === 'loss') {
        title = `${shortName} wins at the move limit`;
        reason = `The game reached the supported move limit, so ${opponent} wins.`;
      } else {
        title = 'Draw at the move limit';
        reason = 'The game reached the supported move limit.';
      }
      break;
    case 'budget-exhausted':
      kicker = 'Budget';
      if (outcome === 'win') {
        title = 'You win';
        reason = `The decision budget was exhausted, so you win against ${opponent}.`;
      } else if (outcome === 'loss') {
        title = 'Game over';
        reason = `The decision budget was exhausted, so ${opponent} wins.`;
      } else {
        title = 'Draw';
        reason = 'The decision budget was exhausted.';
      }
      break;
    default:
      break;
  }

  return {
    outcome,
    kicker,
    title,
    reason,
    attribution: attributionLine,
  };
}

function nowMilliseconds(): number {
  const performance = globalThis.performance;
  return typeof performance?.now === 'function' ? performance.now() : Date.now();
}

function createFrameHost(
  windowObject: Window | undefined,
  overrideRequest: ((callback: FrameRequestCallback) => number) | undefined,
  overrideCancel: ((handle: number) => void) | undefined,
): ParticleFrameHost {
  const request =
    overrideRequest ??
    (windowObject !== undefined
      ? windowObject.requestAnimationFrame.bind(windowObject)
      : (callback: FrameRequestCallback): number =>
          Number(setTimeout(() => callback(nowMilliseconds()), 16)));
  const cancel =
    overrideCancel ??
    (windowObject !== undefined
      ? windowObject.cancelAnimationFrame.bind(windowObject)
      : (handle: number): void => {
          clearTimeout(handle);
        });
  return { requestAnimationFrame: request, cancelAnimationFrame: cancel };
}

/** The DOM dialog and its celebration. */
export class WinScreen {
  readonly #document: Document;
  readonly #window: Window | undefined;
  readonly #callbacks: WinScreenCallbacks;
  /** An explicit preference from options; otherwise read live from the media query. */
  readonly #reducedMotionOverride: boolean | undefined;
  readonly #root: HTMLElement;
  readonly #canvas: HTMLCanvasElement;
  readonly #kicker: HTMLElement;
  readonly #title: HTMLElement;
  readonly #reason: HTMLElement;
  readonly #attribution: HTMLElement;
  readonly #primary: HTMLButtonElement;
  readonly #review: HTMLButtonElement;
  readonly #particles: WinParticles;
  #returnFocus: HTMLElement | null = null;
  #inertSiblings: Element[] = [];
  #visible = false;
  #resizeListening = false;

  constructor(options: WinScreenOptions) {
    const documentObject =
      options.document ?? (typeof document === 'undefined' ? undefined : document);
    if (documentObject === undefined) {
      throw new Error('WinScreen needs a document.');
    }
    const windowObject = options.window ?? (typeof window === 'undefined' ? undefined : window);
    this.#document = documentObject;
    this.#window = windowObject;
    this.#callbacks = {
      onPlayAgain: options.onPlayAgain,
      ...(options.onReview === undefined ? {} : { onReview: options.onReview }),
    };

    this.#reducedMotionOverride = options.reducedMotion;

    const root = this.#document.createElement('div');
    root.id = 'win-screen';
    root.className = 'win-screen';
    root.hidden = true;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-labelledby', 'win-title');
    root.setAttribute('aria-describedby', 'win-reason');

    const canvas = this.#document.createElement('canvas');
    canvas.className = 'win-screen__canvas';
    canvas.setAttribute('aria-hidden', 'true');

    const card = this.#document.createElement('div');
    card.className = 'win-screen__card';

    const kicker = this.#document.createElement('p');
    kicker.className = 'win-screen__kicker';
    const title = this.#document.createElement('h2');
    title.id = 'win-title';
    title.className = 'win-screen__title';
    const reason = this.#document.createElement('p');
    reason.id = 'win-reason';
    reason.className = 'win-screen__reason';
    const attribution = this.#document.createElement('p');
    attribution.className = 'win-screen__attribution';

    const actions = this.#document.createElement('div');
    actions.className = 'win-screen__actions';

    const primary = this.#document.createElement('button');
    primary.type = 'button';
    primary.className = 'button button--primary';
    primary.setAttribute('data-win-action', 'again');
    primary.textContent = 'Play again';

    const review = this.#document.createElement('button');
    review.type = 'button';
    review.className = 'button';
    review.setAttribute('data-win-action', 'review');
    review.textContent = 'Review board';

    actions.append(primary, review);
    card.append(kicker, title, reason, attribution, actions);
    root.append(canvas, card);
    this.#document.body.append(root);

    this.#root = root;
    this.#canvas = canvas;
    this.#kicker = kicker;
    this.#title = title;
    this.#reason = reason;
    this.#attribution = attribution;
    this.#primary = primary;
    this.#review = review;

    const context = canvas.getContext('2d');
    this.#particles = new WinParticles({
      context,
      host: createFrameHost(
        windowObject,
        options.requestAnimationFrame,
        options.cancelAnimationFrame,
      ),
      ...(options.random === undefined ? {} : { random: options.random }),
    });

    primary.addEventListener('click', () => {
      this.hide();
      this.#callbacks.onPlayAgain();
    });
    review.addEventListener('click', () => {
      this.hide();
      this.#callbacks.onReview?.();
    });
    root.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        this.hide();
        this.#callbacks.onReview?.();
        return;
      }
      if (event.key === 'Tab') {
        this.#trapTab(event);
      }
    });
  }

  /**
   * Keep keyboard focus inside the modal while it is open.
   *
   * The dialog is the only interactive surface on screen; the rest of the
   * page is marked `inert` while it is shown. Cycling between the two
   * actions here means a keyboard or assistive-technology user cannot fall
   * out of the dialog into the game behind it.
   */
  #trapTab(event: KeyboardEvent): void {
    const active = this.#document.activeElement;
    const inside = active === this.#primary || active === this.#review;
    const target = event.shiftKey ? this.#primary : this.#review;
    if (!inside) {
      event.preventDefault();
      (event.shiftKey ? this.#review : this.#primary).focus();
      return;
    }
    if (event.shiftKey && active === this.#primary) {
      event.preventDefault();
      this.#review.focus();
      return;
    }
    if (!event.shiftKey && active === target) {
      event.preventDefault();
      this.#primary.focus();
    }
  }

  /** Make the rest of the page inert while the modal is open. */
  #setBackgroundInert(inert: boolean): void {
    if (inert) {
      const siblings = Array.from(this.#document.body.children).filter(
        (element) => element !== this.#root,
      );
      for (const sibling of siblings) {
        sibling.setAttribute('inert', '');
      }
      this.#inertSiblings = siblings;
      return;
    }
    for (const sibling of this.#inertSiblings) {
      sibling.removeAttribute('inert');
    }
    this.#inertSiblings = [];
  }

  /** The root dialog element. */
  get element(): HTMLElement {
    return this.#root;
  }

  /** Whether the dialog is on screen. */
  get visible(): boolean {
    return this.#visible;
  }

  /** Whether reduced motion is being honoured. */
  get reducedMotion(): boolean {
    return this.#prefersReducedMotion();
  }

  #prefersReducedMotion(): boolean {
    if (this.#reducedMotionOverride !== undefined) {
      return this.#reducedMotionOverride;
    }
    const windowObject = this.#window;
    if (windowObject !== undefined && typeof windowObject.matchMedia === 'function') {
      return windowObject.matchMedia(REDUCED_MOTION_QUERY).matches;
    }
    return false;
  }

  /** Show the dialog with the given words. */
  show(content: WinScreenContent): void {
    this.#applyContent(content);
    if (this.#visible) {
      return;
    }
    this.#visible = true;

    const active = this.#document.activeElement;
    if (active !== null && active !== this.#root) {
      const candidate = active as HTMLElement;
      if (typeof candidate.focus === 'function') {
        this.#returnFocus = candidate;
      }
    }

    this.#root.hidden = false;
    this.#setBackgroundInert(true);
    this.#listenForResize(true);
    const dimensions = this.#resizeCanvas();
    if (this.#prefersReducedMotion()) {
      this.#particles.stop();
    } else {
      this.#particles.start(content.outcome, dimensions.width, dimensions.height, dimensions.dpr);
    }
    try {
      this.#primary.focus();
    } catch {
      // A detached or restricted document may refuse focus; the dialog is
      // still visible, and Escape/click still dismiss it.
    }
  }

  /** Hide the dialog, stop particles and restore focus. */
  hide(options: { readonly restoreFocus?: boolean } = {}): void {
    if (!this.#visible) {
      return;
    }
    this.#visible = false;
    this.#root.hidden = true;
    this.#setBackgroundInert(false);
    this.#listenForResize(false);
    this.#particles.stop();

    const restore = options.restoreFocus ?? true;
    const target = this.#returnFocus;
    this.#returnFocus = null;
    if (!restore || target === null) {
      return;
    }
    if (target.isConnected === false) {
      return;
    }
    try {
      target.focus();
    } catch {
      // Nothing else to restore to.
    }
  }

  /** Remove the dialog and its listeners from the page. */
  destroy(): void {
    this.hide({ restoreFocus: false });
    this.#particles.stop();
    this.#listenForResize(false);
    this.#root.remove();
  }

  // ── Internals ────────────────────────────────────────────────────────────

  #applyContent(content: WinScreenContent): void {
    this.#root.classList.remove('win-screen--win', 'win-screen--loss', 'win-screen--draw');
    this.#root.classList.add(`win-screen--${content.outcome}`);
    this.#kicker.textContent = content.kicker;
    this.#title.textContent = content.title;
    this.#reason.textContent = content.reason;
    this.#attribution.textContent = content.attribution;
  }

  #measureViewport(): { readonly width: number; readonly height: number; readonly dpr: number } {
    const windowObject = this.#window;
    const documentElement = this.#document.documentElement;
    const width =
      windowObject?.innerWidth ?? (documentElement === null ? 0 : documentElement.clientWidth) ?? 0;
    const height =
      windowObject?.innerHeight ??
      (documentElement === null ? 0 : documentElement.clientHeight) ??
      0;
    const rawDpr = windowObject?.devicePixelRatio ?? 1;
    const dpr = Math.min(2, Math.max(1, Number.isFinite(rawDpr) ? rawDpr : 1));
    return {
      width: Math.max(1, Math.round(width > 0 ? width : 1024)),
      height: Math.max(1, Math.round(height > 0 ? height : 768)),
      dpr,
    };
  }

  #resizeCanvas(): { readonly width: number; readonly height: number; readonly dpr: number } {
    const dimensions = this.#measureViewport();
    const pixelWidth = Math.max(1, Math.round(dimensions.width * dimensions.dpr));
    const pixelHeight = Math.max(1, Math.round(dimensions.height * dimensions.dpr));
    if (this.#canvas.width !== pixelWidth) {
      this.#canvas.width = pixelWidth;
    }
    if (this.#canvas.height !== pixelHeight) {
      this.#canvas.height = pixelHeight;
    }
    return dimensions;
  }

  #handleResize = (): void => {
    if (!this.#visible) {
      return;
    }
    const dimensions = this.#resizeCanvas();
    if (this.#particles.running) {
      this.#particles.resize(dimensions.width, dimensions.height, dimensions.dpr);
    }
  };

  #listenForResize(listen: boolean): void {
    if (this.#window === undefined || typeof this.#window.addEventListener !== 'function') {
      return;
    }
    if (listen === this.#resizeListening) {
      return;
    }
    this.#resizeListening = listen;
    if (listen) {
      this.#window.addEventListener('resize', this.#handleResize);
    } else {
      this.#window.removeEventListener('resize', this.#handleResize);
    }
  }
}
