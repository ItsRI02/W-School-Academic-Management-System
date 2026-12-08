# Changelog

## 3.0.0 — Release candidate

### Added
- Public student and teacher signup, email verification, Turnstile and private PDF CV upload.
- Branch-scoped approval/denial, automatic temporary credentials, existing-student activation and first-login password changes.
- Student portal with academic overview, enrollments, teachers, groups, schedules, attendance and barcode card.
- Admin management tabs, account status, assignment and updated teacher profiles.
- Release preflight, Gmail connectivity test, portable PDF extraction checks, architecture and user documentation.

### Changed
- English interface and Warsaw timezone, W School branding; legacy authentication keys and DB names retained for compatibility.
- Obsolete student fields removed from V3 forms but preserved in storage.
- Swagger now reuses the actual enrollment DTO and gives different guardian schemas unique names.
- Security: branch/account status, role changes, refresh replay, bcrypt byte limits, no-store headers and strict live registration settings.
- Gmail sender identity checks support UserInfo when refresh omits the ID token.

### Compatibility and release gates
- Phase 1 introduced migration 20261205130000_v3_registration_foundation; later phases add no schema migration. No existing records are removed.
- V3.0.0 is a release candidate until real provider delivery, live DB workflows, deployment/security checks and contributor permission are verified.
