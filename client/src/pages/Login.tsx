import './Login.css';
import './LoginAccess.css';
import { useAuthOptions } from '../hooks/useAuthOptions';
import { useEffect, useRef, useState } from 'react';
import { Card, Text, Stack, Button, ActionIcon, TextInput, PasswordInput, Divider, Title, Modal, Group, Loader, useMantineColorScheme, useComputedColorScheme, Checkbox, Tooltip } from '@mantine/core';

import { useForm, isEmail, hasLength } from '@mantine/form';
import { useMediaQuery } from '@mantine/hooks';
import { IconLogin, IconUserPlus, IconHeadset, IconFingerprint, IconShieldLock, IconBrandTelegram, IconMailForward, IconLock, IconMoon, IconSun, IconAt, IconKey, IconArrowRight, IconDevices, IconActivity, IconWorld, IconCheck, IconWallet, IconChartLine, IconArrowUpRight } from '@tabler/icons-react';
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

function WorldAccessVisual({ compact = false, main = {} }: { compact?: boolean; main?: Record<string, any> }) {
  return (
    <div className={compact ? 'access-world-visual is-compact' : 'access-world-visual'}>
      {!compact && (
        <div className="access-world__panel-heading">
          <span className="access-world__panel-icon"><IconWorld size={18} aria-hidden="true" /></span>
          <span className="access-world__panel-title">
            <strong>{main.security_card_title || 'vBios Access'}</strong>
            <small>{main.security_network_subtitle || 'Доступ к открытой сети'}</small>
          </span>
          <span className="access-world__panel-secure"><IconShieldLock size={16} aria-hidden="true" />{main.security_network_title || 'Защищённое соединение'}</span>
        </div>
      )}
      <img
        src={compact ? '/images/landing-map.webp' : '/images/landing-earth.webp'}
        alt={compact ? 'Карта настроенных локаций сети' : ''}
        width={compact ? 494 : 960}
        height={compact ? 184 : 576}
        loading={compact ? 'lazy' : 'eager'}
        fetchPriority={compact ? 'auto' : 'high'}
      />
      {!compact && (
        <div className="access-world__panel-footer">
          <span>{main.visual_caption || main.security_card_change || 'Подписка и параметры доступа — в личном кабинете'}</span>
          <IconArrowUpRight size={16} aria-hidden="true" />
        </div>
      )}
    </div>
  );
}

