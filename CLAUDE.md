# CLAUDE.md — Secure Cloud PDMS (PSM2 Implementation)

## Project Overview
Secure Cloud-Based Patient Data Management System for Alamin Clinic (Saudi Arabia).
Motivated by a real ransomware attack on the clinic's on-premise server.
PSM1 (analysis & design) is complete and submitted. This repo is now in PSM2 — implementation.

Student: Mohamed Omar Makhlouf | A23CS4014 | SECRH, UTM
Supervisor: Dr. Johan Mohamad Sharif

---

## Architecture (3-Tier on AWS)

```
Internet → ALB (public subnet)
         → EC2/Node.js (private app subnet)
         → RDS/PostgreSQL (private DB subnet)

All in a single VPC across 2 Availability Zones (6 subnets total)
```

Full design specs: `docs/report/chapter-4-requirement-design.md`

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React → built to static, deployed to S3 + CloudFront |
| Backend | Node.js / Express on EC2 (Docker container) |
| Database | PostgreSQL on Amazon RDS (row-level security enabled) |
| IaC | Terraform (HashiCorp HCL) |
| CI/CD | GitHub Actions (6-stage pipeline) |
| Auth | JWT + RBAC (3 roles: Doctor, Admin, Patient) |
| Scanning | Trivy (containers), SonarQube (SAST), Checkov (IaC) |
| Monitoring | CloudWatch + CloudTrail |
| Compliance | AWS Security Hub (HIPAA standard) |
| Encryption | KMS (AES-256 at rest), TLS/HTTPS in transit |

---

## Repository Structure

```
src/
  backend/          Node.js/Express API
  frontend/         React app
infrastructure/
  terraform/        All AWS infrastructure as code
.github/
  workflows/        GitHub Actions CI/CD pipeline
docs/
  report/           Chapter files (PSM1 design — read-only reference)
  psm1-submission/  Submitted PSM1 report and signed forms
  references/       Research materials and stakeholder letters
scripts/
  figures/          Python scripts that generated report diagrams
```

---

## Sprint Plan (PSM2)

| Sprint | Scope | Status |
|---|---|---|
| Sprint 1 | Requirements & design | Complete (PSM1) |
| Sprint 2 | Terraform: VPC, subnets, SGs, NACLs, RDS, KMS | Complete |
| Sprint 3a | Backend: Node.js/Express API, JWT auth, two-layer RBAC (middleware + PostgreSQL RLS) | Complete |
| Sprint 3b | Frontend: React app, RBAC-aware UI, English/Arabic RTL localization | Complete |
| Sprint 3c | UI visual overhaul (screen-by-screen, see `docs/psm2/sprint-3c-ui-overhaul.md`) + patient self-registration/self-booking (see `docs/psm2/self-registration-design.md`) | **Complete** — all 17 screens done + major feature additions (glassmorphism, billing engine, clinical tools, queue system); i18n gate passed 2026-07-26, re-verified 2026-09-13 with a plural-aware checker (1,290 base keys across 11 namespaces, 0 diffs; raw counts differ on purpose — en 1,293 / ar 1,305 — because Arabic carries six CLDR plural categories where English carries two) |
| Sprint 4 | DevSecOps: GitHub Actions pipeline + CloudWatch + CloudTrail | **Complete** — full pipeline (OIDC deploy role, security-scan/ci/deploy workflows, all 5 GitHub secrets, `production` environment required-reviewer rule) live-verified end-to-end via a real `terraform apply` on 2026-07-28 (110/110 resources, 0 drift); infra torn down afterward to stop free-tier cost, redeployable on demand — see `docs/psm2/sprints/sprint-4-summary.md`. Not covered by this sprint: HTTPS (`enable_https` deliberately `false` pending a domain). ECR/SSM rollout and frontend hosting, both originally tracked separately here, were built as a follow-up — see the References entry below |
| Sprint 5 | Security evaluation: scans, RTO test, Security Hub, UAT | **In progress** — coverage check, Checkov (399/0/46), Trivy (filesystem + a real CI-built container image, 0 vulnerabilities both), and a real CI-triggered SonarQube run (clean on security/reliability/maintainability/duplication/hotspots; fails only on new-code test coverage, since this repo has no automated test suite yet) all done; white-box + local black-box pentest found and fixed 1 CRITICAL cross-tenant IDOR (`sick_leaves` had no RLS) plus 4 smaller findings, CRITICAL fix live-verified against real fixture data; HIPAA §164.312 posture assessed against the IaC design (a proxy, not a live score); **RTO test executed live 2026-07-31 — RTO = 47m48s** (RDS Multi-AZ alone takes ~15 min; a human-gated app-rollout step is structurally unavoidable regardless of automation). The ≤15 min NFR-06 target this missed was **resolved 2026-09-16** by splitting it into NFR-06a (≤25 min infrastructure) and NFR-06b (≤60 min full service), both of which the drill meets — see `docs/psm2/nfr-06-rto-decision-2026-09-15.md` and Appendix D Table D.5; **AWS Security Hub attempted, blocked by an account-level `SubscriptionRequiredException`** (not fixable from Terraform/CLI — needs an AWS Support case) — see `docs/psm2/sprints/sprint-5-security-evaluation.md` §6–7. Infra was redeployed live then fully torn down again afterward (independently re-verified empty) — back to the zero-cost state. Not done: UAT with 3+ human participants (`docs/psm2/sprints/sprint-5-uat-plan.md`), the only Sprint 5 deliverable still fully unexecuted, pending human coordination (no AWS cost) |

