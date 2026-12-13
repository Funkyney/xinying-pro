# Embedded runtime provenance

Based on dsh-mobile 0.9.13 (Apache-2.0), npm tarball integrity:
`sha512-yRuV0X+ynIo6Ix6F9s+VtuJh35jR/vR0nh3lAaf4Vg8fGJMVq5GCb1P4TSrBXop3oQIkSnBpmltrSlabk1jxYQ==`.

Imported from the colleague's 2026-12-11 delivery. Their modifications set LAN
port 3543, adapt the SPA/bootstrap and media CSP to Xinying, and disable Sentry.
The original LICENSE and third-party notices are retained.

Xinying integration adds authenticated upstream sessions, desktop-only
administration, an explicit mobile IPC/event allowlist and host/origin checks.
The gateway starts disabled. Public-tunnel sidecars are not bundled or launched;
remote-configuration writes are disabled in this local integration. External DSH
registration still requires the user's explicit action in the app.

Mobile downloads serve only validated, already cached originals; use the desktop
download action first for uncached files. Preview URLs are never substituted.

The minimal package.json intentionally omits upstream workspaces, developer
scripts and optional tunnel binaries. Production dependencies are pinned by
package-lock.json and installed with lifecycle scripts disabled during packing.
