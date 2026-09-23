/**
 * Turning a rejected callable into something an operator can act on.
 *
 * Kept out of `callables.ts` deliberately: that module initialises the Firebase
 * client on import, which makes everything in it untestable without a browser.
 * A pure function has no business living behind a side effect.
 */

/**
 * The message the server chose, without the wrapper the SDK adds.
 *
 * `httpsCallable` rejects with `FirebaseError`, whose message is the server's
 * text — except when the server did not supply one, where it is a bare code
 * like `internal` that means nothing to an operator.
 */
export function describeCallableError(error: unknown): string {
  // Destructuring `undefined` throws, and an error handler that throws is the
  // worst kind: it replaces a message the operator could act on with a blank
  // screen.
  const { code, message } =
    typeof error === 'object' && error !== null
      ? (error as { code?: string; message?: string })
      : {};

  const bare = (message ?? '').trim();
  const looksLikeACode = bare === '' || /^(functions\/)?[a-z-]+$/.test(bare);

  if (!looksLikeACode) return bare;

  switch (code) {
    case 'functions/unauthenticated':
      return 'Сессия истекла — войдите заново.';
    case 'functions/permission-denied':
      return 'Недостаточно прав.';
    case 'functions/unavailable':
    case 'functions/deadline-exceeded':
      return 'Сервис не отвечает. Запущен ли «npm run dev»?';
    case 'functions/not-found':
      return 'Запись не найдена — возможно, её уже удалили.';
    default:
      return 'Не удалось выполнить операцию.';
  }
}
