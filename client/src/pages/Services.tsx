import DataLoadStatus from '../components/DataLoadStatus';
import { lazy, Suspense, useState, useEffect, useRef } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { Card, Timeline, Text, Stack, Group, Badge, Button, Divider, ActionIcon, Loader, Center, Paper, Title, Menu, Code, Tooltip, Accordion, Box, Pagination, Alert, TextInput, Skeleton } from '@mantine/core';
import { IconCopy, IconCheck, IconDownload, IconRefresh, IconTrash, IconPlus, IconPlayerStop, IconExchange, IconWallet, IconDeviceMobileCog, IconArrowLeft, IconArrowRight, IconSearch, IconCalendarTime, IconWifi, IconWifiOff, IconChartBar, IconShieldLock } from '@tabler/icons-react';
import { IconQrcode } from '@tabler/icons-react';
import { useDisclosure, useClipboard } from '@mantine/hooks';
import { useTranslation } from 'react-i18next';
import { api, servicesApi, storageApi, userApi } from '../api/client';
import { notifications } from '@mantine/notifications';
const PayModal = lazy(() => import('../components/PayModal'));
const QrModal = lazy(() => import('../components/QrModal'));
import AppDownloadBlock from '../components/AppDownloadBlock';
const OrderServiceModal = lazy(() => import('../components/OrderServiceModal'));
const RemnawaveFeatures = lazy(() => import('../components/RemnawaveFeatures'));
import ConfirmModal from '../components/ConfirmModal';
import HwidDevices from '../components/HwidDevices';
import { config } from '../config';
import { useStore } from '../store/useStore';
import { isTelegramWebApp } from '../constants/webapp';
import { readOfflineConnection, readOfflineServices, saveOfflineConnection, saveOfflineServices } from '../lib/offlineConnection';
import './Services.css';

interface ForecastItem {
  name: string;
  cost: number;
  real_cost?: number;
  total: number;
  status: string;
  user_service_id: string;
}


interface ServiceInfo {
  category: string;
  cost: number;
  name: string;
}


interface UserService {
  user_service_id: number;
  service_id: number;
  name?: string;
  service: ServiceInfo;
  status: string;
  expire: string | null;
  next: number | null;
  created: string;
  parent: number | null;
  settings?: Record<string, unknown>;
  children?: UserService[];
}

const statusColors: Record<string, string> = {
  'ACTIVE': 'green',
  'NOT PAID': 'blue',
  'BLOCK': 'red',
  'PROGRESS': 'yellow',
  'ERROR': 'orange',
  'INIT': 'gray',
};

function normalizeCategory(category: string): string {
  const normalizedCategory = String(category ?? '').trim().toLowerCase();
  const parseCategories = (value: string | undefined) => new Set((value || '').split(',').map((item) => item.trim().toLowerCase()).filter(Boolean));
  const proxyCategories = parseCategories(config.PROXY_CATEGORY);
  const vpnCategories = parseCategories(config.VPN_CATEGORY);

  if (proxyCategories.has(normalizedCategory)) {
    return 'proxy';
  }
  if (vpnCategories.has(normalizedCategory)) {
    return 'vpn';
  }

  if (category.match(/remna|remnawave|marzban|marz|mz/i)) {
    return 'proxy';
  }
  if (category.match(/^(vpn|wg|awg)/i)) {
    return 'vpn';
  }
  if (['web_tariff', 'web', 'mysql', 'mail', 'hosting'].includes(category)) {
    return category;
  }
  return 'other';
}

interface ServiceDetailProps {
  service: UserService;
  onDelete?: () => void;
  onChangeTariff?: (service: UserService) => void;
}

type ConnectionStatus = 'loading' | 'ready' | 'missing' | 'error';
type StorageValue = string | number | boolean | null | StorageValue[] | { [key: string]: StorageValue };

const subscriptionFields = ['subscription_url', 'subscriptionurl', 'subscription', 'sub_url', 'suburl', 'link', 'url'];
const configFields = ['config', 'configuration', 'wg_config', 'wireguard_config', 'value', 'content'];

function parseStorageValue(value: unknown): StorageValue | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try { return parseStorageValue(JSON.parse(trimmed)); } catch { return trimmed; }
    }
    return trimmed;
  }
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value;
  if (Array.isArray(value)) return value as StorageValue[];
  if (typeof value === 'object' && value !== null) return value as { [key: string]: StorageValue };
  return undefined;
}

