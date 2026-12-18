# Jev's Gambit — performance baseline

_Generated 2026-10-24T00:36:30.397Z by `node scripts/bench/run.mts`._

This report is generated from the raw samples in the run directory;
nothing in it is typed by hand. Every number below can be traced to a
file of raw samples.

## 1. How the numbers were produced

- **The inputs are fixed.** The positions, the generated lines and the
  stored states come from a deterministic builder with fixed seeds. The
  corpus digest in section 6 says whether two runs were given the same
  inputs.
- **A warm-up runs before every metric and is discarded.** The warm-up
  count is recorded with each metric; its samples are never counted.
- **No sample is ever discarded.** There is no outlier trimming, no
  "slow run" retry and no minimum filtering. The percentiles below are
  over _every_ sample that was kept. A benchmark that quietly drops its
  worst samples reports a better system than it measured.
- **A percentile is only reported when the sample count can support it.**
  p50 needs 5 samples, p95 needs 20 and p99 needs 100. Below those
  thresholds the cell says so explicitly instead of printing a number
  that looks precise and means nothing.
- **The percentile is the nearest-rank percentile** on the sorted
  samples, so every reported percentile is an observed sample. No
  interpolation is applied.
- **The clock's own cost is measured** and recorded with every metric.
- **A sample in a concurrent workload is the mean of the wave**, so it
  includes the queueing delay the last operation waited behind the
  others.
- **The harness was run once**, so no run-to-run spread could be observed. Run it again (`node scripts/bench/run.mts --runs 2`) to get one.

## 2. Environment

|                           |                                                          |
| ------------------------- | -------------------------------------------------------- |
| CPU                       | 13th Gen Intel(R) Core(TM) i5-13400F                     |
| Logical cores             | 16                                                       |
| Reported clock            | 4100 MHz                                                 |
| Total RAM                 | 125.62 GiB (134879252480 bytes)                          |
| Node                      | 22.23.1 (V8 12.4.254.21-node.56, x64)                    |
| Operating system          | linux 7.2.8-200.fc44.x86_64 (x64)                        |
| Git commit                | `ed1473d23dc86378f3effae31f180c8bdcd1e035`               |
| Git branch                | main                                                     |
| Working tree              | **dirty** — 14 file(s) changed against the commit        |
| Date (ISO 8601)           | 2026-10-24T00:36:30.397Z                                 |
| Host                      | local-workstation                                        |
| Load average at the start | 4.08, 4.91, 6.43                                         |
| Source fingerprint        | `9e1ed0d0e5b40342685b656104cdbe1aa19e089f` (108 file(s)) |

## 3. Results

All times are milliseconds unless the unit says otherwise. `n` is the
number of samples that were kept; `in flight` is how many operations were
running at once.

### 3.1 rules.reconstruction

| metric                                   | unit | n   | in flight | min       | p50       | p95                                            | p99                                             | max       | mean      |
| ---------------------------------------- | ---- | --- | --------- | --------- | --------- | ---------------------------------------------- | ----------------------------------------------- | --------- | --------- |
| `rules.replay.branch-a`                  | ms   | 120 | 1         | 75.5947   | 77.0213   | 79.2000                                        | 83.5153                                         | 83.9723   | 77.2347   |
| `rules.replay.branch-b`                  | ms   | 120 | 1         | 89.9056   | 91.3488   | 93.2166                                        | 95.0538                                         | 98.3157   | 91.5316   |
| `rules.replay.branch-c`                  | ms   | 120 | 1         | 88.1351   | 89.3590   | 91.1281                                        | 93.2980                                         | 93.4737   | 89.5338   |
| `rules.replay.branch-d`                  | ms   | 120 | 1         | 82.1143   | 83.1231   | 84.3274                                        | 85.0350                                         | 85.4050   | 83.2591   |
| `rules.replay.history-100`               | ms   | 120 | 1         | 200.2983  | 204.9458  | 218.6029                                       | 239.4600                                        | 301.3446  | 207.2171  |
| `rules.replay.history-100.concurrency-8` | ms   | 18  | 8         | 199.5960  | 201.3165  | n/a (only 18 sample(s); p95 needs at least 20) | n/a (only 18 sample(s); p99 needs at least 100) | 202.2138  | 201.2062  |
| `rules.replay.history-250`               | ms   | 33  | 1         | 885.1769  | 890.4161  | 899.3692                                       | n/a (only 33 sample(s); p99 needs at least 100) | 906.6476  | 891.9298  |
| `rules.replay.history-398`               | ms   | 21  | 1         | 1404.9471 | 1411.8708 | 1424.9085                                      | n/a (only 21 sample(s); p99 needs at least 100) | 1428.1651 | 1413.5653 |
| `rules.replay.history-400`               | ms   | 19  | 1         | 1496.1782 | 1512.0176 | n/a (only 19 sample(s); p95 needs at least 20) | n/a (only 19 sample(s); p99 needs at least 100) | 1527.1481 | 1512.1447 |

### 3.2 rules.legal-moves

| metric                                     | unit | n   | in flight | min     | p50     | p95     | p99     | max     | mean    |
| ------------------------------------------ | ---- | --- | --------- | ------- | ------- | ------- | ------- | ------- | ------- |
| `rules.legal-moves.endgame-kq`             | ms   | 300 | 1         | 1.9917  | 2.0339  | 2.2754  | 2.4228  | 2.4702  | 2.0594  |
| `rules.legal-moves.endgame-kq.cached`      | ms   | 300 | 1         | 0.0043  | 0.0045  | 0.0055  | 0.0067  | 0.0136  | 0.0046  |
| `rules.legal-moves.kiwipete`               | ms   | 300 | 1         | 4.0309  | 4.0793  | 4.3890  | 4.6403  | 5.3179  | 4.1473  |
| `rules.legal-moves.kiwipete.cached`        | ms   | 300 | 1         | 0.0051  | 0.0053  | 0.0063  | 0.0090  | 0.4661  | 0.0070  |
| `rules.legal-moves.kiwipete.concurrency-8` | ms   | 120 | 8         | 4.0884  | 4.1873  | 4.2836  | 4.3754  | 4.3846  | 4.1882  |
| `rules.legal-moves.max-legal-moves`        | ms   | 300 | 1         | 57.8502 | 59.1470 | 60.1468 | 61.3511 | 64.9751 | 59.2208 |
| `rules.legal-moves.max-legal-moves.cached` | ms   | 300 | 1         | 0.0043  | 0.0045  | 0.0049  | 0.0061  | 0.0083  | 0.0046  |
| `rules.legal-moves.middlegame`             | ms   | 300 | 1         | 2.1651  | 2.2053  | 2.4662  | 2.5462  | 2.6327  | 2.2416  |
| `rules.legal-moves.middlegame.cached`      | ms   | 300 | 1         | 0.0052  | 0.0054  | 0.0066  | 0.0073  | 0.0091  | 0.0056  |
| `rules.legal-moves.start`                  | ms   | 300 | 1         | 0.7317  | 0.7463  | 0.7858  | 0.9958  | 1.0383  | 0.7593  |
| `rules.legal-moves.start.cached`           | ms   | 300 | 1         | 0.0048  | 0.0050  | 0.0067  | 0.0139  | 0.0252  | 0.0055  |

