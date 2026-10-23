/**
 * The benchmark's own worker.
 *
 * It exists so that the benchmark can reach a Durable Object that does
 * nothing but exercise the store. The application itself is untouched: this
 * worker is only ever loaded by the benchmark's own Miniflare instance.
 */

export { BenchStore } from './bench-do.mts';

export default {
  fetch(request: Request): Promise<Response> {
    return Promise.resolve(
      new Response(`jevs-gambit benchmark worker: ${new URL(request.url).pathname}\n`, {
        status: 200,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      }),
    );
  },
};