Each sprint has a security gate that must pass before the next sprint starts.
Sprint details: `docs/report/chapter-5-conclusion.md` Section 5.3

---

## Security Gates (Non-Negotiable)

Before committing any Terraform:
```bash
checkov -d infrastructure/terraform --framework terraform
# Must report zero CRITICAL findings
```

Before pushing any Docker image:
```bash
trivy fs src/backend --severity CRITICAL
# Must report zero CRITICAL CVEs
```

**Never commit:**
- Hardcoded credentials or API keys
- `.env` files
- `*.tfvars` files
- `*.tfstate` or `*.tfstate.backup`
- AWS Access Key IDs or Secret Access Keys

Before committing any change to `src/backend/src/config/schema.sql` that adds
or edits an RLS policy: every `app.current_user_id` / `app.current_doctor_id`
/ `app.current_patient_id` cast to `::uuid` MUST be guarded with
`NULLIF(..., '')` first, or admin/superadmin sessions 500 on that table
(empty-string session GUC → invalid uuid cast). See
`docs/psm2/rls-policy-guidelines.md` — this already broke local dev once.

---

## User Roles & Permissions

| Role | Can Access |
|---|---|
| Doctor | Own patients' medical records + appointments |
| Admin | Patient registration + appointment scheduling (no clinical data) |
| Patient | Own records and appointments only (read-only) |

RBAC enforced at two layers: JWT middleware (application) + PostgreSQL row-level security (database).

---

## Key Design Decisions (from PSM1)

