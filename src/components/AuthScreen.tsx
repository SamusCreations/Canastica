import React, { useEffect, useState } from 'react';
import { tr } from '../lib/i18n';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  ArrowLeft,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  MailCheck,
  PlayCircle,
  Receipt,
  ShoppingCart,
  Sparkles,
  User,
} from 'lucide-react';
import { describeSupabaseError } from '../services/householdRepository';
import { BrandMark } from './BrandLogo';

type AuthMode = 'signin' | 'signup' | 'verify' | 'reset' | 'new_password';

// Test phase: only Google accounts can enter, so access is controlled from Google's test users.
// Set to true to bring back e-mail/password sign-in, sign-up, verification and password reset.
const EMAIL_AUTH_ENABLED = false;

/** Official multicolor Google "G". */
function GoogleLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
      <path fill="#FFC107" d="M43.611 20.083H42V20H24v8h11.303c-1.649 4.657-6.08 8-11.303 8-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z" />
      <path fill="#FF3D00" d="M6.306 14.691l6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 16.318 4 9.656 8.337 6.306 14.691z" />
      <path fill="#4CAF50" d="M24 44c5.166 0 9.86-1.977 13.409-5.192l-6.19-5.238A11.91 11.91 0 0 1 24 36c-5.202 0-9.619-3.317-11.283-7.946l-6.522 5.025C9.505 39.556 16.227 44 24 44z" />
      <path fill="#1976D2" d="M43.611 20.083H42V20H24v8h11.303a12.04 12.04 0 0 1-4.087 5.571l.003-.002 6.19 5.238C36.971 39.205 44 34 44 24c0-1.341-.138-2.65-.389-3.917z" />
    </svg>
  );
}

/** Errors the provider sends back in the URL (?error=… or #error=…); cleaned from the address bar. */
function takeOAuthErrorFromUrl(): string | null {
  const query = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const code = query.get('error') || hash.get('error');
  if (!code) return null;
  const description = (query.get('error_description') || hash.get('error_description') || '').toLowerCase();
  ['error', 'error_code', 'error_description'].forEach((k) => query.delete(k));
  const qs = query.toString();
  window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
  // The allowlist trigger rejects the new account: Supabase reports it as a database error
  if (description.includes('database error saving new user') || description.includes('email_not_allowed')) {
    return tr('Tu cuenta de Google todavía no está autorizada para usar Canastica. Pídele acceso al administrador.', 'Your Google account is not allowed to use Canastica yet. Ask the admin for access.');
  }
  if (description.includes('signups not allowed')) {
    return tr('Por ahora no se pueden crear cuentas nuevas.', 'New accounts cannot be created right now.');
  }
  return code === 'access_denied'
    ? tr('Cancelaste el inicio de sesión con Google.', 'You cancelled the Google sign-in.')
    : tr('No se pudo iniciar sesión con Google. Inténtalo de nuevo.', 'Google sign-in failed. Try again.');
}

const RESEND_COOLDOWN_SECONDS = 60;

interface AuthScreenProps {
  sb: SupabaseClient | null;
  isRecovery?: boolean;
  pendingInviteCode?: string | null;
  onRecoveryDone?: () => void;
  onStartDemo: () => void;
}

const features = () => [
  { icon: Receipt, text: tr('Escanea tus facturas con IA', 'Scan your receipts with AI') },
  { icon: ShoppingCart, text: tr('Lista de compras compartida en tiempo real', 'Shared shopping list in real time') },
  { icon: Sparkles, text: tr('Te avisa antes de que se acabe algo', 'Warns you before things run out') },
];

