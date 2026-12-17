# Automated deployment, packages and releases

A successful validation of the exact current `main` revision triggers **Automated openEHR delivery**. It builds all application components on GitHub-hosted runners, publishes container packages, deploys to Dev and verifies the authenticated MCP endpoint, then automatically deploys the same immutable image digests to production. Builds do not run on either deployment host. Stale revisions are skipped before deployment; overlapping deliveries are serialized.

## Published packages

Every validated delivery publishes five GHCR packages with a full `sha-<revision>` tag:

- `ghcr.io/czarmich/openehr-modelling-assistant-app`
- `ghcr.io/czarmich/openehr-modelling-assistant-chat`
- `ghcr.io/czarmich/openehr-modelling-assistant-reviews`
- `ghcr.io/czarmich/openehr-modelling-assistant-ingress`
- `ghcr.io/czarmich/openehr-modelling-assistant-engine`

The browser target remains selected by protected deployment configuration; Dev's browser overlay selects chat. Engine and storage integrations remain optional. Image manifests bind each component to the full source revision and a registry digest. The deployment validates the closed manifest and each image's revision label before updating the stack. It overrides Compose build settings and uses `--no-build --pull never` after pulling verified images.

Managed browser URLs:

| Environment | Browser | MCP |
| --- | --- | --- |
| Dev | https://dev-openehr-modelling.sandbox.hygeoniq.com/chat/ | https://dev-openehr-modelling.sandbox.hygeoniq.com/mcp |
| Production | https://openehr-modelling.sandbox.hygeoniq.com/chat/ | https://openehr-modelling.sandbox.hygeoniq.com/mcp |

Dev uses LAN/VPN name mapping and the trusted development CA. Each browser now declares SVG, ICO and PNG touch icons; gateway and browser service routes serve them without a sign-in requirement.

The shorter Dev browser hostname `dev-openehr-modeller.sandbox.hygeoniq.com`
redirects to the original openEHR application's canonical `dev-openehr-modelling`
hostname, preserving the path and query. Keep both names mapped to the Dev host;
the redirect preserves the existing sign-in origin, identity issuer and sessions.
Use the canonical URL directly for MCP clients. The openEHR/FHIR fork retains
its separate `dev-openehr-fhir-modeller` hostname.

```text
192.168.178.20 dev-openehr-modeller.sandbox.hygeoniq.com dev-openehr-modelling.sandbox.hygeoniq.com
192.168.178.20 dev-openehr-fhir-modeller.sandbox.hygeoniq.com
```

## Host setup and persistence

The dedicated Dev runner has labels self-hosted, Linux, X64, openehr-modelling-dev. Only successfully validated current main reaches it. Its managed Compose state is /opt/hygeoniq/projects/openehr-modelling-assistant, with the existing openehr-modelling-dev project and volumes.

Production is the existing **openehr-modeller Kubernetes namespace on hygeoniq-prod**, reached through the VPS TLS gateway on port 19043. The VPS Compose stack under /opt/openehr-modelling-assistant is not the public production target. Do not switch its public proxy to that separate stack or copy its account/database state over production.

After Dev succeeds, the workflow compares its recorded image cohort with hosted build evidence, mirrors the four deployed component digests into the private openehr-modelling-assistant Harbor project without rebuilding, and updates platform-infrastructure/kubernetes/production/apps/openehr-modeller.yaml. The separate reviews image remains a published distribution component; production review APIs are in the application host. Argo CD reconciles this existing namespace. App and ingress carry Replace=true because the legacy parity provisioner co-owns PHP command/probe and volume-union fields; server-side apply alone cannot remove those fields. This replaces only Deployment definitions and retains all storage and service identities. PostgreSQL, accounts, identity issuers, connector secrets, all five PVCs and UID/GID 82 are preserved. The application uses its packaged ASP.NET Core entrypoint and HTTP health probes; Caddy uses a non-secret versioned ConfigMap and HTTP upstream.

