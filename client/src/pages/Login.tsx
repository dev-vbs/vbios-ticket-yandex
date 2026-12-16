import { LandingPlans } from '../components/LandingSections';
import ServerMonitor from '../components/ServerMonitor';
import './Login.css';
import './LoginAccess.css';
import { useAuthOptions } from '../hooks/useAuthOptions';
import { useEffect, useId, useRef, useState } from 'react';
import { Card, Text, Stack, Button, ActionIcon, TextInput, PasswordInput, Divider, Title, Modal, Group, Loader, useMantineColorScheme, useComputedColorScheme, Checkbox, Tooltip } from '@mantine/core';

import { useForm, isEmail, hasLength } from '@mantine/form';
import { useMediaQuery } from '@mantine/hooks';
import { IconLogin, IconUserPlus, IconHeadset, IconFingerprint, IconShieldLock, IconBrandTelegram, IconMailForward, IconLock, IconMoon, IconSun, IconAt, IconKey, IconArrowRight, IconDevices, IconActivity, IconMapPin, IconWorld } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useTranslation } from 'react-i18next';
import { auth, monitorApi, passkeyApi, userApi, telegramSessionId } from '../api/client';
import { setCookie, clearResetLink, readResetLink } from '../api/cookie';
import { useStore } from '../store/useStore';

import { config } from '../config';
import { useTelegramWebApp } from '../hooks/useTelegramWebApp';
import LanguageSwitcher from '../components/LanguageSwitcher';
import { Link } from 'react-router-dom';
import { useLegalDocuments } from '../hooks/useLegalDocuments';
import { hasTelegramWebAppAutoAuth, hasTelegramWebAppAuth } from '../constants/webapp';

