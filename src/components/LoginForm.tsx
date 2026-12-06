import React, { useEffect, useState } from 'react';
import { AlertCircle, Eye, EyeOff, Flame, MailCheck, QrCode, ShieldCheck } from 'lucide-react';
import { InvitePreview } from '../types';
import { getRoleLabel } from '../utils';

interface LoginFormProps {
  onPasswordLogin: (params: { email: string; password: string }) => Promise<void>;
  onPasswordRegister: (params: {
    name: string;
    email: string;
    password: string;
    inviteToken?: string;
  }) => Promise<void>;
  onGoogleSignIn: (inviteToken?: string) => Promise<void>;
  loading: boolean;
  externalError?: string | null;
  inviteToken?: string | null;
  invitePreview?: InvitePreview | null;
  pendingItemId?: string | null;
}

const LoginForm: React.FC<LoginFormProps> = ({
  onPasswordLogin,
  onPasswordRegister,
  onGoogleSignIn,
  loading,
  externalError,
  inviteToken,
  invitePreview,
  pendingItemId,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>(
    invitePreview?.valid ? 'register' : 'login'
  );
  const [name, setName] = useState('');
  const [email, setEmail] = useState(invitePreview?.valid && invitePreview.email ? invitePreview.email : '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (invitePreview?.valid) {
      setMode('register');
      if (invitePreview.email) {
        setEmail(invitePreview.email);
      }
    }
  }, [invitePreview]);

  const error = localError || externalError || null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setLocalError('Zadejte platnou e-mailovou adresu.');
      return;
    }

    if (mode === 'register') {
      if (!name.trim()) {
        setLocalError('Vyplňte jméno a příjmení.');
        return;
      }
      if (password.length < 10) {
        setLocalError('Heslo musí mít alespoň 10 znaků.');
        return;
      }
      if (password !== confirmPassword) {
        setLocalError('Hesla se neshodují.');
        return;
      }

      try {
        await onPasswordRegister({
          name: name.trim(),
          email: trimmedEmail,
          password,
          inviteToken: inviteToken || undefined,
        });
      } catch (err) {
        setLocalError(
          err instanceof Error && err.message
            ? err.message
            : 'Registrace účtu se nezdařila.'
        );
      }
      return;
    }

    if (!password) {
      setLocalError('Zadejte heslo.');
      return;
    }

    try {
      await onPasswordLogin({ email: trimmedEmail, password });
    } catch (err) {
      setLocalError(
        err instanceof Error && err.message
          ? err.message
          : 'Přihlášení se nezdařilo.'
      );
    }
  };

  const handleGoogle = async () => {
    setLocalError(null);
    try {
      await onGoogleSignIn(inviteToken || undefined);
    } catch (err) {
      setLocalError(
        err instanceof Error && err.message
          ? err.message
          : 'Přihlášení účtem Google bylo zrušeno nebo se nezdařilo.'
      );
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-10 sm:flex sm:items-center sm:justify-center">
      <div className="mx-auto grid w-full max-w-4xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm lg:grid-cols-12">
        {/* Left operational overview panel */}
        <div className="flex flex-col justify-between bg-slate-900 p-8 text-white lg:col-span-5 lg:p-10">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-red-600 text-white">
                <Flame className="h-5 w-5" />
              </div>
              <span className="text-lg font-bold tracking-tight">PožárníEvidence</span>
            </div>

            <h1 className="mt-10 text-2xl font-bold tracking-tight text-balance text-white sm:text-3xl">
              Evidence kontrol a revizí zásahové techniky pro JSDH
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-slate-300">
              Evidence techniky pro jednotky sborů dobrovolných hasičů, včetně pravidelných kontrol a revizí.
            </p>
          </div>

          <div className="mt-10 space-y-3 border-t border-slate-800 pt-6">
            <div className="flex items-start gap-3 text-xs leading-relaxed text-slate-300">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              <span>
                provozuje men123 s.r.o. | Kontakt: <a href="mailto:jan.mensik@gmail.com">jan.mensik@gmail.com</a>
              </span>
            </div>
          </div>
        </div>

        {/* Right sign-in / registration panel */}
        <div className="flex items-center p-8 lg:col-span-7 lg:p-10">
          <div className="w-full max-w-md">
            {/* Invitation Banner */}
            {inviteToken && invitePreview && (
              <div
                className={`mb-5 flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-xs leading-relaxed ${
                  invitePreview.valid
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-amber-200 bg-amber-50 text-amber-900'
                }`}
              >
                <MailCheck className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  {invitePreview.valid ? (
                    <>
                      <div className="font-semibold">
                        Pozvánka do jednotky {invitePreview.stationName}
                      </div>
                      <div className="mt-0.5">
                        {invitePreview.invitedByName
                          ? `${invitePreview.invitedByName} Vás zve v roli `
                          : 'Byla Vám přidělena role '}
                        <strong>{getRoleLabel(invitePreview.role || 'user')}</strong> pro e-mail{' '}
                        <span className="font-mono">{invitePreview.email}</span>.
                      </div>
                    </>
                  ) : (
                    <span>{invitePreview.reason || 'Pozvánka není platná.'}</span>
                  )}
                </div>
              </div>
            )}

            {/* QR Deep-Link Banner */}
            {pendingItemId && !inviteToken && (
              <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs leading-relaxed text-slate-700">
                <QrCode className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <div>
                  <div className="font-semibold text-slate-900">
                    Načtený QR odkaz položky{' '}
                    <span className="font-mono">{pendingItemId}</span>
                  </div>
                  <div className="mt-0.5 text-slate-600">
                    Po přihlášení se ihned otevře detail vybavení pro zapsání kontroly.
                  </div>
                </div>
              </div>
            )}

            {/* Mode Switch */}
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setLocalError(null);
                }}
                className={`min-h-[38px] rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors ${
                  mode === 'login'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Přihlášení
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setLocalError(null);
                }}
                className={`min-h-[38px] rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors ${
                  mode === 'register'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Vytvořit účet
              </button>
            </div>

            <h2 className="mt-5 text-xl font-bold tracking-tight text-slate-900">
              {mode === 'login' ? 'Přihlášení k jednotce' : 'Registrace nového účtu'}
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-slate-500">
              {mode === 'login'
                ? 'Přihlaste se e-mailem a heslem nebo účtem Google.'
                : invitePreview?.valid
                  ? `Vytvořte si účet pro připojení k jednotce ${invitePreview.stationName}.`
                  : 'Po registraci se stanete správcem nové jednotky (JSDH) a nastavíte ji od nuly.'}
            </p>

            {error && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
              {mode === 'register' && (
                <div>
                  <label htmlFor="auth-name" className="block text-sm font-medium text-slate-700">
                    Jméno a příjmení
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    autoComplete="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="např. Jan Novák"
                    required
                    className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="block text-sm font-medium text-slate-700">
                  E-mail
                </label>
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="vas@email.cz"
                  required
                  className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="auth-password" className="block text-sm font-medium text-slate-700">
                  Heslo
                </label>
                <div className="relative mt-1">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'register' ? 'Minimálně 10 znaků' : 'Zadejte heslo'}
                    minLength={mode === 'register' ? 10 : undefined}
                    required
                    className="block w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-10 pl-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Skrýt heslo' : 'Zobrazit heslo'}
                    className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-slate-400 hover:text-slate-700"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {mode === 'register' && (
                  <p className="mt-1 text-xs text-slate-500">
                    Heslo musí mít alespoň 10 znaků (doporučujeme kombinaci slov nebo písmen a číslic).
                  </p>
                )}
              </div>

              {mode === 'register' && (
                <div>
                  <label
                    htmlFor="auth-password-confirm"
                    className="block text-sm font-medium text-slate-700"
                  >
                    Potvrzení hesla
                  </label>
                  <input
                    id="auth-password-confirm"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Zopakujte heslo"
                    minLength={10}
                    required
                    className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="flex min-h-[46px] w-full items-center justify-center rounded-xl bg-red-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-red-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loading
                  ? 'Zpracovávání...'
                  : mode === 'login'
                    ? 'Přihlásit se'
                    : 'Vytvořit účet'}
              </button>
            </form>

            <div className="my-5 flex items-center gap-3">
              <div className="h-px flex-1 bg-slate-200" />
              <span className="text-xs font-medium text-slate-400">nebo</span>
              <div className="h-px flex-1 bg-slate-200" />
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={handleGoogle}
              className="flex min-h-[46px] w-full items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 shadow-2xs transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <svg
                version="1.1"
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 48 48"
                className="h-5 w-5 shrink-0"
                aria-hidden="true"
              >
                <path
                  fill="#EA4335"
                  d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                />
                <path
                  fill="#4285F4"
                  d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                />
                <path
                  fill="#FBBC05"
                  d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                />
                <path
                  fill="#34A853"
                  d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l7.98-6.19C6.51 42.62 14.62 48 24 48z"
                />
                <path fill="none" d="M0 0h48v48H0z" />
              </svg>
              <span>{loading ? 'Přihlašování...' : 'Pokračovat přes Google'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default LoginForm;
