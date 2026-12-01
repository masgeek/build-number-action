# Changelog

All notable changes to this project are documented in this file.

## [Unreleased]

### ⚠️ BREAKING CHANGES

- allow custom route templates for read and increment operations — Existing server implementations that do not use the `/api` prefix will stop working unless users explicitly configure `read-path` and `increment-path`.
- add eslint and prettier for linting and formatting — Existing consumers importing the package as an ES module or relying on the dist/index.js path will break.
- **dist:** remove bundled index.js — removes the main entry point of the distribution

### ✨ Features

- allow custom route templates for read and increment operations (6d9a2fd)

### 🐛 Bug fixes

- improve error handling in commonJS module loader (65eea2a)

### 🗑️ Removed

- **dist:** remove bundled index.js (a5f5383)

### ♻️ Refactoring

- improve input handling and response validation (cdfd109)

### 📝 Documentation

- add AGENTS.md with project structure and guidelines (48a33cc)
- clarify release process in README regarding tag creation and GitHub Release publishing (b039914)

### 🛠️ Build

- cleanup release workflow documentation and formatting (b46caf1)
- update release workflow to use GitHub App token for tag generation and release creation (9453196)
- update release workflow to streamline tag creation and GitHub release publishing (94d133e)
- allow esbuild to run build scripts in pnpm workspace (3eab1f3)
- switch build output from ESM to CJS (c380d40)

### Other changes

- Update dependency ubuntu to v26 (cefb156)
- Update dependency typescript to v7 (8774b40)
- Update ncipollo/release-action action to v1.21.0 (34ec94d)
- Update dependency pnpm to v12 (0044e32)
- Update devops-infra/action-pull-request action to v0.6.1 (#6) (9cd1081)
- Update actions/checkout action to v7 (#7) (aa6be5b)
- Add renovate.json (d815527)

## [3.0.0] - 2026-12-01

### ⚠️ BREAKING CHANGES

- allow custom route templates for read and increment operations — Existing server implementations that do not use the `/api` prefix will stop working unless users explicitly configure `read-path` and `increment-path`.
- add eslint and prettier for linting and formatting — Existing consumers importing the package as an ES module or relying on the dist/index.js path will break.
- **dist:** remove bundled index.js — removes the main entry point of the distribution

### ✨ Features

- allow custom route templates for read and increment operations (6d9a2fd)

### 🐛 Bug fixes

- improve error handling in commonJS module loader (65eea2a)

### 🗑️ Removed

- **dist:** remove bundled index.js (a5f5383)

### ♻️ Refactoring

- improve input handling and response validation (cdfd109)

### 📝 Documentation

- add AGENTS.md with project structure and guidelines (48a33cc)
- clarify release process in README regarding tag creation and GitHub Release publishing (b039914)

### 🛠️ Build

- cleanup release workflow documentation and formatting (b46caf1)
- update release workflow to use GitHub App token for tag generation and release creation (9453196)
- update release workflow to streamline tag creation and GitHub release publishing (94d133e)
- allow esbuild to run build scripts in pnpm workspace (3eab1f3)
- switch build output from ESM to CJS (c380d40)

### Other changes

- Update dependency ubuntu to v26 (cefb156)
- Update dependency typescript to v7 (8774b40)
- Update ncipollo/release-action action to v1.21.0 (34ec94d)
- Update dependency pnpm to v12 (0044e32)
- Update devops-infra/action-pull-request action to v0.6.1 (#6) (9cd1081)
- Update actions/checkout action to v7 (#7) (aa6be5b)
- Add renovate.json (d815527)

## [2.0.0] - 2026-11-28

### ⚠️ BREAKING CHANGES

- Next release (#5) — removes the main entry point of the distribution; Existing consumers importing the package as an ES module or relying on the dist/index.js path will break.

### Other changes

- Next release (#5) (0a7dc31)

## [1.0.0] - 2026-11-28

### ✨ Features

- rewrite as a TypeScript node24 action with .nvmrc, node:test suite and dist build (320de2a)
- harden call.sh, add mock-server tests, self-test workflow, docs (bea21f5)
- consume JSON responses for both operations (1e6b17b)
- composite action to read/increment Fuelrod app build numbers (5bc49a8)

### ♻️ Refactoring

- rename to build-number-action, document endpoint contract (22560db)

### 📝 Documentation

- use unprefixed release tags (1.0.0, floating 1) (d221158)
- full public README; drop internal markings (547500e)
