For demo setup or AuthKit integration, read [the Blood AuthKit skill](skills/blood-authkit/SKILL.md).
Use `./setup.sh --verify` for an unattended demo. It creates a temporary environment and a disposable test user and handles email verification. No manual signup is required.

For code changes, run `node --test scripts/*.test.mjs` and `./setup.sh --check`. Keep credentials out of logs and commits.
