---
name: hcloud-tauri-msix
description: "HCloud Tauri Windows MSIX packaging runbook. Use when preparing Microsoft Store packages, AppxManifest.xml, Partner Center identity, MakeAppx or winapp commands, signing, Windows release assets, or packaged-app streaming verification; do not assume a Tauri MSIX bundler exists."
---

# HCloud Tauri MSIX

Read `docs/STORE-WINDOWS.md`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml` first.
The frozen HCloud path builds the Tauri executable without relying on a native Tauri MSIX bundler,
then creates MSIX using a hand-written manifest and Microsoft's packaging tools. Confirm current
Tauri and Microsoft documentation before changing the path.

## Package workflow

1. Run the complete HCloud gate and build the frontend.
2. Build the Windows executable with `npm run tauri build -- --no-bundle` or the equivalent current CLI syntax.
3. Copy the executable and required resources into a clean staging directory.
4. Hand-write `AppxManifest.xml` with Partner Center identity: publisher, publisher display name,
   package identity name, version, display name, logo, executable, and supported architecture.
5. Generate every required logo at the exact dimensions; do not substitute Telegram branding.
6. Package with `MakeAppx.exe pack /d <staging> /p <output.msix>` or Microsoft's current `winapp` path.
7. Sign with the correct certificate using `SignTool.exe`; never commit the certificate or password.
8. Validate with the current Windows App Certification Kit and install on a clean Windows VM.

## Runtime gate

A package that only boots is not done. In the packaged app verify sign-in, channel resolution,
service-worker registration, upload/download, real playback, and seek. Keep `useHttpsScheme: true`
unless an approved architecture amendment replaces it; the secure origin is load-bearing for workers.

Match package identity exactly to Partner Center. MSIX versions have four numeric parts and must
increase for submissions. Record tool versions, package hash, signing status, test machine, and raw
runtime evidence. Never submit to Microsoft Store without Hariom's explicit approval.
