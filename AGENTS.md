Read the [runtime and security limits](README.md#before-you-run-or-adapt-this-demo) before setup or integration. Follow the [Blood AuthKit instructions](skills/blood-authkit/SKILL.md) from the same revision.

Use `./setup.sh --verify` for an unattended demo. It creates a temporary environment and a disposable test user and handles email verification. No manual signup is required.

Use only local prototypes and disposable accounts. Blood 0.0.19 lacks RS256 verification and JWKS retrieval, so Node.js 22+ is required at runtime. Preserve S256 PKCE and the live verifier. If verification is blocked, report it and never bypass the check.

Include the local-only scope, Node.js dependency and revocation timing in your report. Only claim hosted verification after a zero exit with `ok: true` and `signup: "automated"` in the final JSON.

For code changes, run `npm ci --prefix scripts --ignore-scripts && node --test scripts/*.test.mjs` and `./setup.sh --check`. Keep credentials out of logs and commits.
