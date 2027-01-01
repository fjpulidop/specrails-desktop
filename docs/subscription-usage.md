# Subscription usage

The footer status bar shows how much of the signed-in Claude and Codex plan allowance is used, across all your use, including outside Specrails. Each provider window has its own percentage and reset time. This is separate from recorded cost and spending limits.

The footer shows one figure per provider: the weekly account window when reported, otherwise the first account window, otherwise the first window reported. Figures are never added together. Hovering, focusing or clicking it opens every window with its bar; opening asks for a refresh. Escape or a click outside closes it. **Settings → Subscription usage** shows the full reset times and details. An unknown figure shows as unavailable, never as zero.

If neither CLI is found, it explains how to install Claude or Codex and sign in, and queries nothing. After installing or changing sign-in, refresh. An API-key sign-in may have no plan allowance. An incompatible Codex CLI must be updated; Specrails never asks it through a paid prompt.

Refreshes happen on demand while the app is visible, at most every 30 seconds; a provider error can impose a longer wait. Figures go stale after five minutes or a passed reset. A passing failure keeps the last figures of the same account marked stale; a sign-out clears them. After signing in again, they are read by themselves the next time an agent works, and usually within a couple of minutes, or at once when you refresh.

Claude's sign-in expires after some hours without working and Claude renews it by itself the next time it works. Until then the last figures stay, marked stale, with a note that says so: you do not have to sign in again.

Credentials stay on the server and never reach the browser. Specrails does not manage accounts, change providers, stop work or keep usage history. Claude's figures depend on the installed CLI and the system's keychain access; Codex's come from read-only app-server calls. Only the current machine's sign-in is supported.