function base64UrlToArrayBuffer(base64url: string): ArrayBuffer {
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(base64 + padding);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function arrayBufferToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function ThemeToggle() {
  const { setColorScheme } = useMantineColorScheme();
  const computedColorScheme = useComputedColorScheme('light');

  return (
    <ActionIcon
      onClick={() => setColorScheme(computedColorScheme === 'light' ? 'dark' : 'light')}
      variant="default"
      size="lg"
      aria-label={computedColorScheme === 'light' ? 'Включить тёмную тему' : 'Включить светлую тему'}
    >
      {computedColorScheme === 'light' ? <IconMoon size={18} /> : <IconSun size={18} />}
    </ActionIcon>
  );
}

function WorldAccessVisual({ compact = false }: { compact?: boolean }) {
  const idPrefix = useId().replace(/:/g, '');
  return <div className={compact ? 'access-world-visual is-compact' : 'access-world-visual'}>
    <svg viewBox="0 0 720 620" role="presentation" focusable="false">
      <defs>
        <radialGradient id={`${idPrefix}-earth`} cx="42%" cy="35%" r="66%"><stop stopColor="#153e50" /><stop offset=".58" stopColor="#0b1e2b" /><stop offset="1" stopColor="#050b11" /></radialGradient>
        <linearGradient id={`${idPrefix}-land`} x1="180" y1="120" x2="540" y2="500" gradientUnits="userSpaceOnUse"><stop stopColor="#1a5260" /><stop offset="1" stopColor="#102b3a" /></linearGradient>
        <linearGradient id={`${idPrefix}-route`} x1="180" y1="170" x2="540" y2="400" gradientUnits="userSpaceOnUse"><stop stopColor="#56eac8" /><stop offset="1" stopColor="#38aee6" /></linearGradient>
        <clipPath id={`${idPrefix}-earth-clip`}><circle cx="360" cy="310" r="248" /></clipPath>
        <filter id={`${idPrefix}-earth-shadow`} x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="15" /></filter>
        <filter id={`${idPrefix}-route-glow`} x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="5" result="blur" /><feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
      </defs>
      <ellipse cx="360" cy="555" rx="190" ry="24" fill="#123340" opacity=".35" filter={`url(#${idPrefix}-earth-shadow)`} />
      <circle cx="360" cy="310" r="250" fill={`url(#${idPrefix}-earth)`} stroke="#1a5260" strokeWidth="2" />
      <g clipPath={`url(#${idPrefix}-earth-clip)`} fill="none" stroke="#2b7380" strokeOpacity=".34" strokeWidth="1.5">
        <ellipse cx="360" cy="310" rx="210" ry="248" /><ellipse cx="360" cy="310" rx="110" ry="248" />
        <ellipse cx="360" cy="310" rx="248" ry="88" /><ellipse cx="360" cy="310" rx="248" ry="168" />
        <path d="M115 310h490M145 220h430M145 400h430" />
      </g>
      <g clipPath={`url(#${idPrefix}-earth-clip)`} fill={`url(#${idPrefix}-land)`} stroke="#3a9a9a" strokeOpacity=".44" strokeWidth="1.4">
        <path d="m184 177 30-28 25 4 16 17 31 5 10 18-13 16-24 3-12 19-19 7-4 20-18 17-8 29-20 8-13-16 6-31-17-21 13-18-7-24 13-25z" />
        <path d="m274 320 20-15 26 10 11 22-7 26-11 17-3 33-18 24-11 42-17-24 4-34-15-34 5-35-8-31z" />
        <path d="m335 169 24-19 25 8 10 18 23 5 12 17-17 13-21-7-14 13-23-7-13-18-21-3z" />
        <path d="m371 225 25-16 34 5 18 18 35 5 24 22-13 20-31-4-20 18-26-8-14 22-24-4-16-24-26-8-6-24 20-10z" />
        <path d="m386 288 27-13 25 15 8 24-14 25-10 30-22 34-18-16-3-30-17-18 8-28-10-15z" />
        <path d="m492 384 22-14 32 11 13 22-19 18-29-4-22-17z" />
        <path d="m540 255 13-7 12 10-8 13-16-2z" />
      </g>
      <g clipPath={`url(#${idPrefix}-earth-clip)`} fill="none" stroke={`url(#${idPrefix}-route)`} strokeWidth="2.5" strokeOpacity=".88">
        <path d="M222 228Q302 120 385 219T510 190" /><path d="M255 365Q337 275 431 341T538 278" /><path d="M302 177Q389 248 382 318T457 428" />
      </g>
      <g filter={`url(#${idPrefix}-route-glow)`} fill="#68f4d1">
        <circle cx="222" cy="228" r="4" /><circle cx="385" cy="219" r="5" /><circle cx="510" cy="190" r="4" />
        <circle cx="255" cy="365" r="4" /><circle cx="431" cy="341" r="5" /><circle cx="538" cy="278" r="4" />
        <circle cx="302" cy="177" r="4" /><circle cx="382" cy="318" r="4" /><circle cx="457" cy="428" r="4" />
      </g>
      <circle cx="360" cy="310" r="251" fill="none" stroke="#55e3c8" strokeOpacity=".16" strokeWidth="12" />
    </svg>
  </div>;
}

export default function Login() {
  const { loginEnabled, registerEnabled, emailRequired, captchaEnabled, telegramEnabled, telegramProfile, providers } = useAuthOptions();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [authOpen, setAuthOpen] = useState(() => new URLSearchParams(location.search).has('register'));
  useEffect(() => { if (!registerEnabled) setMode('login'); }, [registerEnabled]);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.has('register') && registerEnabled) {
      setMode('register');
    }
  }, [registerEnabled]);
  const [main, setMain] = useState<Record<string, any>>({});
  useEffect(() => { void fetch('/shm/v1/system/main').then(response => response.ok ? response.json() : null).then(body => { const value = body?.data ?? body; if (value && typeof value === 'object') setMain(Array.isArray(value) ? value[0] || {} : value); }).catch(() => undefined); }, []);
  const [monitor, setMonitor] = useState<{ enabled?: boolean; state?: string; checked_at?: number; nodes?: Array<{ id?: string; name: string; country?: string; ping_url?: string; latency_ms?: number | null; status: string }> }>({});
  useEffect(() => {
    let cancelled = false;
    let pending = false;
    const load = () => {
      if (pending || document.hidden) return;
      pending = true;
      void monitorApi.get().then(response => {
        if (cancelled) return;
        const value = response.data?.data ?? response.data;
        setMonitor(Array.isArray(value) ? value[0] || {} : value || {});
      }).catch(() => { if (!cancelled) setMonitor(previous => ({ enabled: previous.enabled, state: 'unknown', nodes: [] })); }).finally(() => { pending = false; });
    };
    const handleVisibility = () => { if (document.visibilityState === 'visible') load(); };
    load();
    const timer = window.setInterval(load, 60000);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => { cancelled = true; window.clearInterval(timer); document.removeEventListener('visibilitychange', handleVisibility); };
  }, []);
  const isMobile = useMediaQuery('(max-width: 768px)');
  const [loading, setLoading] = useState(false);
  const [passkeyLoading, setPasskeyLoading] = useState(false);
  const [loginOrEmail, setLoginOrEmail] = useState('');
  const requireEmailRegister = emailRequired;
  const [captcha, setCaptcha] = useState<{ image?: string; question?: string; token: string } | null>(null);
  const [captchaAnswer, setCaptchaAnswer] = useState('');
  const [showOtp, setShowOtp] = useState(false);
  const [otpToken, setOtpToken] = useState('');
  const [showLoginForm, setShowLoginForm] = useState(true);
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [resetLoading, setResetLoading] = useState(false);
  const [showNewPasswordForm, setShowNewPasswordForm] = useState(false);
  const [resetToken, setResetToken] = useState<{ login: string; token: string } | null>(null);
  const [newPasswordData, setNewPasswordData] = useState({ password: '', confirmPassword: '' });
  const [acceptedLegal, setAcceptedLegal] = useState(false);
  const [verifyingToken, setVerifyingToken] = useState(false);
  const { setUser, setTelegramPhoto } = useStore();
  const { t } = useTranslation();
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const form = useForm({
    mode: 'controlled',
    validateInputOnBlur: true,
    initialValues: { login: '', password: '', confirmPassword: '' },
    validate: {
      login: (value) => {
        if (modeRef.current === 'register') {
          if (requireEmailRegister) {
            return isEmail(t('auth.invalidEmail'))(value);
          }
          return hasLength({ min: 6 }, t('auth.loginTooShort'))(value);
        }
        return null;
      },
      password: (value) => {
        if (modeRef.current !== 'register') return null;
        return hasLength({ min: 6 }, t('auth.passwordTooShort'))(value);
      },
      confirmPassword: (value, values) => {
        if (modeRef.current !== 'register') return null;
        return value === values.password ? null : t('auth.passwordsMismatch');
      },
    },
  });
  const isWebAuthnSupported = !!window.PublicKeyCredential;
  const { telegramWebApp } = useTelegramWebApp();
  const autoAuthTriggeredRef = useRef(false);
  const autoAuthAttemptKey = 'tg_webapp_auto_auth_attempted';
  const autoAuthCooldownMs = 60 * 1000;
  const { entries: legalLinks, status: legalStatus, retry: retryLegal } = useLegalDocuments();
  const hasLegalLinks = legalLinks.length > 0;

  const fetchCaptcha = async () => {
    try {
      const res = await auth.getCaptcha();
      const raw = res.data?.data;
      setCaptcha(Array.isArray(raw) ? raw[0] : raw);
      setCaptchaAnswer('');
    } catch { /* silent */ }
  };

  useEffect(() => {
    if (mode === 'register' && captchaEnabled) {
      void fetchCaptcha();
    } else {
      setCaptcha(null);
      setCaptchaAnswer('');
    }
  }, [mode, captchaEnabled]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (mode !== 'register') {
      setAcceptedLegal(false);
    }
  }, [mode]);

  useEffect(() => {
    // An explicit logout must not be undone by Telegram WebApp auto-login on
    // the next reload. The user can still choose the Telegram button manually.
    if (sessionStorage.getItem('tg_webapp_logout') === '1') return;
    if (!hasTelegramWebAppAutoAuth || autoAuthTriggeredRef.current || !telegramWebApp?.initData) {
      return;
    }

    const lastAttempt = Number(sessionStorage.getItem(autoAuthAttemptKey) || 0);
    if (lastAttempt && Date.now() - lastAttempt < autoAuthCooldownMs) {
      return;
    }

    autoAuthTriggeredRef.current = true;
    sessionStorage.setItem(autoAuthAttemptKey, String(Date.now()));
    setShowLoginForm(false);
    void handleTelegramWebAppAuth();
  }, [hasTelegramWebAppAutoAuth, telegramWebApp?.initData]);

  useEffect(() => {
    const checkResetToken = async () => {
      const token = readResetLink();

      if (!token) return;

      setVerifyingToken(true);
      setResetToken(token);

      try {
        const response = await userApi.verifyResetToken(token.login, token.token);
        const msg = response.data?.data?.[0]?.msg || response.data?.data?.msg;

        if (msg === 'Successful') {
          setShowNewPasswordForm(true);
        } else {
          notifications.show({ title: t('common.error'), message: t('auth.invalidResetToken'), color: 'red' });
          clearResetLink();
          setResetToken(null);
        }
      } catch {
        notifications.show({ title: t('common.error'), message: t('auth.invalidResetToken'), color: 'red' });
        clearResetLink();
        setResetToken(null);
      } finally {
        setVerifyingToken(false);
      }
    };

    checkResetToken();
  }, []);

  const handleNewPasswordSubmit = async () => {
    if (!newPasswordData.password || !newPasswordData.confirmPassword) {
      notifications.show({ title: t('common.error'), message: t('auth.fillAllFields'), color: 'red' });
      return;
    }

    if (newPasswordData.password !== newPasswordData.confirmPassword) {
      notifications.show({ title: t('common.error'), message: t('auth.passwordsMismatch'), color: 'red' });
      return;
    }

    if (!resetToken) {
      notifications.show({ title: t('common.error'), message: t('auth.invalidResetToken'), color: 'red' });
      return;
    }

    setResetLoading(true);
    try {
      const response = await userApi.resetPasswordWithToken(resetToken.login, resetToken.token, newPasswordData.password);
      const msg = response.data?.data?.[0]?.msg || response.data?.data?.msg;

      if (msg === 'Password reset successful') {
        notifications.show({ title: t('common.success'), message: t('auth.passwordResetSuccess'), color: 'green' });
      } else {
        notifications.show({ title: t('common.error'), message: t('auth.invalidResetToken'), color: 'red' });
      }
    } catch {
      notifications.show({ title: t('common.error'), message: t('auth.invalidResetToken'), color: 'red' });
    } finally {
      clearResetLink();
      setResetToken(null);
      setShowNewPasswordForm(false);
      setNewPasswordData({ password: '', confirmPassword: '' });
      setResetLoading(false);
    }
  };

  const handleLogin = async (otpTokenParam?: string) => {
    if (!form.values.login || !form.values.password) {
      notifications.show({ title: t('common.error'), message: t('auth.fillAllFields'), color: 'red' });
      return;
    }

    setLoading(true);
    try {
      const result = await auth.login(form.values.login, form.values.password, otpTokenParam);

      if (result.otpRequired) {
        setShowOtp(true);
        setLoading(false);
        return;
      }

      const userResponse = await auth.getCurrentUser();
      const responseData = userResponse.data.data;
      const userData = Array.isArray(responseData) ? responseData[0] : responseData;
      setUser(userData);
      setShowOtp(false);
      setOtpToken('');
      notifications.show({ title: t('common.success'), message: t('auth.loginSuccess'), color: 'green' });
    } catch (error: unknown) {
      const axiosError = error as { response?: { status?: number; data?: { error?: string } } };
      if (axiosError.response?.status === 429) {
        notifications.show({ title: t('common.error'), message: t('auth.tooManyRequests'), color: 'red' });
      } else if (axiosError.response?.status === 403 && axiosError.response?.data?.error?.includes('Password authentication is disabled')) {
        notifications.show({ title: t('common.error'), message: t('auth.passwordAuthDisabled'), color: 'red' });
      } else {
        notifications.show({ title: t('common.error'), message: t('auth.loginError'), color: 'red' });
      }
      setOtpToken('');
    } finally {
      setLoading(false);
    }
  };

  const handleOtpSubmit = async () => {
    if (!otpToken) {
      notifications.show({ title: t('common.error'), message: t('otp.enterValidCode'), color: 'red' });
      return;
    }
    await handleLogin(otpToken);
  };

  const handleRegister = async () => {
    const { hasErrors } = form.validate();
    if (hasErrors) return;

    if (legalStatus !== 'ready') return;
    if (hasLegalLinks && !acceptedLegal) {
      notifications.show({ title: t('common.error'), message: t('auth.acceptDocumentsRequired'), color: 'red' });
      return;
    }

    const { login, password } = form.values;
    if (!login || !password) {
      notifications.show({ title: t('common.error'), message: t('auth.fillAllFields'), color: 'red' });
      return;
    }

    if (captchaEnabled && (!captcha || !captchaAnswer.trim())) {
      notifications.show({ title: t('common.error'), message: t('auth.captchaRequired'), color: 'red' });
      return;
    }

    setLoading(true);
    try {
      await auth.register(
        login,
        password,
        captcha?.token,
        captchaAnswer || undefined,
        requireEmailRegister ? 'email' : 'login',
      );
      notifications.show({ title: t('common.success'), message: t('auth.registerSuccess'), color: 'green' });
      setMode('login');
      form.setValues({ confirmPassword: '' });
      setCaptchaAnswer('');
    } catch (error: unknown) {
      const axiosError = error as { response?: { data?: { error?: string; message?: string; errors?: Array<{ message?: string }> } } };
      const responseData = axiosError.response?.data;
      const errMsg = responseData?.error
        || responseData?.message
        || responseData?.errors?.map(item => item.message).filter(Boolean).join(', ')
        || '';
      const axiosStatus = (error as { response?: { status?: number } }).response?.status;
      if (axiosStatus === 429) {
        notifications.show({ title: t('common.error'), message: t('auth.tooManyRequests'), color: 'red' });
      } else if (errMsg === 'Invalid captcha') {
        notifications.show({ title: t('common.error'), message: t('auth.captchaInvalid'), color: 'red' });
      } else if (errMsg === 'Captcha required') {
        notifications.show({ title: t('common.error'), message: t('auth.captchaRequired'), color: 'red' });
      } else if (errMsg === 'Login already in use' || errMsg === 'Email already in use') {
        notifications.show({ title: t('common.error'), message: t('auth.loginAlreadyInUse'), color: 'red' });
      } else {
        notifications.show({
          title: t('common.error'),
          message: errMsg || t('auth.registerError'),
          color: 'red',
        });
      }
      if (captchaEnabled) void fetchCaptcha();
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'login') {
      await handleLogin();
    } else {
      await handleRegister();
    }
  };

  const handleTelegramOidcAuth = async () => {
    setLoading(true);
    try {
      const returnUrl = `${window.location.origin}${window.location.pathname}`;
      const response = await auth.telegramOidcInit({
        profile: telegramProfile,
        register_if_not_exists: registerEnabled ? 1 : 0,
        return_url: returnUrl,
      });
      const raw = response.data?.data ?? response.data;
      const payload = Array.isArray(raw) ? raw[0] : raw;
      const problem = response.data?.error || payload?.error;
      if (problem || !payload?.auth_url) throw new Error(typeof problem === 'string' ? problem : 'Telegram OIDC: сервер не вернул адрес входа. Проверьте настройки профиля бота.');
      const destination = new URL(payload.auth_url);
      if (destination.origin !== 'https://oauth.telegram.org') throw new Error('Telegram OIDC: недопустимый адрес авторизации.');
      window.location.assign(destination.href);
    } catch (error) {
      const detail = (error as { response?: { data?: { error?: unknown } } }).response?.data?.error;
      const message = typeof detail === 'string' ? detail : error instanceof Error ? error.message : t('auth.telegramAuthError');
      notifications.show({ title: t('common.error'), message, color: 'red', autoClose: 10000 });
      setLoading(false);
    }
  };

  const handleTelegramWebAppAuth = async () => {
    if (!telegramWebApp?.initData) {
      notifications.show({ title: t('common.error'), message: t('auth.telegramAuthError'), color: 'red' });
      setShowLoginForm(true);
      return;
    }

    setLoading(true);
    sessionStorage.removeItem('tg_webapp_logout');
    try {
      const profile = config.TELEGRAM_WEBAPP_PROFILE || '';
      const authResponse = await auth.telegramWebAppAuth(telegramWebApp.initData, profile);
      const sessionId = telegramSessionId(authResponse.data);
      if (!sessionId) {
        notifications.show({ title: t('common.error'), message: t('auth.telegramAuthError'), color: 'red' });
        setShowLoginForm(true);
        return;
      }

      const userResponse = await auth.getCurrentUser();
      const responseData = userResponse.data.data;
      const userData = Array.isArray(responseData) ? responseData[0] : responseData;
      setUser(userData);

      if (telegramWebApp.initDataUnsafe?.user?.photo_url) {
        setTelegramPhoto(telegramWebApp.initDataUnsafe.user.photo_url);
      }

      notifications.show({ title: t('common.success'), message: t('auth.telegramAuth'), color: 'green' });
    } catch {
      notifications.show({ title: t('common.error'), message: t('auth.telegramAuthError'), color: 'red' });
      setShowLoginForm(true);
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async () => {
    if (!loginOrEmail) {
      notifications.show({ title: t('common.error'), message: t('auth.resetEnterLogin'), color: 'red' });
      return;
    }

    setResetLoading(true);
    try {
      const loginResponse = await userApi.resetPassword({ login: loginOrEmail });
      const loginMsg = loginResponse.data?.data?.[0]?.msg || loginResponse.data?.data?.msg;
      if (loginMsg === 'Successful') {
        notifications.show({ title: t('common.success'), message: t('auth.resetSuccess'), color: 'green' });
        setShowResetPassword(false);
        setResetLoading(false);
        return;
      }

      if (loginMsg === 'Verified email required') {
        notifications.show({ title: t('common.error'), message: t('auth.resetTelegramEmailRequired'), color: 'red' });
        setResetLoading(false);
        return;
      }

      const emailResponse = await userApi.resetPassword({ email: loginOrEmail });
      const emailMsg = emailResponse.data?.data?.[0]?.msg || emailResponse.data?.data?.msg;
      if (emailMsg === 'Successful') {
        notifications.show({ title: t('common.success'), message: t('auth.resetSuccess'), color: 'green' });
        setShowResetPassword(false);
        setResetLoading(false);
        return;
      }

      notifications.show({ title: t('common.error'), message: t('auth.resetNotFound'), color: 'red' });
    } catch {
      notifications.show({ title: t('common.error'), message: t('auth.resetNotFound'), color: 'red' });
    }
    setResetLoading(false);
  };

  const handlePasskeyAuth = async () => {
    if (!isWebAuthnSupported) {
      notifications.show({ title: t('common.error'), message: t('passkey.notSupported'), color: 'red' });
      return;
    }

    setPasskeyLoading(true);
    try {
      const optionsResponse = await passkeyApi.authOptionsPublic();
      const optionsData = optionsResponse.data.data;
      const options = Array.isArray(optionsData) ? optionsData[0] : optionsData;
      const publicKeyCredentialRequestOptions: PublicKeyCredentialRequestOptions = {
        challenge: base64UrlToArrayBuffer(options.challenge),
        timeout: options.timeout,
        rpId: options.rpId,
        userVerification: options.userVerification as UserVerificationRequirement,
      };
      const credential = await navigator.credentials.get({
        publicKey: publicKeyCredentialRequestOptions,
      }) as PublicKeyCredential;

      if (!credential) {
        throw new Error('Failed to get credential');
      }

      const response = credential.response as AuthenticatorAssertionResponse;
      const authResponse = await passkeyApi.authPublic({
        credential_id: arrayBufferToBase64Url(credential.rawId),
        rawId: arrayBufferToBase64Url(credential.rawId),
        response: {
          clientDataJSON: arrayBufferToBase64Url(response.clientDataJSON),
          authenticatorData: arrayBufferToBase64Url(response.authenticatorData),
          signature: arrayBufferToBase64Url(response.signature),
          userHandle: response.userHandle ? arrayBufferToBase64Url(response.userHandle) : undefined,
        },
      });
      const authData = authResponse.data.data;
      const sessionData = Array.isArray(authData) ? authData[0] : authData;
      if (sessionData?.id) {
        setCookie(sessionData.id);
      }

      const userResponse = await auth.getCurrentUser();
      const responseData = userResponse.data.data;
      const userData = Array.isArray(responseData) ? responseData[0] : responseData;
      setUser(userData);

      notifications.show({ title: t('common.success'), message: t('auth.loginSuccess'), color: 'green' });
    } catch {
      notifications.show({ title: t('common.error'), message: t('passkey.authError'), color: 'red' });
    } finally {
      setPasskeyLoading(false);
    }
  };

  const handleSupportLink = () => {
    if (supportLink) {
      window.open(supportLink, '_blank', 'noopener,noreferrer');
    }
  };

  const openCabinet = (nextMode: 'login' | 'register') => {
    setMode(nextMode);
    setAuthOpen(true);
  };
  const begin = () => openCabinet(registerEnabled ? 'register' : 'login');
  const brand = main.name || (config.APP_NAME === 'SHM Client' ? 'vBios Access' : config.APP_NAME);
  const brandLogo = main.logo_url || config.LOGO_URL;
  const supportLink = main.support_url || config.SUPPORT_LINK;
  const configuredNodes: NonNullable<typeof monitor.nodes> = Array.isArray(main.monitor_nodes)
    ? main.monitor_nodes.map((node: { uuid?: string; title?: string; description?: string }) => ({
      id: node.uuid,
      name: node.title || 'Локация',
      country: node.description || '',
      status: 'unknown',
    }))
    : [];
  const monitoredNodes = monitor.nodes || [];
  const nodes: NonNullable<typeof monitor.nodes> = configuredNodes.length
    ? configuredNodes.map(configured => ({
      ...configured,
      ...monitoredNodes.find(node => node.id && node.id === configured.id),
    })).concat(monitoredNodes.filter(node => !configuredNodes.some(configured => configured.id && configured.id === node.id)))
    : monitoredNodes;
  const monitorEnabled = Boolean(monitor.enabled || main.monitor_enabled || nodes.length);
  const monitorFresh = monitor.state === 'ready' && !!monitor.checked_at && Date.now() / 1000 - monitor.checked_at <= 360;
  const planPrices = (Array.isArray(main.plans) ? main.plans : [])
    .map((plan: { price?: unknown }) => Number(String(plan.price ?? '').replace(/\s/g, '').replace(',', '.').replace(/[^0-9.]/g, '')))
    .filter((price: number) => Number.isFinite(price) && price > 0);
  const startingPrice = planPrices.length ? Math.min(...planPrices) : null;
  const telegramBotName = config.TELEGRAM_BOT_NAME?.replace(/^@/, '');
  const telegramBotUrl = telegramBotName ? 'https://t.me/' + telegramBotName : undefined;

  const authPanel = (
      <aside id="login-panel" className="access-auth-panel" aria-label={mode === 'login' ? 'Форма входа' : 'Форма регистрации'}>
      <Card className="auth-card" withBorder radius="md" p="xl" w="100%">
        <Stack gap="lg">
          <Group className="auth-topline" justify="space-between" align="center" wrap="nowrap">
            <Group className="auth-brand" gap="xs" wrap="nowrap">
              {brandLogo && <img src={brandLogo} alt="" width={32} height={32} />}
              <Text fw={750}>{brand}</Text>
            </Group>
            <Group className="auth-toolbar" gap="xs" wrap="nowrap">
              <ThemeToggle />
              <LanguageSwitcher />
            </Group>
          </Group>
          <div className="auth-welcome">
          <Title order={3} className="auth-heading" ta="center">
              {mode === 'login' ? t('auth.loginTitle') : t('auth.registerTitle')}
          </Title>
          </div>

          {!loginEnabled && <Text ta="center" c="dimmed">Вход временно отключён администратором.</Text>}

          {loginEnabled && hasTelegramWebAppAuth && !showLoginForm && (
            <>
              <Button
                color="blue"
                leftSection={<IconBrandTelegram size={18} />}
                onClick={handleTelegramWebAppAuth}
                fullWidth
                loading={loading}
              >
                {t('auth.loginWithTelegram')}
              </Button>

              <Divider label={t('common.or')} labelPosition="center" />

              <Button
                variant="light"
                onClick={() => setShowLoginForm(true)}
                fullWidth
              >
                {t('auth.useLoginPassword')}
              </Button>
            </>
          )}

          {loginEnabled && telegramEnabled && (
            <>
              <div className="auth-social-section">
              {telegramEnabled && (
                <Button
                  color="blue"
                  leftSection={<IconBrandTelegram size={18} />}
                  onClick={handleTelegramOidcAuth}
                  fullWidth
                  loading={loading}
                >
                  {t('auth.loginWithTelegram')}
                </Button>
              )}




              </div>
            </>
          )}

          {loginEnabled && providers.map((provider) => (
            <Button key={provider} className="auth-provider-button" variant="light" component="a"
              href={`/shm/v1/oauth2/start/${provider}?${new URLSearchParams({ return_url: `${window.location.origin}${window.location.pathname}` })}`}>
              {t('auth.login')} · {({ google: 'Google', yandex: 'Яндекс', vk: 'VK', github: 'GitHub' })[provider] || provider}
            </Button>
          ))}

          {loginEnabled && (telegramEnabled || providers.length > 0) && (!hasTelegramWebAppAuth || showLoginForm) && <Divider label={t('common.or')} labelPosition="center" />}

          {loginEnabled && (!hasTelegramWebAppAuth || showLoginForm) && (
            <>
              <div className="auth-form-section">
              <form onSubmit={handleSubmit} aria-busy={loading}>
                <fieldset className="auth-fieldset" disabled={loading}>
                <Stack gap="sm">
                  {mode === 'register' && requireEmailRegister ? (
                    <TextInput
                      label={t('auth.emailLabel')}
                      placeholder={t('auth.emailPlaceholder')}
                      autoComplete="email"
                      name="email"
                      type="email"
                      leftSection={<IconAt size={16} />}
                      {...form.getInputProps('login')}
                    />
                  ) : (
                    <TextInput
                      label={t('auth.loginLabel')}
                      placeholder={t('auth.loginPlaceholder')}
                      autoComplete="username"
                      name="username"
                      leftSection={<IconAt size={16} />}
                      {...form.getInputProps('login')}
                    />
                  )}
                  <PasswordInput
                    label={t('auth.passwordLabel')}
                    placeholder={t('auth.passwordPlaceholder')}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    name="password"
                    leftSection={<IconKey size={16} />}
                    {...form.getInputProps('password')}
                  />
                  {mode === 'register' && (
                    <PasswordInput
                      label={t('auth.confirmPasswordLabel')}
                      placeholder={t('auth.confirmPasswordPlaceholder')}
                      autoComplete="new-password"
                      name="confirm-password"
                      leftSection={<IconKey size={16} />}
                      {...form.getInputProps('confirmPassword')}
                    />
                  )}
                  {mode === 'register' && captchaEnabled && (
                    <Group gap="xs" align="center">
                      {captcha?.image ? (
                        <img
                          src={`data:image/svg+xml;base64,${captcha.image}`}
                          alt="captcha"
                          width={150}
                          style={{ borderRadius: 4, border: '1px solid #ddd' }}
                        />
                      ) : captcha?.question ? (
                        <Text size="lg" fw={500}>{captcha.question} =</Text>
                      ) : null}
                      <Button variant="subtle" size="compact-sm" px={8} onClick={fetchCaptcha} title={t('auth.captchaRefresh')}>
                        ↻
                      </Button>
                      <TextInput
                        style={{ width: 130 }}
                        placeholder={t('auth.captchaPlaceholder')}
                        value={captchaAnswer}
                        onChange={(e) => setCaptchaAnswer(e.target.value.replace(/\D/g, '').slice(0, 2))}
                        maxLength={2}
                        disabled={!captcha}
                      />
                    </Group>
                  )}
                  {mode === 'register' && legalStatus !== 'ready' && (
                    <Group gap="xs">
                      <Text size="sm" role="status">{legalStatus === 'loading' ? 'Загружаем документы…' : 'Не удалось загрузить документы'}</Text>
                      {legalStatus === 'error' && <Button type="button" variant="subtle" size="xs" onClick={retryLegal}>Повторить</Button>}
                    </Group>
                  )}
                  {mode === 'register' && hasLegalLinks && (
                    <>
                      <Checkbox
                        checked={acceptedLegal}
                        onChange={(e) => setAcceptedLegal(e.currentTarget.checked)}
                        label={
                          <Text size="sm">
                            {t('auth.acceptLegal')}{' '}
                            {legalLinks.map((link, index) => (
                              <Text
                                key={link.href}
                                component="span"
                                size="sm"
                              >
                                {index > 0 ? ', ' : ''}
                                <Text component={Link} to={link.href} target="_blank" rel="noopener noreferrer" c="blue" td="underline" size="sm">
                                  {link.document.title}
                                </Text>
                              </Text>
                            ))}
                          </Text>
                        }
                      />
                    </>
                  )}
                  <Button
                    type="submit"
                    leftSection={mode === 'login' ? <IconLogin size={18} /> : <IconUserPlus size={18} />}
                    loading={loading}
                    disabled={mode === 'register' && (legalStatus !== 'ready' || (hasLegalLinks && !acceptedLegal))}
                  >
                    {mode === 'login' ? t('auth.login') : t('auth.register')}
                  </Button>
                  {mode === 'login' && isWebAuthnSupported && config.PASSKEY_AUTH_DISABLED === 'false' && (
                    <Button
                      variant="light"
                      leftSection={<IconFingerprint size={18} />}
                      loading={passkeyLoading}
                      onClick={handlePasskeyAuth}
                    >
                      {t('passkey.loginWithPasskey')}
                    </Button>
                  )}
                </Stack>
                </fieldset>
              </form>
              </div>

              {registerEnabled && <Text size="sm" ta="center">
                {mode === 'login' ? (
                  <>
                    {t('auth.noAccount')}{' '}
                    <Text component="button" type="button" className="auth-text-button" c="blue" disabled={loading} onClick={() => { setMode('register'); form.clearErrors(); }}>
                      {t('auth.register')}
                    </Text>
                  </>
                ) : (
                  <>
                    {t('auth.hasAccount')}{' '}
                    <Text component="button" type="button" className="auth-text-button" c="blue" disabled={loading} onClick={() => { setMode('login'); form.clearErrors(); }}>
                      {t('auth.login')}
                    </Text>
                  </>
                )}
              </Text>}

              {mode === 'login' && (
                <Text size="sm" ta="center">
                  <Text component="button" type="button" className="auth-text-button" c="blue" disabled={loading} onClick={() => setShowResetPassword(true)}>
                    {t('auth.forgotPassword')}
                  </Text>
                </Text>
              )}

              {hasTelegramWebAppAuth && showLoginForm && (
                <>
                  <Divider label={t('common.or')} labelPosition="center" />
                  <Button
                    variant="outline"
                    color="blue"
                    leftSection={<IconBrandTelegram size={18} />}
                    onClick={handleTelegramWebAppAuth}
                    fullWidth
                    loading={loading}
                  >
                    {t('auth.loginWithTelegram')}
                  </Button>
                </>
              )}
            </>
          )}
        </Stack>
      </Card>
      </aside>
  );

  return (
    <div className="welcome-page access-landing" data-theme="dark">
      <a className="welcome-skip" href="#welcome-main">К содержанию</a>
      <header className="access-header welcome-wrap">
        <a className="welcome-brand" href="#welcome-main" aria-label={brand}>
          {brandLogo && <img src={brandLogo} alt="" />}
          <span>{brand}</span>
        </a>
        <nav aria-label="Главная навигация">
          <a className="is-active" href="#welcome-main">{main.nav_home || 'Главная'}</a>
          <a href="#welcome-geography">{main.nav_locations || 'Локации'}</a>
          <a href="#welcome-catalog">{main.nav_catalog || 'Возможности'}</a>
          {telegramBotUrl && <a href={telegramBotUrl} target="_blank" rel="noopener noreferrer">{main.nav_telegram || 'Telegram-бот'}</a>}
          {hasLegalLinks && <Link to={legalLinks[0].href}>{main.nav_documents || 'Документы'}</Link>}
        </nav>
        <Group className="access-header__actions" gap="sm" wrap="nowrap">
          <LanguageSwitcher />
          {telegramBotUrl && <Button component="a" href={telegramBotUrl} target="_blank" rel="noopener noreferrer" leftSection={<IconBrandTelegram size={17} />} className="access-telegram-button">{main.telegram_button || 'В Telegram'}</Button>}
          <Button variant="default" onClick={() => openCabinet('login')}>{main.secondary_button || 'Войти'}</Button>
        </Group>
      </header>

      <main id="welcome-main" className="welcome-wrap">
        <section className="access-hero" aria-labelledby="access-title">
          <div className="access-hero__copy">
            <p className="access-kicker"><IconWorld size={16} aria-hidden="true" />{main.intro || 'ОТКРЫТЫЙ ДОСТУП К СЕТИ'}</p>
            <h1 id="access-title">{main.title || 'Свобода'} <span>{main.accent_title || 'быть онлайн.'}</span></h1>
            {startingPrice !== null && <p className="access-price"><span>Подписка от</span><strong>{new Intl.NumberFormat('ru-RU').format(startingPrice)} ₽</strong></p>}
            <p className="access-lead">{main.description || config.APP_DESCRIPTION || 'Управляйте подпиской, подключайте устройства и проверяйте состояние сети в одном личном кабинете.'}</p>
            <Group className="access-hero__actions" gap="sm">
              <Button size="lg" rightSection={<IconArrowRight size={19} />} onClick={begin}>{main.primary_button || (registerEnabled ? 'Выбрать подписку' : 'Открыть кабинет')}</Button>
              <Button size="lg" variant="default" component="a" href="#welcome-geography">Все локации</Button>
            </Group>
            <p className="access-compat"><IconDevices size={17} aria-hidden="true" />{main.compatibility || 'iPhone · Android · Windows · macOS'}</p>
            <div className="access-proof" aria-label="Возможности сервиса">
              <span><i aria-hidden="true" />Управление подпиской</span>
              <span><i aria-hidden="true" />Устройства и трафик</span>
              <span><i aria-hidden="true" />Поддержка в кабинете</span>
            </div>
          </div>

          <div className="access-world" aria-hidden="true">
            <WorldAccessVisual />
            <div className="access-world__note"><span className="access-world__note-icon"><IconWorld size={21} /></span><span><strong>vBios Access</strong><small>Сеть · Локации · Ваш кабинет</small></span></div>
          </div>

        </section>

        {monitorEnabled && <section id="welcome-geography" className="access-locations" aria-labelledby="access-locations-title">
          <header className="access-locations__heading">
            <div><span className="access-section-label">СЕТЬ И ГЕОГРАФИЯ</span><h2 id="access-locations-title">{main.geography_title || 'Локации сети'}</h2><p>{main.geography_description || 'Все настроенные локации и их текущий статус мониторинга.'}</p></div>
            <Link to="/status" className="access-locations__all">Полный мониторинг <IconArrowRight size={16} aria-hidden="true" /></Link>
          </header>
          <div className="access-locations__layout">
            <div className="access-location-grid" aria-label="Все настроенные локации">
              {nodes.map((node, index) => {
                const state = monitorFresh ? node.status || 'unknown' : 'unknown';
                const stateLabel = state === 'online' ? 'Доступна' : state === 'offline' ? 'Недоступна' : state === 'maintenance' ? 'Техработы' : 'Нет замера';
                return <article className="access-location" key={node.id || node.name + index} data-state={state}>
                  <span className="access-location__icon"><IconMapPin size={20} aria-hidden="true" /></span>
                  <div className="access-location__body"><h3>{node.name}</h3><p>{node.country || 'Локация сервиса'}</p></div>
                  <span className="access-location__state"><i aria-hidden="true" />{stateLabel}</span>
                </article>;
              })}
              {!nodes.length && <p className="access-location-empty">Локации появятся после настройки monitor_nodes в config.main.</p>}
            </div>
            <aside className="access-map-card" aria-label="Сводка сетевых локаций">
              <div className="access-map-card__header"><span><IconWorld size={18} aria-hidden="true" />Глобальная сеть</span><i data-state={monitorFresh ? 'online' : 'unknown'}>{monitorFresh ? 'Проверено' : 'Ожидает замера'}</i></div>
              <WorldAccessVisual compact />
              <div className="access-map-card__summary"><strong>{nodes.length}</strong><span>{nodes.length === 1 ? 'локация настроена' : 'локаций настроено'}</span></div>
            </aside>
          </div>
        </section>}

        <LandingPlans main={main} onStart={begin} />
        {monitorEnabled && <section id="welcome-network" className="access-network" aria-label="Статус серверов"><ServerMonitor monitor={monitor} /></section>}

        <section className="access-features" id="welcome-catalog" aria-labelledby="access-features-title">
          <header><span className="access-section-label">vBios ACCESS</span><h2 id="access-features-title">{main.catalog_title || 'Всё нужное — в одном месте.'}</h2><p>{main.catalog_description || 'Управляйте подпиской, устройствами и оплатой в личном кабинете.'}</p></header>
          <div className="access-feature-grid">
            {(Array.isArray(main.catalog) && main.catalog.length ? main.catalog : [
              { title: 'Управление подпиской', description: 'Срок действия, тариф и доступные действия собраны в карточке услуги.' },
              { title: 'Устройства под контролем', description: 'Проверяйте лимиты и подключённые устройства в личном кабинете.' },
              { title: 'Поддержка рядом', description: 'Создавайте обращение и продолжайте переписку в кабинете.' },
            ]).map((feature: { title: string; description: string }, index: number) => {
              const FeatureIcon = [IconShieldLock, IconDevices, IconActivity][index % 3];
              return <article className="access-feature-card" key={feature.title}><span className="access-feature-card__icon"><FeatureIcon size={27} aria-hidden="true" /></span><h3>{feature.title}</h3><p>{feature.description}</p></article>;
            })}
          </div>
        </section>

        <section className="access-final"><div><span className="access-section-label">{brand}</span><h2>{main.cta_title || 'Подключение начинается в личном кабинете.'}</h2><p>{main.cta_description || 'Войдите, чтобы выбрать тариф, управлять устройствами и оплатой.'}</p></div><Button size="lg" rightSection={<IconArrowRight size={18} />} onClick={begin}>{main.primary_button || 'Открыть кабинет'}</Button></section>
      </main>

      <footer className="access-footer welcome-wrap">
        <a className="welcome-brand" href="#welcome-main">{brandLogo && <img src={brandLogo} alt="" />}<span>{brand}</span></a>
        <nav aria-label="Документы и помощь">
          {legalLinks.map(link => <Link key={link.href} to={link.href}>{link.document.shortTitle || link.document.title}</Link>)}
          {supportLink && <a href={supportLink} target="_blank" rel="noopener noreferrer">Поддержка</a>}
        </nav>
        <span className="access-footer__caption">{main.support_label || 'Управление подпиской и доступом'}</span>
      </footer>

      <Modal
        opened={authOpen}
        onClose={() => setAuthOpen(false)}
        title={mode === 'login' ? 'Вход в личный кабинет' : 'Создание аккаунта'}
        centered
        size={460}
        padding={0}
        className="welcome-auth-modal access-auth-modal"
      >
        {authPanel}
      </Modal>

      <Modal
        opened={showOtp}
        onClose={() => {
          setShowOtp(false);
          setOtpToken('');
        }}
        title={
          <Group gap="xs">
            <IconShieldLock size={20} />
            <Text fw={500}>{t('otp.title')}</Text>
          </Group>
        }
        centered
      >
        <Stack gap="md">
          <Text size="sm" c="dimmed">{t('otp.verifyDescription')}</Text>
          <TextInput
            label={t('otp.enterCode')}
            placeholder="000000"
            value={otpToken}
            onChange={(e) => setOtpToken(e.target.value.replace(/\D/g, '').slice(0, 8))}
            maxLength={8}
            autoFocus
          />
          <Group justify="flex-end" gap="sm">
            <Button variant="default" onClick={() => {
              setShowOtp(false);
              setOtpToken('');
            }}>
              {t('common.cancel')}
            </Button>
            <Button
              onClick={handleOtpSubmit}
              loading={loading}
              disabled={!otpToken}
            >
              {t('otp.verify')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={showResetPassword}
        onClose={() => {
          setShowResetPassword(false);
          setResetLoading(false);
        }}
        title={t('auth.resetPasswordTitle')}
        centered
      >
        <Stack gap="md">
          <Text size="sm" c="dimmed">{t('auth.resetPasswordDescription')}</Text>
          <TextInput
            label={t('auth.loginOrEmail')}
            placeholder={t('auth.loginOrEmailPlaceholder')}
            value={loginOrEmail}
            onChange={(e) => setLoginOrEmail(e.target.value)}
            autoFocus
          />
          <Group justify="flex-end" gap="sm">
            <Button variant="default" onClick={() => {
              setShowResetPassword(false);
              setResetLoading(false);
            }}>
              {t('common.cancel')}
            </Button>
            <Button
              leftSection={<IconMailForward size={16} />}
              onClick={handleResetPassword}
              loading={resetLoading}
              disabled={!loginOrEmail}
            >
              {t('auth.resetPasswordSend')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={showNewPasswordForm}
        onClose={() => {
          setShowNewPasswordForm(false);
          clearResetLink();
          setResetToken(null);
          setNewPasswordData({ password: '', confirmPassword: '' });
        }}
        title={
          <Group gap="xs">
            <IconLock size={20} />
            <Text fw={500}>{t('auth.newPasswordTitle')}</Text>
          </Group>
        }
        centered
      >
        <Stack gap="md">
          <Text size="sm" c="dimmed">{t('auth.newPasswordDescription')}</Text>
          <PasswordInput
            label={t('auth.newPasswordLabel')}
            placeholder={t('auth.passwordPlaceholder')}
            value={newPasswordData.password}
            onChange={(e) => setNewPasswordData({ ...newPasswordData, password: e.target.value })}
            autoFocus
          />
          <PasswordInput
            label={t('auth.confirmNewPasswordLabel')}
            placeholder={t('auth.confirmPasswordPlaceholder')}
            value={newPasswordData.confirmPassword}
            onChange={(e) => setNewPasswordData({ ...newPasswordData, confirmPassword: e.target.value })}
          />
          <Group justify="flex-end" gap="sm">
            <Button variant="default" onClick={() => {
              setShowNewPasswordForm(false);
              clearResetLink();
              setResetToken(null);
              setNewPasswordData({ password: '', confirmPassword: '' });
            }}>
              {t('common.cancel')}
            </Button>
            <Button
              leftSection={<IconLock size={16} />}
              onClick={handleNewPasswordSubmit}
              loading={resetLoading}
              disabled={!newPasswordData.password || !newPasswordData.confirmPassword}
            >
              {t('auth.resetPasswordButton')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      {verifyingToken && (
        <Modal opened={true} onClose={() => {}} withCloseButton={false} centered>
          <Stack align="center" gap="md">
            <Loader />
            <Text>{t('auth.verifyingToken')}</Text>
          </Stack>
        </Modal>
      )}

      {supportLink && (
        isMobile ? (
          <Tooltip label={t('common.support')} position="left" withArrow>
            <ActionIcon
              onClick={handleSupportLink}
              style={{ position: 'fixed', bottom: 24, right: 24, zIndex: 200 }}
              radius="xl"
              size="xl"
              variant="filled"
            >
              <IconHeadset size={22} />
            </ActionIcon>
          </Tooltip>
        ) : (
          <Button
            onClick={handleSupportLink}
            style={{ position: 'fixed', bottom: 24, right: 24, zIndex: 200 }}
            leftSection={<IconHeadset size={20} />}
            radius="xl"
            size="md"
          >
            {t('common.support')}
          </Button>
        )
      )}
    </div>
  );
}