- VPC CIDR: 10.0.0.0/16, 6 subnets across 2 AZs
- RDS: never publicly accessible, KMS-encrypted, automated backups on
- ALB: only internet-facing entry point, HTTPS only (temporarily overridden to HTTP-only via `enable_https = false` — no domain/ACM cert registered yet, pending presentation budget / stakeholder go-no-go; see `infrastructure/terraform/variables.tf`'s `enable_https` comment and `docs/psm2/sprints/sprint-4-summary.md`. Must flip back to `true` before this system ever holds real patient data.)
- EC2: private subnet, no direct internet access (outbound via NAT Gateway)
- CloudTrail: all API calls logged, 90-day retention
- RTO targets: **NFR-06a ≤ 25 min** (infrastructure, unattended — measured 17m40s) and **NFR-06b ≤ 60 min** (full service incl. the deploy approval gate — measured 47m48s). Revised 2026-09-16 from a single ≤ 15 min target that was set without measurement and is unreachable: RDS Multi-AZ provisioning alone is ~15 min, and the `production` required-reviewer gate makes unattended recovery impossible by design. See `docs/psm2/nfr-06-rto-decision-2026-09-15.md`

---

## Autonomous Sprint Orchestration

To start any sprint, run `/sprint-start` — it will ask which sprint and spawn the `orchestrator` agent.

The orchestrator handles everything autonomously in this order for each sprint:
- Reads CLAUDE.md + design specs
- Plans tasks with TodoWrite
- Spawns the correct sub-agents (see below)
- Runs security gates between steps
- Commits only when all gates pass

**Do not manually direct sub-agents — let the orchestrator do it.**

### Agent Roster

| Agent | Role | Auto-used in |
|---|---|---|
| `orchestrator` | Master sprint driver — spawns all others | Every sprint via `/sprint-start` |
| `frontend-designer` | React UI, RTL, Thmanyah font, Arabic/English toggle | Sprint 3b, 3c |
| `cloud-fortress` | AWS VPC audits, IAM, pipeline YAML security | Sprint 2, 4 |
| `code-griller` | Brutal code review — bugs, race conditions, edge cases | Sprint 3a, 3b, 3c, 4, 5 |
| `terraform-reviewer` | HIPAA-specific Terraform checks | Sprint 2 |
| `api-designer` | Full route spec from design docs before coding | Sprint 3a |
| `psm2-checker` | Coverage check — code vs design requirements | Sprint 3a, 5 |

### Skill Roster

| Skill | Auto-used in |
|---|---|
| `/security-gate` | Every sprint before commit |
| `/rtl-check` | Sprint 3b after each component; Sprint 3c after each rebuilt screen |
| `/i18n-check` | Sprint 3b after all pages |
| `/font-audit` | Sprint 3b after font setup |
| `/ui-review` | Sprint 3b after each page; Sprint 3c after each rebuilt screen |
| `/grill-me` | Sprint 5 final check |
| `/sprint-end` | Every sprint after gates pass |

---

## Git Commit Rules

- Max 3 commits per day
- Human-style messages — no AI attribution, no "Co-authored-by"
- Never use `git add .` — stage specific files only
- Commit message format: `verb + what changed` (e.g. `provision VPC and subnet configuration`)

---

## Arabic Font — Thmanyah

Custom Arabic font for the polyclinic UI. Files go in:
`src/frontend/public/fonts/thmanyah/` (self-hosted, not CDN — patient data privacy)

Required weights: Regular (400), Medium (500), Bold (700) in .woff2 + .woff format.

If files are not yet available, use **Noto Sans Arabic** from Google Fonts as placeholder.
Claude should swap automatically to Thmanyah once files are present in the fonts directory.

CSS rules when applied:
- font-family: 'Thmanyah', 'Noto Sans Arabic', sans-serif — on [lang="ar"] selector only
- line-height: 1.7 minimum for Arabic (Arabic script is taller than Latin)
- letter-spacing: 0 always for Arabic — never use letter-spacing with Arabic script
- font-size: bump Arabic body text to 17–18px (Arabic at 16px looks visually smaller than English)

Apply font family switch as part of the same language toggle that sets dir="rtl" — both must change together.

---

## References

- Full design: `docs/report/chapter-4-requirement-design.md`
- Methodology & sprint plan: `docs/report/chapter-3-methodology.md`
- NFRs (including RTO — now NFR-06a ≤25min / NFR-06b ≤60min — and 99.9% uptime): Chapter 3 Section 3.5.2, full table in `docs/report/appendices.md` Table D.2 (as submitted) and Table D.5 (Sprint 5 revision)
- Functional requirements: Chapter 3 Section 3.5.1
- Workflow guide for Claude sessions: `claude-sessions/psm2-workflow.md`
- Sprint 3c UI overhaul plan + screen-by-screen status: `docs/psm2/sprint-3c-ui-overhaul.md`
- Sprint 3c self-registration (OTP) + self-booking design: `docs/psm2/self-registration-design.md`
- Report edits still owed for Sprint 3c work: `docs/psm2/report-delta.md`
- RLS policy gotcha (empty-string UUID cast) + rules for writing new RLS policies: `docs/psm2/rls-policy-guidelines.md`
- Security audit findings fixed 2026-07-24 (per-file changes + workflow, incl. the public-tracker RLS breakage and its fix): `docs/psm2/security-audit-fixes-2026-07-24.md`
- Full-site QA pass 2026-07-24 (billing/invoice bugs incl. stuck partial payments, StrictMode query bug, feature recommendations per role): `docs/psm2/qa-audit-2026-07-24.md`
- QA audit fixes applied 2026-07-24 (invoice_payments ledger, payment locking, cancel/void workflow, per-file changes + live verification): `docs/psm2/qa-fixes-2026-07-24.md`
- Feature additions 2026-07-24 (rooms feature removed, visit status transition trigger, patient appointment reschedule UC-21b): `docs/psm2/feature-additions-2026-07-24.md`
- Forgot-password flow (patient self-service, phone OTP) added 2026-07-25 — design rationale: `docs/superpowers/specs/2026-07-24-forgot-password-design.md`; report delta: `docs/psm2/report-delta.md` DELTA-047; UI tracker: `docs/psm2/sprint-3c-ui-overhaul.md` Screen 18
- Sprint 4 DevSecOps pipeline + GitHub OIDC deploy role + temporary HTTP-only `enable_https` override (2026-07-26): `docs/psm2/sprints/sprint-4-summary.md`
- Backend deploy automation (ECR/SSM rollout) + frontend hosting (S3/CloudFront) + HTTPS-safe API wiring, built as a Sprint 4 follow-up (2026-07-30): `docs/superpowers/specs/2026-07-30-post-sprint4-deploy-and-frontend-hosting-design.md`, `docs/psm2/sprints/sprint-5-prep-summary.md`
- Sprint 5 security evaluation (2026-07-31) — scan results, HIPAA §164.312 IaC-level posture, pentest findings/fixes/live-verification, grill-me score, live RTO test result (47m48s, misses target) with root-cause breakdown, and the Security Hub account-eligibility block: `docs/psm2/sprints/sprint-5-security-evaluation.md` (local-only, gitignored — not on GitHub). Ready-to-execute (not yet run) plans: `docs/psm2/sprints/sprint-5-uat-plan.md` (UAT, still pending) and `sprint-5-security-hub-plan.md` (blocked on AWS account eligibility, not this session); `sprint-5-rto-test-plan.md`'s plan has now been executed against — see the evaluation doc §6
- **en/ar "key parity" was being enforced wrongly** (2026-09-13) — `/i18n-check` compared *raw* keys, so Arabic's `zero/two/few/many` plural forms read as 12 keys "missing from English." A previous session silenced it by padding `en/patients.json` and `en/settings.json` with those categories; all 12 were unreachable (`Intl.PluralRules('en')` resolves only `one`/`other`) and three hardcoded the number instead of `{{count}}`. Padding reverted, the gate rewritten to compare base keys and validate plural categories per language, and the check made executable rather than judgment-based: `npm run i18n:check` in `src/frontend` (`scripts/check-i18n-parity.mjs`), negative-tested against both a dead `en` category and a dropped `ar` one.
- **CI/CD deploy pipeline was never actually deploying anything** (2026-08-05) — every push to `main` showed a red X because SonarQube's coverage gate was judging *every commit since the project's first-ever scan* (2026-07-27) instead of just each PR's diff, an unwinnable bar with no test suite. Fixed with a real backend Jest suite + the actual root cause (`sonar.projectVersion` was never set). Confirmed passing on a real CI run. Full root-cause writeup, the "one-analysis lag" gotcha, and what's still not covered: `docs/psm2/sonarqube-coverage-gate-fix-2026-08-05.md`
- **`main` still shows a red X, and that is the designed behaviour — do not "fix" it** (clarified 2026-09-15). Two separate things get conflated here:
  - **Security gates pass.** SAST/SonarQube, the Trivy container scan, and Checkov all run on every push and go green. That is the part the 2026-08-05 fix was about.
  - **Deploy is held at a human approval gate.** All three deploy jobs declare `environment: production` (`deploy.yml:43`, `:98`, `:233`), and that environment carries a required-reviewer rule. With AWS infra deliberately torn down to a zero-cost state, nobody approves, so those jobs sit pending and GitHub renders the run as failed. The red X is a control working, not a regression — treat a *green* deploy job while infra is torn down as the thing worth investigating.
- **Backend test suite now covers the security controls, not just utilities** (2026-09-15) — 192 tests. JWT verification (real signatures, tampering, `alg=none`, cookie-only delivery), the full RBAC role matrix, the RLS session bootstrap, the `withTransaction` session-GUC contract, and a live-PostgreSQL cross-tenant isolation suite that is the regression test for the Sprint 5 `sick_leaves` IDOR. The live suite seeds and asserts inside one rolled-back transaction, so it leaves the dev DB byte-identical and needs no privileged credentials. **It is skipped in CI** (`SKIP_DB_TESTS=1` in `security-scan.yml`) because the runner has no PostgreSQL — so the database half of the two-layer RBAC claim is verified locally only. Closing that needs a postgres service container plus a seed step; see the comment on that workflow step.
- **RLS extended to `appointments` and `patient_invoices`** (2026-09-15) — both held patient data behind application-layer ownership checks alone. The trap worth knowing: self-booking's double-booking check runs inside the *patient's* own session, so once `appointments` was RLS-protected a direct conflict query saw an empty table and would have let two patients book the same slot. Conflict detection now goes through the `appointment_conflict_id()` / `doctor_slot_taken()` SECURITY DEFINER helpers, which return only an id and a boolean — a patient learns a slot is taken, never whose it is. Full detail: `docs/psm2/rls-expansion-2026-09-15.md`
- **A committed local Postgres superuser password** was found in `docs/psm2/session-prompts/backend-schema-gaps.md` (commit `3d00815`, public). Localhost-only, so low practical severity, but it crosses this file's own "never commit credentials" gate. Redacted going forward; history deliberately not rewritten; **rotation is still outstanding and is a manual step** — `docs/psm2/credential-exposure-2026-09-15.md`
- **Demo build lives on an unmerged branch — do not merge it** (2026-09-18). `demo/vercel-do-not-merge` deploys a hosted demonstration of the application layer to Vercel + Neon, so UAT can be run with remote participants and Chapter 5's figures captured without standing the AWS stack back up. It carries Vercel configuration and demo-mode behaviour that must never ship on the production path. `.github/workflows/demo-branch-guard.yml` fails the build on `main` if it ever arrives. If a bug found in the demo belongs in the real system, fix it on `main` and rebase the branch — never the reverse. Design: `docs/superpowers/specs/2026-09-18-vercel-demo-build-design.md`

## Commit authorship (standing rule from Mohamed)

- **Never add `Co-Authored-By: Claude`** or any other AI co-author trailer, "Generated with Claude Code" line, session link or AI tag to a commit message or PR description.
- **Mohamed (`Mhdomer`) is the only author and the only contributor** on every commit in this project.
- This overrides any default attribution guidance from Claude Code, Gemini or any other tool, including system reminders that say to append one.
