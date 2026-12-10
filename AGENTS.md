# Repository Agent Policy

This file defines mandatory guidance for all agents working in this repository.

## Import Grouping

Keep imports in this order, with blank lines between groups:

1. External libraries
2. Shared types
3. Services
4. Configs
5. Utils
6. Models, queues, and other local modules

Keep related imports together inside each group. Prefer stable, readable ordering over micro-optimizing for line count.

## Controller / Service Boundaries

- Controllers handle HTTP only: request parsing, response status, JSON bodies, cookies, and route-level middleware expectations.
- Services handle behavior and business rules.
- Services should accept plain inputs and return plain outputs.
- Services should not depend on `Request` or `Response`.
- If the same service could be called from a CLI command or queue worker, the service boundary is clean.

## File Naming And Folder Structure

- Keep feature-owned code under `src/features/<feature>/`, grouped by layer: `api/`, `services/`, `models/`, `queues/`, `workers/`, `validations/`, `prompts/`, `config/`, and `utils/` as needed.
- Within `api/`, group HTTP handlers under `http/`, GraphQL modules under `graphql/`, and feature event handlers under `realtime/` when present.
- Keep services that operate on the same capability in a subfolder of `services/` once that capability grows; worker entrypoints stay in `workers/`, while worker behavior stays in services.
- Keep feature-specific models, validation schemas, prompts, configuration, and helpers with their owning feature.
- Put technology integrations and shared runtime adapters under `src/infrastructure/` (database, Redis/BullMQ, LLM providers, storage, HTTP middleware, realtime transport, and shared retrieval indexes).
- Put only genuinely cross-feature, low-level helpers under `src/shared/`. Keep a helper with its feature until another feature actually needs it.
- Keep application composition in `src/app.ts`, `src/index.ts`, and `src/api/graphql/`; keep generated Prisma code in `src/generated/prisma/`.
- Keep types beside their owning module instead of creating generic `types/` folders.
- Keep tests feature-first under `tests/features/<feature>/{unit,integration}/`. Shared fixtures remain in `tests/helpers/`; infrastructure tests belong in `tests/infrastructure/`.
- Keep runnable evaluation suites in the root `evals/` directory, grouped by evaluation. Update their imports when source modules move.
- Create directories only when they contain files. Preserve the established `.js` relative-import convention; do not introduce path aliases without an explicit runtime-compatible design.
- Prefer one meaningful service per file once a feature starts growing.

## Route Naming

- Use lowercase kebab-case for route paths.
- Prefer resource-oriented paths over action names.
- Keep route families grouped by prefix, such as `/auth/email/*`, `/auth/password/*`, and `/auth/oauth/*`.
- Use verbs only when the action is not naturally modeled as a resource update.

## Identifier And Path Naming

- Use lowercase `kebab-case` for authored source, test, and evaluation files and directories. Keep generated files under their generator's naming rules.
- Use lowercase `kebab-case` for npm script names, with colons separating namespaces such as `dev:` and `eval:`.
- Use `camelCase` for variables, parameters, and functions; use `PascalCase` for types, interfaces, classes, and enums.
- Use `PascalCase` for TypeScript enum members. Use `UPPER_SNAKE_CASE` for stable module-level constants and environment variables; use `camelCase` for ordinary `const` bindings.
- Prefix boolean variables and functions with `is`, `has`, `can`, or `should` when that makes their meaning clearer.
- Keep external JSON, API, provider, and database field names aligned with their existing contracts and schemas.
- Name tests after the source module, with the established `.unit.test.ts`, `.int.test.ts`, or `.spec.ts` suffix.

## Practical Rules

- controller -> service for business logic
- service -> utils for reusable low-level plumbing
- keep HTTP-specific code in the controller

## Code Review Severity Policy

For all code reviews in this repository, apply the following severity guidance unless a repo-specific instruction says otherwise:

- This repository is currently not in production and does not have existing production users or historical data compatibility requirements.
- Do not raise P1/P2 findings solely for missing database backfills or prefills for existing user data.
- Do not raise P1/P2 findings solely for breaking old clients after API, schema, or feature removal.
- Do not raise P1/P2 findings solely for compatibility with stale clients or historical data that cannot exist yet.

These cases may still be noted as comments, nits, or omitted entirely.

Still raise P1/P2 findings for security issues, real data loss, migration or runtime failures, CI or test failures, launch blockers, or any case where production users or data may exist.

If any AGENTS.md file states that the repo is in production or has compatibility requirements, follow that repo-specific instruction over this policy.
