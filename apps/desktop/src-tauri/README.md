# NativeOffice Desktop (Tauri 2)

Wraps the Vue web app (`apps/web`) in a native shell with a system tray icon. Production builds load `../../web/dist`; dev mode uses `http://localhost:5173`.

## Prerequisites

### Rust toolchain

1. Install [rustup](https://rustup.rs/) (Windows: run `rustup-init.exe`, macOS/Linux: `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`).
2. Restart your terminal and verify: `cargo --version`.

### Tauri CLI

```bash
cargo install tauri-cli --version "^2.0.0" --locked
```

### Web frontend (for production bundles)

```bash
cd apps/web && pnpm install && pnpm build
```

## Develop

Terminal 1 — Vite dev server:

```bash
cd apps/web && pnpm dev
```

Terminal 2 — Tauri (from repo root or `apps/desktop`):

```bash
cd apps/desktop && pnpm dev
# or: cd apps/desktop/src-tauri && cargo tauri dev
```

## Release build

```bash
cd apps/web && pnpm build
cd apps/desktop && pnpm build
# artifacts under apps/desktop/src-tauri/target/release/bundle/
```

## Tray behavior

- Closing the window hides it; the app keeps running in the tray.
- Left-click the tray icon or choose **Show NativeOffice** to restore the window.
- **Quit** exits completely.

## Icons

Placeholder PNG/ICO/ICNS files live in `icons/`. Replace them before shipping branded builds.

## macOS notes

- Bundle target includes `dmg`; Apple Silicon is the supported desktop architecture for macOS builds in this project.
- Private update endpoints are configured in `tauri.conf.json` (`plugins.updater`).