export const AuthScreen: React.FC<AuthScreenProps> = ({
  sb,
  isRecovery = false,
  pendingInviteCode,
  onRecoveryDone,
  onStartDemo,
}) => {
  const [mode, setMode] = useState<AuthMode>(isRecovery ? 'new_password' : 'signin');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [otp, setOtp] = useState('');
  const [resendIn, setResendIn] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(takeOAuthErrorFromUrl);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = window.setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [resendIn]);

  const needsConfirm = mode === 'signup' || mode === 'new_password';
  const passwordsMismatch = needsConfirm && confirmPassword.length > 0 && confirmPassword !== password;

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError(null);
    setNotice(null);
    setConfirmPassword('');
    setOtp('');
  };

  const goToVerify = () => {
    switchMode('verify');
    setResendIn(RESEND_COOLDOWN_SECONDS);
  };

  const sendConfirmationEmail = async () => {
    if (!sb) return;
    const { error: err } = await sb.auth.resend({
      type: 'signup',
      email: email.trim(),
      options: { emailRedirectTo: window.location.origin + window.location.pathname },
    });
    if (err) throw err;
  };

  const handleResend = async () => {
    if (!sb || resendIn > 0) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await sendConfirmationEmail();
      setNotice(tr('Te enviamos un nuevo correo de confirmación.', 'We sent you a new confirmation email.'));
      setResendIn(RESEND_COOLDOWN_SECONDS);
    } catch (err) {
      setError(describeSupabaseError(err));
    } finally {
      setBusy(false);
    }
  };

  // Google sign-in leaves the app and comes back already signed in (a pending invite stays in sessionStorage)
  const handleGoogle = async () => {
    if (!sb) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const { error: err } = await sb.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/` },
    });
    if (err) {
      setError(describeSupabaseError(err));
      setBusy(false);
    }
  };

  /** Covers confirming from the link on another device: just try to sign in again. */
  const handleAlreadyConfirmed = async () => {
    if (!sb) return;
    if (!password) {
      switchMode('signin');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const { error: err } = await sb.auth.signInWithPassword({ email: email.trim(), password });
      if (err) throw err;
    } catch (err) {
      setError(describeSupabaseError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sb) return;
    if (needsConfirm && password !== confirmPassword) {
      setError(tr('Las contraseñas no coinciden.', 'Passwords do not match.'));
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (mode === 'signin') {
        const { error: err } = await sb.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (err) {
          if (
            err.code === 'email_not_confirmed' ||
            err.message.toLowerCase().includes('email not confirmed')
          ) {
            goToVerify();
            try {
              await sendConfirmationEmail();
            } catch (resendErr) {
              setError(describeSupabaseError(resendErr));
            }
            return;
          }
          throw err;
        }
      } else if (mode === 'verify') {
        const { error: err } = await sb.auth.verifyOtp({
          email: email.trim(),
          token: otp.trim(),
          type: 'email',
        });
        if (err) throw err;
        // onAuthStateChange in App picks up the new session
      } else if (mode === 'signup') {
        const { data, error: err } = await sb.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { full_name: fullName.trim() },
            emailRedirectTo: window.location.origin + window.location.pathname,
          },
        });
        if (err) throw err;
        if (!data.session) goToVerify();
      } else if (mode === 'reset') {
        const { error: err } = await sb.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: window.location.origin + window.location.pathname,
        });
        if (err) throw err;
        setNotice(tr('Si el correo existe, te llegará un enlace para crear una nueva contraseña.', 'If the email exists, you will get a link to set a new password.'));
      } else if (mode === 'new_password') {
        const { error: err } = await sb.auth.updateUser({ password });
        if (err) throw err;
        onRecoveryDone?.();
      }
    } catch (err) {
      setError(describeSupabaseError(err));
    } finally {
      setBusy(false);
    }
  };

  const title =
    mode === 'signin'
      ? tr('Inicia sesión', 'Sign in')
      : mode === 'signup'
      ? tr('Crea tu cuenta', 'Create your account')
      : mode === 'verify'
      ? tr('Confirma tu correo', 'Confirm your email')
      : mode === 'reset'
      ? tr('Recupera tu contraseña', 'Recover your password')
      : tr('Nueva contraseña', 'New password');

  const submitLabel =
    mode === 'signin'
      ? tr('Entrar', 'Sign in')
      : mode === 'signup'
      ? tr('Crear cuenta', 'Create account')
      : mode === 'verify'
      ? tr('Verificar', 'Verify')
      : mode === 'reset'
      ? tr('Enviar enlace', 'Send link')
      : tr('Guardar contraseña', 'Save password');

  // A password-recovery link still opens the "new password" form even with e-mail sign-in hidden
  const showEmailForm = EMAIL_AUTH_ENABLED || mode === 'new_password';

  const googleButton = (
    <button
      type="button"
      onClick={() => void handleGoogle()}
      disabled={busy}
      className="w-full min-h-[48px] rounded-xl bg-white text-slate-800 border border-slate-300 dark:border-white/20 text-sm font-semibold flex items-center justify-center gap-2.5 shadow-sm hover:bg-slate-50 disabled:opacity-60"
    >
      {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <GoogleLogo className="w-5 h-5" />}
      {tr('Continuar con Google', 'Continue with Google')}
    </button>
  );

  return (
    <div className="min-h-dvh w-full flex flex-col lg:flex-row bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Brand panel: compact header on mobile, full side panel on desktop */}
      <div className="relative overflow-hidden lg:w-[44%] bg-gradient-to-br from-avocado-600 via-avocado-700 to-avocado-900 text-white px-6 pt-[calc(env(safe-area-inset-top)+28px)] pb-10 lg:p-12 flex flex-col justify-between">
        <div className="absolute -top-16 -right-16 w-56 h-56 rounded-full bg-white/10 blur-2xl" />
        <div className="absolute bottom-0 -left-10 w-40 h-40 rounded-full bg-amber-300/25 blur-2xl" />

        <div className="relative flex items-center gap-2.5">
          <BrandMark className="w-10 h-10 rounded-xl" />
          <div>
            <p className="text-lg font-extrabold tracking-tight leading-none">Canastica</p>
            <p className="text-xs text-avocado-50">{tr('Las compras del hogar, en orden', 'Household shopping, in order')}</p>
          </div>
        </div>

        <div className="relative mt-6 lg:mt-0 space-y-4">
          <h1 className="text-2xl lg:text-4xl font-extrabold leading-tight tracking-tight">
            {tr('Gasta menos y nunca te quedes sin lo básico.', 'Spend less and never run out of the basics.')}
          </h1>
          <ul className="hidden sm:block space-y-2.5">
            {features().map((f) => (
              <li key={f.text} className="flex items-center gap-2.5 text-sm text-avocado-50">
                <span className="w-7 h-7 rounded-lg bg-white/15 flex items-center justify-center shrink-0">
                  <f.icon className="w-4 h-4" />
                </span>
                {f.text}
              </li>
            ))}
          </ul>
        </div>

        <p className="relative hidden lg:block text-xs text-avocado-200">
          {tr('Tus datos se guardan de forma segura y privada.', 'Your data is stored safely and privately.')}
        </p>
      </div>

      {/* Form panel: sheet overlapping the brand header on mobile */}
      <div className="flex-1 flex items-start lg:items-center justify-center -mt-5 lg:mt-0 px-4 pb-[calc(env(safe-area-inset-bottom)+24px)] lg:p-12">
        <div className="w-full max-w-sm liquid-glass rounded-2xl p-5 sm:p-6 space-y-5 shadow-xl lg:shadow-none">
          {(mode === 'reset' || mode === 'verify' || (mode === 'signup' && !isRecovery)) && (
            <button
              type="button"
              onClick={() => switchMode('signin')}
              className="-ml-1 inline-flex items-center gap-1 text-sm font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] min-h-[44px]"
            >
              <ArrowLeft className="w-4 h-4" /> Volver
            </button>
          )}

          <div className="space-y-1">
            <h2 className="text-xl font-extrabold tracking-tight">{title}</h2>
            {pendingInviteCode && mode !== 'new_password' && (
              <p className="text-sm text-avocado-700 dark:text-avocado-300 bg-avocado-500/10 rounded-lg px-3 py-2">
                {tr('Te invitaron a un hogar (código', 'You were invited to a household (code')} <strong>{pendingInviteCode}</strong>).{' '}
                {tr('Entra para unirte.', 'Sign in to join.')}
              </p>
            )}
          </div>

          {!sb ? (
            <div className="space-y-3">
              <div className="p-3 rounded-xl bg-amber-500/10 text-sm text-amber-800 dark:text-amber-200">
                {tr('El servicio no está disponible en este momento. Inténtalo más tarde.', 'The service is not available right now. Try later.')}
              </div>
            </div>
          ) : !showEmailForm ? (
            <div className="space-y-3">
              {googleButton}
              <p className="text-xs text-center text-[var(--text-muted)]">
                {tr('Durante la etapa de prueba solo se puede entrar con una cuenta de Google autorizada.', 'During the trial only approved Google accounts can sign in.')}
              </p>
              {error && (
                <div className="p-3 rounded-xl bg-rose-500/10 text-sm text-rose-700 dark:text-rose-300">{error}</div>
              )}
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
              {(mode === 'signin' || mode === 'signup') && (
                <>
                  {googleButton}
                  <div className="flex items-center gap-3 text-xs text-[var(--text-muted)]">
                    <span className="flex-1 h-px bg-[var(--glass-border)]" />{tr('o con tu correo', 'or with your email')}
                    <span className="flex-1 h-px bg-[var(--glass-border)]" />
                  </div>
                </>
              )}
              {mode === 'signup' && (
                <label className="block space-y-1.5">
                  <span className="text-sm font-semibold text-[var(--text-secondary)]">
                    Tu nombre
                  </span>
                  <div className="relative">
                    <User className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                    <input
                      type="text"
                      autoComplete="name"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder={tr('Ej. Ana Solís', 'E.g. Ana Smith')}
                      className="liquid-input w-full min-h-[48px] pl-10 pr-3 rounded-xl text-base"
                    />
                  </div>
                </label>
              )}

              {mode === 'verify' && (
                <div className="flex items-start gap-3 p-3 rounded-xl bg-avocado-500/10 text-sm text-[var(--text-secondary)]">
                  <MailCheck className="w-5 h-5 shrink-0 text-avocado-600 dark:text-avocado-400" />
                  <p>
                    {tr('Te enviamos un correo a', 'We sent an email to')} <strong className="break-all">{email.trim()}</strong>.
                    {tr('Toca el botón del correo o escribe aquí el código.', 'Tap the button in the email or type the code here.')}
                  </p>
                </div>
              )}

              {mode !== 'new_password' && mode !== 'verify' && (
                <label className="block space-y-1.5">
                  <span className="text-sm font-semibold text-[var(--text-secondary)]">{tr('Correo', 'Email')}</span>
                  <div className="relative">
                    <Mail className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                    <input
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      autoCapitalize="none"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={tr('tu@correo.com', 'you@email.com')}
                      className="liquid-input w-full min-h-[48px] pl-10 pr-3 rounded-xl text-base"
                    />
                  </div>
                </label>
              )}

              {mode === 'verify' && (
                <label className="block space-y-1.5">
                  <span className="text-sm font-semibold text-[var(--text-secondary)]">
                    Código de confirmación
                  </span>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={10}
                      value={otp}
                      onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 10))}
                      placeholder="123456"
                      className="liquid-input w-full min-h-[56px] px-10 rounded-xl text-2xl text-center font-mono font-bold tracking-widest"
                    />
                  </div>
                </label>
              )}

              {mode !== 'reset' && mode !== 'verify' && (
                <label className="block space-y-1.5">
                  <span className="flex items-center justify-between text-sm font-semibold text-[var(--text-secondary)]">
                    Contraseña
                    {mode === 'signin' && (
                      <button
                        type="button"
                        onClick={() => switchMode('reset')}
                        className="text-xs font-semibold text-avocado-600 dark:text-avocado-400"
                      >
                        ¿La olvidaste?
                      </button>
                    )}
                  </span>
                  <div className="relative">
                    <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={mode === 'signin' ? '••••••••' : tr('Mínimo 6 caracteres', 'At least 6 characters')}
                      className="liquid-input w-full min-h-[48px] pl-10 pr-12 rounded-xl text-base"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? tr('Ocultar contraseña', 'Hide password') : tr('Mostrar contraseña', 'Show password')}
                      className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center text-[var(--text-muted)]"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </label>
              )}

              {needsConfirm && (
                <label className="block space-y-1.5">
                  <span className="text-sm font-semibold text-[var(--text-secondary)]">
                    Confirmar contraseña
                  </span>
                  <div className="relative">
                    <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder={tr('Repite tu contraseña', 'Repeat your password')}
                      aria-invalid={passwordsMismatch}
                      className="liquid-input w-full min-h-[48px] pl-10 pr-12 rounded-xl text-base"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? tr('Ocultar contraseña', 'Hide password') : tr('Mostrar contraseña', 'Show password')}
                      className="absolute right-1 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center text-[var(--text-muted)]"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {passwordsMismatch && (
                    <span className="block text-xs font-semibold text-rose-600 dark:text-rose-400">
                      Las contraseñas no coinciden
                    </span>
                  )}
                </label>
              )}

              {error && (
                <p role="alert" className="text-sm text-rose-700 dark:text-rose-300 bg-rose-500/10 rounded-lg px-3 py-2">
                  {error}
                </p>
              )}
              {notice && (
                <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 rounded-lg px-3 py-2">
                  {notice}
                </p>
              )}

              <button
                type="submit"
                disabled={
                  busy ||
                  (mode !== 'new_password' && !email.trim()) ||
                  (mode === 'verify'
                    ? otp.length < 6
                    : mode !== 'reset' && password.length < 6) ||
                  (needsConfirm && confirmPassword !== password) ||
                  (mode === 'signup' && !fullName.trim())
                }
                className="w-full liquid-lens-btn min-h-[48px] rounded-xl text-base font-bold flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                {submitLabel}
              </button>

              {mode === 'verify' && (
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => void handleResend()}
                    disabled={busy || resendIn > 0}
                    className="w-full liquid-glass-subtle liquid-glass-interactive min-h-[44px] rounded-xl text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <Mail className="w-4 h-4" />
                    {resendIn > 0 ? tr(`Reenviar en ${resendIn} s`, `Resend in ${resendIn} s`) : tr('Reenviar correo', 'Resend email')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleAlreadyConfirmed()}
                    disabled={busy}
                    className="w-full min-h-[44px] rounded-xl text-sm font-semibold text-avocado-600 dark:text-avocado-400 disabled:opacity-50"
                  >
                    Ya lo confirmé desde el enlace
                  </button>
                </div>
              )}
            </form>
          )}

          {sb && mode === 'signin' && EMAIL_AUTH_ENABLED && (
            <p className="text-sm text-center text-[var(--text-muted)]">
              {tr('¿No tienes cuenta?', 'No account?')}{' '}
              <button
                type="button"
                onClick={() => switchMode('signup')}
                className="font-bold text-avocado-600 dark:text-avocado-400 min-h-[40px]"
              >
                {tr('Regístrate', 'Sign up')}
              </button>
            </p>
          )}

          {mode !== 'new_password' && mode !== 'verify' && (
            <div className="pt-4 border-t border-[var(--glass-border)] space-y-2">
              <button
                type="button"
                onClick={onStartDemo}
                className="w-full liquid-glass-subtle liquid-glass-interactive min-h-[44px] rounded-xl text-sm font-semibold flex items-center justify-center gap-2"
              >
                <PlayCircle className="w-4 h-4 text-avocado-600 dark:text-avocado-400" />
                {tr('Probar con datos de ejemplo', 'Try with sample data')}
              </button>
              <p className="text-[11px] text-center text-[var(--text-muted)]">
                {tr('El modo de prueba guarda todo solo en este navegador.', 'Demo mode keeps everything in this browser only.')}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
