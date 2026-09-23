/**
 * Operator session (07 §7.1). One account, email and password.
 */

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';

import { auth } from './firebase';

interface AuthState {
  user: User | null;
  /** True until Firebase has told us whether a session was restored. */
  loading: boolean;
  signIn(email: string, password: string): Promise<void>;
  signOutOperator(): Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => onAuthStateChanged(auth, (next) => {
    setUser(next);
    setLoading(false);
  }), []);

  const value = useMemo<AuthState>(
    () => ({
      user,
      loading,
      async signIn(email, password) {
        await signInWithEmailAndPassword(auth, email, password);
      },
      async signOutOperator() {
        await signOut(auth);
      },
    }),
    [user, loading],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}

/**
 * Turns a Firebase auth error into something an operator can act on.
 *
 * The raw codes name internals (`auth/invalid-credential`) and the raw messages
 * are English sentences with the code appended.
 */
export function describeAuthError(error: unknown): string {
  const code = (error as { code?: string }).code ?? '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Неверная почта или пароль.';
    case 'auth/invalid-email':
      return 'Почта указана в неверном формате.';
    case 'auth/too-many-requests':
      return 'Слишком много попыток. Подождите минуту.';
    case 'auth/network-request-failed':
      return 'Нет связи с эмулятором Auth. Запущен ли «npm run dev»?';
    default:
      return `Не удалось войти: ${code || String(error)}`;
  }
}
