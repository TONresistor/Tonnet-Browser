# Tonnet Browser

Guidance for coding agents working in `github.com/TONresistor/Tonnet-Browser`.

This guide is specific to Tonnet Browser. Follow the existing code patterns and module boundaries here before applying general Electron or TypeScript advice.

## Issues and pull requests

- Read [CONTRIBUTING.md](CONTRIBUTING.md) before preparing an issue or pull request. Target PRs at `dev`.
- Distinguish reproduced behavior from assumptions and report the checks you ran.
- Publish issues and pull requests only when the contributor asks.

## Architecture

- Wire services in `src/main/services.ts` through the interfaces in `src/main/ports`.
- Keep `src/shared` independent of `main`, `preload` and `renderer`. These three layers must not import one another. See [config/architecture.config.json](config/architecture.config.json) for import rules.
- Keep keys and signing in `src/wallet-engine`. The engine must remain independent of Electron and the other source layers.

## Electron and IPC

- Keep the browser UI (`src/preload/index.ts`), TON Sites (`resources/preload/tonsite.js`) and overlays (`resources/overlay/overlay-preload.js`) on separate preloads. Never expose the browser UI's internal API to visited sites.
- For IPC changes, trace the contract in `src/shared/ipc-contract`, main handler, preload API and feature client. Update each affected layer.
- Register handlers through `src/main/ipc/contract-handler.ts` for caller and payload checks. Declare expected error codes in the contract and use `ipcFailure()` so the caller receives an `IpcFailure`.
- Use `import type` for request contracts in the preload. Keep runtime schemas out of the preload bundle.
- For new main-to-UI events, update both `IpcEventMap` in `src/shared/ipc-events.ts` and `MAIN_RENDERER_EVENT_CHANNELS` in `src/shared/ipc-contract/channels.ts`.
- Track main-process subscriptions with `DisposableStore` and IPC listeners with the registration scope. Unsubscribe renderer listeners on cleanup.

## Navigation and UI

- In `src/renderer/src`, route navigation from other features through `features/browser/navigation.ts`. Define internal routes and their tab metadata in `app-shell/internal-routes.ts`.
- UI components use their feature's `client.ts` for IPC. Keep direct `window.electron` calls in the client.
- Use `src/shared/theme-tokens.ts` for UI colors.
- Use i18n for user-facing text. Add English fallback keys under `src/renderer/src/locales/en` in the appropriate namespace from `src/renderer/src/i18n.ts`.

## Native processes and storage

- Manage native process lifecycles with `NativeProcessSupervisor` in `src/main/native-process/supervisor.ts`. Check [scripts/binary-versions.json](scripts/binary-versions.json) for the exact revisions the build uses.
- Keep disk I/O asynchronous during navigation, tab switches and interactive saves.
- Reuse the versioned JSON repositories in `src/main/persistence`. When changing a stored format, preserve existing profiles and test loading data from the previous version.

## Tests and local checks

- Place regression tests in the affected module's `__tests__` directory using `.test.ts` or `.test.tsx`.
- Mock TON access in unit tests. Packaged runtime tests cover live TON navigation.
- Use disposable profiles for runtime tests. Never use personal wallets or data.
- For source changes, run `npm run validate`. CI runs `npm run test:coverage` in place of `npm test`. Use `npm run build` to check bundling.
- For Electron window, preload or secure-storage changes, also run `npm run test:browser-runtime` with the environment in [ci.yml](.github/workflows/ci.yml).
- For packaging changes, run `npm run test:packaged-runtime` against packages built for the host platform. See [build.yml](.github/workflows/build.yml) for platform setup.
- For documentation-only changes, review the diff and links. No application build is needed.
