# CLI ownership

[specrails-desktop.ts](specrails-desktop.ts) is the executable composition entry
and preserves existing exports for consumers/tests. Command routing and exit
handling stay there. Other responsibilities have focused modules:

- [args.ts](args.ts): pure option parsing.
- [output.ts](output.ts), [help.ts](help.ts): terminal output and package metadata.
- [desktop-client.ts](desktop-client.ts): HTTP detection, authentication and timeouts.
- [desktop-control.ts](desktop-control.ts): desktop lifecycle and project commands.
- [status.ts](status.ts): the status command.
- [mcp-connect.ts](mcp-connect.ts): `mcp connect|status|disconnect|doctor`, registering the
  Specrails MCP server with Claude Code or Codex through the running app
  (`/api/mcp-admin/connect`); no token on the command line or in a config file.
- [win-spawn.ts](win-spawn.ts): platform-specific spawning.

Keep argument parsing independent of transports and processes. Command handlers
must not import the executable entry point, and command modules stay acyclic
([architecture.test.ts](architecture.test.ts)). Preserve HTTP timeout, token scope,
exit codes and npm/source resource lookup semantics. Run `npx vitest run cli` and
package checks after changes to executable or resource paths.