function findStorageString(value: StorageValue | undefined, fieldNames: string[], accept: (candidate: string) => boolean): string | null {
  if (typeof value === 'string') return accept(value) ? value : null;
  if (Array.isArray(value)) {
    for (const item of value) { const result = findStorageString(item, fieldNames, accept); if (result) return result; }
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  for (const [key, candidate] of Object.entries(value)) {
    if (fieldNames.includes(key.toLowerCase()) && typeof candidate === 'string' && accept(candidate.trim())) return candidate.trim();
  }
  for (const candidate of Object.values(value)) { const result = findStorageString(candidate, fieldNames, accept); if (result) return result; }
  return null;
}

function extractSubscriptionUrl(payload: unknown): string | null {
  const value = parseStorageValue(payload);
  const storedLink = findStorageString(value, subscriptionFields, (candidate) => candidate.length > 0);
  if (storedLink) return storedLink;
  return findStorageString(value, [], (candidate) => /^[a-z][a-z\d+.-]*:\/\//i.test(candidate));
}

function extractConfiguration(payload: unknown): string | null {
  return findStorageString(parseStorageValue(payload), configFields, (candidate) => candidate.length > 0);
}

function getStorageKeys(category: string, userServiceId: number): string[] {
  const id = String(userServiceId);
  const prefixes = category === 'proxy'
    ? [config.PROXY_STORAGE_PREFIX || 'vpn_mrzb_', 'vpn_mrzb_', 'vpn_remna_', 'vpn_mz_']
    : [config.VPN_STORAGE_PREFIX || 'vpn', 'vpn'];
  return [...new Set(prefixes.map((prefix) => `${prefix}${id}`))];
}

function wasNotFound(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('response' in error)) return false;
  return (error as { response?: { status?: number } }).response?.status === 404;
}

function ServiceDetail({ service, onDelete, onChangeTariff }: ServiceDetailProps) {
  const [qrOpen, setQrOpen] = useState(false);
  const [storageData, setStorageData] = useState<string | null>(null);
  const [subscriptionUrl, setSubscriptionUrl] = useState<string | null>(null);
  const [nextServiceInfo, setNextServiceInfo] = useState<{ name: string; cost: number } | null>(null);
  const [nextServiceLoading, setNextServiceLoading] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('loading');
  const [connectionReload, setConnectionReload] = useState(0);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [lastNode, setLastNode] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [lastConnectionUpdate, setLastConnectionUpdate] = useState<number | null>(null);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);


  const [downloading, setDownloading] = useState(false);
  const { t, i18n } = useTranslation();
  const clipboard = useClipboard({ timeout: 1000 });

  const [forecastTotal, setForecastTotal] = useState<number | null>(null);
  const [forecastLoading, setForecastLoading] = useState(false);
  const payAmount = forecastTotal ?? 0;

  const downloadConfig = async () => {
    if (!storageData) return;
    setDownloading(true);
    try {
      const blob = new Blob([storageData], { type: 'application/octet-stream' });
      const prefix = config.VPN_STORAGE_PREFIX ? config.VPN_STORAGE_PREFIX : 'vpn';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${prefix}${service.user_service_id}.conf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } finally {
      setDownloading(false);
    }
  };

  const canDelete = config.ALLOW_SERVICE_DELETE === 'true' && ['BLOCK', 'NOT PAID', 'ERROR'].includes(service.status);
  const canStop = config.ALLOW_SERVICE_BLOCKED === 'true' && service.status === 'ACTIVE';
  const canChange = config.ALLOW_SERVICE_CHANGE === 'true' && ['BLOCK', 'ACTIVE'].includes(service.status);
  const isNotPaid = service.status === 'NOT PAID';
  const needsRenewal = Boolean(service.expire && Date.parse(service.expire) <= Date.now()) || service.status === 'BLOCK';

  useEffect(() => {
    if (!isNotPaid) return;
    const fetchForecast = async () => {
      setForecastTotal(null);
      setForecastLoading(true);
      try {
        const response = await userApi.getForecast();
        const forecastData = response.data.data;
        if (Array.isArray(forecastData) && forecastData.length > 0) {
          const forecast = forecastData[0];
          const balance = forecast.balance || 0;
          const item = forecast.items?.find(
            (it: ForecastItem) => String(it.user_service_id) === String(service.user_service_id)
          );
          if (item && Number.isFinite(Number(item.total)) && Number.isFinite(Number(balance))) {
            setForecastTotal(Math.max(0, Math.ceil((Number(item.total) - Number(balance)) * 100) / 100));
          }
        }
      } catch {
      } finally {
        setForecastLoading(false);
      }
    };
    fetchForecast();
  }, [service.user_service_id, isNotPaid]);

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await api.delete(`/user/service?user_service_id=${service.user_service_id}`);
      notifications.show({
        title: t('common.success'),
        message: t('services.serviceDeleted'),
        color: 'green',
      });
      setConfirmDelete(false);
      onDelete?.();
    } catch (error) {
      notifications.show({
        title: t('common.error'),
        message: t('services.serviceDeleteError'),
        color: 'red',
      });
    } finally {
      setDeleting(false);
    }
  };

  const handleStop = async () => {
    setStopping(true);
    try {
      await userApi.stopService(service.user_service_id);
      notifications.show({
        title: t('common.success'),
        message: t('services.serviceStopped'),
        color: 'green',
      });
      setConfirmStop(false);
      onDelete?.();
    } catch (error) {
      notifications.show({
        title: t('common.error'),
        message: t('services.serviceStopError'),
        color: 'red',
      });
    } finally {
      setStopping(false);
    }
  };

  const handleConfigure = () => {
    const link = subscriptionUrl;
    if ( link ) {
      const tgWebApp = window.Telegram?.WebApp;
      if (tgWebApp && isTelegramWebApp) {
        tgWebApp.openLink(link);
      } else {
        window.open(link, '_blank');
      }
    }
  };


  function detectPlatform(): string {
    const ua = navigator.userAgent;
    if (/iPhone|iPad|iPod/i.test(ua)) return 'IOS';
    if (/Android/i.test(ua) && /Mobile/i.test(ua)) return 'ANDROID';
    if (/Windows NT/i.test(ua)) return 'WINDOWS';
    if (/Linux/i.test(ua)) return 'LINUX';
    if (/Macintosh|Mac OS X/i.test(ua)) return 'MAC';
    return '';
  }

  const handleOpenUrlSchema = async () => {
    const urlSchema = config[`${detectPlatform()}_PROXY_URL_SCHEMA` as keyof typeof config];
    let link = `${urlSchema}${subscriptionUrl}`;
    if ( config.SHOW_HAPP_CRYPTOLINK === 'true' && urlSchema === 'happ://add/' ) {
      try {
        const response = await fetch(`https://crypto.happ.su/api-v2.php`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ url: subscriptionUrl }),
        });
        const data = await response.json();
        if (data && data.encrypted_link) {
          link = data.encrypted_link;
        }
      } catch {
      }
    }
    if ( link ) {
      const tgWebApp = window.Telegram?.WebApp;
      if (tgWebApp && isTelegramWebApp) {
        tgWebApp.openLink(link);
      } else {
        window.open(link, '_blank');
      }
    }
  };

  const serviceCategory = service.service?.category || (service as UserService & { category?: string }).category || '';
  const category = normalizeCategory(serviceCategory);

  useEffect(() => {
    const updateNetwork = () => setIsOnline(navigator.onLine);
    window.addEventListener('online', updateNetwork);
    window.addEventListener('offline', updateNetwork);
    return () => { window.removeEventListener('online', updateNetwork); window.removeEventListener('offline', updateNetwork); };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadConnection = async () => {
      if (category !== 'proxy' && category !== 'vpn') return;
      setConnectionStatus('loading');
      setSubscriptionUrl(null);
      setStorageData(null);
      const offlineConnection = readOfflineConnection(service.user_service_id, category);
      if (!navigator.onLine && offlineConnection) {
        if (category === 'proxy') setSubscriptionUrl(offlineConnection.value); else setStorageData(offlineConnection.value);
        setLastConnectionUpdate(offlineConnection.updatedAt);
        setConnectionStatus('ready');
        return;
      }
      let hadRequestError = false;
      for (const key of getStorageKeys(category, service.user_service_id)) {
        try {
          const response = await storageApi.get(key, { format: 'json' });
          const value = category === 'proxy' ? extractSubscriptionUrl(response.data) : extractConfiguration(response.data);
          if (!value) continue;
          if (cancelled) return;
          if (category === 'proxy') setSubscriptionUrl(value); else setStorageData(value);
          saveOfflineConnection(service.user_service_id, category, value);
          setLastConnectionUpdate(Date.now());
          setConnectionStatus('ready');
          return;
        } catch (error) {
          if (!wasNotFound(error)) hadRequestError = true;
        }
      }
      if (!cancelled) setConnectionStatus(hadRequestError ? 'error' : 'missing');
    };
    void loadConnection();
    return () => { cancelled = true; };
  }, [service.user_service_id, category, connectionReload]);

  useEffect(() => {
    const fetchNextService = async () => {
      if (!service.next) {
        setNextServiceInfo(null);
        return;
      }
      setNextServiceLoading(true);
      try {
        const response = await servicesApi.order_list({ service_id: String(service.next) });
        const data = response.data.data || [];
        const nextService = Array.isArray(data) ? data[0] : data;
        if (nextService?.name && typeof nextService.cost === 'number') {
          setNextServiceInfo({ name: nextService.name, cost: nextService.cost });
        } else {
          setNextServiceInfo(null);
        }
      } catch {
        setNextServiceInfo(null);
      } finally {
        setNextServiceLoading(false);
      }
    };

    fetchNextService();
  }, [service.next]);

  const isVpn = category === 'vpn';
  const isProxy = category === 'proxy';
  useEffect(() => {
    if (!isProxy || !diagnosticsOpen || service.status !== 'ACTIVE') return;
    const request = new AbortController();
    setLastNode(null);
    api.get('/user/service/connection-stats', {
      params: { user_service_id: service.user_service_id, include_node: 1 },
      signal: request.signal,
    }).then(response => {
      const data = response.data?.data;
      const stats = Array.isArray(data) ? data[0] : data;
      if (request.signal.aborted) return;
      if (!stats || !('last_node_name' in stats) || stats.last_node_unavailable) {
        setLastNode('Не удалось получить название сервера');
      } else {
        setLastNode(stats.last_node_name || 'Нет данных о подключении');
      }
    }).catch(() => {
      if (!request.signal.aborted) setLastNode('Не удалось загрузить данные Remnawave');
    });
    return () => request.abort();
  }, [isProxy, diagnosticsOpen, service.status, service.user_service_id, connectionReload]);
  const isVpnOrProxy = isVpn || isProxy;
  const statusColor = statusColors[service.status] || 'gray';
  const statusLabel = t(`status.${service.status}`, service.status);
  const urlSchema = isProxy && config[`${detectPlatform()}_PROXY_URL_SCHEMA` as keyof typeof config];
  const showProxySubscription = config.SHOW_PROXY_SUB_LINK === 'true';
  const showProxyQr = config.SHOW_PROXY_QR === 'true';
  const qrData = isProxy ? (showProxyQr ? subscriptionUrl : null) : storageData;

  return (
    <Stack gap="md">
      <div className="service-detail-panels">
        <section aria-label="Сведения об услуге">
          <Stack gap="sm">
            <Paper withBorder radius="lg" p="lg" className="service-primary-card">
              <Stack gap="md" className="service-detail-summary">
                <Group justify="space-between" gap="md" className="service-detail-summary__heading">
                  <div className="service-detail-summary__title"><Text size="xs" c="dimmed">Подписка · №{service.user_service_id}</Text><Title order={1}>{service.service.name}</Title></div>
                  <Badge color={statusColor} variant="light" size="sm" radius="sm">{statusLabel}</Badge>
                </Group>
                <Divider />
                <Group justify="space-between" gap="md" align="center" className="service-detail-summary__metric">
                  <Group gap="xs" c="dimmed"><IconWallet size={18} /><Text size="sm">Стоимость продления</Text></Group>
                  <Text fw={700} size="xl" style={{ fontVariantNumeric: 'tabular-nums' }}>{service.service.cost} <Text component="span" size="sm" fw={500} c="dimmed">{t('common.currency')}</Text></Text>
                </Group>
                {service.expire && (
                  <>
                    <Divider />
                    <Group justify="space-between" gap="md" align="center" className="service-detail-summary__metric">
                      <Group gap="xs" c="dimmed"><IconCalendarTime size={18} /><Text size="sm">{t('services.validUntil')}</Text></Group>
                      <Text size="sm" fw={600} style={{ fontVariantNumeric: 'tabular-nums' }}>{new Date(service.expire as string).toLocaleDateString(i18n.language === 'ru' ? 'ru-RU' : 'en-US')}</Text>
                    </Group>
                  </>
                )}
                {needsRenewal ? <Button fullWidth onClick={() => setPaymentOpen(true)}>Продлить</Button> : isNotPaid ? <Button fullWidth onClick={() => setPaymentOpen(true)}>Оплатить</Button> : null}
                {service.status === 'ACTIVE' && isVpnOrProxy && (
                  <Button
                    component="a"
                    href={`#service-connection-${service.user_service_id}`}
                    fullWidth
                    leftSection={<IconDeviceMobileCog size={17} />}
                    variant="light"
                  >
                    Перейти к подключению
                  </Button>
                )}
              </Stack>
            </Paper>
            {service.next && (
              <Group justify="space-between" className="service-next-plan">
                <Text size="sm" c="dimmed">{t('services.validUntilNext')}:</Text>
                {nextServiceLoading ? (
                  <Text size="sm">{t('common.loading')}</Text>
                ) : nextServiceInfo ? (
                  <Text size="sm">{nextServiceInfo.name} - {nextServiceInfo.cost} {t('common.currency')}</Text>
                ) : (
                  <Text size="sm">{service.next}</Text>
                )}
              </Group>
            )}
            {service.children && service.children.length > 0 && (
              <>
                <div className="service-included"><Text size="sm" fw={650}>{t('services.includedServices')}</Text>
                <Stack gap="xs" mt="sm">{service.children.map((child) => {
                  const childStatusColor = statusColors[child.status] || 'gray';
                  const childStatusLabel = t(`status.${child.status}`, child.status);
                  return (
                    <Group key={child.user_service_id} justify="space-between" ml="md">
                      <Text size="sm">{child.service.name}</Text>
                      <Badge size="sm" color={childStatusColor} variant="light">{childStatusLabel}</Badge>
                    </Group>
                  );
                })}</Stack></div>
              </>
            )}
          </Stack>
        </section>
        {(isProxy || (service.status === 'ACTIVE' && isVpnOrProxy)) && (
          <nav className="service-detail-navigation" aria-label="Разделы услуги">
            {service.status === 'ACTIVE' && isVpnOrProxy && <a href={`#service-connection-${service.user_service_id}`}><IconShieldLock size={18} aria-hidden="true" /> Подключение</a>}
            {isProxy && <a href="#service-devices"><IconDeviceMobileCog size={18} aria-hidden="true" /> Устройства</a>}
            {isProxy && <a href="#service-features"><IconChartBar size={18} aria-hidden="true" /> Трафик и расширения</a>}
          </nav>
        )}
        { service.status === 'ACTIVE' && isVpnOrProxy && (
            <Paper component="section" aria-labelledby={`service-connection-${service.user_service_id}`} withBorder p="lg" radius="md" className="service-connection-card">
              <Stack gap="md">
                <Group justify="space-between" align="flex-start">
                  <div className="service-connection-card__title">
                    <Title order={3} id={`service-connection-${service.user_service_id}`}>{isProxy ? 'Ссылка подписки, QR-код и параметры подключения' : 'QR-код и параметры подключения'}</Title>
                    <Text size="sm" c="dimmed">{isProxy ? t('services.subscriptionHint', { defaultValue: 'Ссылка подписки обновляет конфигурацию автоматически.' }) : t('services.vpnConfigHint', { defaultValue: 'Скачайте конфигурацию или отсканируйте QR-код.' })}</Text>
                  </div>
                  <Badge color="green" variant="light">{statusLabel}</Badge>
                </Group>

                <details className="connection-check-details" onToggle={event => setDiagnosticsOpen(event.currentTarget.open)}><summary>Проверить данные подключения</summary><Paper withBorder p="sm" radius="sm" className="connection-diagnostics">
                  <Group justify="space-between" align="center" wrap="nowrap">
                    <Stack gap={3}>
                      <Group gap="xs"><Text size="sm" fw={600}>Диагностика подключения</Text><Badge color={isOnline ? 'green' : 'orange'} variant="light" leftSection={isOnline ? <IconWifi size={12} /> : <IconWifiOff size={12} />}>{isOnline ? 'Сеть доступна' : 'Нет сети'}</Badge></Group>
                      <Text size="xs" c="dimmed">{connectionStatus === 'ready' ? 'Данные подключения доступны.' : connectionStatus === 'loading' ? 'Проверяем хранилище…' : connectionStatus === 'missing' ? 'Данные подключения пока не найдены.' : 'Не удалось проверить хранилище.'}</Text>
                      {lastConnectionUpdate && <Text size="xs" c="dimmed">Последнее успешное обновление: {new Date(lastConnectionUpdate).toLocaleString(i18n.language === 'ru' ? 'ru-RU' : 'en-US')}</Text>}
                      {isProxy && <div aria-live="polite"><Text size="xs" c="dimmed">Последняя нода подключения</Text><Text size="sm" fw={600} style={{ overflowWrap: 'anywhere' }}>{lastNode ?? 'Проверяем Remnawave…'}</Text></div>}
                    </Stack>
                    <Button variant="light" size="xs" leftSection={<IconRefresh size={14} />} loading={connectionStatus === 'loading'} disabled={!isOnline} onClick={() => setConnectionReload((value) => value + 1)}>Проверить</Button>
                  </Group>
                </Paper></details>

                {isProxy && showProxySubscription && subscriptionUrl && (
                  <Paper withBorder p="sm" radius="sm" bg="var(--mantine-color-default-hover)">
                    <Text size="xs" fw={700} tt="none" c="dimmed" mb={6}>{t('services.subscriptionLink')}</Text>
                    <Group wrap="nowrap">
                      <Code style={{ flex: 1, wordBreak: 'break-all', whiteSpace: 'normal' }}>{subscriptionUrl}</Code>
                      <Tooltip label={clipboard.copied ? t('common.copied') : t('common.copy')}>
                        <ActionIcon aria-label="Скопировать ссылку подписки" color={clipboard.copied ? 'teal' : 'blue'} variant="light" onClick={() => clipboard.copy(subscriptionUrl)}>
                          {clipboard.copied ? <IconCheck size={17} /> : <IconCopy size={17} />}
                        </ActionIcon>
                      </Tooltip>
                    </Group>
                  </Paper>
                )}

                {connectionStatus === 'loading' && (
                  <Group gap="xs" className="connection-loading"><Loader size="sm" /><Text size="sm" c="dimmed">{t('common.loading')}</Text></Group>
                )}
                {connectionStatus !== 'loading' && isProxy && !subscriptionUrl && (
                  <Alert color={connectionStatus === 'error' ? 'red' : 'orange'} title={t('services.connectionUnavailableTitle', { defaultValue: 'Ссылка пока не готова' })}>
                    <Stack gap="sm"><Text size="sm">{t('services.connectionUnavailableDescription', { defaultValue: 'Данные подключения пока не появились в хранилище. Обновите данные или обратитесь в поддержку.' })}</Text><Button variant="light" size="xs" leftSection={<IconRefresh size={14} />} onClick={() => setConnectionReload((value) => value + 1)}>{t('common.refresh')}</Button></Stack>
                  </Alert>
                )}
                {connectionStatus !== 'loading' && isVpn && !storageData && (
                  <Alert color={connectionStatus === 'error' ? 'red' : 'orange'} title={t('services.configUnavailableTitle', { defaultValue: 'Конфигурация пока не готова' })}>
                    <Stack gap="sm"><Text size="sm">{t('services.configUnavailableDescription', { defaultValue: 'Файл конфигурации пока не появился в хранилище. Обновите данные или обратитесь в поддержку.' })}</Text><Button variant="light" size="xs" leftSection={<IconRefresh size={14} />} onClick={() => setConnectionReload((value) => value + 1)}>{t('common.refresh')}</Button></Stack>
                  </Alert>
                )}

                  <Stack gap="xs">
                    <Text fw={600}>{isProxy ? 'Подключение на этом устройстве' : 'Подключение по файлу'}</Text>
                    <Text size="sm" c="dimmed">{isProxy ? 'Установите VPN-приложение и добавьте в него подписку.' : 'Скачайте файл и импортируйте его в VPN-приложение.'}</Text>
                    <Group grow className="service-connection-actions">
                      {isProxy ? <Button leftSection={<IconDeviceMobileCog size={17} />} disabled={!subscriptionUrl} onClick={() => urlSchema ? handleOpenUrlSchema() : handleConfigure()}>{t('services.openInApp', { defaultValue: 'Открыть в приложении' })}</Button> : <Button leftSection={<IconDownload size={17} />} disabled={!storageData} onClick={downloadConfig} loading={downloading}>{t('services.downloadConfig')}</Button>}
                      {(!isProxy || showProxyQr) && <Button variant="light" leftSection={<IconQrcode size={17} />} disabled={!qrData} onClick={() => setQrOpen(true)}>Показать QR-код</Button>}
                    </Group>
                  </Stack>
                  {qrOpen && qrData && <Suspense fallback={<Text role="status">Открываем QR-код…</Text>}><QrModal opened={qrOpen} onClose={() => setQrOpen(false)} data={qrData} title={isProxy ? t('services.subscriptionQrTitle') : t('services.vpnQrTitle')} onDownload={isProxy ? undefined : downloadConfig} /></Suspense>}

                {isProxy && subscriptionUrl && (
                  <AppDownloadBlock type="proxy" />
                )}

                {isProxy && showProxySubscription && subscriptionUrl && (
                  <details className="connection-check-details service-connect-guide">
                    <summary>
                      <strong>{t('services.howToConnect', { defaultValue: 'Как подключиться' })}</strong>
                      <span className="service-connect-guide__open">Раскрыть</span>
                      <span className="service-connect-guide__close">Свернуть</span>
                    </summary>
                    <Timeline active={3} bulletSize={25} lineWidth={2}>
                      <Timeline.Item bullet={<IconDownload size={13} />} title="1. Установите приложение">
                        <Text size="sm" c="dimmed">HAPP, INCY или v2rayNG / v2rayN — выберите приложение для своего устройства.</Text>
                      </Timeline.Item>
                      <Timeline.Item bullet={<IconCopy size={13} />} title="2. Скопируйте ссылку подписки">
                        <Text size="sm" c="dimmed">Нажмите значок копирования рядом со ссылкой выше.</Text>
                      </Timeline.Item>
                      <Timeline.Item bullet={<IconDeviceMobileCog size={13} />} title="3. Добавьте подписку в приложение">
                        <Text size="sm" c="dimmed">В HAPP: «Добавить» → «По ссылке». В INCY: «Subscriptions» → «+» → вставьте ссылку. В v2rayNG/v2rayN: «Subscription group» → «Add» → вставьте ссылку.</Text>
                      </Timeline.Item>
                      <Timeline.Item bullet={<IconCheck size={13} />} title="4. Обновите подписку и подключитесь">
                        <Text size="sm" c="dimmed">Выберите сервер после обновления списка и включите подключение. QR-код можно использовать вместо копирования.</Text>
                      </Timeline.Item>
                    </Timeline>
                  </details>
                )}
              </Stack>
            </Paper>
        )}
      {isProxy && <div id="service-devices"><HwidDevices key={service.user_service_id} serviceId={service.user_service_id} subscriptionUrl={subscriptionUrl} onAddSubscription={() => urlSchema ? void handleOpenUrlSchema() : handleConfigure()} /></div>}
      {isProxy && <div id="service-features"><Suspense fallback={<Text role="status">Загружаем управление подпиской…</Text>}><RemnawaveFeatures onChangeTariff={canChange && onChangeTariff ? () => onChangeTariff(service) : undefined} serviceId={service.user_service_id} onRotated={url => { setSubscriptionUrl(url); setConnectionReload(v => v + 1); }} /></Suspense></div>}
      </div>
      {paymentOpen && <Suspense fallback={<Text role="status">Открываем оплату…</Text>}><PayModal opened={paymentOpen} onClose={() => setPaymentOpen(false)} initialAmount={payAmount > 0 ? payAmount : service.service.cost} /></Suspense>}

      {isNotPaid && <Text size="sm" c="dimmed">{forecastLoading ? 'Рассчитываем доплату…' : forecastTotal !== null ? 'Доплата по услуге: ' + forecastTotal.toFixed(2) + ' ₽' : 'Доплата пока неизвестна. Проверьте расчёт перед оплатой.'}</Text>}

      {(canChange || canStop || canDelete) && <Menu position="bottom-end" withinPortal><Menu.Target><Button variant="default" style={{alignSelf:'flex-end'}}>Ещё ···</Button></Menu.Target><Menu.Dropdown>
        {canChange && <Menu.Item leftSection={<IconExchange size={16}/>} onClick={() => onChangeTariff?.(service)}>{t('services.changeService')}</Menu.Item>}
        {canStop && <Menu.Item leftSection={<IconPlayerStop size={16}/>} onClick={() => setConfirmStop(true)}>{t('services.stopService')}</Menu.Item>}
        {canDelete && <Menu.Item color="red" leftSection={<IconTrash size={16}/>} onClick={() => setConfirmDelete(true)}>{t('services.deleteService')}</Menu.Item>}
      </Menu.Dropdown></Menu>}

      <ConfirmModal
        opened={confirmStop}
        onClose={() => setConfirmStop(false)}
        onConfirm={handleStop}
        title={t('services.stopServiceTitle')}
        message={t('services.stopServiceMessage')}
        confirmLabel={t('services.stop')}
        confirmColor="orange"
        loading={stopping}
      />

      <ConfirmModal
        opened={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={handleDelete}
        title={t('services.deleteServiceTitle')}
        message={t('services.deleteServiceMessage')}
        confirmLabel={t('common.delete')}
        confirmColor="red"
        loading={deleting}
      />
    </Stack>
  );
}

