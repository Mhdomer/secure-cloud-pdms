<div align="center">

<img src="docs/readme/social-preview.png" alt="Secure Cloud PDMS: patient data, hardened on AWS" width="100%">

# Secure Cloud-Based Patient Data Management System

**UTM Final Year Project (PSM) · Mohamed Omar Makhlouf (A23CS4014)**<br>
Supervisor: Dr. Johan Mohamad Sharif · Session 2025/2026

![Terraform](https://img.shields.io/badge/IaC-Terraform-7B42BC?logo=terraform&logoColor=white)
![AWS](https://img.shields.io/badge/Cloud-AWS-FF9900?logo=amazonwebservices&logoColor=white)
![GitHub Actions](https://img.shields.io/badge/CI%2FCD-GitHub_Actions-2088FF?logo=githubactions&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/DB-PostgreSQL_RLS-4169E1?logo=postgresql&logoColor=white)
![React](https://img.shields.io/badge/UI-React_18-61DAFB?logo=react&logoColor=black)
![License](https://img.shields.io/badge/license-MIT-green)

[**Live demo**](https://alamin-clinic.vercel.app) · [Architecture](#architecture) · [Screenshots](#screenshots) · [Security](#security-controls) · [Status](#project-status)

</div>

---

## Why this exists

Alamin Clinic in Riyadh ran its patient records on a single on-premise server. In May 2023 a ransomware attack took it down for five days and some data was never recovered.

This project replaces that server with a three-tier system on AWS, built so the same attack has much less to hit: no public database, no SSH, encrypted storage, an audited control plane, and a pipeline that refuses to deploy code or infrastructure with critical findings.

## Architecture

<img src="docs/readme/architecture.png" alt="AWS three-tier architecture: ALB in public subnets, EC2 in private app subnets, RDS PostgreSQL in private database subnets, across two availability zones" width="100%">

```
Internet → WAF → ALB (public subnets)
             → EC2 Auto Scaling group, Node.js in Docker (private app subnets)
             → RDS PostgreSQL, Multi-AZ, KMS-encrypted (private DB subnets)

React SPA → S3 + CloudFront (origin access control, bucket never public)
```

One VPC (`10.0.0.0/16`) across two availability zones in `ap-southeast-1`. Every tier sits behind its own security group and NACL. EC2 reaches the internet only outbound through a NAT gateway. All of it is defined in Terraform, split into 11 modules: `vpc`, `security`, `alb`, `ec2`, `rds`, `kms`, `ecr`, `frontend`, `cloudtrail`, `monitoring`, `github-oidc`.

## Screenshots

Captured from the hosted demo. The whole UI runs in English and Arabic, with a full right-to-left layout for Arabic.

| Patient portal | Same screen in Arabic (RTL) |
|---|---|
| ![Patient dashboard](docs/readme/patient-dashboard.jpg) | ![Patient dashboard in Arabic](docs/readme/patient-dashboard-ar.jpg) |

| Front desk (staff) | Doctor: medical records |
|---|---|
| ![Staff dashboard](docs/readme/staff-dashboard.jpg) | ![Medical records](docs/readme/medical-records.jpg) |

| Admin: financial analytics | Sign in |
|---|---|
| ![Financial analytics](docs/readme/financial-analytics.jpg) | ![Login](docs/readme/login.jpg) |

<details>
<summary>Public landing page</summary>

![Landing page](docs/readme/landing.jpg)

</details>

## Security controls

**Access control is enforced twice.** The API checks the caller's role from a JWT in an httpOnly cookie. PostgreSQL row-level security then checks it again, so a doctor who got past the application layer would still only see rows for their own patients. RLS is forced on medical records, appointments, invoices, payments, sick leaves and doctor-patient care-team links.

**No standing credentials anywhere.**
- GitHub Actions deploys through an OIDC role. There are no AWS keys in the repo or in GitHub secrets.
- Database and app secrets live in SSM Parameter Store as SecureStrings encrypted with a project KMS key.
- Deploys run through SSM. Port 22 is never open.

**Every change passes three scanners before it can deploy:**

```
push → SonarQube (SAST) → Docker build → Trivy (image CVEs) → Checkov (Terraform) → deploy
              blocks                          blocks                blocks          needs a human approval
```

**Audit and monitoring.** CloudTrail logs every API call, VPC Flow Logs capture network traffic, and CloudWatch alarms go out over SNS.

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 18, TypeScript, Vite, Tailwind, i18next (EN/AR) |
| Backend | Node.js 20, Express, Docker (multi-stage, non-root) |
| Database | PostgreSQL on RDS, row-level security |
| Infrastructure | Terraform, 11 modules, remote state in S3 + DynamoDB |
| CI/CD | GitHub Actions with an OIDC deploy role, ECR, SSM rollout |
| Scanning | SonarQube, Trivy, Checkov |
| Encryption | KMS at rest for RDS, EBS, S3 and SSM |
| Observability | CloudWatch, CloudTrail, VPC Flow Logs |

## Project status

| Sprint | Scope | Status |
|---|---|---|
| 1 | Requirements and design (PSM 1) | Done |
| 2 | Terraform: VPC, subnets, security groups, NACLs, RDS, KMS | Done |
| 3a | Backend API, JWT auth, two-layer RBAC | Done |
| 3b / 3c | React frontend, Arabic RTL, UI overhaul, patient self-registration | Done |
| 4 | DevSecOps pipeline, CloudWatch, CloudTrail | Done |
| 5 | Security evaluation, recovery test, UAT | Everything done except UAT |

What has been measured, not just designed:

- **Full `terraform apply`**: 110 of 110 resources, 0 drift. Torn down afterwards to keep cost at zero, and redeployable on demand.
- **Checkov**: 399 passed, 0 failed. **Trivy**: 0 vulnerabilities on the CI-built image.
- **207 backend tests** across 12 suites, including JWT tampering, the full role matrix, and a live cross-tenant PostgreSQL RLS isolation suite running in CI.
- **Penetration test**: found and fixed one critical cross-tenant IDOR plus four smaller issues.
- **Recovery drill**: infrastructure back in 17m40s, full service in 47m48s.

Known gaps, stated plainly:

- **HTTPS is off** (`enable_https = false`) until the clinic registers a domain for an ACM certificate. It must be switched on before the system holds real patient data.
- **User acceptance testing** with clinic staff has not run yet.
- **AWS Security Hub** is blocked by an account-level subscription error that needs an AWS Support case.
- The **live demo** runs only the application layer, on Vercel and Neon. It shows the product. It does not show the AWS isolation, encryption or pipeline, which live in `infrastructure/` and `.github/workflows/`.

## Repository layout

```
src/
  backend/              Express API, RLS schema, Jest suite
  frontend/             React app (EN/AR)
infrastructure/
  terraform/            All AWS infrastructure, 11 modules
.github/workflows/      ci, security-scan, deploy, demo-branch-guard
docs/
  report/               Thesis chapters 1 to 6 (Markdown source)
  psm2/                 Sprint summaries, security fixes, design decisions
  design/               Use cases and security design
  attachments/          Report figures
Draw.io files/          Editable architecture and pipeline diagrams
```

## Documentation

- Design: [docs/report/chapter-4-requirement-design.md](docs/report/chapter-4-requirement-design.md)
- Implementation and testing: [docs/report/chapter-5-implementation-testing.md](docs/report/chapter-5-implementation-testing.md)
- Sprint records: [docs/psm2/sprints/](docs/psm2/sprints/)
- RLS rules for anyone adding a policy: [docs/psm2/rls-policy-guidelines.md](docs/psm2/rls-policy-guidelines.md)

## License

[MIT](LICENSE)