Dedicated HARBOR_USERNAME/HARBOR_PASSWORD publish only this application's project. A separate pull-only robot is stored as modeller-release-pull; retain harbor-pull for unchanged dependencies and rollback. Rotate both robots before their 90-day expiry. PROD_CLUSTER_SSH_KEY and pinned PROD_CLUSTER_KNOWN_HOSTS provide verification from the Dev host; the dedicated SSH key is restricted to that source address. Credentials never enter Git or delivery evidence. The runner's existing infrastructure Git identity updates GitOps. Short-lived GHCR authorization and temporary SSH/registry files are removed after delivery.

Production verification requires desired and running manifest digests, ready pods, no PHP executable/entrypoint, the exact public JavaScript SHA-256 from the selected revision, public readiness and authenticated read-only MCP/compiler checks. A successful unrelated Compose deployment cannot satisfy this gate or qualify a release. Retained evidence includes original GHCR images, mirrored Kubernetes images, allowed OCI platform digests, infrastructure revision and protocol/public verification results. Before the first runtime migration, take private consistent backups of PostgreSQL and persistent stores. Roll back through GitOps with the retained PVCs and credentials; never delete volumes.

Run scripts/watch-ci.sh with the full revision after every push and resolve failures, including downstream delivery. The workflow can also be dispatched on main for recovery; its gate still requires successful exact main validation.

## Automatic releases

Version selection remains a maintainer action: set `VERSION`, add the matching versioned CHANGELOG section and update the README version badge through review. Push a version tag, either `X.Y.Z` or `vX.Y.Z`, pointing to a main-history commit that already completed Dev and production delivery. Its numeric version must match `VERSION`; the optional `v` prefix is preserved in the GitHub release name and package tags. A mismatched tag is rejected before publishing any release or package alias. This triggers **Publish verified release**. It can also be dispatched with an existing matching tag after delivery finishes.

The release requires matching `VERSION`, main ancestry, an actual successful production deployment and retained image evidence. It promotes the verified digests to version tags for all five packages; the app also receives the historical root package alias `ghcr.io/czarmich/openehr-modelling-assistant:<version>`. It creates and publishes a GitHub release with versioned CHANGELOG notes, the image manifest, a source archive, a deployment bundle and SHA256SUMS. Secrets and user/model state are excluded. The pipeline does not rebuild release images or choose a new version automatically. Already published releases are preserved on reruns.

This automation concerns distributable application container and deployment packages. Clinical model exports and governed review/publication are independent user workflows.

## Verification

The Kubernetes delivery checks exercise preserved storage and identity, immutable promotion and running OCI manifests.

`python3 scripts/test-image-delivery.py` checks source mismatches, missing components, mutable/untrusted registry references, invalid deployment selectors and rendered Compose settings/volume names. CI runs these boundaries alongside the C# migration, browser and delivery checks; broader conformance remains separately qualified. Full delivery is complete only after both protected environments pass health and authenticated MCP smoke tests.

## Shared Dev routing

The Dev ingress reserves `172.18.0.242` on `hygeoniq-proxy`, distinct from the
openEHR/FHIR Modeller fork gateway (`172.18.0.241`). These are internal Docker
addresses; LAN DNS keeps each separate hostname on host `192.168.178.20`.
The Dev overlay supplies `MODELLING_APP_UPSTREAM` and `MODELLING_CHAT_UPSTREAM`
using unique project container names. Generic `app` and `chat` aliases can resolve
to unrelated containers on the shared proxy network, making readiness fail and
Traefik return 404. Isolated local and production projects retain Caddy defaults.

When the native engine is configured, managed delivery also verifies actual legacy/native ADL parsing, specialisation compilation and missing-parent rejection using read-only synthetic inputs. Readiness checks the private listener without running heavy compiler work.

Development delivery waits for the public read-only health route after container replacement before starting authenticated MCP checks. Proxy-registration failures have a bounded retry window; failed health or MCP checks still roll back, and MCP operations are never replayed by this readiness wait.
