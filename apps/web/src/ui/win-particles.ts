/**
 * The canvas particles behind the win screen.
 *
 * A win gets a short celebration: confetti cannons from the lower corners,
 * rising chess glyphs and three gold firework-style bursts. A draw gets a
 * small, restrained burst; a loss gets none. Every particle falls under
 * gravity, spins and fades, and the loop stops on its own after a few
 * seconds - there is no endless animation frame loop.
 *
 * The module knows nothing about the DOM and takes both its canvas context
 * and its animation frame host as arguments, so it can be exercised on Node
 * with a plain recording context and a manually stepped frame queue.
 */

export type WinParticleOutcome = 'win' | 'loss' | 'draw';

/** The two pieces of the browser's frame scheduler the system needs. */
export interface ParticleFrameHost {
  requestAnimationFrame(callback: (time: number) => void): number;
  cancelAnimationFrame(handle: number): void;
}

/** Everything the particle system needs to draw. */
export interface WinParticlesOptions {
  readonly context: CanvasRenderingContext2D | null;
  readonly host: ParticleFrameHost;
  /** Injectable randomness, so tests can be deterministic. */
  readonly random?: () => number;
}

type ParticleKind = 'confetti' | 'spark' | 'glyph';

interface Particle {
  readonly kind: ParticleKind;
  readonly delay: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  readonly gravity: number;
  readonly drag: number;
  rotation: number;
  readonly spin: number;
  readonly size: number;
  readonly aspect: number;
  readonly color: string;
  readonly glyph: string;
  remaining: number;
  readonly life: number;
  readonly fade: number;
}

const CONFETTI_COLORS = [
  '#f2d24b',
  '#e3a92f',
  '#b8402c',
  '#76956b',
  '#f7f2e4',
  '#6d9bd8',
  '#c987c9',
] as const;

const GOLD_COLORS = ['#ffd76a', '#f2d24b', '#f7e3a1'] as const;

const CHESS_GLYPHS = ['♛', '♞', '♜', '♝', '♟', '♚'] as const;

const DRAW_COLORS = ['#f7f2e4', '#cfd8d2', '#f2d24b'] as const;

/** Confetti pieces should never be cut down to a sliver. */
const MIN_ASPECT = 0.35;

export class WinParticles {
  readonly #context: CanvasRenderingContext2D | null;
  readonly #host: ParticleFrameHost;
  readonly #random: () => number;
  #particles: Particle[] = [];
  #running = false;
  #handle = 0;
  #startTime: number | null = null;
  #lastTime = 0;
  #width = 0;
  #height = 0;
  #dpr = 1;
  #lastDelayMs = 0;
  #stopAtMs = 0;

  constructor(options: WinParticlesOptions) {
    this.#context = options.context;
    this.#host = options.host;
    this.#random = options.random ?? Math.random;
  }

  /** Whether the animation loop is currently scheduled. */
  get running(): boolean {
    return this.#running;
  }

  /** How many particles remain to be drawn, live or scheduled. */
  get particleCount(): number {
    return this.#particles.length;
  }

  /**
   * Start the celebration for an outcome.
   *
   * The loop stops by itself once every particle has faded out. Asking for
   * another outcome (or stopping first) tears down the previous loop.
   */
  start(outcome: WinParticleOutcome, width: number, height: number, dpr = 1): void {
    this.stop();
    this.#width = Math.max(1, width);
    this.#height = Math.max(1, height);
    this.#dpr = Math.max(1, dpr);
    if (this.#context === null || outcome === 'loss') {
      return;
    }

    this.#particles = outcome === 'draw' ? this.#buildDraw() : this.#buildWin();
    if (this.#particles.length === 0) {
      return;
    }

    let end = 0;
    let lastDelay = 0;
    for (const particle of this.#particles) {
      end = Math.max(end, particle.delay + particle.life * 1000);
      lastDelay = Math.max(lastDelay, particle.delay);
    }
    // Leave a small margin so the final fade-out is drawn before stopping.
    this.#lastDelayMs = lastDelay;
    this.#stopAtMs = Math.min(5200, end + 140);
    this.#startTime = null;
    this.#lastTime = 0;
    this.#running = true;
    this.#handle = this.#host.requestAnimationFrame(this.#frame);
  }

  /** Stop the loop and wipe the canvas. */
  stop(): void {
    if (this.#running) {
      if (this.#handle !== 0) {
        this.#host.cancelAnimationFrame(this.#handle);
      }
      this.#running = false;
      this.#handle = 0;
    }
    this.#particles = [];
    this.#clear();
  }

