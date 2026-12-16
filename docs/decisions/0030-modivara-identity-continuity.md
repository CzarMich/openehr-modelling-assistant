# 0030: Modivara identity continuity

Status: accepted

The owner requested Modivara branding and an in-place Keycloak realm rename. Preserve all realm, subject and client UUIDs, credentials and saved-work ownership. Actual token authentication uses the new issuer; an explicitly configured stable identity issuer retains existing storage keys. Signed interactive browser assertions carry both issuers and the application verifies the actual authentication issuer separately. Local accounts are unchanged. Existing old-issuer sessions must sign in again.

See [the migration procedure](../KEYCLOAK_REALM_MIGRATION.md). This is an identity continuity migration, not clinical approval or recreation of accounts. Deploy support before switching issuer configuration and compare protected configuration fingerprints before and after the rename.
