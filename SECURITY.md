# Security Policy

## Supported Versions

| Version | Supported |
| :--- | :--- |
| `1.0.x` | Yes |

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues.**

If you discover a security issue in GreatBot (such as authentication bypass, cross-tenant data access, SSRF bypass, secret exposure, or privilege escalation):

1. Use **GitHub Private Vulnerability Reporting** (Security tab → *Report a vulnerability*) if enabled on this repository, or contact the repository maintainers privately.
2. Include:
   - Affected component, endpoint, or file path
   - Reproduction steps or proof-of-concept request
   - Potential impact and any suggested remediation
3. We aim to acknowledge reports within **48 hours** and provide a remediation plan or patch timeline promptly.

## Security Architecture Highlights

For full technical details on GreatBot's security controls, see [`docs/SECURITY.md`](./docs/SECURITY.md) and [`docs/SECURITY_AUDIT.md`](./docs/SECURITY_AUDIT.md):

- In-memory short-lived JWT access tokens (`15m`) paired with `HttpOnly` refresh cookies (`7d`) and `tokenVersion` revocation on logout and password change.
- Strict CORS & Socket.IO origin allowlisting (`CLIENT_URL`, `CORS_ALLOWED_ORIGINS`, same-host match).
- Per-user (`userId`) tenant isolation across all 15 collections and user-confined file storage.
- AES-256-GCM encryption at rest for OAuth/API integration tokens.
- SSRF guard blocking private/loopback/link-local/metadata IPv4 & IPv6 targets and re-validating redirect hops.
- Deterministic 3-level tool permission gate (`ALLOW`, `APPROVAL_REQUIRED`, `DENY`) enforced in server code outside the LLM.