const COUNTRY_FLAG_ALIASES: Record<string, string> = {
  'ru': '🇷🇺', 'rf': '🇷🇺', 'рф': '🇷🇺', 'россия': '🇷🇺', 'russia': '🇷🇺', 'russian federation': '🇷🇺',
  'de': '🇩🇪', 'германия': '🇩🇪', 'germany': '🇩🇪', 'deutschland': '🇩🇪',
  'nl': '🇳🇱', 'нидерланды': '🇳🇱', 'голландия': '🇳🇱', 'netherlands': '🇳🇱', 'holland': '🇳🇱',
  'fi': '🇫🇮', 'финляндия': '🇫🇮', 'finland': '🇫🇮',
  'se': '🇸🇪', 'швеция': '🇸🇪', 'sweden': '🇸🇪',
  'fr': '🇫🇷', 'франция': '🇫🇷', 'france': '🇫🇷',
  'gb': '🇬🇧', 'uk': '🇬🇧', 'великобритания': '🇬🇧', 'англия': '🇬🇧', 'united kingdom': '🇬🇧', 'great britain': '🇬🇧',
  'us': '🇺🇸', 'usa': '🇺🇸', 'сша': '🇺🇸', 'соединенные штаты': '🇺🇸', 'соединённые штаты': '🇺🇸', 'united states': '🇺🇸', 'america': '🇺🇸',
  'ca': '🇨🇦', 'канада': '🇨🇦', 'canada': '🇨🇦',
  'pl': '🇵🇱', 'польша': '🇵🇱', 'poland': '🇵🇱',
  'ee': '🇪🇪', 'эстония': '🇪🇪', 'estonia': '🇪🇪',
  'lv': '🇱🇻', 'латвия': '🇱🇻', 'latvia': '🇱🇻',
  'lt': '🇱🇹', 'литва': '🇱🇹', 'lithuania': '🇱🇹',
  'cz': '🇨🇿', 'чехия': '🇨🇿', 'czechia': '🇨🇿', 'czech republic': '🇨🇿',
  'ch': '🇨🇭', 'швейцария': '🇨🇭', 'switzerland': '🇨🇭',
  'at': '🇦🇹', 'австрия': '🇦🇹', 'austria': '🇦🇹',
  'no': '🇳🇴', 'норвегия': '🇳🇴', 'norway': '🇳🇴',
  'dk': '🇩🇰', 'дания': '🇩🇰', 'denmark': '🇩🇰',
  'ie': '🇮🇪', 'ирландия': '🇮🇪', 'ireland': '🇮🇪',
  'is': '🇮🇸', 'исландия': '🇮🇸', 'iceland': '🇮🇸',
  'es': '🇪🇸', 'испания': '🇪🇸', 'spain': '🇪🇸',
  'it': '🇮🇹', 'италия': '🇮🇹', 'italy': '🇮🇹',
  'pt': '🇵🇹', 'португалия': '🇵🇹', 'portugal': '🇵🇹',
  'gr': '🇬🇷', 'греция': '🇬🇷', 'greece': '🇬🇷',
  'tr': '🇹🇷', 'турция': '🇹🇷', 'türkiye': '🇹🇷', 'turkey': '🇹🇷',
  'ro': '🇷🇴', 'румыния': '🇷🇴', 'romania': '🇷🇴',
  'bg': '🇧🇬', 'болгария': '🇧🇬', 'bulgaria': '🇧🇬',
  'rs': '🇷🇸', 'сербия': '🇷🇸', 'serbia': '🇷🇸',
  'hu': '🇭🇺', 'венгрия': '🇭🇺', 'hungary': '🇭🇺',
  'ua': '🇺🇦', 'украина': '🇺🇦', 'ukraine': '🇺🇦',
  'kz': '🇰🇿', 'казахстан': '🇰🇿', 'kazakhstan': '🇰🇿',
  'ge': '🇬🇪', 'грузия': '🇬🇪', 'georgia': '🇬🇪',
  'il': '🇮🇱', 'израиль': '🇮🇱', 'israel': '🇮🇱',
  'ae': '🇦🇪', 'оаэ': '🇦🇪', 'объединенные арабские эмираты': '🇦🇪', 'объединённые арабские эмираты': '🇦🇪', 'uae': '🇦🇪', 'united arab emirates': '🇦🇪',
  'in': '🇮🇳', 'индия': '🇮🇳', 'india': '🇮🇳',
  'jp': '🇯🇵', 'япония': '🇯🇵', 'japan': '🇯🇵',
  'sg': '🇸🇬', 'сингапур': '🇸🇬', 'singapore': '🇸🇬',
  'hk': '🇭🇰', 'гонконг': '🇭🇰', 'hong kong': '🇭🇰',
  'kr': '🇰🇷', 'южная корея': '🇰🇷', 'республика корея': '🇰🇷', 'south korea': '🇰🇷',
  'cn': '🇨🇳', 'китай': '🇨🇳', 'china': '🇨🇳',
  'cy': '🇨🇾', 'кипр': '🇨🇾', 'cyprus': '🇨🇾',
  'md': '🇲🇩', 'молдова': '🇲🇩', 'молдавия': '🇲🇩', 'moldova': '🇲🇩',
  'by': '🇧🇾', 'беларусь': '🇧🇾', 'белоруссия': '🇧🇾', 'belarus': '🇧🇾',
  'am': '🇦🇲', 'армения': '🇦🇲', 'armenia': '🇦🇲',
  'az': '🇦🇿', 'азербайджан': '🇦🇿', 'azerbaijan': '🇦🇿',
  'uz': '🇺🇿', 'узбекистан': '🇺🇿', 'uzbekistan': '🇺🇿',
  'kg': '🇰🇬', 'кыргызстан': '🇰🇬', 'киргизия': '🇰🇬', 'kyrgyzstan': '🇰🇬',
  'th': '🇹🇭', 'таиланд': '🇹🇭', 'thailand': '🇹🇭',
  'id': '🇮🇩', 'индонезия': '🇮🇩', 'indonesia': '🇮🇩',
  'my': '🇲🇾', 'малайзия': '🇲🇾', 'malaysia': '🇲🇾',
  'ph': '🇵🇭', 'филиппины': '🇵🇭', 'philippines': '🇵🇭',
  'vn': '🇻🇳', 'вьетнам': '🇻🇳', 'vietnam': '🇻🇳',
  'tw': '🇹🇼', 'тайвань': '🇹🇼', 'taiwan': '🇹🇼',
  'mx': '🇲🇽', 'мексика': '🇲🇽', 'mexico': '🇲🇽',
  'za': '🇿🇦', 'юар': '🇿🇦', 'южная африка': '🇿🇦', 'south africa': '🇿🇦',
  'au': '🇦🇺', 'австралия': '🇦🇺', 'australia': '🇦🇺',
  'br': '🇧🇷', 'бразилия': '🇧🇷', 'brazil': '🇧🇷',
};

