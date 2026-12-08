# V3.0 release gates

## Local verification

- Back up PostgreSQL and `backend/private-registration` (CV files). Verify restore on an isolated instance; never commit backups.
- Apply Phase 1 migration if not already present; Phase 7 adds no migration. Never reset or reseed an existing school database.
- `npm run build`; `REQUIRE_PDF_TEXT_TESTS=1` (PowerShell: `$env:REQUIRE_PDF_TEXT_TESTS="1"`) then `npm run test:unit -- --runInBand`. Ensure no skipped tests or failures.
- Check `/api-json` or `/api`: the two duplicate Swagger schema warnings should be gone. The new schema test checks the affected DTOs.
- Run all four role flows with fictional records; check branch isolation, duplicate approval, temporary password expiry, disabled accounts, private CV access, student-only records, teacher reports, schedule and barcode scanner.
- Live integration/E2E suites require a **disposable** `academy_test` database, isolated from existing school data and the old academy test database. Set `DATABASE_URL_TEST` to that instance only. Some older E2E cases may have V2 UI expectations; investigate failures. Never point them at school data.
- Configure real CAPTCHA/Gmail using live-services.md, then run `npm run release:check` and `npm run gmail:test`. Test actual signup/verification/approval/denial with a controlled inbox.

## Before public deployment

- Review dependency audit (`npm audit --omit=dev`) and resolve verified vulnerabilities with tested upgrades; no blind `--force`.
- Use HTTPS, correct cookie/proxy settings, secret storage, production Turnstile and a trusted Gmail sender. Review Content Security Policy compatibility, distributed rate limiting for multiple instances and backup/restore.
- Add production malware scanning/quarantine for CV uploads and define retention/deletion and privacy policies for applicants and minors; review relevant requirements with the school. Temporary credentials in email are a residual risk; a one-use activation link and permanent-password recovery should be future hardening.
- Verify original source reuse and logo rights with contributors before making the repository public. Keep private until authorized. Do not imply production certification or independent penetration testing.
- Review tracked files and staged diff for secrets, CVs, real data, private email previews, credentials, generated files and backups. If any secret was previously committed, rotate it and remediate Git history before sharing.

## GitHub release

From repo root: confirm the working branch with `git branch --show-current`. If needed create/switch to `feature/v3-self-service` without discarding changes. Review `git status --short`, `git diff`, `git diff --cached` and `git ls-files`; add reviewed source and docs only. Commit after testing. Push the feature branch, create a pull request to main, have collaborators review, merge, and confirm main contains the tested code. Then create `v3.0.0` from the merged main commit and publish a release using CHANGELOG.md. Do not tag/publish before verification; no remote action was performed in this phase.
