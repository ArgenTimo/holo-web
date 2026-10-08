# 0036 — No sign-in in the console on this computer (for now)

**Stage:** 2026-10-08 · **Status:** accepted (the owner's request: «пока что убери вход по логину паролю и прочую
авторизацию») · **Reversible:** yes — one constant in `web/src/lib/auth.tsx`

## The decision

Opened at `localhost` / `127.0.0.1` (directly or in the holo platform's tab) the console signs in **anonymously** to
the Auth emulator by itself: no form, no «Выйти». The rules and the callables are unchanged — they need a signed-in
user, and an anonymous one is one (`firestore.rules`, `storage.rules`: `request.auth != null`; callables: `auth.uid`).

Opened by a network address the email-and-password form stays: the emulators listen on every interface (the phone
reaches the API over the LAN, 08), and without the form anyone on the network could edit the catalog. Through the
public tunnel the console cannot work anyway: only Hosting is tunnelled, not the emulators it talks to.

## Consequences

- `audit` records carry an anonymous uid instead of the operator's (one per browser profile).
- Deploying to a real Firebase project needs the form back (an anonymous user is not an operator there) — part of the
  07 §7.2 checklist, not done.
