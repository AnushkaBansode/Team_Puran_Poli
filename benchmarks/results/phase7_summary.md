# MASTERmind AI — Phase 7 Local Benchmark Summary

- Environment: `local-isolated-sqlite-wal-uvicorn-w1`
- Python: `3.13.13` | CPU logical: `16` | RAM: `15.71 GB`
- Database note: Local benchmarks run on an isolated temporary SQLite WAL database migrated to Alembic 0010; results do NOT represent production Supabase PostgreSQL network latency.

## Latency & Throughput Chart
```
Profile      | RPS    | p50 (ms) | p95 (ms) | p99 (ms) | p95 Latency Bar
------------------------------------------------------------------------------
smoke        |   24.9 |    22.58 |   431.48 |   935.71 | #
baseline     |   24.4 |    75.38 |  1120.26 |  2250.86 | #
load         |    6.8 |   297.05 | 15060.83 | 19193.91 | ##################
stress       |    7.9 |   396.74 | 19633.41 | 20014.90 | ########################
spike        |    5.2 |  1358.71 | 20010.95 | 20018.40 | ########################
soak         |    7.0 |   254.95 |  6378.74 | 10050.80 | ########
```