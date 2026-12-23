import ServerMonitor from '../components/ServerMonitor';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { notifications } from '@mantine/notifications';
import { api, monitorApi, userApi } from '../api/client';
import { canOpenCabinetPage, useStore } from '../store/useStore';
import { IconAlertCircle, IconArrowRight, IconBellRinging, IconCalendarEvent, IconCircleCheck, IconCreditCard, IconRefresh, IconServer, IconWallet, IconPlus, IconHeadset, IconShieldLock, IconHelpCircle } from '@tabler/icons-react';
const PayModal = lazy(() => import('../components/PayModal'));
import './Dashboard.css';

type Payment = { amount?: number; sum?: number; cost?: number; money?: number; created?: string; date?: string };
type Service = { user_service_id: number; status?: string; service?: { name?: string }; name?: string; expire?: string | null };
type Forecast = { total?: number; dept?: number };
type MonitorNode = { name: string; country?: string; ping_url?: string; latency_ms?: number | null; status: 'online' | 'offline' | 'maintenance' | 'unknown' };
type CabinetNotice = { id: string; title?: string; body?: string; created?: string; url?: string; kind?: string };
const rubles = (value: number) => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(value);
const formatDate = (value?: string | null) => {
  const date = value ? new Date(value.replace(' ', 'T')) : null;
  return date && Number.isFinite(date.getTime()) ? date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }) : 'не указана';
};
const paymentAmount = (payment: Payment) => Number(payment.money ?? payment.amount ?? payment.sum ?? payment.cost ?? 0);
const expiry = (value?: string | null) => {
  if (!value || Number.isNaN(new Date(value).getTime())) return null;
  const days = Math.ceil((new Date(value).getTime() - Date.now()) / 86_400_000);
  return days < 0 ? 'Срок действия закончился' : days === 0 ? 'Заканчивается сегодня' : days <= 3 ? `Осталось ${days} дн.` : null;
};

