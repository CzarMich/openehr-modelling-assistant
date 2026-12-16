# ADR-0027: One browser sign-in authority

- Status: Accepted
- Requirement: REQ-F15

## Context

Offering native credentials alongside a configured organisation provider sends users to separate account stores with matching email addresses. Session expiry must return to the same authority without losing unsaved modelling work.

## Decision

A complete OIDC browser configuration is authoritative. Disable native authentication and its browser controls while retaining local account files and keys. Standalone deployments explicitly enable local identity and show no organisation provider. Reject partial OIDC configuration.

Initial organisation sign-in navigates directly to the configured provider. Expired sessions renew through a separate provider tab with no opener. The original page verifies its own session cookie, retains unsent values in memory and never automatically repeats an uncertain write. Local expiry uses the native form.

## Consequences

There is one visible and accepted browser credential method per deployment. Organisation administrators manage organisation accounts at the IdP. Recovery through local mode requires an explicit deployment configuration change; outages never enable an automatic credential fallback. Issuers, accounts, data and stored credentials are not renamed or merged.