function getExpiryState(expire: string | null): { label: string | null; tone: 'success' | 'warning' | 'danger' } {
  if (!expire) return { label: null, tone: 'success' };
  const date = new Date(expire);
  if (Number.isNaN(date.getTime())) return { label: null, tone: 'success' };
  const days = Math.ceil((date.getTime() - Date.now()) / 86_400_000);
  if (days < 0) return { label: 'Срок действия закончился', tone: 'danger' };
  if (days === 0) return { label: 'Заканчивается сегодня', tone: 'danger' };
  if (days <= 3) return { label: `Осталось ${days} дн.`, tone: 'warning' };
  return { label: `Активна ещё ${days} дн.`, tone: 'success' };
}
function ServiceCard({ service, onClick, isChild = false, isLastChild = false }: { service: UserService; onClick: () => void; isChild?: boolean; isLastChild?: boolean }) {
  const { t, i18n } = useTranslation();
  const statusColor = statusColors[service.status] || 'gray';
  const statusLabel = t(`status.${service.status}`, service.status);
  const expiry = getExpiryState(service.expire);

  if (isChild) {
    return (
      <Group gap={0} wrap="nowrap" align="stretch">
        <Box
          style={{
            width: 24,
            position: 'relative',
            flexShrink: 0,
          }}
        >
          <Box
            style={{
              position: 'absolute',
              left: 10,
              top: 0,
              bottom: isLastChild ? '50%' : 0,
              width: 2,
              backgroundColor: 'var(--mantine-color-gray-4)',
            }}
          />
          <Box
            style={{
              position: 'absolute',
              left: 10,
              top: '50%',
              width: 14,
              height: 2,
              backgroundColor: 'var(--mantine-color-gray-4)',
            }}
          />
        </Box>
        <Card
          withBorder
          radius="md"
          p="sm"
          className="service-overview-card service-overview-card--child" style={{ cursor: 'pointer', flex: 1 }}
          onClick={onClick}
        >
          <Group justify="space-between">
            <div>
              <Text fw={500} size="sm">#{service.user_service_id} - {service.service.name}</Text>
              {service.expire && (
                <Text size="xs" c="dimmed">
                  {new Date(service.expire as string).toLocaleDateString(i18n.language === 'ru' ? 'ru-RU' : 'en-US')}
                </Text>
              )}
            </div>
            <Group gap="sm">
              {service.service.cost > 0 && (
                <Text size="sm" c="dimmed">{service.service.cost} {t('common.currency')}</Text>
              )}
              <Badge color={statusColor} variant="light" size="sm">
                {statusLabel}
              </Badge>
            </Group>
          </Group>
        </Card>
      </Group>
    );
  }

  return (
    <Card
      withBorder
      radius="md"
      p="md"
      className="service-overview-card service-overview-card--main"
      onClick={onClick}
    >
      <Stack gap="sm">
        <Group className="service-overview-card__heading" justify="space-between" align="flex-start" gap="md">
          <div style={{ minWidth: 0 }}>
            <Text size="xs" c="dimmed" mb={4}>Услуга #{service.user_service_id}</Text>
            <Text size="lg" fw={700} style={{ overflowWrap: 'anywhere' }}>{service.service.name}</Text>
          </div>
          <Badge color={statusColor} variant="light" size="md" radius="sm">{statusLabel}</Badge>
        </Group>
        <Divider className="service-card__divider" />
        <Group className="service-overview-card__terms" justify="space-between" gap="md" align="center">
          <Stack gap={2}>
            <Text size="xs" c="dimmed">Стоимость продления</Text>
            <Text fw={700} size="lg" className="service-card__price">{service.service.cost > 0 ? `${service.service.cost} ${t('common.currency')}` : '—'}</Text>
          </Stack>
          <Stack gap={2} align="flex-end">
            <Text size="xs" c="dimmed">Действует до</Text>
            <Text size="sm" fw={600}>{service.expire ? new Date(service.expire as string).toLocaleDateString(i18n.language === 'ru' ? 'ru-RU' : 'en-US') : 'Не указан'}</Text>
          </Stack>
        </Group>
        {expiry.label && <Text size="xs" className={`service-card__expiry expiry-indicator--${expiry.tone}`}>{expiry.label}</Text>}
        <Button fullWidth variant="light" size="sm" aria-label={`Открыть услугу ${service.service.name}, №${service.user_service_id}`} rightSection={<IconArrowRight size={15} />} onClick={(event) => { event.stopPropagation(); onClick(); }}>Управлять подпиской</Button>
      </Stack>
    </Card>
  );
}

