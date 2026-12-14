---
name: deployment-guide
description: >
  Explains how the service is deployed to production, which regions it runs in,
  how the image is scanned, and who owns the deployment steps.
allowed-tools: Bash(python3 *), Bash(${CLAUDE_SKILL_DIR}/scripts/*)
---

# Deployment guide for production

This guide explains how the service is deployed to production.
The service runs in three regions and keeps two standby replicas.

## Steps

1. Build the image.
2. Scan the image for vulnerabilities.
3. Push the image to the registry.
4. Run the database migration.

- Owner: platform team
- Review cadence: **weekly**

```bash
make build
make push REGISTRY=registry.example
make deploy
```

| Region | Replicas | Status |
|---|---|---|
| eu-west | 3 | active |
| ap-south | 2 | active |
| us-east | 3 | active |

Read the [runbook](ops/runbook.md) before you change the alerts.

Failover is automatic. The load balancer moves traffic to a healthy region within one minute.

![Architecture](https://images.example/arch.png)

- [x] Add dashboards
- [x] Add alerts

See the [deploy notes](deploy.md) for the new flow.

| Property | Default | Description |
|---|---|---|
| audit.enabled | true | Enables audit logging. |
| audit.session-cache-size | 50 | Number of sessions to the message broker each node keeps open. |
| audit.consumer.concurrency | 2 | Number of audit event consumers each node opens. |

A reflowed paragraph keeps its words: only the
source lines break at other places.

## Long text

<h3 align="center">A centered HTML heading</h3>

Each region has its own load balancer, its own database replica, and its own alert rules, so a failure in one region does not reach the other regions. The on-call engineer gets a page only when the second region also fails its health checks for five minutes.

1. Build the image with the release tag from the pipeline, and check that the tag matches the version in the change log before you push it to any registry.
2. Push the image to the registry of the target region:
   ```bash
   make push REGISTRY=registry.eu-west.example.internal/platform/deployment-service TAG=2026.12.02-rc1 VERIFY=strict
   ```

| Setting | Description |
|---|---|
| `audit.consumer.session-cache.max-idle-connections-per-node` | Number of sessions to the message broker that each node keeps open while no audit events arrive. A larger value makes the first events after a quiet period faster, but each open session costs memory on the broker. |

```yaml
client:
  attrs: { clientGroup: string, personType: string, riskRating: string, monitoringType: string, pep: boolean,
           investorRegType: string, ownAccount: boolean, registerPeerGroup: string, clientPeerGroup: string,
           enhancedMonitoring: boolean }
retry:
  attempts: 5
  backoff: exponential
  jitter: true
timeout: 30s
```

```yaml
steps:
  - let: attrs    = { 'clientId': tx.clientId,                                                # for the finding
                      'amlType': dictionary(ctx.attrs.clientGroup, 'client-aml-types'),       # card, with the
                      'personType': dictionary(ctx.attrs.personType, 'person-types'),         # CMES labels
                      'ownAccount': ctx.attrs.ownAccount ? 'Y' : 'N' }
  - let: levels   = tm-levels(ctx: ctx)                                                        # every scope
```

## Rollback

A release that fails its health checks rolls back to the last good image **without** a person. See the [rollback notes](rollback.md).

> Each migration must stay compatible with the previous release.

```bash
make rollback TAG=previous
make verify
```

---

![Rollback flow](https://images.example/rollback.png)
