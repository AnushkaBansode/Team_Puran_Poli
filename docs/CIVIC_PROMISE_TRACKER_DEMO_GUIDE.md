# Civic Promise Tracker — Demonstration Guide

**Branch:** `feature/pragati-civic-promise-tracker` (`f7bcbce`)
**Demo Mode:** Synthetic local data · Isolated SQLite database (`E:` drive) · Simulated portal notifications · Deterministic local extraction fallback (live Gemini **not** used in this demo setup)

---

## 1. What Is Civic Promise Tracker? (The USP)

Traditional grievance portals track **one SLA deadline per complaint** (for example, 7 days). During those 7 days, an officer might reply:

> *"We will arrange a water tanker tomorrow, inspect the damaged pipeline within two days and complete repairs within five days."*

Without Civic Promise Tracker, those three commitments vanish into a plain text log. If no tanker arrives tomorrow, the complaint still looks "green / within SLA" for six more days.

**Civic Promise Tracker** turns every confirmed commitment into an individually tracked, time-bound promise — showing:
- **Exact individual deadlines** in IST (independent of the 7-day grievance SLA).
- **Officer confirmation gate** — AI suggestions are advisory only until approved.
- **Immutable accountability** — revising a deadline keeps the original deadline and records a mandatory reason.
- **Instant transparency** — citizens track confirmed promises; supervisors and the Collector spot **overdue commitments inside healthy SLAs**.

---

## 2. Safe Local Startup (PowerShell, E: Drive Only)

> [!WARNING]
> **Safety note on `scripts/demo_promise_tracker.py`:** The current untracked helper script deletes `data/processed/promise_demo_v2.db` (`unlink()`) **before** validating that `PROMISE_DEMO_PASSWORD` is set. **Do NOT run it against an existing demo database** if you want to preserve its data, and never run it without first setting `PROMISE_DEMO_PASSWORD`. For a clean reset only, explicitly set `$env:PROMISE_DEMO_PASSWORD` first before running the script.

### Prerequisites
Use the **existing** seeded isolated database (`E:\HackFusion4\mastermind-ai\data\processed\promise_demo_v2.db`, already migrated to `0017_civic_promise_tracker`). No reseed is needed to run the demo.

### Terminal 1 — Start Backend (`http://127.0.0.1:8000`)
This command isolates the backend from the workspace `.env` (avoiding the pre-existing `CORS_ORIGINS` parsing quirk and preventing any accidental Supabase, Gemini, or SMTP connection):

```powershell
$env:TEMP = "E:\HackFusion4\mastermind-ai\.pytest_cache\demo_tmp"
$env:TMP = "E:\HackFusion4\mastermind-ai\.pytest_cache\demo_tmp"
New-Item -ItemType Directory -Force -Path $env:TEMP | Out-Null

$env:APP_ENV = "development"
$env:DATABASE_URL = "sqlite:///E:/HackFusion4/mastermind-ai/data/processed/promise_demo_v2.db"
$env:MIGRATION_DATABASE_URL = $env:DATABASE_URL
$env:AUTH_SECRET_KEY = "<replace-with-local-random-signing-key>"
$env:GEMINI_API_KEY = ""
$env:LANGSMITH_TRACING = "false"
$env:LANGCHAIN_TRACING_V2 = "false"
$env:SMTP_HOST = ""
$env:SLA_SWEEP_ENABLED = "true"
$env:SLA_SWEEP_INTERVAL_SECONDS = "60"
$env:CORS_ORIGINS = '["http://localhost:5174","http://127.0.0.1:5174"]'

.\.venv\Scripts\python.exe -c "import pydantic_settings.sources.providers.dotenv as d, uvicorn; d.DotEnvSettingsSource.__call__ = lambda self: {}; uvicorn.run('app.main:app', app_dir='backend', host='127.0.0.1', port=8000)"
```

### Terminal 2 — Start Frontend (`http://localhost:5174`)
```powershell
$env:TEMP = "E:\HackFusion4\mastermind-ai\.pytest_cache\demo_fe_tmp"
$env:TMP = "E:\HackFusion4\mastermind-ai\.pytest_cache\demo_fe_tmp"
New-Item -ItemType Directory -Force -Path $env:TEMP | Out-Null

npm --prefix frontend run dev -- --port 5174
```