export default function Services() {
  const { serviceId } = useParams();
  const [services, setServices] = useState<UserService[]>([]);
  const loadedRef = useRef(false);
  const fetchingRef = useRef(false);
  const [loadError, setLoadError] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [orderModalOpened, { open: openOrderModal, close: closeOrderModal }] = useDisclosure(false);
  useEffect(() => { if (new URLSearchParams(window.location.search).get('order') === '1') openOrderModal(); }, [openOrderModal]);
  const [changeModalOpened, { open: openChangeModal, close: closeChangeModal }] = useDisclosure(false);
  const [changeService, setChangeService] = useState<UserService | null>(null);
  const refreshAttemptsRef = useRef(0);
  const [categoryPages, setCategoryPages] = useState<Record<string, number>>({});
  const [search, setSearch] = useState('');
  const perPage = 5;
  const { t } = useTranslation();
  const { userEmailVerified, setOpenVerifyModal, userEmail: storeEmail, isEmailLoaded, setOpenEmailModal } = useStore();
  const emailBlocked = config.EMAIL_REQUIRED === 'true' && isEmailLoaded && !storeEmail;
  const [confirmEmailNotVerified, setConfirmEmailNotVerified] = useState(false);
  const navigate = useNavigate();

  const handleEmailNotVerified = async () => {
    setOpenVerifyModal(true);
    navigate('/');
  };

  const fetchServices = async (background = false) => {
    if (fetchingRef.current) return;
    fetchingRef.current = true;
    if (!background && !loadedRef.current) setLoading(true);
    setRefreshing(true);
    try {
      const response = await userApi.getServices();
      const raw: UserService[] = response.data?.data;
      if (!Array.isArray(raw)) throw new Error('Invalid services response');
      const data: UserService[] = raw.filter((item) => item && typeof item === 'object' && item.user_service_id != null).map((item: UserService & { category?: string; cost?: string | number; name?: string }) => ({
        ...item,
        service: {
          category: String(item.service?.category ?? item.category ?? ''),
          cost: Number(item.service?.cost ?? item.cost ?? 0) || 0,
          name: String(item.service?.name ?? item.name ?? 'Услуга'),
        },
      }));

      const serviceMap = new Map<number, UserService>();
      data.forEach(s => serviceMap.set(s.user_service_id, { ...s, children: [] }));

      const rootServices: UserService[] = [];
      serviceMap.forEach(service => {
        if (service.parent && serviceMap.has(service.parent)) {
          const parent = serviceMap.get(service.parent)!;
          parent.children = parent.children || [];
          parent.children.push(service);
        } else if (!service.parent) {
          rootServices.push(service);
        }
      });

      setServices(rootServices);
      loadedRef.current = true; setLoadError(false); setUpdatedAt(new Date());
      try { saveOfflineServices(data); } catch { /* Storage may be unavailable in private browsing. */ }
      return rootServices;
    } catch (error) {
      console.error('Failed to fetch services:', error);
      setLoadError(true);
      if (loadedRef.current) return services;
      const offline = (readOfflineServices() as UserService[]).filter((item) => item && typeof item === 'object' && item.user_service_id != null).map((item) => ({ ...item, service: { category: String(item.service?.category ?? ''), name: String(item.service?.name ?? item.name ?? 'Услуга'), cost: Number(item.service?.cost ?? 0) || 0 } }));
      const offlineMap = new Map<number, UserService>();
      offline.forEach((item) => offlineMap.set(item.user_service_id, { ...item, children: [] }));
      const roots: UserService[] = [];
      offlineMap.forEach((item) => { if (item.parent && offlineMap.has(item.parent)) offlineMap.get(item.parent)!.children!.push(item); else if (!item.parent) roots.push(item); });
      setServices(roots);
      return roots;
    } finally {
      fetchingRef.current = false;
      setLoading(false); setRefreshing(false);
    }
  };

  const hasProgressServices = (serviceList: UserService[]): boolean => {
    for (const service of serviceList) {
      if (service.status === 'PROGRESS') return true;
      if (service.children && hasProgressServices(service.children)) return true;
    }
    return false;
  };

  const hasNotPaidServices = (serviceList: UserService[]): boolean => {
    for (const service of serviceList) {
      if (service.status === 'NOT PAID') return true;
      if (service.children && hasNotPaidServices(service.children)) return true;
    }
    return false;
  };

  useEffect(() => {
    fetchServices();
  }, []);

  useEffect(() => {
    if (!services.length || loading) return;

    const hasProgress = hasProgressServices(services);

    if (hasProgress && refreshAttemptsRef.current < 2) {
      const delay = refreshAttemptsRef.current === 0 ? 1000 : 3000;
      const timer = setTimeout(async () => {
        refreshAttemptsRef.current += 1;
        await fetchServices(true);
      }, delay);
      return () => clearTimeout(timer);
    }

    if (!hasProgress) {
      refreshAttemptsRef.current = 0;
    }
  }, [services, loading]);

  useEffect(() => {
    if (!services.length || loading) return;

    const hasNotPaid = hasNotPaidServices(services);
    if (!hasNotPaid) return;

    const interval = setInterval(() => {
      fetchServices(true);
    }, 5000);

    return () => clearInterval(interval);
  }, [services, loading]);

  const handleServiceClick = (service: UserService) => {
    navigate(`/services/${service.user_service_id}`);
  };

  const handleChangeTariff = (service: UserService) => {
    setChangeService(service);
    if (serviceId) navigate('/services');
    openChangeModal();
  };

  const flatServices = services.flatMap((service) => [service, ...(service.children || [])]);
  const detailService = serviceId ? flatServices.find((service) => String(service.user_service_id) === serviceId) : undefined;
  const searchValue = search.trim().toLowerCase();
  const visibleServices = searchValue
    ? services.filter((service) =>
      `${service.service.name} ${service.user_service_id}`.toLowerCase().includes(searchValue)
      || (service.children || []).some((child) =>
        `${child.service.name} ${child.user_service_id}`.toLowerCase().includes(searchValue),
      ),
    )
    : services;

  const groupedServices = visibleServices.reduce((acc, service) => {
    const category = normalizeCategory(service.service.category);

    if (!acc[category]) {
      acc[category] = [];
    }
    acc[category].push(service);
    return acc;
  }, {} as Record<string, UserService[]>);

  if (loadError && !services.length && !loading) return <Stack><DataLoadStatus loading={refreshing} error="Не удалось загрузить услуги" updatedAt={updatedAt} onRetry={() => void fetchServices()} /></Stack>;

  if (loading) {
    return <Stack gap="sm" className="services-overview services-skeletons"><Skeleton height={86} radius="lg" /><Skeleton height={66} radius="lg" /><Skeleton height={148} radius="lg" /><Skeleton height={148} radius="lg" /></Stack>;
  }

  if (serviceId) {
    if (!detailService) return <Stack className="service-detail-page" gap="md"><Button component={Link} to="/services" variant="subtle" leftSection={<IconArrowLeft size={16} />}>Все услуги</Button><Paper withBorder p="xl" radius="lg"><Title order={3}>Услуга не найдена</Title><Text c="dimmed" mt="xs">Обновите список услуг и попробуйте ещё раз.</Text><Button mt="md" onClick={() => void fetchServices()}>Обновить список</Button></Paper></Stack>;
    return <Stack gap="md" className="service-detail-page"><Button component={Link} to="/services" variant="subtle" className="service-detail-page__back" leftSection={<IconArrowLeft size={16} />}>Все услуги</Button><ServiceDetail service={detailService} onDelete={() => { void fetchServices(); navigate('/services'); }} onChangeTariff={handleChangeTariff} /></Stack>;
  }

  return (
    <Stack gap="lg" className="services-overview">
      <DataLoadStatus showRefresh={false} loading={refreshing} error={loadError && "Не удалось обновить услуги"} updatedAt={updatedAt} onRetry={() => void fetchServices()} />
      <header className="services-header-card" aria-labelledby="services-heading">
        <div className="services-header-card__intro"><Title order={1} id="services-heading">Мои услуги</Title><Text size="sm" c="dimmed">Управляйте подписками, оплатой и подключением.</Text></div>
        {flatServices.length > 0 && <div className="services-summary" aria-label="Сводка по услугам">
          <div className="services-summary__item services-summary__item--active"><span className="services-summary__icon"><IconCheck size={17} /></span><div><Text size="xs" c="dimmed">Активные</Text><Text fw={750} size="lg">{flatServices.filter((item) => item.status === 'ACTIVE').length}</Text></div></div>
          <div className="services-summary__item services-summary__item--warning"><span className="services-summary__icon"><IconWallet size={17} /></span><div><Text size="xs" c="dimmed">Ожидают оплаты</Text><Text fw={750} size="lg">{flatServices.filter((item) => item.status === 'NOT PAID').length}</Text></div></div>
          <div className="services-summary__item"><span className="services-summary__icon"><IconDeviceMobileCog size={17} /></span><div><Text size="xs" c="dimmed">Всего услуг</Text><Text fw={750} size="lg">{flatServices.length}</Text></div></div>
        </div>}
        <Group className="services-header-card__actions">
          <Button
            leftSection={<IconPlus size={16} />}
            disabled={config.BLOCK_ORDER_IF_UNPAID === 'true' && hasNotPaidServices(services)}
            title={config.BLOCK_ORDER_IF_UNPAID === 'true' && hasNotPaidServices(services) ? t('order.blockedByUnpaid') : undefined}
            onClick={emailBlocked ? () => setOpenEmailModal(true) : (config.EMAIL_VERIFY_REQUIRED === "true" && !userEmailVerified ? () => setConfirmEmailNotVerified(true) : openOrderModal)}
          >
            {t('services.orderService')}
          </Button>
          <Button leftSection={<IconRefresh size={16} />} variant="default" loading={refreshing} onClick={() => void fetchServices()}>
            {t('common.refresh')}
          </Button>
        </Group>
      </header>

      {(flatServices.length > 1 || search) && <div className="services-toolbar"><TextInput size="md" radius="md" className="services-search" aria-label="Поиск услуг" value={search} onChange={(event) => { setSearch(event.currentTarget.value); setCategoryPages({}); }} placeholder="Название или номер услуги" leftSection={<IconSearch size={16} />} />{searchValue && <Button variant="subtle" size="sm" onClick={() => setSearch('')}>Сбросить поиск</Button>}</div>}

      {Object.keys(groupedServices).length === 0 ? (
        <Paper withBorder p="xl" radius="md">
          <Center>
            <Stack align="center" gap="md">
              <Text fw={600}>{searchValue ? 'Ничего не найдено' : t('services.noServices')}</Text>
              <Text size="sm" c="dimmed" ta="center">{searchValue ? 'Попробуйте другое название или номер услуги.' : 'Выберите тариф — после оплаты здесь появятся настройки подключения.'}</Text>
              {searchValue ? <Button variant="light" onClick={() => setSearch('')}>Сбросить поиск</Button> : <Button leftSection={<IconPlus size={16} />} onClick={emailBlocked ? () => setOpenEmailModal(true) : (config.EMAIL_VERIFY_REQUIRED === "true"  && !userEmailVerified ? () => setConfirmEmailNotVerified(true) : openOrderModal)}>
                {t('services.orderService')}
              </Button>}
            </Stack>
          </Center>
        </Paper>
      ) : (
        <Accordion variant="separated" radius="md" multiple defaultValue={Object.keys(groupedServices)}>
          {Object.entries(groupedServices).map(([category, categoryServices]) => {
            const totalPages = Math.ceil(categoryServices.length / perPage);
            const page = Math.min(categoryPages[category] || 1, totalPages);
            const paginatedServices = categoryServices.slice((page - 1) * perPage, page * perPage);
            let categoryTitle;
            if ( category === 'vpn' && config.VPN_CATEGORY_TITLE ) {
              categoryTitle = config.VPN_CATEGORY_TITLE
            } else if ( category === 'proxy' && config.PROXY_CATEGORY_TITLE ) {
              categoryTitle = config.PROXY_CATEGORY_TITLE
            } else {
              categoryTitle = t(`categories.${category}`, category);
            }
            return (
            <Accordion.Item key={category} value={category}>
              <Accordion.Control>
                <Group>
                  <Text size="sm" fw={600}>{ categoryTitle }</Text>
                  <Badge variant="light" size="xs">{categoryServices.length}</Badge>
                </Group>
              </Accordion.Control>
              <Accordion.Panel>
                <div className={paginatedServices.length === 1 ? 'services-card-grid services-card-grid--single' : 'services-card-grid'}>
                  {paginatedServices.map((service) => (
                    <Box key={service.user_service_id}>
                      <ServiceCard
                        service={service}
                        onClick={() => handleServiceClick(service)}
                      />
                      {service.children && service.children.length > 0 && (
                        <Stack gap="xs" mt="xs" ml="md">
                          {service.children.map((child, index) => (
                            <ServiceCard
                              key={child.user_service_id}
                              service={child}
                              onClick={() => handleServiceClick(child)}
                              isChild
                              isLastChild={index === service.children!.length - 1}
                            />
                          ))}
                        </Stack>
                      )}
                    </Box>
                  ))}
                  {totalPages > 1 && (
                    <Center mt="xs">
                      <Pagination
                        total={totalPages}
                        value={page}
                        onChange={(p) => setCategoryPages(prev => ({ ...prev, [category]: p }))}
                        size="sm"
                      />
                    </Center>
                  )}
                </div>
              </Accordion.Panel>
            </Accordion.Item>
            );
          })}
        </Accordion>
      )}

      {orderModalOpened && <Suspense fallback={<Loader size="sm" />}><OrderServiceModal
        opened={orderModalOpened}
        onClose={closeOrderModal}
        onOrderSuccess={() => {
          refreshAttemptsRef.current = 0;
          fetchServices();
        }}
      /></Suspense>}

      {changeModalOpened && <Suspense fallback={<Loader size="sm" />}><OrderServiceModal
        opened={changeModalOpened}
        onClose={() => {
          setChangeService(null);
          closeChangeModal();
        }}
        mode="change"
        currentService={
          changeService
            ? {
                user_service_id: changeService.user_service_id,
                service_id: changeService.service_id,
                status: changeService.status,
                category: changeService.service.category,
                name: changeService.service.name,
              }
            : undefined
        }
        onChangeSuccess={() => {
          refreshAttemptsRef.current = 0;
          fetchServices();
        }}
      /></Suspense>}

      <ConfirmModal
        opened={confirmEmailNotVerified}
        onClose={() => setConfirmEmailNotVerified(false)}
        onConfirm={handleEmailNotVerified}
        title={t('services.emailNotVerifiedtitle')}
        message={t('services.emailNotVerifiedDesc')}
        confirmLabel={t('services.emailNotVerifiedAction')}
        confirmColor="orange"
      />

    </Stack>
  );
}



import './Pages.css';
