# Infrastructure

Infrastructure as Code and edge routing for mattbutlerengineering.com.

## Components

| Directory            | Purpose                                                                          |
| -------------------- | -------------------------------------------------------------------------------- |
| `pulumi/`            | Pulumi (TypeScript) IaC -- manages DigitalOcean, Cloudflare, and Auth0 resources |
| `worker/`            | Cloudflare Worker edge router -- routes traffic by path prefix                   |
| `migrate/`           | Pre-deploy migration job Dockerfile                                              |
| `docker-compose.yml` | Local PostgreSQL for development                                                 |

## Architecture

```
Client -> mattbutlerengineering.com (Cloudflare Worker)
  /hospitality*  -> Workers Static Assets (Service Binding)
  /rialto*       -> Workers Static Assets (Service Binding)
  /gen*          -> Workers Static Assets (Service Binding)
  /api/*         -> api.mattbutlerengineering.com (DigitalOcean)
  /*             -> Workers Static Assets (marketing, catch-all)
```

## Local Development

```bash
# Start PostgreSQL
docker compose up postgres -d

# Or use the root command that handles everything:
pnpm dev:local
```

### Recreate the Postgres volume after a major upgrade

A new Postgres major cannot read the old major's data files, so after the
compose image moves to a new major the `postgres` container exits at startup
with "database files are incompatible with server". Recreate the volume
(**this deletes all local database data**), then start again:

```bash
# From infrastructure/
docker compose down --volumes
# From the repository root
pnpm dev:local
```

To keep the data, dump it with `pg_dumpall` while the old image is still
running, then restore it into the new volume.

The image is pinned by digest in the compose file and in every workflow;
`scripts/__tests__/datastore-image-parity.test.mjs` fails if they drift.

See [pulumi/README.md](pulumi/README.md) for infrastructure deployment details and [CLAUDE.md](CLAUDE.md) for the full resource inventory.