### 3.3 rules.status

| metric                                  | unit | n   | in flight | min    | p50    | p95    | p99    | max    | mean   |
| --------------------------------------- | ---- | --- | --------- | ------ | ------ | ------ | ------ | ------ | ------ |
| `rules.status.checkmate-fools-mate`     | ms   | 200 | 1         | 0.0297 | 0.0303 | 0.0325 | 0.0374 | 0.0424 | 0.0306 |
| `rules.status.endgame-kq`               | ms   | 200 | 1         | 0.0538 | 0.0585 | 0.0641 | 0.0775 | 0.4219 | 0.0608 |
| `rules.status.endgame-lucena`           | ms   | 200 | 1         | 0.0402 | 0.0409 | 0.0446 | 0.0609 | 0.4133 | 0.0440 |
| `rules.status.insufficient-material`    | ms   | 200 | 1         | 0.0131 | 0.0134 | 0.0144 | 0.0183 | 0.0211 | 0.0136 |
| `rules.status.middlegame`               | ms   | 200 | 1         | 0.0579 | 0.0591 | 0.0651 | 0.0942 | 0.5428 | 0.0632 |
| `rules.status.middlegame.concurrency-8` | ms   | 120 | 8         | 0.0588 | 0.0602 | 0.0653 | 0.0764 | 0.1075 | 0.0612 |
| `rules.status.stalemate`                | ms   | 200 | 1         | 0.0071 | 0.0073 | 0.0079 | 0.0123 | 0.0229 | 0.0075 |
| `rules.status.start`                    | ms   | 200 | 1         | 0.0368 | 0.0377 | 0.0430 | 0.1666 | 0.6478 | 0.0443 |

### 3.4 rules.repetition

| metric                                       | unit | n   | in flight | min     | p50     | p95     | p99     | max     | mean    |
| -------------------------------------------- | ---- | --- | --------- | ------- | ------- | ------- | ------- | ------- | ------- |
| `rules.repetition.full-scan.history-100`     | ms   | 150 | 1         | 5.9309  | 6.0125  | 6.2725  | 6.4192  | 6.5812  | 6.0783  |
| `rules.repetition.full-scan.history-250`     | ms   | 150 | 1         | 20.4902 | 20.6993 | 21.0754 | 21.2178 | 22.0922 | 20.7304 |
| `rules.repetition.full-scan.history-398`     | ms   | 150 | 1         | 31.5928 | 32.1570 | 33.3021 | 34.8368 | 39.2039 | 32.3216 |
| `rules.repetition.ledger-lookup.history-100` | ms   | 400 | 1         | 0.0005  | 0.0006  | 0.0006  | 0.0009  | 0.0019  | 0.0006  |
| `rules.repetition.ledger-lookup.history-250` | ms   | 400 | 1         | 0.0005  | 0.0006  | 0.0006  | 0.0007  | 0.0014  | 0.0006  |
| `rules.repetition.ledger-lookup.history-398` | ms   | 400 | 1         | 0.0005  | 0.0006  | 0.0006  | 0.0007  | 0.0016  | 0.0006  |

### 3.5 rules.history

| metric                                    | unit  | n   | in flight | min    | p50    | p95    | p99                                             | max    | mean   |
| ----------------------------------------- | ----- | --- | --------- | ------ | ------ | ------ | ----------------------------------------------- | ------ | ------ |
| `rules.history.array-copy.398ply`         | ms    | 400 | 1         | 0.0005 | 0.0007 | 0.0011 | 0.0017                                          | 0.0363 | 0.0008 |
| `rules.history.response-bytes.398ply`     | bytes | 20  | 1         | 0.1289 | 0.1307 | 0.1344 | n/a (only 20 sample(s); p99 needs at least 100) | 0.1383 | 0.1316 |
| `rules.history.response-serialise.398ply` | ms    | 200 | 1         | 0.1284 | 0.1312 | 0.1376 | 0.1596                                          | 0.3793 | 0.1334 |

### 3.6 rules.decision-state

| metric                                 | unit | n   | in flight | min    | p50    | p95    | p99    | max    | mean   |
| -------------------------------------- | ---- | --- | --------- | ------ | ------ | ------ | ------ | ------ | ------ |
| `rules.decision-state.kiwipete`        | ms   | 400 | 1         | 0.0038 | 0.0040 | 0.0052 | 0.0078 | 0.3691 | 0.0051 |
| `rules.decision-state.max-legal-moves` | ms   | 400 | 1         | 0.0034 | 0.0035 | 0.0039 | 0.0045 | 0.0071 | 0.0036 |
| `rules.decision-state.middlegame`      | ms   | 400 | 1         | 0.0039 | 0.0043 | 0.0079 | 0.0133 | 0.0370 | 0.0056 |

### 3.7 provider

| metric                                               | unit | n   | in flight | min    | p50    | p95    | p99    | max    | mean   |
| ---------------------------------------------------- | ---- | --- | --------- | ------ | ------ | ------ | ------ | ------ | ------ |
| `provider.mock.decide-move.kiwipete`                 | ms   | 400 | 1         | 0.0180 | 0.0194 | 0.0322 | 0.0351 | 0.6527 | 0.0227 |
| `provider.mock.decide-move.max-legal-moves`          | ms   | 400 | 1         | 0.0691 | 0.0711 | 0.0765 | 0.0957 | 0.3553 | 0.0736 |
| `provider.mock.decide-move.middlegame`               | ms   | 400 | 1         | 0.0149 | 0.0204 | 0.0239 | 0.0362 | 0.7289 | 0.0222 |
| `provider.mock.decide-move.middlegame.concurrency-8` | ms   | 200 | 8         | 0.0147 | 0.0152 | 0.0205 | 0.0587 | 0.1143 | 0.0168 |

### 3.8 guard

| metric                               | unit | n   | in flight | min    | p50    | p95    | p99    | max    | mean   |
| ------------------------------------ | ---- | --- | --------- | ------ | ------ | ------ | ------ | ------ | ------ |
| `guard.apply-release`                | ms   | 800 | 1         | 0.0004 | 0.0004 | 0.0005 | 0.0010 | 0.0303 | 0.0005 |
| `guard.decide-reserve`               | ms   | 800 | 1         | 0.0006 | 0.0006 | 0.0008 | 0.0013 | 0.0113 | 0.0007 |
| `guard.decide-reserve.concurrency-8` | ms   | 300 | 8         | 0.0006 | 0.0006 | 0.0013 | 0.0030 | 0.0049 | 0.0008 |

