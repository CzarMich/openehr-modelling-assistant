# Modivara realm migration

The product is Modivara: An openEHR and FHIR Clinical Modelling platform.
The owner explicitly requested renaming the existing Keycloak realm openfhir to
Modivara. Perform an in-place realm rename, preserving the realm UUID, user UUIDs,
credential material, client UUIDs/secrets, roles and groups. Export a protected
configuration backup and compare subject/client/role fingerprints before and
after. Update realm-relative built-in client links and the browser client display
name; preserve the browser client ID and application callback URL.

Deploy migration support before switching login configuration.
CHAT_OIDC_ISSUER becomes the new public issuer. Set CHAT_OIDC_IDENTITY_ISSUER to
the previous issuer as the explicit stable storage/ownership namespace. The
browser verifies tokens only against the new issuer, records authenticationIssuer
separately, preserves the old identity/tenant keys, and expires sessions from the
old authentication issuer. Existing chats, credentials, projects, shared grants,
audit records and approvals are not rewritten or reapproved.

For the API-key application/browser assertion boundary, retain
GOVERNANCE_OIDC_ISSUER as the stable identity namespace and set
GOVERNANCE_AUTHENTICATION_ISSUER to the new issuer. Signed browser assertions carry
both namespaces; the application rejects a mismatched actual authentication
issuer. The isolated integration actor namespace remains stable. Local account identity namespaces and existing MFA secrets remain unchanged; newly enrolled authenticator labels use Modivara.

Verify new discovery and sign-in redirects, realm UUID and subject/client/role
fingerprints, account-console links, and actual application data-namespace
continuity. A realm rename is not user recreation, password reset or clinical
approval. Existing users may need to sign in again.
