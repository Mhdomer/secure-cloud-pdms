# PSM 2: Implementation Phase

**Timeline: June to November 2026**

PSM 1 (Analysis and Design) is complete. This directory tracks PSM 2 implementation, sprint records, design deltas, and evaluation artifacts.

## Sprint Plan

| Sprint | Focus | Status |
|---|---|---|
| Sprint 2 | Network & Database Layer (VPC, RDS, KMS, SGs, NACLs via Terraform) | Complete |
| Sprint 3a | Backend Layer (Node.js/Express API, JWT auth, two-layer RBAC + RLS) | Complete |
| Sprint 3b / 3c | Frontend Layer (React 18, Arabic RTL, Thmanyah font, UI overhaul, patient self-service, billing, walk-in queue) | Complete |
| Sprint 4 | DevSecOps Pipeline (GitHub Actions OIDC, SonarQube, Trivy, Checkov, ECR/SSM rollout, S3 + CloudFront, CloudTrail, CloudWatch) | Complete |
| Sprint 5 | Security Evaluation & Testing (scans, pen test, live RTO drill, HIPAA IaC assessment, UAT) | Complete except UAT execution and AWS Security Hub account eligibility |

## Key Design & Reference Documents

- Architecture (PSM 1 baseline): [docs/report/chapter-4-requirement-design.md](../report/chapter-4-requirement-design.md)
- Implementation & Testing (PSM 2): [docs/report/chapter-5-implementation-testing.md](../report/chapter-5-implementation-testing.md)
- Authoritative Database Schema: [src/backend/src/config/schema.sql](../../src/backend/src/config/schema.sql) (19 tables; 11 protected by PostgreSQL RLS + `FORCE ROW LEVEL SECURITY`)
- Requirement Deltas: [docs/psm2/report-delta.md](./report-delta.md)
- RLS Guidelines & Expansion: [rls-policy-guidelines.md](./rls-policy-guidelines.md), [rls-expansion-2026-09-15.md](./rls-expansion-2026-09-15.md)
- Use Cases: [docs/design/use-cases/](../design/use-cases/)
- Security Design: [docs/design/security/](../design/security/)
- Diagrams: [Draw.io files/](../../Draw.io%20files/)

## Implementation Checklist

- [x] Terraform: VPC + 6 subnets (2 AZs) + IGW + NAT Gateway
- [x] Terraform: RDS PostgreSQL 16.14 (Multi-AZ) + KMS encryption
- [x] Terraform: EC2 ASG (SSM-only, no SSH) + ALB + Security Groups + NACLs
- [x] Terraform: S3 + CloudFront OAC (React frontend) + ECR
- [x] Terraform: IAM roles + instance profile + GitHub OIDC deploy role
- [x] Terraform: CloudTrail (90-day retention) + CloudWatch alarms + SNS
- [x] Backend: Node.js/Express REST API (18 mounted route modules, 21+ use cases incl. UC-19/20/21/21b)
- [x] Backend: JWT auth (`httpOnly` cookie, bcrypt cost 12, lockout after 3 failures)
- [x] Database: PostgreSQL schema (19 tables, least-privilege `pdms_app` role)
- [x] Database: Row-Level Security policies + `FORCE ROW LEVEL SECURITY` on all 11 patient-data tables + `SECURITY DEFINER` conflict helpers
- [x] Database: Audit log (`SELECT`/`INSERT`-only enforcement on `audit_log`)
- [x] Frontend: React 18 SPA (4 role-specific dashboards, EN/AR bilingual with full RTL, plural-aware `i18n:check`)
- [x] Pipeline: GitHub Actions (`ci.yml`, `security-scan.yml` with SonarQube + live Postgres RLS Jest suite + Trivy `CRITICAL,HIGH` + Checkov, `deploy.yml`, `demo-branch-guard.yml`)
- [x] Testing: Automated Jest suite (12 suites, 206 tests including live cross-tenant RLS isolation)
- [x] Testing: White-box + black-box penetration testing (found and fixed Sprint 5 `sick_leaves` CRITICAL IDOR + 4 lesser findings)
- [x] Testing: Live RTO drill (measured 17m40s infra / 47m48s full service against revised NFR-06a <= 25 min / NFR-06b <= 60 min)
- [x] Compliance: HIPAA §164.312 IaC-level assessment (live AWS Security Hub blocked by account-level `SubscriptionRequiredException`)
- [ ] Testing: User Acceptance Testing (UAT) with 3+ participants (instruments ready in `sprints/sprint-5-uat-instruments.md`)
