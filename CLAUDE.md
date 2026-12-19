# Claude Code navigation

@AGENTS.md

`AGENTS.md` is the shared repository working guide. Follow its feature map,
module boundaries, behavior invariants and verification matrix.

Use progressive context: read the affected module's README and nearest tests,
then follow references as needed. Avoid loading the entire source index for an
unrelated change.

## Reference entry points

- [Architecture decision: modular monolith, SOLID and selective ports/adapters](docs/internals/modular-architecture.md)
- [Source boundaries and unused-source policy](docs/internals/source-architecture.md)
- [Project settings module: public API, ports, adapters and test commands](server/modules/project-settings/README.md)
- [Harness: defining, building, reviewing and delivering a Spec](server/modules/harness/README.md)
- [Generated source/test map](docs/internals/source-map.md)
- [Contributor setup, coverage and packaging](CONTRIBUTING.md)
- [Internals index](docs/internals/README.md)
- [HTTP API](docs/internals/api-reference.md)
- [Configuration and feature flags](docs/internals/configuration.md)
- [User documentation](docs/README.md)

Keep this file short. Put feature details in their domain guide and link them
from `AGENTS.md` or the internals index.