function countryFlag(country?: string): string | null {
  if (!country) return null;

  const configuredFlag = country.match(/[\u{1F1E6}-\u{1F1FF}]{2}/u)?.[0];
  if (configuredFlag) return configuredFlag;

  const normalized = country.toLocaleLowerCase('ru-RU').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const words = normalized.split(' ');
  for (let start = 0; start < words.length; start += 1) {
    for (const [alias, flag] of Object.entries(COUNTRY_FLAG_ALIASES)) {
      const aliasWords = alias.split(' ');
      if (words.slice(start, start + aliasWords.length).join(' ') === alias) {
        return flag;
      }
    }
  }

  if (/^[a-z]{2}$/.test(normalized)) {
    const [first, second] = normalized.toUpperCase().split('').map(letter => letter.codePointAt(0)! + 127397);
    return String.fromCodePoint(first, second);
  }

  return null;
}

function countryLabel(country?: string): string {
  return country?.replace(/[\u{1F1E6}-\u{1F1FF}]{2}/u, '').trim() || '';
}

function countryFlagCode(country?: string): string | null {
  const flag = countryFlag(country);
  if (!flag) return null;

  const codePoints = Array.from(flag, character => character.codePointAt(0)!);
  if (codePoints.length !== 2 || codePoints.some(codePoint => codePoint < 127462 || codePoint > 127487)) return null;

  return String.fromCodePoint(...codePoints.map(codePoint => codePoint - 127397)).toLowerCase();
}