export default function Dashboard() {
  const { user } = useStore();
  const servicesAllowed = canOpenCabinetPage(user, '/services');
  const balanceAllowed = canOpenCabinetPage(user, '/balance');
  const operationsAllowed = canOpenCabinetPage(user, '/operations');
  const newsAllowed = canOpenCabinetPage(user, '/notifications');
  const ticketsAllowed = canOpenCabinetPage(user, '/tickets');
  const [services, setServices] = useState<Service[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [forecast, setForecast] = useState<Forecast | null>(null);
  const [forecastError, setForecastError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [serviceError, setServiceError] = useState(false);
  const [paymentError, setPaymentError] = useState(false);
  const [servicesUpdated, setServicesUpdated] = useState<Date | null>(null);
  const [paymentsUpdated, setPaymentsUpdated] = useState<Date | null>(null);
  const [payModalOpen, setPayModalOpen] = useState(false);
  const [monitor, setMonitor] = useState<{ enabled?: boolean; state?: string; checked_at?: number; nodes?: MonitorNode[] }>({});
  const [latestNews, setLatestNews] = useState<CabinetNotice | null>(null);
  const load = useCallback(async () => {
    setLoading(true);
    // Render each section independently of slower billing requests.
    await Promise.allSettled([
      servicesAllowed && userApi.getServices().then(response => {
        if (!Array.isArray(response.data?.data)) throw new Error('Invalid services');
        setServices(response.data.data); setServiceError(false); setServicesUpdated(new Date());
      }).catch(() => {
        setServiceError(true);
        notifications.show({ title: 'Не удалось обновить услуги', message: 'Повторите обновление.', color: 'red' });
      }),
      operationsAllowed && userApi.getPayments({ limit: 5, sort_field: 'created', sort_direction: 'desc', filter: { money: { '>': 0 } } }).then(response => {
        if (!Array.isArray(response.data?.data)) throw new Error('Invalid payments');
        setPayments(response.data.data); setPaymentError(false); setPaymentsUpdated(new Date());
      }).catch(() => setPaymentError(true)),
      balanceAllowed && userApi.getForecast().then(response => {
        const data = response.data?.data;
        setForecast(Array.isArray(data) ? data[0] : data); setForecastError(false);
      }).catch(() => setForecastError(true)),
      newsAllowed && api.get('/user/notifications').then(response => {
        const envelope = response.data;
        const data = envelope?.data ?? envelope;
        const payload = Array.isArray(data) ? (data[0]?.notifications ? data[0] : { notifications: data }) : data;
        const items = Array.isArray(payload?.notifications) ? payload.notifications : [];
        setLatestNews(items.find((item: CabinetNotice) => item?.kind === 'broadcast') || items.find((item: CabinetNotice) => item?.id) || null);
      }).catch(() => setLatestNews(null)),
    ]);
    setLoading(false);
  }, [servicesAllowed, balanceAllowed, operationsAllowed, newsAllowed]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    let cancelled = false;
    let pending = false;
    const loadMonitor = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const response = await monitorApi.get();
        const raw = response.data?.data ?? response.data;
        if (!cancelled) setMonitor(Array.isArray(raw) ? raw[0] || {} : raw || {});
      } catch {
        if (!cancelled) setMonitor(previous => ({ enabled: previous.enabled, state: 'unknown', nodes: [] }));
      } finally { pending = false; }
    };
    const visible = () => { if (!document.hidden) void loadMonitor(); };
    void loadMonitor();
    const timer = window.setInterval(visible, 60000);
    document.addEventListener('visibilitychange', visible);
    return () => { cancelled = true; window.clearInterval(timer); document.removeEventListener('visibilitychange', visible); };
  }, []);
  const activeServices = useMemo(() => services.filter((service) => service.status === 'ACTIVE' || service.status === 'active'), [services]);
  const recentDeposits = payments.slice(0, 5).reverse();
  const maxDeposit = Math.max(1, ...recentDeposits.map(paymentAmount));
  const hasBalance = Number(user?.balance || 0) > 0;
  const { hasNewTicketMessages } = useStore();
  const expiringServices = activeServices.filter((service) => expiry(service.expire));
  const blockedServices = services.filter((service) => ['BLOCK', 'block'].includes(service.status || ''));
  const awaitingPayment = services.find(service => service.status === 'NOT PAID');
  return <div className="dashboard-overview">
    <header className="cabinet-header">
      <div><h1>Здравствуйте, {user?.full_name || user?.login || 'пользователь'}!</h1><p>Ваши подключения, оплата и помощь — всегда под рукой.</p></div>
      <button type="button" className="refresh-button" onClick={() => void load()} disabled={loading} aria-label="Обновить данные кабинета">
        <IconRefresh className={loading ? 'spin' : ''} size={17} /><span>Обновить</span>
      </button>
    </header>
    {((balanceAllowed && Number(forecast?.dept || 0) > 0) || (servicesAllowed && expiringServices.length > 0) || (ticketsAllowed && hasNewTicketMessages)) && <section className="dashboard-alerts" aria-label="Требует внимания">
      {balanceAllowed && Number(forecast?.dept || 0) > 0 && <Link to="/balance"><IconAlertCircle size={19} /><span>Задолженность <strong>{rubles(Number(forecast?.dept))} ₽</strong></span><IconArrowRight size={16} /></Link>}
      {servicesAllowed && expiringServices.slice(0, 2).map(service => <Link key={service.user_service_id} to={`/services/${service.user_service_id}`}><IconCalendarEvent size={19} /><span>{service.service?.name || service.name || `Услуга #${service.user_service_id}`} · {expiry(service.expire)}</span><IconArrowRight size={16} /></Link>)}
      {ticketsAllowed && hasNewTicketMessages && <Link to="/tickets"><IconHeadset size={19} /><span>Новый ответ поддержки</span><IconArrowRight size={16} /></Link>}
    </section>}
    {servicesAllowed && awaitingPayment && <Link className="dashboard-news-banner" to={`/services/${awaitingPayment.user_service_id}`}>
      <strong>Завершите оплату услуги</strong>
      <span>{awaitingPayment.service?.name || awaitingPayment.name || 'Откройте услугу, чтобы проверить сумму и оплатить подключение.'}</span>
      <IconArrowRight size={18} aria-hidden="true" />
    </Link>}
    {newsAllowed && latestNews && <Link className="dashboard-news-banner" to={`/news/${latestNews.id}`} aria-label="Открыть новость">
      <span className="dashboard-news-banner__eyebrow"><IconBellRinging size={14} aria-hidden="true" /> Объявление</span>
      <strong>{latestNews.title || 'Новое объявление'}</strong>
      <span>{(latestNews.body || '').replace(/\s+/g, ' ').slice(0, 180)}{(latestNews.body || '').length > 180 ? '…' : ''}</span>
      <IconArrowRight size={18} />
    </Link>}

    {(servicesAllowed || balanceAllowed) && <div className="dashboard-primary" style={servicesAllowed !== balanceAllowed ? { gridTemplateColumns: "minmax(0, 1fr)" } : undefined}>
      {balanceAllowed && <section className="dashboard-funds" aria-label="Баланс аккаунта">
        <div className="dashboard-section-label"><IconWallet size={18} />Баланс аккаунта</div>
        <div className="dashboard-amount">{rubles(Number(user?.balance || 0))}<span> ₽</span></div>
        <p>{hasBalance ? 'Для оплаты и продления услуг' : 'Пополните баланс перед оплатой услуги'}</p>
        <button type="button" className="dashboard-pay" onClick={() => setPayModalOpen(true)}><IconPlus size={18} />Пополнить баланс</button>
        <div className="dashboard-forecast"><div><span>К оплате за услуги</span><strong>{forecast ? `${rubles(Number(forecast.total || 0))} ₽` : '—'}</strong></div>{operationsAllowed && <Link to="/operations">Расчёт оплаты<IconArrowRight size={15} /></Link>}</div>
        {forecastError && <p role="status" className="dashboard-inline-error">Не удалось обновить расчёт. Повторите обновление.</p>}
      </section>}
      {servicesAllowed && <section className="cabinet-panel dashboard-connections" aria-labelledby="connections-heading">
        <div className="panel-title"><h2 id="connections-heading">Мои подключения{servicesUpdated && <span className="dashboard-count">{activeServices.length}</span>}</h2><Link className="dashboard-text-action" to="/services?order=1"><IconPlus size={16} />Заказать услугу</Link></div>
        {serviceError && <div role="alert" className="dashboard-inline-error">Не удалось обновить услуги.{servicesUpdated ? ' Показаны ранее загруженные данные.' : ' Нажмите «Обновить» для повторной попытки.'}</div>}
        {loading && !servicesUpdated ? <div className="panel-placeholder" role="status">Загружаем подключения…</div> : !servicesUpdated ? null : activeServices.length === 0 ? <div className="dashboard-onboarding"><div className="dashboard-empty-icon"><IconServer size={26} /></div><h3>Подключите первую услугу</h3><p>Выберите тариф и оформите заказ. Ссылка и инструкция появятся в разделе «Мои услуги».</p><ol><li>Выберите тариф</li><li>Оплатите заказ</li><li>Подключите устройство</li></ol><Link className="dashboard-start" to="/services?order=1">Выбрать тариф<IconArrowRight size={17} /></Link></div> : <div className="connection-list">{activeServices.slice(0, 4).map(service => <Link className="connection-row" key={service.user_service_id} to={`/services/${service.user_service_id}`}><div className="connection-status"><IconCircleCheck size={19} /></div><div className="connection-name"><strong>{service.service?.name || service.name || `Услуга #${service.user_service_id}`}</strong><span>Действует до {formatDate(service.expire)}</span></div><span className="status-live">Активна</span><IconArrowRight size={17} /></Link>)}</div>}
        {servicesUpdated && activeServices.length > 0 && <Link className="dashboard-section-footer" to="/services">Мои услуги<IconArrowRight size={16} /></Link>}
      </section>}
    </div>}
    <section className="cabinet-shortcuts" aria-label="Быстрые действия">
      {servicesAllowed && <Link to="/services"><IconShieldLock size={22} /><span><strong>Подключить устройство</strong><small>Ссылка, QR-код и настройки</small></span><IconArrowRight size={18} /></Link>}
      <Link to="/help"><IconHelpCircle size={22} /><span><strong>Как начать пользоваться</strong><small>Инструкции для вашего устройства</small></span><IconArrowRight size={18} /></Link>
      {ticketsAllowed && <Link to="/tickets"><IconHeadset size={22} /><span><strong>Получить помощь</strong><small>Напишите нам, если нужна поддержка</small></span><IconArrowRight size={18} /></Link>}
    </section>
    {servicesAllowed && <section className="dashboard-stats" aria-label="Сводка по аккаунту">
      <Link to="/services" className="dashboard-stat"><span className="dashboard-stat__label">Активные услуги</span><strong>{!servicesUpdated ? '—' : activeServices.length}</strong><span className="dashboard-stat__hint">управление подписками</span></Link>
      <Link to="/services" className="dashboard-stat dashboard-stat--warning"><span className="dashboard-stat__label">Истекают скоро</span><strong>{!servicesUpdated ? '—' : expiringServices.length}</strong><span className="dashboard-stat__hint">требуют внимания</span></Link>
      <Link to="/services" className="dashboard-stat dashboard-stat--muted"><span className="dashboard-stat__label">Приостановлены</span><strong>{!servicesUpdated ? '—' : blockedServices.length}</strong><span className="dashboard-stat__hint">проверить услуги</span></Link>
    </section>}

    {monitor.enabled && <ServerMonitor monitor={monitor} />}
    {operationsAllowed && paymentsUpdated && recentDeposits.length > 0 && (
      <section className="cabinet-panel dashboard-deposits" aria-labelledby="deposits-heading">
        <div className="panel-title">
          <div><h2 id="deposits-heading">Динамика пополнений</h2><p>Последние {recentDeposits.length} операций · ₽</p></div>
          <Link className="dashboard-text-action" to="/operations">История операций <IconArrowRight size={16} aria-hidden="true" /></Link>
        </div>
        <ol className="dashboard-deposits__plot">
          {recentDeposits.map((payment, index) => (
            <li key={index}>
              <strong>{rubles(paymentAmount(payment))} ₽</strong>
              <span className="dashboard-deposits__track" aria-hidden="true"><i style={{ height: (paymentAmount(payment) / maxDeposit) * 100 + "%" }} /></span>
              <span className="dashboard-deposits__date">{formatDate(payment.created || payment.date)}</span>
            </li>
          ))}
        </ol>
      </section>
    )}
    {operationsAllowed && <section className="cabinet-panel dashboard-payments" aria-labelledby="payments-heading">
      <div className="panel-title"><h2 id="payments-heading">Последние пополнения</h2><Link className="dashboard-text-action" to="/operations">Все операции<IconArrowRight size={16} /></Link></div>
      {paymentError && <div role="alert" className="dashboard-inline-error">Не удалось обновить платежи.{paymentsUpdated ? ' Показаны ранее загруженные данные.' : ' Нажмите «Обновить» для повторной попытки.'}</div>}
      {loading && !paymentsUpdated ? <div className="panel-placeholder" role="status">Загружаем платежи…</div> : !paymentsUpdated ? null : payments.length === 0 ? <div className="panel-placeholder">Здесь появятся ваши пополнения баланса.</div> : <div className="payment-list">{payments.slice(0, 3).map((payment, index) => <div className="payment-row" key={`${payment.created || payment.date || index}-${index}`}><div className="payment-icon"><IconCreditCard size={18} /></div><div><strong>Пополнение баланса</strong><span>{formatDate(payment.created || payment.date)}</span></div><b>+{rubles(paymentAmount(payment))} ₽</b></div>)}</div>}
    </section>}
    {ticketsAllowed && <div className="dashboard-bottomline"><span>Нужна помощь с подключением или оплатой?</span><Link to="/tickets">Написать в поддержку<IconArrowRight size={15} /></Link></div>}
    {balanceAllowed && payModalOpen && <Suspense fallback={<div role="status">Открываем оплату…</div>}><PayModal opened={payModalOpen} onClose={() => setPayModalOpen(false)} /></Suspense>}
  </div>;
}
