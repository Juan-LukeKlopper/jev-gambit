/**
 * The words.
 *
 * Every user-facing sentence in the alternate timeline is built here, from
 * one subject: the name of the model that played.
 *
 * The rule this file exists to enforce is simple. **The panel must never
 * attribute a decision to a provider that did not make it.** In demo mode a
 * deterministic mock is playing, and telling the player that "Jev" played
 * would be a false attribution of the one thing this product is about. So
 * the panel says the provider's own name when the application tells it what
 * it is, and "the model" when it does not.
 *
 * That means this file contains no provider's name of its own. The only way
 * the panel can name a provider is if the application hands it the name.
 */

/**
 * How the panel refers to the model that played.
 *
 * Two forms, because the subject can start a sentence or sit inside one.
 * The neutral form is lower case in the middle of a sentence and capitalised
 * at the start; a provider's own name is used as it was given.
 */
export interface ModelSubject {
  /** The subject in the middle of a sentence. */
  readonly inline: string;
  /** The subject at the start of a sentence. */
  readonly capitalised: string;
}

/** Upper-cases the first letter of a name, leaving the rest alone. */
function capitalise(value: string): string {
  const first = value.charAt(0);
  if (first === '') {
    return value;
  }
  return first.toUpperCase() + value.slice(1);
}

/**
 * The subject the panel speaks with.
 *
 * A blank or missing name means the application does not know who played, so
 * the panel says "the model" and names nobody.
 */
export function modelSubject(modelLabel: string | null | undefined): ModelSubject {
  const label = typeof modelLabel === 'string' ? modelLabel.trim() : '';
  if (label === '') {
    return { inline: 'the model', capitalised: 'The model' };
  }
  return { inline: label, capitalised: capitalise(label) };
}

/**
 * The note shown when the provider returned no distribution.
 *
 * It names no provider: it says "this provider", which is true whoever
 * answered.
 */
export const NO_RANKING_NOTE =
  'This provider did not rank the alternatives, so they are shown in the order the server returned them.';

/** The description of the mainline branch. */
export const MAINLINE_DESCRIPTION = 'the original line of play';

/** Every sentence the panel says, for one model. */
export interface TimelineCopy {
  /** The subject the sentences are built from. */
  readonly subject: ModelSubject;
  /** The heading above the move that was played. */
  readonly playedHeading: string;
  /** The sentence naming the move that was played. */
  readonly playedMove: (san: string) => string;
  /** The sentence shown when the move that was played is not available. */
  readonly playedMoveUnknown: string;
  /** The heading above the alternatives. */
  readonly consideredHeading: string;
  /** The note that explains the preference numbers. */
  readonly preferenceNote: string;
  /** The note shown when the provider did not rank the alternatives. */
  readonly noRankingNote: string;
  /** The sentence shown when there were no alternatives at all. */
  readonly noAlternativesNote: string;
  /** The sentence counting the alternatives, said out loud. */
  readonly alternativesCount: (count: number) => string;
}

/**
 * The sentences for one model.
 *
 * Every sentence is grammatical for any name, including one that ends in a
 * bracket - which is what the provider descriptors use ("Mock
 * (deterministic)"). The subject always sits where a name can go, so the
 * panel never has to make a name possessive.
 */
export function copyFor(modelLabel: string | null | undefined): TimelineCopy {
  const subject = modelSubject(modelLabel);
  const who = subject.inline;
  const whoStarts = subject.capitalised;

  return {
    subject,
    playedHeading: `What ${who} played`,
    playedMove: (san: string) => `${whoStarts} played ${san}`,
    playedMoveUnknown: `The move ${who} played is not shown here.`,
    consideredHeading: `Moves considered by ${who}`,
    preferenceNote: `Preference between the moves ${who} was offered, not a chance of winning.`,
    noRankingNote: NO_RANKING_NOTE,
    noAlternativesNote: `${whoStarts} considered no other move at this decision.`,
    alternativesCount: (count: number) => {
      if (count === 0) {
        return `${whoStarts} considered no other move.`;
      }
      if (count === 1) {
        return `${whoStarts} considered 1 other move.`;
      }
      return `${whoStarts} considered ${count} other moves.`;
    },
  };
}
