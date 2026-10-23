/**
 * The alternate timeline.
 *
 * The public face of this slice: the panel itself, the model it renders from,
 * the words it says, and the arrow specifications the board draws.
 */

export type {
  ArrowKind,
  ArrowSpec,
  ParsedMoveId,
  TimelineDecisionView,
  TimelineEntryView,
} from './model.js';
export { arrowSpecsFor, arrowSpecsForDecision, decisionView, parseMoveId } from './model.js';

export type { ModelSubject, TimelineCopy } from './copy.js';
export { copyFor, MAINLINE_DESCRIPTION, modelSubject, NO_RANKING_NOTE } from './copy.js';

export type { TimelinePanelCallbacks, TimelinePanelModel } from './timeline-panel.js';
export { formatPreference, PANEL_HEADING, TimelinePanel } from './timeline-panel.js';