### 3.9 hmac

| metric                    | unit | n   | in flight | min    | p50    | p95    | p99    | max    | mean   |
| ------------------------- | ---- | --- | --------- | ------ | ------ | ------ | ------ | ------ | ------ |
| `hmac.import-key`         | ms   | 100 | 1         | 0.0120 | 0.0128 | 0.0158 | 0.0169 | 0.0466 | 0.0135 |
| `hmac.sign`               | ms   | 600 | 1         | 0.0146 | 0.0161 | 0.0225 | 0.0344 | 0.6044 | 0.0188 |
| `hmac.sign.concurrency-8` | ms   | 200 | 8         | 0.0092 | 0.0100 | 0.0127 | 0.0210 | 0.0524 | 0.0106 |
| `hmac.verify`             | ms   | 600 | 1         | 0.0138 | 0.0152 | 0.0278 | 0.0813 | 0.1519 | 0.0184 |

### 3.10 store

| metric                           | unit | n   | in flight | min    | p50    | p95    | p99                                             | max    | mean   |
| -------------------------------- | ---- | --- | --------- | ------ | ------ | ------ | ----------------------------------------------- | ------ | ------ |
| `store.durable.read`             | ms   | 20  | 1         | 0.1200 | 0.1400 | 0.1400 | n/a (only 20 sample(s); p99 needs at least 100) | 0.1400 | 0.1340 |
| `store.durable.roundtrip`        | ms   | 20  | 1         | 0.4000 | 0.4200 | 0.4600 | n/a (only 20 sample(s); p99 needs at least 100) | 0.4600 | 0.4290 |
| `store.durable.write`            | ms   | 20  | 1         | 0.2600 | 0.2800 | 0.3000 | n/a (only 20 sample(s); p99 needs at least 100) | 0.3000 | 0.2810 |
| `store.memory.read`              | ms   | 600 | 1         | 0.0004 | 0.0009 | 0.0010 | 0.0014                                          | 0.0272 | 0.0009 |
| `store.memory.roundtrip`         | ms   | 400 | 1         | 0.0006 | 0.0007 | 0.0010 | 0.0018                                          | 0.0314 | 0.0008 |
| `store.memory.update`            | ms   | 600 | 1         | 0.0006 | 0.0009 | 0.0012 | 0.0015                                          | 0.0078 | 0.0009 |
| `store.retention.prune`          | ms   | 600 | 1         | 0.0109 | 0.0115 | 0.0170 | 0.0199                                          | 0.3394 | 0.0130 |
| `store.retention.prune.over-cap` | ms   | 200 | 1         | 0.1434 | 0.1897 | 0.2233 | 0.4802                                          | 0.6840 | 0.1847 |

### 3.11 api

| metric                                              | unit | n   | in flight | min       | p50       | p95                                           | p99                                             | max       | mean      |
| --------------------------------------------------- | ---- | --- | --------- | --------- | --------- | --------------------------------------------- | ----------------------------------------------- | --------- | --------- |
| `api.create`                                        | ms   | 8   | 1         | 3.8000    | 4.6000    | n/a (only 8 sample(s); p95 needs at least 20) | n/a (only 8 sample(s); p99 needs at least 100)  | 5.4000    | 4.7375    |
| `api.health`                                        | ms   | 8   | 1         | 0.6000    | 0.6000    | n/a (only 8 sample(s); p95 needs at least 20) | n/a (only 8 sample(s); p99 needs at least 100)  | 0.9000    | 0.6875    |
| `api.health.concurrency-8`                          | ms   | 8   | 8         | 11.0000   | 12.0000   | n/a (only 8 sample(s); p95 needs at least 20) | n/a (only 8 sample(s); p99 needs at least 100)  | 13.0000   | 12.3750   |
| `api.move.full-turn`                                | ms   | 8   | 1         | 147.3000  | 440.6000  | n/a (only 8 sample(s); p95 needs at least 20) | n/a (only 8 sample(s); p99 needs at least 100)  | 696.2000  | 449.3875  |
| `api.state.read.40ply`                              | ms   | 30  | 1         | 14.7000   | 15.1000   | 15.7000                                       | n/a (only 30 sample(s); p99 needs at least 100) | 16.2000   | 15.1733   |
| `api.state.read.40ply.concurrency-8.distinct-games` | ms   | 7   | 8         | 8494.0000 | 8524.0000 | n/a (only 7 sample(s); p95 needs at least 20) | n/a (only 7 sample(s); p99 needs at least 100)  | 8566.0000 | 8526.1429 |
| `api.state.read.40ply.concurrency-8.same-game`      | ms   | 7   | 8         | 8504.0000 | 8595.0000 | n/a (only 7 sample(s); p95 needs at least 20) | n/a (only 7 sample(s); p99 needs at least 100)  | 8632.0000 | 8573.5714 |

## 4. Concurrency: one in flight against eight in flight

Every workload below was measured twice: once with a single operation in
flight and once with eight. The two are reported side by side and are
never averaged together.