  /** Record new canvas dimensions (the backing store resized with the window). */
  resize(width: number, height: number, dpr = 1): void {
    this.#width = Math.max(1, width);
    this.#height = Math.max(1, height);
    this.#dpr = Math.max(1, dpr);
  }

  // ── Frame loop ───────────────────────────────────────────────────────────

  readonly #frame = (time: number): void => {
    if (!this.#running) {
      return;
    }
    if (this.#startTime === null) {
      this.#startTime = time;
      this.#lastTime = time;
    }
    const elapsedMs = Math.max(0, time - this.#startTime);
    const dt = Math.min(0.05, Math.max(0, (time - this.#lastTime) / 1000));
    this.#lastTime = time;

    this.#step(elapsedMs, dt);
    this.#draw(elapsedMs);

    if (elapsedMs >= this.#stopAtMs) {
      this.stop();
      return;
    }
    if (elapsedMs >= this.#lastDelayMs && this.#particles.length === 0) {
      this.stop();
      return;
    }
    this.#handle = this.#host.requestAnimationFrame(this.#frame);
  };

  #step(elapsedMs: number, dt: number): void {
    const alive: Particle[] = [];
    for (const particle of this.#particles) {
      if (elapsedMs < particle.delay) {
        alive.push(particle);
        continue;
      }
      particle.remaining -= dt;
      if (particle.remaining <= 0) {
        continue;
      }
      const damping = Math.max(0, 1 - particle.drag * dt);
      particle.vx *= damping;
      particle.vy = particle.vy * damping + particle.gravity * dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.rotation += particle.spin * dt;
      alive.push(particle);
    }
    this.#particles = alive;
  }

  #clear(): void {
    const context = this.#context;
    if (context === null || this.#width <= 0 || this.#height <= 0) {
      return;
    }
    context.setTransform(this.#dpr, 0, 0, this.#dpr, 0, 0);
    context.globalAlpha = 1;
    context.clearRect(0, 0, this.#width, this.#height);
  }

  #draw(elapsedMs: number): void {
    const context = this.#context;
    if (context === null) {
      return;
    }
    context.setTransform(this.#dpr, 0, 0, this.#dpr, 0, 0);
    context.clearRect(0, 0, this.#width, this.#height);

    for (const particle of this.#particles) {
      if (elapsedMs < particle.delay) {
        continue;
      }
      const alpha = Math.max(0, Math.min(1, particle.remaining / particle.fade));
      if (alpha <= 0) {
        continue;
      }
      context.globalAlpha = alpha;
      if (particle.kind === 'glyph') {
        context.fillStyle = particle.color;
        context.font = `700 ${Math.round(particle.size)}px "DejaVu Sans", "Noto Sans Symbols 2", serif`;
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.save();
        context.translate(particle.x, particle.y);
        context.rotate(particle.rotation);
        context.fillText(particle.glyph, 0, 0);
        context.restore();
        continue;
      }
      if (particle.kind === 'spark') {
        context.fillStyle = particle.color;
        context.beginPath();
        context.arc(particle.x, particle.y, particle.size * (0.45 + 0.55 * alpha), 0, Math.PI * 2);
        context.fill();
        continue;
      }
      context.fillStyle = particle.color;
      context.save();
      context.translate(particle.x, particle.y);
      context.rotate(particle.rotation);
      context.fillRect(
        -particle.size / 2,
        (-particle.size * particle.aspect) / 2,
        particle.size,
        particle.size * particle.aspect,
      );
      context.restore();
    }
    context.globalAlpha = 1;
  }

  // ── Particle recipes ─────────────────────────────────────────────────────

  #buildWin(): Particle[] {
    const particles: Particle[] = [];
    const compact = this.#width < 520;
    const scale = Math.min(1.3, Math.max(0.8, this.#height / 800));

    const confettiCount = compact ? 64 : 112;
    for (let index = 0; index < confettiCount; index += 1) {
      const fromLeft = index % 2 === 0;
      const angle = fromLeft ? this.#between(-1.35, -0.75) : this.#between(-2.39, -1.79);
      const speed = this.#between(430, 960) * scale;
      const x = this.#width * (fromLeft ? 0.07 : 0.93) + this.#between(-8, 8);
      const y = this.#height * 0.94 + this.#between(-8, 8);
      particles.push(
        this.#make('confetti', this.#between(0, 160), x, y, {
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          life: this.#between(2.4, 3.8),
          size: this.#between(5, 10),
          color: this.#pick(CONFETTI_COLORS, '#f2d24b'),
        }),
      );
    }

    const glyphCount = compact ? 8 : 14;
    for (let index = 0; index < glyphCount; index += 1) {
      const angle = this.#between(-Math.PI * 0.9, -Math.PI * 0.1);
      const speed = this.#between(300, 620) * scale;
      const x = this.#width * 0.5 + this.#between(-this.#width * 0.18, this.#width * 0.18);
      const y = this.#height * 0.62;
      particles.push(
        this.#make('glyph', this.#between(100, 420), x, y, {
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          life: this.#between(2, 3),
          size: this.#between(22, 34),
          color: this.#pick(GOLD_COLORS, '#f2d24b'),
          glyph: this.#pick(CHESS_GLYPHS, '♛'),
          gravity: 380,
          drag: 0.3,
          spin: this.#between(-2.4, 2.4),
        }),
      );
    }

    const bursts = [
      {
        delay: 0,
        cx: this.#width * 0.5,
        cy: this.#height * 0.32,
        count: compact ? 18 : 26,
        speed: [140, 340],
      },
      {
        delay: 520,
        cx: this.#width * 0.24,
        cy: this.#height * 0.28,
        count: compact ? 14 : 22,
        speed: [120, 300],
      },
      {
        delay: 1040,
        cx: this.#width * 0.76,
        cy: this.#height * 0.3,
        count: compact ? 14 : 22,
        speed: [120, 300],
      },
    ] as const;
    for (const burst of bursts) {
      for (let index = 0; index < burst.count; index += 1) {
        const angle = (index / burst.count) * Math.PI * 2 + this.#between(-0.12, 0.12);
        const speed = this.#between(burst.speed[0], burst.speed[1]) * scale;
        particles.push(
          this.#make('spark', burst.delay + this.#between(0, 50), burst.cx, burst.cy, {
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            life: this.#between(0.65, 1.25),
            size: this.#between(1.8, 3.4),
            color: this.#pick(GOLD_COLORS, '#ffd76a'),
            gravity: 230,
            drag: 0.7,
            spin: 0,
          }),
        );
      }
    }