### Demo Accounts & Portals
Use the local demo password configured via `PROMISE_DEMO_PASSWORD` when the isolated DB was seeded (`<local-demo-password>`). No real credentials or personal data exist in this demo.

| Portal | Login ID | Role | URL |
| --- | --- | --- | --- |
| **Officer** | `demo_water_officer` | Officer (`D01` Water) | `http://localhost:5174/officer/grievance-details/GRV-DEMO-WTR-101` |
| **Citizen** | `citizen.demo@example.invalid` | Citizen | `http://localhost:5174/citizen/track-grievance/GRV-DEMO-WTR-101` |
| **Department Supervisor** | `demo_water_supervisor` | Supervisor (`D01` Water) | `http://localhost:5174/department/dashboard` |
| **Collector / Admin** | `demo_collector` | District Admin | `http://localhost:5174/admin/dashboard` |

---

## 3. Step-by-Step Portal Walkthrough

### A. Officer Portal — Extract, Confirm, Fulfill & Revise (`GRV-DEMO-WTR-101`)
1. Sign in as `demo_water_officer` and open `GRV-DEMO-WTR-101` (active water supply complaint, 7-day SLA).
2. Scroll to **Civic Promise Tracker** (between **SLA Risk Card** and **Escalation History**).
3. Click **Extract Commitments**.
4. Enter (or click the dev-only **Load water supply demo** button):
   > *"We will arrange a water tanker tomorrow, inspect the damaged pipeline within two days and complete repairs within five days."*
5. Click **Analyze Response**:
   - Note the **Deterministic Local Parser** badge (no live Gemini key configured).
   - **3 separate commitments** appear with individual IST deadlines (`tomorrow` at `11:59 pm IST`, `+2 days`, `+5 days`), verbatim source quotes, and validated department authority.
   - *(Optional)* Test a vague phrase like *"We will look into it soon."* — it is flagged **Needs Clarification** with **no invented deadline**.
6. Notice nothing is saved yet (advisory drafts only). Click **Confirm Selected Commitments**.
7. Verify the **exact same IST deadlines** appear on the confirmed cards (no UTC/IST offset drift) alongside `Overall Grievance SLA: Within SLA`.
8. **Fulfill one commitment:** Click **Mark Fulfilled** on one item, enter a completion note (≥5 chars) and optional evidence reference (e.g., `DEMO-LOG-101` — explicitly noted as *officer-supplied, not independently verified*). Notice the parent grievance **remains `IN_PROGRESS`** (never auto-closed).
9. **Revise a deadline:** Click **Revise Deadline** on another item, select a new IST time (e.g., `10:00 AM`), and enter a reason (≥10 chars). Confirm **Original Deadline** is preserved alongside **Current Deadline**, `Revised ×1` badge appears, and the expandable history shows `previous_due_at → new_due_at` with the exact IST time.

### B. Citizen Portal — Read-Only Transparency (`GRV-DEMO-WTR-101`)
1. Sign in as `citizen.demo@example.invalid` and open `http://localhost:5174/citizen/track-grievance/GRV-DEMO-WTR-101`.
2. Scroll to **Civic Promise Tracker**:
   - Only **confirmed** promises are shown (zero drafts or internal warnings).
   - Shows original vs. current deadlines, responsible authority, status badges, completion note, and citizen-visible revision history.
   - **No management buttons** (Extract, Revise, Fulfill, Cancel are hidden).

