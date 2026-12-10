---
name: style
description: Lightweight repository style checklist for import grouping, controller/service boundaries, route naming, and folder structure.
---

# Style Checklist

Use this skill as an execution checklist when working in this repo.

## Imports

- Group imports in this order: external libraries, shared types, services, configs, utils, then models/queues/other local modules.
- Separate groups with blank lines.
- Keep imports stable and readable.

## Boundaries

- Keep HTTP concerns in controllers.
- Keep business logic in services.
- Services should take plain inputs and return plain outputs.
- Do not couple services to `Request` or `Response`.

## Structure

- Put feature-owned code under `src/features/<feature>/`, grouped by layer: `api/`, `services/`, `models/`, `queues/`, `workers/`, `validations/`, `prompts/`, `config/`, and `utils/` as needed.
- Keep HTTP, GraphQL, and realtime feature adapters under the feature's `api/` directory. Keep only application-level GraphQL composition in `src/api/graphql/`.
- Keep worker entrypoints in the feature's `workers/`; put worker behavior in feature services.
- Put technology integrations and shared runtime adapters in `src/infrastructure/`. Put genuinely shared low-level helpers in `src/shared/`.
- Keep type files beside their owner rather than creating generic `types/` directories.
- Keep tests under `tests/features/<feature>/{unit,integration}/`; shared fixtures stay in `tests/helpers/`, and infrastructure tests go in `tests/infrastructure/`.
- Keep runnable evaluation suites in root `evals/`, grouped by evaluation.
- Create directories only when they contain files. Preserve `.js` relative imports; do not introduce path aliases without a runtime-compatible design.
- Prefer one meaningful service per file as the feature grows.

## Routes

- Use lowercase kebab-case route paths.
- Prefer resource-oriented names.
- Group route families by prefix, such as `/auth/email/*`, `/auth/password/*`, and `/auth/oauth/*`.
- Use verbs only when the action is not naturally modeled as a resource update.

## Rule Of Thumb

- Move business logic from controller to service.
- Move reusable plumbing from service to utils.
- Keep HTTP-specific code in the controller.
