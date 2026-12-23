# Subscriber access

Under `src/app/api/`, trace subscription consent through `subscribe` and `confirm`. For cross-device access, follow `alerts/manage-link`, `alerts/magic` and `alerts/me`. Check `unsubscribe` separately.

Use `src/lib/session.ts` for management links and signed sessions. For confirmation expiry, compare the token issue time with cleanup in the offer runner. Preserve double opt-in and avoid exposing other subscriptions before verification.

Start with `tests/reliability-routes.test.ts` for resend, expiry and SMTP failures. Use `tests/cookies.test.ts` or `tests/security.test.ts` for matching helper changes. Use synthetic addresses and redact tokens in diagnostics.