### C. Department Supervisor — Department Accountability (`GRV-DEMO-WTR-102`)
1. Sign in as `demo_water_supervisor` and open `http://localhost:5174/department/dashboard`.
2. Scroll to **Department Promise Accountability** (below Extension 05's Silent Citizens panel).
3. Observe `GRV-DEMO-WTR-102` (synthetic historical demo case):
   - Parent grievance still has **days left in its 7-day SLA**.
   - Its synthetic tanker dispatch commitment is flagged **Overdue (Grievance Within SLA)**.
4. Note supervisors can filter the queue (`All` / `Overdue` / `Approaching`), inspect cases, or cancel a commitment with a mandatory reason (never silently deleted).

### D. Collector / Admin — District Monitoring & Deadline Sweep
1. Sign in as `demo_collector` and open `http://localhost:5174/admin/dashboard`.
2. Scroll to **District Promise Accountability** showing:
   - Total confirmed, fulfilment rate, original vs. current deadline compliance, overdue-within-SLA count, and department-wise breakdown.
3. Click **Check Deadlines Now** twice:
   - The message explicitly reports **newly generated alerts only**, e.g.:
     > `Scanned 4 commitments. New overdue alerts: 0. New approaching alerts: 0. Simulated delivery only.`
   - The overdue commitment remains counted as **Overdue** in KPIs because the automatic 60s scheduler already alerted it **once** and deduplication prevents repeat alerts.
4. *(Note on notification summary card:)* The Collector overview card shows only the 3 most recent notifications (`notifications.slice(0, 3)`), so older `PROMISE_OVERDUE` rows may be pushed off that preview card even though both role-specific simulated alerts (`TO:OFFICER` and `TO:SUPERVISOR`) exist in the database and `/api/notifications`.

---

## 4. 2–3 Minute Judge Pitch Script

1. **Hook (20s):** *"Standard grievance portals only watch a 7-day ticket SLA. If an officer promises a water tanker tomorrow and misses it, the system still looks green. Civic Promise Tracker closes that accountability gap."*
2. **Extract & Clarify (40s):** Open `GRV-DEMO-WTR-101` → **Extract Commitments** → paste the 3-part water supply sentence → show 3 distinct IST deadlines with verbatim quotes. Mention vague promises (*"soon"*) never get invented deadlines and sensitive cases stay local-only.
3. **Confirm & Protect (30s):** Confirm the 3 promises → show officer **Revise Deadline** preserves **Original Deadline** and **Mark Fulfilled** does **not** auto-close the grievance.
4. **Citizen View (20s):** Switch to Citizen Tracking → clean read-only transparency of confirmed commitments and reasons.
5. **Collector Accountability & Dedup (40s):** Open Admin Dashboard → point to **Overdue Within Grievance SLA** on synthetic `GRV-DEMO-WTR-102` → click **Check Deadlines Now** → explain `New overdue alerts: 0` proves **automatic monitoring + deduplication** fired once with zero spam, using **simulated** portal notifications.

---

## 5. Likely Judge Questions & Accurate Answers

- **Q: Is the AI automatically making legal promises to citizens?**
  **A:** No. Extraction is strictly advisory. Only explicit officer confirmation persists official promises and exposes them to citizens.
- **Q: What if Gemini is down, slow, or the grievance is sensitive?**
  **A:** Sensitive/identity-hiding cases **never** leave the server for Gemini (checked via Extension 01 effective policy + category/grievance flags). Otherwise, failures fall back cleanly to a deterministic EN/HI/MR rule parser.
- **Q: Can prompt injection inside an officer reply close a complaint?**
  **A:** No. Extension 02 sanitizes input as `OFFICER_RESPONSE`, isolates it inside XML tags, audits attempts, and Civic Promise Tracker has **zero** permission to alter grievance status, SLA, routing, or roles.
- **Q: Why did our demo show "New overdue alerts: 0" when 1 promise is overdue?**
  **A:** That counter reports *newly generated* alerts. The periodic SLA scheduler already created the `ALERT_OVERDUE` event and 2 role-specific simulated notifications (`TO:OFFICER`, `TO:SUPERVISOR`) once; deduplication (`dedup_key` + `last_alert_state`) prevents duplicate alerts on repeated sweeps.
- **Q: Are these real citizen complaints and real SMS notifications?**
  **A:** No. All demo records are synthetic, notifications are tagged `[SIMULATED]` in the local database, and this local demo ran with the deterministic fallback parser (live Gemini API was not configured in this session).
- **Q: Can officers hide missed deadlines by pushing the date forward?**
  **A:** No. `original_due_at` is immutable, every revision appends a permanent event with a mandatory reason, and the **Original Deadline Missed Despite Revision** indicator + compliance metric never hide earlier misses.