function CountryFlagImage({ code, fallback }: { code: string; fallback: string }) {
  const [imageFailed, setImageFailed] = useState(false);

  if (imageFailed) return <span className="access-location__flag-fallback" aria-hidden="true">{fallback}</span>;

  return <img
    className="access-location__flag-image"
    src={`https://flagcdn.com/${code}.svg`}
    alt=""
    width="24"
    height="16"
    loading="lazy"
    onError={() => setImageFailed(true)}
  />;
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
        if (!cancelled) {
          const value = response.data?.data ?? response.data;
          setMonitor(Array.isArray(value) ? value[0] || {} : value || {});
        }
      }).catch(() => {
        if (!cancelled) setMonitor(previous => ({ enabled: previous.enabled, state: 'unknown', nodes: [] }));
      }).finally(() => { pending = false; });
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
    ? configuredNodes.map((configured, index) => ({
      ...configured,
      ...monitoredNodes[index],
    }))
    : monitoredNodes;
  const monitorEnabled = Boolean(monitor.enabled || main.monitor_enabled || nodes.length);
  const monitorFresh = monitor.state === 'ready' && !!monitor.checked_at && Date.now() / 1000 - monitor.checked_at <= 360;
  const onlineNodeCount = monitorFresh ? nodes.filter(node => node.status === 'online').length : null;
  const currentLatencies = monitorFresh
    ? nodes
      .map(node => node.latency_ms)
      .filter((latency): latency is number => latency !== null && latency !== undefined && Number.isFinite(latency) && latency >= 0)
    : [];
  const maxLatency = Math.max(1, ...currentLatencies);
  const planPrices = (Array.isArray(main.plans) ? main.plans : [])
    .map((plan: { price?: unknown }) => Number(String(plan.price ?? '').replace(/\s/g, '').replace(',', '.').replace(/[^0-9.]/g, '')))
    .filter((price: number) => Number.isFinite(price) && price > 0);
  const startingPrice = planPrices.length ? Math.min(...planPrices) : null;
  const telegramBotName = config.TELEGRAM_BOT_NAME?.replace(/^@/, '');
  const configuredTelegramUrl = typeof main.telegram_url === 'string' && /^https:\/\/t\.me\//i.test(main.telegram_url)
    ? main.telegram_url
    : undefined;
  const telegramBotUrl = configuredTelegramUrl || (telegramBotName ? 'https://t.me/' + telegramBotName : undefined);
  const heroCards: Array<{ title: string; description: string }> = Array.isArray(main.hero_cards) && main.hero_cards.length
    ? main.hero_cards.filter((card: { title?: unknown; description?: unknown }) => typeof card?.title === 'string' && typeof card?.description === 'string')
    : [
      { title: 'Управление подпиской', description: 'Услуги, срок действия и оплата — в личном кабинете.' },
      { title: 'Устройства и трафик', description: 'Проверяйте параметры услуги и доступные расширения.' },
      { title: 'Настроенные локации', description: 'Точки подключения и их актуальный статус.' },
      { title: 'История заказов', description: 'Смотрите состояние платежей и операций в кабинете.' },
      { title: 'Поддержка', description: 'Создайте обращение и следите за ответами в одном месте.' },
    ];
  const heroIcons = [IconShieldLock, IconActivity, IconWorld, IconDevices, IconHeadset];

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
          {monitorEnabled && <a href="#welcome-geography">{main.nav_locations || 'Локации'}</a>}
          <a href="#welcome-catalog">{main.nav_catalog || 'Возможности'}</a>
          {telegramBotUrl && <a href={telegramBotUrl} target="_blank" rel="noopener noreferrer">{main.nav_telegram || 'Telegram-бот'}</a>}
          <a href="#welcome-documents">{main.nav_documents || 'Документация'}</a>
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
            <h1 id="access-title">
              {main.title || 'Свобода'}{' '}
              <span>{startingPrice !== null
                ? `от ${new Intl.NumberFormat('ru-RU').format(startingPrice)} ₽`
                : main.accent_title || 'быть онлайн.'}</span>
            </h1>
            <p className="access-lead">{main.description || config.APP_DESCRIPTION || 'Управляйте подпиской, подключайте устройства и проверяйте параметры тарифа в одном личном кабинете.'}</p>
            <Group className="access-hero__actions" gap="sm">
              <Button size="lg" style={{ backgroundColor: '#45edbd', color: '#05221c' }} rightSection={<IconArrowRight size={19} />} onClick={begin}>{main.primary_button || (registerEnabled ? 'Выбрать подписку' : 'Открыть кабинет')}</Button>
              <Button size="lg" variant="default" component="a" href={monitorEnabled ? '#welcome-geography' : '#welcome-catalog'}>{monitorEnabled ? 'Наши локации' : 'Возможности сервиса'}</Button>
            </Group>
            <p className="access-compat"><IconDevices size={17} aria-hidden="true" />{main.compatibility || 'iPhone · Android · Windows · macOS'}</p>
            <div className="access-proof" aria-label="Возможности сервиса">
              <span><IconCheck size={15} aria-hidden="true" />Оплата через баланс {brand}</span>
              <span><IconCheck size={15} aria-hidden="true" />Устройства и трафик</span>
              <span><IconCheck size={15} aria-hidden="true" />Поддержка в кабинете</span>
            </div>
          </div>

          <div className="access-world" aria-hidden="true">
            <WorldAccessVisual main={main} />
          </div>

          <aside className="access-hero__metrics" aria-label={main.preview_label || 'Возможности личного кабинета'}>
            {heroCards.map((card, index) => {
              const MetricIcon = heroIcons[index % heroIcons.length];
              return <article className="access-metric-card" key={`${card.title}-${index}`}>
                <span className="access-metric-card__icon"><MetricIcon size={21} aria-hidden="true" /></span>
                <span><strong>{card.title}</strong><small>{card.description}</small></span>
              </article>;
            })}
          </aside>

        </section>

        {monitorEnabled && <section id="welcome-geography" className="access-locations" aria-labelledby="access-locations-title">
          <header className="access-locations__heading">
            <div>
              <span className="access-section-label">СЕТЬ И ГЕОГРАФИЯ</span>
              <h2 id="access-locations-title">{main.geography_title || 'Наши локации'}</h2>
              <p>{main.geography_description || 'Настроенные локации и результат последней проверки. Доступность зависит от выбранной подписки.'}</p>
            </div>
            <Link to="/status" className="access-locations__all">Мониторинг <IconArrowRight size={16} aria-hidden="true" /></Link>
          </header>
          <div className="access-locations__layout">
            <div className="access-location-grid" aria-label="Настроенные локации">
              {nodes.map((node, index) => {
                const state = monitorFresh ? node.status || 'unknown' : 'unknown';
                const stateLabel = state === 'online' ? 'Доступна' : state === 'offline' ? 'Недоступна' : state === 'maintenance' ? 'Техработы' : 'Нет замера';
                const flag = countryFlag(node.country);
                const flagCode = countryFlagCode(node.country);
                const locationCountry = countryLabel(node.country);
                return <article className="access-location" key={node.id || node.name + index} data-state={state}>
                  <span className="access-location__icon">{flag && flagCode ? <CountryFlagImage key={flagCode} code={flagCode} fallback={flag} /> : <IconWorld size={20} aria-hidden="true" />}</span>
                  <div className="access-location__body"><h3>{node.name}</h3><p>{locationCountry || 'Локация сервиса'}</p></div>
                  <span className="access-location__state"><i aria-hidden="true" />{stateLabel}</span>
                </article>;
              })}
              {!nodes.length && <p className="access-location-empty">Локации появятся после настройки monitor_nodes в config.main.</p>}
            </div>
            <aside className="access-map-card" aria-label="Карта настроенных локаций">
              <div className="access-map-card__header">
                <span><IconWorld size={18} aria-hidden="true" />Глобальное покрытие</span>
                <i data-state={monitorFresh && onlineNodeCount ? 'online' : 'unknown'}>{monitorFresh && onlineNodeCount ? 'Онлайн' : monitorFresh ? 'Проверено' : 'Ожидает проверки'}</i>
              </div>
              <WorldAccessVisual compact />
              <div className="access-map-card__summary">
                <strong>{onlineNodeCount === null ? '—' : `${onlineNodeCount} / ${nodes.length}`}</strong>
                <span>локаций доступны по проверке</span>
              </div>
              <div className="access-network-chart" aria-label="Последние измерения задержки по локациям">
                <div className="access-network-chart__heading">
                  <span><IconChartLine size={16} aria-hidden="true" />Задержка по узлам</span>
                  <small>{monitorFresh ? 'Последняя проверка' : 'Нет свежего замера'}</small>
                </div>
                {nodes.length && currentLatencies.length ? (
                  <div className="access-network-chart__bars">
                    {nodes.filter((node): node is typeof node & { latency_ms: number } => node.latency_ms !== null && node.latency_ms !== undefined && Number.isFinite(node.latency_ms) && node.latency_ms >= 0).slice(0, 7).map(node => {
                      const latency = node.latency_ms;
                      const height = Math.max(10, Math.round((latency / maxLatency) * 56));
                      return <div className="access-network-chart__bar" key={node.id || node.name}>
                        <span style={{ height: `${height}px` }} />
                        <small>{node.name}</small>
                        <strong>{Math.round(latency)} ms</strong>
                      </div>;
                    })}
                  </div>
                ) : <p className="access-network-chart__empty">Показатели появятся после проверки узлов.</p>}
              </div>
            </aside>
          </div>
        </section>}

        <section className="access-features" id="welcome-catalog" aria-labelledby="access-features-title">
          <header><span className="access-section-label">{main.nav_benefits || 'vBios ACCESS'}</span><h2 id="access-features-title">{main.catalog_title || 'Всё нужное — в одном месте.'}</h2><p>{main.catalog_description || 'Управляйте подпиской, устройствами и оплатой в личном кабинете.'}</p></header>
          <div className="access-feature-grid">
            {(Array.isArray(main.catalog) && main.catalog.length ? main.catalog : [
              { title: 'Безопасность доступа', description: 'Управляйте способами входа и смотрите актуальное состояние подключений.' },
              { title: 'Баланс и платежи', description: 'Пополняйте баланс vBios, оплачивайте заказы и проверяйте историю операций.' },
              { title: 'Подписка и устройства', description: 'Следите за сроком услуги, лимитом HWID и дополнительным трафиком.' },
            ]).map((feature: { title: string; description: string }, index: number) => {
              const FeatureIcon = [IconShieldLock, IconWallet, IconDevices][index % 3];
              const featureDetails = [
                ['Настройки доступа к услуге', 'Способы входа и защиты', 'Инструкции для устройств'],
                ['Баланс и пополнение vBios', 'Оплата заказов', 'История платежей'],
                ['Лимит устройств HWID', 'Дополнительный трафик', 'Продление подписки'],
              ][index % 3];
              const featureArt = ['/images/feature-security-art.webp', '/images/feature-locations-art.webp', '/images/feature-speed-art.webp'][index % 3];
              return (
                <article className="access-feature-card" key={feature.title}>
                  <div className="access-feature-card__heading">
                    <span className="access-feature-card__icon"><FeatureIcon size={27} aria-hidden="true" /></span>
                    <h3>{feature.title}</h3>
                  </div>
                  <p>{feature.description}</p>
                  <ul>
                    {featureDetails.map(detail => <li key={detail}><IconCheck size={16} aria-hidden="true" />{detail}</li>)}
                  </ul>
                  {index === 1 ? (
                    <div className="access-wallet-visual" aria-hidden="true">
                      <div className="access-wallet-visual__card">
                        <span><IconWallet size={18} />Баланс vBios</span>
                        <strong>Пополнение · Оплата · История</strong>
                        <i />
                      </div>
                    </div>
                  ) : <img className="access-feature-card__image" src={featureArt} alt="" loading="lazy" />}
                </article>
              );
            })}
          </div>
        </section>

      </main>

      <footer className="access-footer">
        <div className="access-footer__inner welcome-wrap">
          <a className="welcome-brand" href="#welcome-main" aria-label={brand}>
            {brandLogo && <img src={brandLogo} alt="" />}
            <span>{brand}</span>
          </a>
          <div className="access-footer__links">
            <div className="access-footer__documents">
              <span className="access-footer__label">{main.footer_documents || 'Документы'}</span>
              <nav id="welcome-documents" aria-label="Документы vBios Access">
                {legalLinks.map(link => <Link key={link.href} to={link.href}>{link.document.shortTitle || link.document.title}</Link>)}
                {legalStatus === 'error' && <button type="button" onClick={retryLegal}>Не удалось загрузить · повторить</button>}
              </nav>
            </div>
            <div className="access-footer__meta">
              {supportLink && <a href={supportLink} target="_blank" rel="noopener noreferrer">Поддержка <IconArrowRight size={14} aria-hidden="true" /></a>}
              <span>{main.support_label || 'Сделано для открытого интернета'}</span>
            </div>
          </div>
        </div>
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
