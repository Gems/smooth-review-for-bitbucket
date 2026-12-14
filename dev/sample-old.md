---
name: deployment-guide
description: >
  Explains how the service is deployed to production, which regions it runs in,
  and who owns the deployment steps.
allowed-tools: Bash(python3 *)
---

# Deployment guide

This guide explains how the service is deployed to production.
The service runs in two regions and keeps one standby replica.

## Steps

1. Build the image.
2. Push the image to the registry.
3. Run the database migration.

- Owner: platform team
- Review cadence: monthly
- Contact: #platform channel

```bash
make build
make push REGISTRY=old.example
make deploy
```

| Region | Replicas | Status |
|---|---|---|
| eu-west | 3 | active |
| us-east | 2 | standby |

Read the [runbook](runbook.md) before you change the alerts.

The old paragraph talks about a manual failover process that nobody uses any more.

![Architecture](https://images.example/arch.png)

- [ ] Add dashboards
- [x] Add alerts

See the [deploy notes](deploy.md) for the old flow.

| Property | Default | Description |
|---|---|---|
| audit.enabled | true | Enables audit logging. |

A reflowed paragraph keeps its words: only the source
lines break at other places.

## Long text

<h3 align="center">A centered HTML heading</h3>

Each region has its own load balancer, its own database replica, and its own alert rules, so a failure in one region does not reach the other regions. The on-call engineer gets a page only when the second region also fails its health checks for two minutes.

1. Build the image with the release tag from the pipeline, and check that the tag matches the version in the change log before you push it.
2. Push the image to the registry:
   ```bash
   make push REGISTRY=registry.eu-west.example.internal/platform/deployment-service TAG=2026.12.02-rc1 VERIFY=strict
   ```

| Setting | Description |
|---|---|
| `audit.consumer.session-cache.max-idle-connections-per-node` | Number of sessions to the message broker that each node keeps open while no audit events arrive. |

```yaml
client:
  attrs: { clientGroup: string, personType: string, riskRating: string, pep: boolean, ownAccount: boolean,
           registerPeerGroup: string, clientPeerGroup: string, enhancedMonitoring: boolean }
retry:
  attempts: 3
  backoff: linear
timeout: 30s
```

```yaml
steps:
  - let: attrs    = { 'clientGroup': dictionary(ctx.attrs.clientGroup, 'client-aml-types'),   # for the finding
                      'personType': dictionary(ctx.attrs.personType, 'person-types'),         # card, with the
                      'pep': ctx.attrs.pep, 'ownAccount': ctx.attrs.ownAccount }               # CMES labels
  - let: levels   = tm-levels(ctx: ctx)                                                        # every scope
```

## Manual failover

The on-call engineer moves traffic by hand in the **load balancer** console, as the [failover runbook](failover.md) says.

> Never start a manual failover while a schema migration is running.

```bash
./failover.sh --from us-east --to eu-west
```