    return particles;
  }

  #buildDraw(): Particle[] {
    const particles: Particle[] = [];
    const compact = this.#width < 520;
    const count = compact ? 18 : 26;
    const scale = Math.min(1.3, Math.max(0.8, this.#height / 800));
    for (let index = 0; index < count; index += 1) {
      const fraction = index / (count - 1);
      const angle = -Math.PI * (0.15 + 0.7 * fraction);
      const speed = this.#between(160, 340) * scale;
      particles.push(
        this.#make(
          'confetti',
          this.#between(0, 80),
          this.#width * 0.5 + this.#between(-24, 24),
          this.#height * 0.62,
          {
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            life: this.#between(1.2, 2),
            size: this.#between(4, 7),
            color: this.#pick(DRAW_COLORS, '#f7f2e4'),
            gravity: 320,
            drag: 0.7,
            spin: this.#between(-3, 3),
          },
        ),
      );
    }
    return particles;
  }

  #make(
    kind: ParticleKind,
    delay: number,
    x: number,
    y: number,
    properties: {
      readonly vx: number;
      readonly vy: number;
      readonly life: number;
      readonly size: number;
      readonly color: string;
      readonly glyph?: string;
      readonly gravity?: number;
      readonly drag?: number;
      readonly spin?: number;
    },
  ): Particle {
    const life = properties.life;
    return {
      kind,
      delay,
      x,
      y,
      vx: properties.vx,
      vy: properties.vy,
      gravity: properties.gravity ?? (kind === 'spark' ? 230 : 430),
      drag: properties.drag ?? (kind === 'confetti' ? 0.55 : 0.25),
      rotation: this.#between(-Math.PI, Math.PI),
      spin:
        properties.spin ??
        (kind === 'confetti'
          ? this.#between(-7, 7)
          : kind === 'glyph'
            ? this.#between(-2.5, 2.5)
            : 0),
      size: properties.size,
      aspect: kind === 'confetti' ? Math.max(MIN_ASPECT, this.#between(MIN_ASPECT, 0.65)) : 1,
      color: properties.color,
      glyph: properties.glyph ?? '',
      remaining: life,
      life,
      fade: kind === 'spark' ? life * 0.75 : Math.min(0.75, life * 0.4),
    };
  }

  #between(min: number, max: number): number {
    return min + this.#random() * (max - min);
  }

  #pick<T>(values: readonly T[], fallback: T): T {
    const index = Math.min(values.length - 1, Math.floor(this.#random() * values.length));
    return values[index] ?? fallback;
  }
}
