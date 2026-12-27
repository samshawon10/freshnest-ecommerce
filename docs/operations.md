# Recovery and performance runbook

## Customer address defaults

P03.1 adds the optional `Address.isDefault` boolean and the non-unique `{user:1,isDefault:1}` lookup index. It intentionally does not create a unique partial default index: legacy customers may already have multiple defaults, and address correctness is serialized by a transaction that updates the owning User's addressRevision before reading or changing that customer's addresses. This requires a MongoDB replica set or sharded cluster with transaction support. On first customer address list or write, a repeatable lazy normalization picks the earliest existing default by createdAt then ObjectId, or the oldest address if no default exists, and clears the rest. It preserves address contents and leaves order delivery snapshots unchanged. No collection is dropped or rewritten in bulk. Automated account tests use the disposable loopback replica set and synthetic users only.

## Backups

Assume no automatic free-tier backups. Assign a rotating operator. Dump daily while changing data and before imports, migrations or releases. Keep seven daily and four weekly copies, including a separate encrypted offline copy. Aim for at most one day of data loss between successful daily backups. Record date, database, tool/server versions, counts, totals and checksum in a restricted manifest. Check failures immediately.

Use matching MongoDB Database Tools and a compatible restore server. Pause writes and drain pending operations for a consistent per-database dump. These examples use a local development instance and an existing private encrypted directory outside the repository. For authenticated instances use restricted database users, TLS and password prompts or a protected tool config. Keep credentials out of shell history, logs and archives. Never share backup files in Git or chat.

```powershell
$file = Join-Path $HOME ("private-backups/freshnest-" + (Get-Date -Format yyyyMMdd-HHmmss) + ".archive.gz")
mongodump --host 127.0.0.1 --port 27017 --db freshnest_dev --gzip --archive="$file"
if ($LASTEXITCODE -ne 0) { throw "Dump failed" }
Get-FileHash -Algorithm SHA256 $file
```

Resume writes after the dump. For optional human-readable fixture export use `mongoexport --db freshnest_dev --collection products --jsonArray --out "$HOME/private-backups/products.json"`. JSON exports omit indexes and may lose BSON types. Use the BSON archive for recovery.

Verify SHA-256 against the saved manifest. Start a separate empty local instance on port 27018. Restore once into a fresh database using [MongoDB namespace remapping](https://www.mongodb.com/docs/database-tools/mongorestore/).

```powershell
mongorestore --host 127.0.0.1 --port 27018 --gzip --archive="$file" --nsFrom="freshnest_dev.*" --nsTo="freshnest_check.*" --stopOnError
if ($LASTEXITCODE -ne 0) { throw "Restore failed" }
mongosh --port 27018 freshnest_check --eval 'db.getCollectionNames().forEach(n=>print(n,db[n].countDocuments(),db[n].getIndexes().length))'
```

Compare counts, unique indexes, product/category references, inventory, order totals and payment identifiers with the manifest. Run read-only smoke checks in isolation with external callbacks disabled. Rehearse monthly and record time to recovery. On real recovery freeze traffic, preserve the original, reconcile writes since the snapshot and payment events, rotate exposed credentials, then switch the URI only after verification. Keep the old database for rollback. For lost demo data only, run npm run seed against local freshnest_dev. This replenishes missing samples and cannot recover user transactions.

## Performance protocol

These are proposed acceptance conditions and targets. No production or feature performance has been measured in P00.

1. Run a production client build and `npm exec -w client -- vite preview --port 5173` with the normal API and isolated indexed database. Record commit, browser, machine, dataset, connection and cache state. Use Chrome Lighthouse and DevTools Performance/Network. At desktop and mobile widths repeat ten cold and ten warm visits per page over 10 Mbps down, 2 Mbps up, 50 ms RTT with no CPU throttling. Target p75 navigation load and LCP below two seconds separately on home, catalog and detail. Report throttled mobile results separately. Inspect image weights, render blocking, JS chunks and layout shifts.
2. Use local k6 or Artillery on synthetic data after modules exist. Ramp 1, 10, 25 and 50 virtual users for five minutes per step with 2–5 s think time. Mix 40% catalog pages, 25% search/filter, 20% details, 10% authenticated cart reads and 5% sandbox cart updates. Use distinct accounts, valid cookies and CSRF headers. Separately race checkout on scarce stock, replay callbacks and test support reconnects. No real payments. Account for the shared IP throttle, record 429s separately and use separate local clients when needed.

### P03.2B support verification

Support writes require MongoDB transactions. Startup uses `autoIndex: false`, performs a support migration preflight/backfill that preserves existing records, then creates and verifies support unique indexes. Existing duplicate open conversations, orphan messages, or duplicate idempotency keys fail startup with a diagnostic instead of deleting or rewriting records. Resolve these conflicts with an explicitly reviewed data repair before retrying. The integration suite runs against its own disposable loopback replica set; do not point it at Atlas development data.

`npm run e2e -- --grep "P03.2B support"` exercises customer and admin messaging, unassigned metadata privacy, claim/close, persistent notifications, account switching and responsive support screenshots at 320, 360, 390, 430, 768, 1024, 1280 and 1440 pixels. Its local API concurrency sample is diagnostic, not a production capacity test. Browser page load/LCP and API request latency are reported separately. Captured `.cache/support` screenshots are local evidence and must not be committed.
3. Record throughput, p50/p95/p99 latency by route, timeouts, 4xx/5xx counts and unexpected failures/total requests. Initial goals are p95 reads below 300 ms and unexpected errors below 1%. Correlate with CPU, RAM, event loop delay, GC, disk, network and connection pool waits using Task Manager, Node profiler, mongostat and mongotop.
4. In mongosh inspect representative queries with `db.products.find({category:ObjectId("000000000000000000000001"),active:true}).sort({price:1}).explain("executionStats")`. Compare documents and keys examined to returned rows, scans, blocking sorts and execution time on larger fixtures. Test actual net-price filters separately. Measure before and after each index or query change and account for write overhead. Report measured percentiles with sample sizes and bottlenecks separately from targets.

## P03.2A verification

Use Node 24 and the existing isolatedDatabase helper in server/test/isolated.ts. It starts a disposable MongoDB 8.2.11 replica set and verifies loopback host, port and test database before fixture writes. Never substitute MONGODB_URI, Atlas, a developer database or production credentials. If using a cached local binary set MONGOMS_SYSTEM_BINARY to its absolute executable path. Set PW_CHANNEL=msedge when using installed Edge.

Run npm run build, npm test and npm run e2e. Focused checks use npm test -- server/test/security.test.ts and npm run e2e -- -g P03.2A. The browser test uses synthetic identities and masked values. Keep .cache/security-ui ignored. For timing use the compiled client and server on loopback with disposable users, separate fresh and warm browser contexts, and report HTTP failures along with p50/p95. Measure the bcrypt work, committed transaction and time from revocation dispatch to idle client disconnect separately. Keep cost 12 and all request limits enabled.