| workload                                                | 1 in flight (p50, ms) | 8 in flight (p50, ms) | ratio  | 8-in-flight metric                                   |
| ------------------------------------------------------- | --------------------- | --------------------- | ------ | ---------------------------------------------------- |
| Replay a 100-ply line                                   | 204.9458              | 201.3165              | 0.98   | `rules.replay.history-100.concurrency-8`             |
| Enumerate the legal moves of "kiwipete"                 | 4.0793                | 4.1873                | 1.03   | `rules.legal-moves.kiwipete.concurrency-8`           |
| Compute the status of "middlegame"                      | 0.0591                | 0.0602                | 1.02   | `rules.status.middlegame.concurrency-8`              |
| Ask the mock provider for a move                        | 0.0204                | 0.0152                | 0.75   | `provider.mock.decide-move.middlegame.concurrency-8` |
| Decide a guard reservation                              | 0.0006                | 0.0006                | 0.95   | `guard.decide-reserve.concurrency-8`                 |
| Sign a session token                                    | 0.0161                | 0.0100                | 0.62   | `hmac.sign.concurrency-8`                            |
| Read the state of a 40-ply game (one Durable Object)    | 15.1000               | 8595.0000             | 569.21 | `api.state.read.40ply.concurrency-8.same-game`       |
| Read the state of a 40-ply game (eight Durable Objects) | 15.1000               | 8524.0000             | 564.50 | `api.state.read.40ply.concurrency-8.distinct-games`  |
| Ask the Worker for its health (the harness's own cost)  | 0.6000                | 12.0000               | 20.00  | `api.health.concurrency-8`                           |

**How to read the ratio.** On Node the eight operations are _not_
parallel: one event loop runs one piece of JavaScript at a time, so the
eighth operation waits behind the other seven. A ratio near 8 therefore
means the workload is CPU-bound and the concurrency bought nothing.

**The Workers-runtime rows measure the harness as much as the
application.** The last row is the control: eight concurrent
`GET /api/health` requests, on a route that does no work at all. The
Workers test pool reaches the Worker through a loopback, and concurrent
calls through that loopback cost far more than sequential ones, so the
eight-in-flight API rows are dominated by that overhead. Read them as
"what the harness could push through", not as the deployment's
concurrency behaviour.

## 5. Provider latency, separately from application latency

The provider's latency and the application's latency are measured
**separately and never added together by assumption**: the provider
figures are taken on Node against the deterministic mock adapter, and
the application figures are taken in the Workers runtime against the
real Worker. The two numbers come from different runtimes, so their
difference is an order-of-magnitude indication, not a decomposition.

| number                                                | metric                                      | runtime | p50 (ms) | p95 (ms) | what it includes                                                                                                                                |
| ----------------------------------------------------- | ------------------------------------------- | ------- | -------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Ask the mock provider for a move in "middlegame"      | `provider.mock.decide-move.middlegame`      | node    | 0.0204   | 0.0239   | the provider adapter's own work: the request it builds and the distribution it returns. The **mock** adapter — no network call, nothing billed. |
| Ask the mock provider for a move in "kiwipete"        | `provider.mock.decide-move.kiwipete`        | node    | 0.0194   | 0.0322   | the same, in the highest-mobility position of the corpus.                                                                                       |
| Ask the mock provider for a move in "max-legal-moves" | `provider.mock.decide-move.max-legal-moves` | node    | 0.0711   | 0.0765   | the same, in the position with the largest candidate set (218 moves).                                                                           |
| Ask the Worker for its health                         | `api.health`                                | workers | 0.6000   | —        | the floor of the whole request path: the router, the origin check and the response.                                                             |
| Read the state of a 40-ply game                       | `api.state.read.40ply`                      | workers | 15.1000  | 15.7000  | a state request: the whole application path, with **no provider call at all**.                                                                  |
| Play one move and let the model answer                | `api.move.full-turn`                        | workers | 440.6000 | —        | a whole turn: the application's work **plus** the mock provider's.                                                                              |

The mock provider's own cost in the middlegame position is 0.0204 ms (p50).
The whole turn costs 440.6000 ms (p50) in the Workers runtime, of which the
application's own share is on the order of 440.5796 ms — but that subtraction
crosses a runtime boundary and must not be read as a precise split.

**No real provider was called.** The mock adapter is deterministic, free
and offline, so this report costs nothing and bills nothing. A real
provider's latency is dominated by the network and by the model and is
not represented by any number here.

## 6. The position corpus

The corpus digest is `59b-7ad00f0e`. Two runs with the same digest
were given the same inputs; a different digest means the corpus changed
and the numbers are not comparable.

### Positions

| id                      | FEN                                                                         | legal moves | pieces | provenance                                                                                                                                                                                                                                                                               |
| ----------------------- | --------------------------------------------------------------------------- | ----------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `start`                 | `rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1`                  | 20          | 39     | The FEN published by FIDE for the initial array. Identical to `DEFAULT_POSITION` in `packages/chess-core/src/game.ts`; the corpus copies it so that the benchmark does not silently depend on the rules package's export.                                                                |
| `middlegame`            | `r2qrbk1/1b1n1p1p/p2p1np1/1p1Pp3/P1p1P3/2P2NNP/1PB2PP1/R1BQR1K1 w - - 0 17` | 37          | 39     | Replayed from the standard opening by the written-out SAN move list `MIDDLEGAME_SAN` below (16 full moves). The line is the main line of the Closed Ruy Lopez: both castles are on the board, the knights are out, the queens are central and the pawns are locked on e5/d5/c4.          |
| `kiwipete`              | `r3k2r/p1ppqpbp/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1`      | 48          | 40     | The "Kiwipete" position from Tomasz Michniewski's collection of perft test positions, the one every chess engine uses as its first move-generation check because of its piece mobility, its castling rights and its en-passant edge cases. The FEN is the published one.                 |
| `max-legal-moves`       | `R6R/3Q4/1Q4Q1/4Q3/2Q4Q/Q4Q2/pp1Q4/kBNN1KB1 w - - 0 1`                      | 218         | 26     | The published position with the largest number of legal moves in any chess position. The FEN is the published one; the measured legal-move count is recorded alongside it in the benchmark output, because the engine is free to generate a different number and the difference matters. |
| `endgame-kq`            | `8/8/8/4k3/8/8/4KQ2/8 w - - 0 1`                                            | 25          | 10     | The elementary winning endgame K+Q vs K. The FEN is the standard textbook diagram position (white king e2, white queen f2, black king e4, white to move).                                                                                                                                |
| `endgame-lucena`        | `1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1`                                        | 14          | 12     | The Lucena position, the most studied endgame in chess (Lucena, "About the Ruy Lopez", 1758), with White to move. The FEN is the standard diagram.                                                                                                                                       |
| `endgame-kr`            | `8/8/8/8/8/8/k6R/7K w - - 0 1`                                              | 15          | 10     | The elementary winning endgame K+R vs K, in its standard textbook form (white king h1, white rook h2, black king a1, white to move).                                                                                                                                                     |
| `stalemate`             | `7k/5Q2/6K1/8/8/8/8/8 b - - 0 1`                                            | 0           | 10     | The standard stalemate diagram: the black king on h8 is not in check but has no legal move, because the queen on f7 and the king on g6 cover g8, g7 and h7.                                                                                                                              |
| `checkmate-fools-mate`  | `rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3`             | 0           | 39     | Fool's mate, the two-move mating pattern (1. f3 e5 2. g4 Qh4#), in its final position. The FEN is the standard diagram.                                                                                                                                                                  |
| `insufficient-material` | `8/8/8/8/8/8/8/k1K5 w - - 0 1`                                              | 0           | 9      | The elementary dead position K vs K, which is a draw by insufficient material (FIDE 5.2.2). The FEN is the standard diagram.                                                                                                                                                             |

### Generated lines

| id            | plies | seed | attempts | captures | halfmove clock | max occurrences | in progress | provenance                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------- | ----- | ---- | -------- | -------- | -------------- | --------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `history-100` | 100   | 1001 | 1        | 12       | 0              | 1               | yes         | Generated by the deterministic line builder in `corpus.mts` from the fixed seed 1001, starting from the standard array. The builder picks a legal move at every ply with a fixed pseudo-random sequence, preferring pawn moves and captures, refusing to repeat a position four times, and refusing to let the halfmove clock run past 150 (the seventy-five move rule). The resulting line is verified by replaying it through the rules engine before it is used. |
| `history-250` | 250   | 2501 | 1        | 16       | 45             | 1               | yes         | Generated by the deterministic line builder from the fixed seed 2501, by the same rules as `history-100`.                                                                                                                                                                                                                                                                                                                                                           |
| `history-398` | 398   | 3981 | 1        | 18       | 26             | 1               | yes         | Generated by the deterministic line builder from the fixed seed 3981, by the same rules as `history-100`. 398 plies is the longest line the server still accepts a _full_ turn on: `exceedsPlyCap` in `worker/src/game/limits.ts` refuses a turn that would take a branch past `MAX_GAME_PLIES` (400), and a full turn adds two plies.                                                                                                                              |
| `history-400` | 400   | 4001 | 1        | 18       | 51             | 2               | yes         | Generated by the deterministic line builder from the fixed seed 4001, by the same rules as `history-100`. 400 plies is `MAX_GAME_PLIES` (`packages/contracts/src/api.ts`), the hard cap on a single line.                                                                                                                                                                                                                                                           |
| `branch-a`    | 40    | 2101 | 1        | 6        | 0              | 1               | yes         | Generated by the deterministic line builder from the fixed seed 2101, starting from the `middlegame` position. One of four sibling branches off the same parent, each with its own seed.                                                                                                                                                                                                                                                                            |
| `branch-b`    | 40    | 2201 | 1        | 6        | 0              | 1               | yes         | Generated by the deterministic line builder from the fixed seed 2201, starting from the `middlegame` position.                                                                                                                                                                                                                                                                                                                                                      |
| `branch-c`    | 40    | 2301 | 1        | 5        | 0              | 1               | yes         | Generated by the deterministic line builder from the fixed seed 2301, starting from the `middlegame` position.                                                                                                                                                                                                                                                                                                                                                      |
| `branch-d`    | 40    | 2401 | 1        | 6        | 0              | 1               | yes         | Generated by the deterministic line builder from the fixed seed 2401, starting from the `middlegame` position.                                                                                                                                                                                                                                                                                                                                                      |

### Stored states

| id               | line          | plies | decisions | idempotency records | branches | provenance                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------- | ------------- | ----- | --------- | ------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `many-decisions` | `history-398` | 398   | 12        | 20                  | 1        | The branch of the `history-398` line (398 plies, the longest line the server still accepts a full turn on) with the decision records and the idempotency records a played game accumulates: twelve decisions and twenty idempotency records, built by `realisticGameState()` in `scripts/bench/lib/game-state.mts` from the shape in `worker/src/game/state.ts`. The counts are deliberately below the retention caps (`MAX_DECISION_RECORDS` is 256 and `MAX_COMPLETED_IDEMPOTENCY_RECORDS` is 128 in `packages/contracts/src/api.ts`), so the state is what an ordinary game looks like rather than a state at the limit. |

## 7. Cost centres — where the time goes

These are the places the time goes, found by reading the code and
confirmed (or not) by the measurements above. Every entry names the
file and the symbol, and says whether the claim rests on a number or on
reading the code.

| cost centre                                                                   | where                                                                                                                                                                                                                                          | mechanism                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | evidence                                                                                                                                                                                                                                            | confidence     |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| **The whole line is replayed on every read of a game**                        | `packages/chess-core/src/game.ts` — `replayGame()`<br>`worker/src/game/engine.ts` — `buildGame()`<br>`worker/src/game/handler.ts` — `handleState()`, `handleMove()`<br>`worker/src/game/state.ts` — `BranchState.moves`                        | The Durable Object stores the _line_, not the position: a branch holds the moves it was played with. Every read therefore rebuilds the position from the start of the line, and the cost grows with the length of the line — up to `MAX_GAME_PLIES` (400). A state request for a long game pays the whole replay, and so does every turn.                                                                                                                                                                                                   | `rules.replay.history-100` … `rules.replay.history-398`: the replay cost grows with the ply count.<br>`api.state.read.40ply`: the end-to-end cost of a state request includes exactly one such replay.                                              | measured       |
| **Replaying a line regenerates the legal moves of every position on the way** | `packages/chess-core/src/game.ts` — `ChessGameImpl.move()`, `ChessGameImpl.legalMoveList()`<br>`packages/chess-core/src/game.ts` — `ChessGameImpl.applyMove()`                                                                                 | `move()` validates the move by calling `legalMoves()`, which asks the engine for the whole candidate set (`chess.moves({verbose: true})`). The cache is keyed by the position hash and `applyMove()` clears it, so the engine generates the move list afresh for every ply of the line. A 400-ply replay is therefore 400 move generations, not one.                                                                                                                                                                                        | `rules.replay.history-398` is the cost of 400 such generations plus the bookkeeping around them.<br>`rules.legal-moves.kiwipete` is the cost of one generation in the highest-mobility position of the corpus.                                      | measured       |
| **The status computation asks the engine for the moves three times**          | `packages/chess-core/src/status.ts` — `computeStatus()`                                                                                                                                                                                        | `computeStatus()` calls `chess.isCheckmate()`, `chess.isStalemate()` and `chess.isInsufficientMaterial()`. The first two are each "is the side to move in check, and does it have a move?" — and each answer needs a full move generation. `isInsufficientMaterial()` does not generate moves, but it walks the board. The status is computed on every turn and on every state request.                                                                                                                                                     | `rules.status.middlegame`, `rules.status.stalemate` and `rules.status.checkmate-fools-mate`: the cost of one status computation in an ordinary, a terminal and a mating position.                                                                   | measured       |
| **The FEN is rendered again and again for the same position**                 | `packages/chess-core/src/status.ts` — `computeStatus()`<br>`packages/chess-core/src/game.ts` — `occurrenceCount()`, `ChessGameImpl.isAutomaticallyOver()`, `ChessGameImpl.applyMove()`<br>`packages/chess-core/src/fen.ts` — `halfmoveClock()` | `chess.fen()` builds a string out of the position. `computeStatus()` calls it twice (once for the halfmove clock, once for the repetition lookup); `applyMove()` calls it once per move to record the position in the repetition ledger; `isAutomaticallyOver()` calls it twice more. A replay of a 400-ply line renders the FEN at least 400 times, and each rendering is thrown away immediately after a field is read out of it.                                                                                                         | `rules.replay.history-398` includes 400 FEN renderings; `rules.status.middlegame` includes two.                                                                                                                                                     | measured       |
| **The engine-facing repetition count walks the whole history**                | `packages/chess-core/src/repetition.ts` — `occurrenceCount()`                                                                                                                                                                                  | `occurrenceCount()` asks the engine for its whole verbose history — one move object allocated per ply — and compares the identity of every position with the current one. It is O(line length). The server's own path does _not_ use it: `computeStatus()` reads the `RepetitionLedger` the game maintains, which is a map lookup. The full scan is the cost of the engine-facing API, and of anything that asks the engine rather than the game.                                                                                           | `rules.repetition.full-scan.history-100` … `history-398`: the cost grows with the length of the line.<br>`rules.repetition.ledger-lookup.history-398`: the ledger lookup does not grow with the length of the line.                                 | measured       |
| **Every write rewrites the whole game state**                                 | `worker/src/game/store.ts` — `DurableObjectGameStore.update()`<br>`worker/src/game/state.ts` — `GameState`                                                                                                                                     | The state is one value under one key. A turn writes it twice — once to reserve the turn, once to commit it — and each write carries every branch's moves, every decision record and every idempotency record. The write cost therefore grows with the size of the whole game, not with the size of the change.                                                                                                                                                                                                                              | `store.durable.write`: a write of a 400-ply branch with twelve decision records and twenty idempotency records, against real Durable Object storage.<br>`store.memory.update`: the same write without the platform.                                 | measured       |
| **The retention policy is re-run on every write**                             | `worker/src/game/limits.ts` — `pruneIdempotency()`, `pruneDecisions()`<br>`worker/src/game/handler.ts` — `handleMove()` (the commit transaction)                                                                                               | The commit transaction calls `pruneIdempotency()`, which filters every idempotency record, sorts the completed ones by age and rebuilds the map, and `pruneDecisions()`, which returns the decision map unchanged while it is under `MAX_DECISION_RECORDS` (256) and only sorts and compacts when it is over. Both run on every committed turn, even when nothing needs to be evicted — and `pruneIdempotency()` does its filtering and sorting work every single time.                                                                     | `store.retention.prune`: the cost of both together on an ordinary game state.<br>`store.retention.prune.over-cap`: the cost when the policy has to evict and compact, which is the worst case rather than the ordinary one.                         | measured       |
| **Every decision record keeps its own copy of the line**                      | `worker/src/game/state.ts` — `DecisionRecord.movesBefore`<br>`worker/src/game/handler.ts` — `handleMove()` (the commit transaction)<br>`worker/src/game/limits.ts` — `pruneDecisions()`, `compactDecision()`                                   | A decision record stores the line as it stood immediately before the model's move, so that "what else could you have played?" can be answered without another provider call. That copy is a _second_ copy of the branch's moves, and it is kept until the record is compacted — which only happens once the game holds more than `MAX_DECISION_RECORDS` (256) decisions. A long game therefore stores its line many times over, and the state the Durable Object writes grows with the number of decisions as well as with the line length. | `store.memory.update` and `store.durable.write`: the cost of writing a state that holds a 398-ply branch, twelve decision records and twenty idempotency records.<br>`store.retention.prune`: what the policy does to those records on every write. | measured       |
| **Every response carries the whole line and the whole candidate set**         | `worker/src/game/handler.ts` — `handleState()`, `handleMove()`<br>`packages/contracts/src/api.ts` — `gameStateResponseSchema`, `moveResponseSchema`                                                                                            | The state response contains the full history and the full legal-move list. The browser already holds the history it has seen, so most of the bytes are re-sent on every request — and the same body is what the Durable Object stores in its idempotency record.                                                                                                                                                                                                                                                                            | `rules.history.response-bytes.398ply`: the size of the response for a 398-ply game.<br>`rules.history.response-serialise.398ply`: the cost of building and serialising it.                                                                          | measured       |
| **The idempotent replay path parses and re-serialises the stored body**       | `worker/src/game/handler.ts` — `reissueWithCurrentToken()`                                                                                                                                                                                     | A repeated request is answered from the stored response body, but the body carries a session token that has been superseded. The body is therefore parsed as JSON, the token is replaced and the body is serialised again — on a body that can be hundreds of kilobytes.                                                                                                                                                                                                                                                                    | `rules.history.response-serialise.398ply` gives the cost of serialising such a body; the replay path adds a parse on top.                                                                                                                           | read-from-code |
| **The provider's input is rebuilt from the FEN on every turn**                | `packages/chess-core/src/decision.ts` — `buildDecisionState()`<br>`worker/src/game/handler.ts` — `handleMove()` (the reservation plan)                                                                                                         | `decisionState()` renders the FEN, parses it back into fields and builds the board rows the contract asks for. It is built once per turn, on top of the FEN the replay already rendered.                                                                                                                                                                                                                                                                                                                                                    | `rules.decision-state.middlegame`: the cost of building it.                                                                                                                                                                                         | measured       |
| **The guard rewrites its whole reservation ledger on every decision**         | `worker/src/security/inference-guard.ts` — `sweepExpired()`, `decideReservation()`, `applyRelease()`                                                                                                                                           | Every reservation and every release filters the reservation array to drop the expired entries and writes the whole state back. The array is bounded by `maxInFlight` (4 by default), so the cost is small and bounded — this is recorded so that it is not mistaken for a bottleneck.                                                                                                                                                                                                                                                       | `guard.decide-reserve`, `guard.apply-release`: the cost of the decision itself, on Node.                                                                                                                                                            | measured       |
| **One telemetry line is written per request and per decision**                | `worker/src/services/log.ts` — `logEvent()`<br>`worker/src/providers/log.ts` — `logProviderEvent()`                                                                                                                                            | Every request, every decision and every branch writes one JSON line with `console.info`. In the Workers runtime that is a write to the deployment's log stream, which is not free, and it is on the path of every request.                                                                                                                                                                                                                                                                                                                  | Not measured directly: the telemetry line is stubbed out during the measurements in this report, so the numbers here do not include it.                                                                                                             | read-from-code |

These were measured too, and they are not where the time goes. They are
listed so that the cost centres above are read in proportion.

| what                                   | p50 (ms) | why it does not matter                                                                                                                   |
| -------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `hmac.sign`                            | 0.0161   | Minting a session token. It happens once per response and costs microseconds.                                                            |
| `hmac.verify`                          | 0.0152   | Verifying a session token. It happens once per authenticated request and costs microseconds.                                             |
| `guard.decide-reserve`                 | 0.0006   | The inference guard's decision. It is pure, it is bounded by `maxInFlight` (4), and it costs microseconds.                               |
| `guard.apply-release`                  | 0.0004   | Releasing a guard reservation. Same reasoning.                                                                                           |
| `provider.mock.decide-move.middlegame` | 0.0204   | The provider adapter's own work against the mock. It is the provider's cost, not the application's, and it is not billable.              |
| `store.memory.read`                    | 0.0009   | Reading the state from the in-memory store. It is the floor under the Durable Object storage cost, not the floor under the application.  |
| `rules.legal-moves.kiwipete.cached`    | 0.0053   | Enumerating the legal moves of a position the rules layer has already enumerated. It is a map lookup, but the _cold_ enumeration is not. |

## 8. Run-to-run spread

The harness was run **twice on the same tree**, and the two runs were
compared metric by metric. The difference is the noise floor of this
harness: a number that moves by more than that between two runs of the
same code is not a stable measurement.

Across the 66 metric(s) that both runs produced, the
**median** relative difference between the two p50s is 0.0% and the
**worst** is 0.0%.

| metric                                               | run 1 p50 | run 2 p50 | difference | run 1 p95 | run 2 p95 | difference |
| ---------------------------------------------------- | --------- | --------- | ---------- | --------- | --------- | ---------- |
| `api.create`                                         | 4.6000    | 4.6000    | 0.0%       | —         | —         | —          |
| `api.health`                                         | 0.6000    | 0.6000    | 0.0%       | —         | —         | —          |
| `api.health.concurrency-8`                           | 12.0000   | 12.0000   | 0.0%       | —         | —         | —          |
| `api.move.full-turn`                                 | 440.6000  | 440.6000  | 0.0%       | —         | —         | —          |
| `api.state.read.40ply`                               | 15.1000   | 15.1000   | 0.0%       | 15.7000   | 15.7000   | 0.0%       |
| `api.state.read.40ply.concurrency-8.distinct-games`  | 8524.0000 | 8524.0000 | 0.0%       | —         | —         | —          |
| `api.state.read.40ply.concurrency-8.same-game`       | 8595.0000 | 8595.0000 | 0.0%       | —         | —         | —          |
| `guard.apply-release`                                | 0.0004    | 0.0004    | 0.0%       | 0.0005    | 0.0005    | 0.0%       |
| `guard.decide-reserve`                               | 0.0006    | 0.0006    | 0.0%       | 0.0008    | 0.0008    | 0.0%       |
| `guard.decide-reserve.concurrency-8`                 | 0.0006    | 0.0006    | 0.0%       | 0.0013    | 0.0013    | 0.0%       |
| `hmac.import-key`                                    | 0.0128    | 0.0128    | 0.0%       | 0.0158    | 0.0158    | 0.0%       |
| `hmac.sign`                                          | 0.0161    | 0.0161    | 0.0%       | 0.0225    | 0.0225    | 0.0%       |
| `hmac.sign.concurrency-8`                            | 0.0100    | 0.0100    | 0.0%       | 0.0127    | 0.0127    | 0.0%       |
| `hmac.verify`                                        | 0.0152    | 0.0152    | 0.0%       | 0.0278    | 0.0278    | 0.0%       |
| `provider.mock.decide-move.kiwipete`                 | 0.0194    | 0.0194    | 0.0%       | 0.0322    | 0.0322    | 0.0%       |
| `provider.mock.decide-move.max-legal-moves`          | 0.0711    | 0.0711    | 0.0%       | 0.0765    | 0.0765    | 0.0%       |
| `provider.mock.decide-move.middlegame`               | 0.0204    | 0.0204    | 0.0%       | 0.0239    | 0.0239    | 0.0%       |
| `provider.mock.decide-move.middlegame.concurrency-8` | 0.0152    | 0.0152    | 0.0%       | 0.0205    | 0.0205    | 0.0%       |
| `rules.decision-state.kiwipete`                      | 0.0040    | 0.0040    | 0.0%       | 0.0052    | 0.0052    | 0.0%       |
| `rules.decision-state.max-legal-moves`               | 0.0035    | 0.0035    | 0.0%       | 0.0039    | 0.0039    | 0.0%       |
| `rules.decision-state.middlegame`                    | 0.0043    | 0.0043    | 0.0%       | 0.0079    | 0.0079    | 0.0%       |
| `rules.history.array-copy.398ply`                    | 0.0007    | 0.0007    | 0.0%       | 0.0011    | 0.0011    | 0.0%       |
| `rules.history.response-bytes.398ply`                | 0.1307    | 0.1307    | 0.0%       | 0.1344    | 0.1344    | 0.0%       |
| `rules.history.response-serialise.398ply`            | 0.1312    | 0.1312    | 0.0%       | 0.1376    | 0.1376    | 0.0%       |
| `rules.legal-moves.endgame-kq`                       | 2.0339    | 2.0339    | 0.0%       | 2.2754    | 2.2754    | 0.0%       |
| `rules.legal-moves.endgame-kq.cached`                | 0.0045    | 0.0045    | 0.0%       | 0.0055    | 0.0055    | 0.0%       |
| `rules.legal-moves.kiwipete`                         | 4.0793    | 4.0793    | 0.0%       | 4.3890    | 4.3890    | 0.0%       |
| `rules.legal-moves.kiwipete.cached`                  | 0.0053    | 0.0053    | 0.0%       | 0.0063    | 0.0063    | 0.0%       |
| `rules.legal-moves.kiwipete.concurrency-8`           | 4.1873    | 4.1873    | 0.0%       | 4.2836    | 4.2836    | 0.0%       |
| `rules.legal-moves.max-legal-moves`                  | 59.1470   | 59.1470   | 0.0%       | 60.1468   | 60.1468   | 0.0%       |
| `rules.legal-moves.max-legal-moves.cached`           | 0.0045    | 0.0045    | 0.0%       | 0.0049    | 0.0049    | 0.0%       |
| `rules.legal-moves.middlegame`                       | 2.2053    | 2.2053    | 0.0%       | 2.4662    | 2.4662    | 0.0%       |
| `rules.legal-moves.middlegame.cached`                | 0.0054    | 0.0054    | 0.0%       | 0.0066    | 0.0066    | 0.0%       |
| `rules.legal-moves.start`                            | 0.7463    | 0.7463    | 0.0%       | 0.7858    | 0.7858    | 0.0%       |
| `rules.legal-moves.start.cached`                     | 0.0050    | 0.0050    | 0.0%       | 0.0067    | 0.0067    | 0.0%       |
| `rules.repetition.full-scan.history-100`             | 6.0125    | 6.0125    | 0.0%       | 6.2725    | 6.2725    | 0.0%       |
| `rules.repetition.full-scan.history-250`             | 20.6993   | 20.6993   | 0.0%       | 21.0754   | 21.0754   | 0.0%       |
| `rules.repetition.full-scan.history-398`             | 32.1570   | 32.1570   | 0.0%       | 33.3021   | 33.3021   | 0.0%       |
| `rules.repetition.ledger-lookup.history-100`         | 0.0006    | 0.0006    | 0.0%       | 0.0006    | 0.0006    | 0.0%       |
| `rules.repetition.ledger-lookup.history-250`         | 0.0006    | 0.0006    | 0.0%       | 0.0006    | 0.0006    | 0.0%       |
| `rules.repetition.ledger-lookup.history-398`         | 0.0006    | 0.0006    | 0.0%       | 0.0006    | 0.0006    | 0.0%       |
| `rules.replay.branch-a`                              | 77.0213   | 77.0213   | 0.0%       | 79.2000   | 79.2000   | 0.0%       |
| `rules.replay.branch-b`                              | 91.3488   | 91.3488   | 0.0%       | 93.2166   | 93.2166   | 0.0%       |
| `rules.replay.branch-c`                              | 89.3590   | 89.3590   | 0.0%       | 91.1281   | 91.1281   | 0.0%       |
| `rules.replay.branch-d`                              | 83.1231   | 83.1231   | 0.0%       | 84.3274   | 84.3274   | 0.0%       |
| `rules.replay.history-100`                           | 204.9458  | 204.9458  | 0.0%       | 218.6029  | 218.6029  | 0.0%       |
| `rules.replay.history-100.concurrency-8`             | 201.3165  | 201.3165  | 0.0%       | —         | —         | —          |
| `rules.replay.history-250`                           | 890.4161  | 890.4161  | 0.0%       | 899.3692  | 899.3692  | 0.0%       |
| `rules.replay.history-398`                           | 1411.8708 | 1411.8708 | 0.0%       | 1424.9085 | 1424.9085 | 0.0%       |
| `rules.replay.history-400`                           | 1512.0176 | 1512.0176 | 0.0%       | —         | —         | —          |
| `rules.status.checkmate-fools-mate`                  | 0.0303    | 0.0303    | 0.0%       | 0.0325    | 0.0325    | 0.0%       |
| `rules.status.endgame-kq`                            | 0.0585    | 0.0585    | 0.0%       | 0.0641    | 0.0641    | 0.0%       |
| `rules.status.endgame-lucena`                        | 0.0409    | 0.0409    | 0.0%       | 0.0446    | 0.0446    | 0.0%       |
| `rules.status.insufficient-material`                 | 0.0134    | 0.0134    | 0.0%       | 0.0144    | 0.0144    | 0.0%       |
| `rules.status.middlegame`                            | 0.0591    | 0.0591    | 0.0%       | 0.0651    | 0.0651    | 0.0%       |
| `rules.status.middlegame.concurrency-8`              | 0.0602    | 0.0602    | 0.0%       | 0.0653    | 0.0653    | 0.0%       |
| `rules.status.stalemate`                             | 0.0073    | 0.0073    | 0.0%       | 0.0079    | 0.0079    | 0.0%       |
| `rules.status.start`                                 | 0.0377    | 0.0377    | 0.0%       | 0.0430    | 0.0430    | 0.0%       |
| `store.durable.read`                                 | 0.1400    | 0.1400    | 0.0%       | 0.1400    | 0.1400    | 0.0%       |
| `store.durable.roundtrip`                            | 0.4200    | 0.4200    | 0.0%       | 0.4600    | 0.4600    | 0.0%       |
| `store.durable.write`                                | 0.2800    | 0.2800    | 0.0%       | 0.3000    | 0.3000    | 0.0%       |
| `store.memory.read`                                  | 0.0009    | 0.0009    | 0.0%       | 0.0010    | 0.0010    | 0.0%       |
| `store.memory.roundtrip`                             | 0.0007    | 0.0007    | 0.0%       | 0.0010    | 0.0010    | 0.0%       |
| `store.memory.update`                                | 0.0009    | 0.0009    | 0.0%       | 0.0012    | 0.0012    | 0.0%       |
| `store.retention.prune`                              | 0.0115    | 0.0115    | 0.0%       | 0.0170    | 0.0170    | 0.0%       |
| `store.retention.prune.over-cap`                     | 0.1897    | 0.1897    | 0.0%       | 0.2233    | 0.2233    | 0.0%       |

## 9. What was not measured, and why

A baseline that hides its gaps is worse than no baseline. These are the
things this harness does not measure, and the reason for each.

- **A real provider's latency.** Every provider measurement in this report is taken against the **mock** adapter (`worker/src/providers/mock.ts`), which makes no network call and is not billable. A real provider's answer is dominated by the network and by the model, and it would vary with the provider, the model and the provider's own load — none of which this harness controls. What the mock measures is the part of the turn the application owns: the request it builds, the candidate set it sends and the work it does with the answer.
- **The deployed edge.** The Workers-runtime numbers are taken in Miniflare, on this machine. They contain no Cloudflare edge, no colo, no real Durable Object placement, no TLS, no real network and no real log stream. They are the application's cost, not the platform's.
- **The cost of writing the application's telemetry line.** The application writes one `console.info` line per request, per decision and per branch. During every measurement that call is intercepted and counted rather than printed, so the reported numbers do not include the cost of writing it. In a deployment that cost is a write to the log stream, and it is not free.
- **Cold starts.** Every sample is taken in a warm isolate. The first request a cold Durable Object serves — the one that pays for module evaluation, the first storage read and the first JIT warm-up — is not represented by any number here.
- **The inference guard's Durable Object round trip, in isolation.** What is measured on Node is the guard's _decision_ (`decideReservation()` and `applyRelease()`), which is pure. The guard's storage transaction is part of the end-to-end turn (`api.move.full-turn`) but is not separated from it.
- **The browser.** The web client's rendering, animation and input handling are not in the request path this harness measures, and the harness drives the API directly.
- **The branch route (`POST /api/branch`).** The branch route is covered by the integration suite but has no metric of its own here. The corpus contains four forked branches, so the _replay_ of a non-main line is measured; the cost of _creating_ one is not.
- **Memory.** No heap or allocation profiling was done. The report says how long things take, not how much memory they use.
- **Perft.** The deep perft suite is a separate, heavyweight job with its own resource budget; it is not part of this harness and its results do not appear here.
- **Two concurrent turns on the same game.** The concurrency figures measure several _reads_ at once. Two concurrent writes to the same branch are serialised by the Durable Object and are refused by the turn-reservation rule rather than queued, so there is no meaningful latency to report for them.

## 10. Reproducing this

```
node scripts/bench/run.mts
```

The command writes:

- the raw samples of every metric, one file each, under `artifacts/bench/2026-10-24T00-28-36-113Z/raw/`;
- the corpus manifest, under `artifacts/bench/2026-10-24T00-28-36-113Z/corpus.json`;
- the machine-readable summary, under `artifacts/bench/latest.json`;
- this report, under `artifacts/bench/BASELINE.md`.

The measurements were taken against the commit recorded in section 2.
The sources the benchmark exercises did not change while the run was in progress.

Nothing in `packages/chess-core` or `worker/src` was modified for these
measurements.
