import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionIcon,
  Avatar,
  Badge,
  Box,
  Button,
  Card,
  Center,
  Collapse,
  Divider,
  FileButton,
  Group,
  Loader,
  Progress,
  Modal,
  ScrollArea,
  Select,
  Stack,
  Text,
  TextInput,
  Textarea,
  ThemeIcon,
  UnstyledButton,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import './Tickets.css';
import {
  IconMessageCircle,
  IconSparkles,
  IconChevronUp,
  IconChevronDown,
  IconPaperclip,
  IconPlus,
  IconSend,
  IconTrash,
  IconSearch,
  IconHeadset,
} from '@tabler/icons-react';
import { ticketApi, userApi, type TicketItem, type TicketMedia } from '../api/client';
import { DEFAULT_AVATAR_URL, useStore } from '../store/useStore';
import TicketImageViewer from '../components/TicketImageViewer';

const ticketUrlPattern = /(https?:\/\/[^\s<]+|www\.[^\s<]+)/gi;
function TicketMessageText({ value }: { value: string }) {
  const parts = value.split(ticketUrlPattern);
  return <>
    {parts.map((part, index) => {
      if (!/^https?:\/\//i.test(part) && !/^www\./i.test(part)) return <span key={index}>{part}</span>;
      const href = /^https?:\/\//i.test(part) ? part : `https://${part}`;
      // Keep punctuation outside the link while preserving the original text.
      const match = href.match(/([),.;!?]+)$/);
      const cleanHref = match ? href.slice(0, -match[1].length) : href;
      const punctuation = match?.[1] || '';
      return <span key={index}><a href={cleanHref} target="_blank" rel="noopener noreferrer" className="ticket-message-link">{cleanHref}</a>{punctuation}</span>;
    })}
  </>;
}

function MediaPreview({ media, onPreview, onDownload }: { media: TicketMedia; onPreview: (m: TicketMedia, url: string) => void; onDownload: (m: TicketMedia) => void }) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const imageTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const mime = media.mime_type ?? '';
  const isImage = mime.startsWith('image/');
  const isVideo = mime.startsWith('video/');
  const isPreviewable = isImage || isVideo;

  useEffect(() => {
    if (!isPreviewable) return;
    let url: string | undefined;
    let cancelled = false;
    setFailed(false);
    setObjectUrl(null);
    let timer: ReturnType<typeof setTimeout> | undefined;
    ticketApi.mediaSource(media.id, attempt >= 2)
      .then((source) => {
        if (cancelled) { if (source.temporary) URL.revokeObjectURL(source.url); return; }
        if (source.temporary) url = source.url;
        imageTimer.current = setTimeout(() => {
          if (!cancelled) {
            if (attempt < 2) setAttempt((value) => value + 1);
            else setFailed(true);
          }
        }, 20_000);
        setObjectUrl(source.url);
      })
      .catch(() => {
        if (cancelled) return;
        if (attempt < 2) timer = setTimeout(() => setAttempt((value) => value + 1), 800 * (attempt + 1));
        else setFailed(true);
      });
    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearTimeout(imageTimer.current);
      if (url) URL.revokeObjectURL(url);
    };
  }, [media.id, isPreviewable, attempt]);

  const onMediaError = () => {
    clearTimeout(imageTimer.current);
    if (attempt < 2) setAttempt((value) => value + 1);
    else setFailed(true);
  };

  if (failed) {
    return <Stack gap={4}><Text size="xs" c="dimmed">Не удалось загрузить {media.name}</Text><Group gap="xs">
      <Button size="xs" variant="light" onClick={() => { setFailed(false); setAttempt(0); }}>Повторить загрузку</Button>
      <Button size="xs" variant="subtle" onClick={() => onDownload(media)}>Скачать файл</Button>
    </Group></Stack>;
  }
  if (!isPreviewable) {
    return (
      <Button
        variant="subtle"
        justify="flex-start"
        leftSection={<IconPaperclip size={14} />}
        onClick={() => onDownload(media)}
      >
        {media.name}
      </Button>
    );
  }

  if (!objectUrl) {
    return <Loader size="xs" />;
  }

  if (isImage) {
    return (
      <button type="button" className="ticket-media-thumb" onClick={() => onPreview(media, objectUrl)} aria-label={`Открыть изображение ${media.name}`}>
      <img
        src={objectUrl}
        alt={media.name}
        decoding="async"
        referrerPolicy="no-referrer"
        onError={onMediaError}
        onLoad={() => clearTimeout(imageTimer.current)}
        style={{ maxWidth: '100%', maxHeight: 320, borderRadius: 8, display: 'block', cursor: 'pointer' }}
      />
      <span className="ticket-media-thumb__hint">Увеличить ↗</span>
      </button>
    );
  }

  return (
    <video
      src={objectUrl}
      controls
      onError={onMediaError}
      onLoadedData={() => clearTimeout(imageTimer.current)}
      style={{ maxWidth: '100%', maxHeight: 320, borderRadius: 8, display: 'block', cursor: 'pointer' }}
      onClick={(e) => { e.preventDefault(); onPreview(media, objectUrl); }}
    />
  );
}

function PendingFilePreview({ file, onRemove, disabled }: { file: File; onRemove: () => void; disabled?: boolean }) {
  const [url, setUrl] = useState<string>('');
  useEffect(() => {
    const nextUrl = URL.createObjectURL(file);
    setUrl(nextUrl);
    return () => URL.revokeObjectURL(nextUrl);
  }, [file]);
  return (
    <div className="ticket-pending-file">
      {url && <img src={url} alt="" className="ticket-pending-file__preview" />}
      <div className="ticket-pending-file__meta">
        <Text size="xs" fw={600} lineClamp={1}>{file.name}</Text>
        <Text size="xs" c="dimmed">{Math.max(1, Math.round(file.size / 1024))} КБ</Text>
      </div>
      <ActionIcon variant="subtle" color="red" size="sm" disabled={disabled} onClick={onRemove} aria-label="Удалить вложение">
        <IconTrash size={15} />
      </ActionIcon>
    </div>
  );
}

interface UserServiceItem {
  user_service_id: number;
  name?: string;
  service?: { name?: string };
}

interface PaymentItem {
  id: number;
  money: number;
  date?: string;
  pay_system_id?: string;
}

const MAX_ATTACHMENT_SIZE = 5 * 1024 * 1024;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,image/gif';
const MAX_MESSAGE_LENGTH = 2000;
const KNOWN_STATUSES = new Set(['open', 'in_progress', 'waiting', 'closed', 'archived']);

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== 'string') {
        reject(new Error('file_read_failed'));
        return;
      }
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error('file_read_failed'));
    reader.readAsDataURL(file);
  });
}

function formatDate(value?: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function apiErrorMessage(error: unknown, fallback: string): string {
  if ((error as any)?.isAxiosError && !(error as any)?.response) return 'Ответ сервера не получен. Обновите обращение перед повторной отправкой: сообщение могло быть принято.';
  const data = (error as { response?: { data?: { error?: unknown; errors?: unknown } } })?.response?.data;
  if (typeof data?.error === 'string' && data.error.trim()) return data.error;
  if (Array.isArray(data?.errors)) {
    const message = data.errors.find((item): item is string => typeof item === 'string' && item.trim().length > 0);
    if (message) return message;
  }
  return fallback;
}
function normalizeStatus(status?: string): string {
  return status && KNOWN_STATUSES.has(status) ? status : 'unknown';
}

function statusColor(status?: string): string {
  const normalized = normalizeStatus(status);
  if (normalized === 'open') return 'blue';
  if (normalized === 'in_progress') return 'yellow';
  if (normalized === 'waiting') return 'grape';
  if (normalized === 'closed') return 'gray';
  if (normalized === 'archived') return 'dark';
  return 'gray';
}

export default function Tickets() {
  const { t } = useTranslation();
  const location = useLocation();
  const { avatarUrl, telegramPhoto, user } = useStore();
  const isMobile = useMediaQuery('(max-width: 768px)');
  const setHasNewTicketMessages = useStore((s) => s.setHasNewTicketMessages);

  const [loading, setLoading] = useState(true);
  const [tickets, setTickets] = useState<TicketItem[]>([]);

  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [services, setServices] = useState<UserServiceItem[]>([]);
  const [servicesLoading, setServicesLoading] = useState(false);
  const [newSubject, setNewSubject] = useState('');
  const [newMessage, setNewMessage] = useState('');
  const [newPriority, setNewPriority] = useState<string>('normal');
  const [newType, setNewType] = useState<string>('other');
  const [aiAvailable, setAiAvailable] = useState(false);
  const [changingResponder, setChangingResponder] = useState(false);
  const [newServiceId, setNewServiceId] = useState<string | null>(null);
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [payments, setPayments] = useState<PaymentItem[]>([]);
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [newPaymentId, setNewPaymentId] = useState<string | null>(null);

  const [selectedTicket, setSelectedTicket] = useState<TicketItem | null>(null);
  const [ticketOpen, setTicketOpen] = useState(false);
  const [ticketLoading, setTicketLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const uploadedFiles = useRef(new WeakMap<File, number>());
  const [closing, setClosing] = useState(false);
  const [mediaPreview, setMediaPreview] = useState<{ media: TicketMedia; url: string } | null>(null);
  const [replyMessage, setReplyMessage] = useState('');
  const [replyFiles, setReplyFiles] = useState<File[]>([]);
  const [closedExpanded, setClosedExpanded] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const ticketButtonRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const openedNotification = useRef<string | null>(null);
  const openRequest = useRef(0);
  const messagesViewportRef = useRef<HTMLDivElement>(null);
  const messagesContentRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = () => {
    if (messagesViewportRef.current) {
      messagesViewportRef.current.scrollTo({ top: messagesViewportRef.current.scrollHeight, behavior: 'instant' });
    }
  };

  const latestMessageId = selectedTicket?.messages?.[selectedTicket.messages.length - 1]?.message_id;

  useEffect(() => {
    const frame = requestAnimationFrame(scrollToBottom);
    return () => cancelAnimationFrame(frame);
  }, [latestMessageId, selectedTicket?.ticket_id, ticketOpen, ticketLoading]);

  useEffect(() => {
    const viewport = messagesViewportRef.current;
    const content = messagesContentRef.current;
    if (!viewport || !content) return;
    let pinned = true;
    const onScroll = () => {
      pinned = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 80;
    };
    const observer = new ResizeObserver(() => {
      if (pinned) scrollToBottom();
    });
    observer.observe(content);
    observer.observe(viewport);
    viewport.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      observer.disconnect();
      viewport.removeEventListener('scroll', onScroll);
    };
  }, [selectedTicket?.ticket_id, ticketOpen, ticketLoading]);

  const loadTickets = useCallback(async () => {
    setLoading(true);
    try {
      const response = await ticketApi.list();
      const data = response.data?.data;
      const list = Array.isArray(data) ? data : [];
      setTickets(list);
      const hasWaiting = list.some((ticket) => ticket.status === 'waiting');
      setHasNewTicketMessages(hasWaiting);
    } catch (error) {
      notifications.show({
        title: t('common.error'),
        message: apiErrorMessage(error, t('tickets.createError')),
        color: 'red',
      });
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    loadTickets();
  }, [loadTickets]);

  useEffect(() => {
    let cancelled = false;
    ticketApi.options().then((response) => {
      const raw = response.data?.data;
      const options = Array.isArray(raw) ? raw[0] : raw;
      if (!cancelled) setAiAvailable(Number(options?.ai_available) === 1);
    }).catch(() => { if (!cancelled) setAiAvailable(false); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadTickets();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [loadTickets]);

  useEffect(() => {
    const ticketId = selectedTicket?.ticket_id;
    if (!ticketId) return;

    let inFlight = false;
    const refreshConversation = async () => {
      if (document.hidden || inFlight) return;
      inFlight = true;
      try {
        const response = await ticketApi.get(ticketId);
        const data = response.data?.data;
        const nextTicket = Array.isArray(data) ? data[0] : undefined;
        if (!nextTicket) return;

        setSelectedTicket((current) => current?.ticket_id === ticketId ? nextTicket : current);
        setTickets((current) => current.map((ticket) => (
          ticket.ticket_id === ticketId
            ? { ...ticket, status: nextTicket.status, updated: nextTicket.updated, messages: nextTicket.messages }
            : ticket
        )));
        setHasNewTicketMessages(nextTicket.status === 'waiting');
      } catch {
        // A short background refresh must never interrupt the conversation.
      } finally {
        inFlight = false;
      }
    };

    const onVisibilityChange = () => {
      if (!document.hidden) void refreshConversation();
    };
    void refreshConversation();
    const timer = window.setInterval(refreshConversation, 3_000);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [selectedTicket?.ticket_id, setHasNewTicketMessages]);

  const loadServices = async () => {
    if (services.length > 0 || servicesLoading) return;
    setServicesLoading(true);
    try {
      const response = await userApi.getServices();
      const data = response.data?.data;
      const list = Array.isArray(data) ? data : [];
      setServices(list);
    } catch {
      setServices([]);
    } finally {
      setServicesLoading(false);
    }
  };

  const loadPayments = async () => {
    if (payments.length > 0 || paymentsLoading) return;
    setPaymentsLoading(true);
    try {
      const response = await userApi.getPayments({ limit: 5, sort_field: 'id', sort_direction: 'desc' });
      const data = response.data?.data;
      const list = Array.isArray(data) ? data : [];
      setPayments(list);
    } catch {
      setPayments([]);
    } finally {
      setPaymentsLoading(false);
    }
  };

  const openCreate = () => {
    setCreateOpen(true);
    loadServices();
  };

  const createTicket = async () => {
    if (creating) return;
    if (!newSubject.trim() || (!newMessage.trim() && newFiles.length === 0)) {
      notifications.show({
        title: t('common.error'),
        message: t('tickets.fillRequired'),
        color: 'red',
      });
      return;
    }

    if (newMessage.trim().length > MAX_MESSAGE_LENGTH) {
      notifications.show({
        title: t('common.error'),
        message: t('tickets.messageTooLong'),
        color: 'red',
      });
      return;
    }

    setUploadProgress(0);
    setCreating(true);
    try {
      const mediaIds: number[] = [];
      for (const file of newFiles) {
        const cached = uploadedFiles.current.get(file);
        if (cached) { mediaIds.push(cached); continue; }
        const base64 = await toBase64(file);
        const response = await ticketApi.uploadMedia({
          name: file.name,
          mime_type: file.type || 'application/octet-stream',
          data: base64,
        }, setUploadProgress);
        const raw = response.data?.data;
        const media = Array.isArray(raw) ? raw[0] : raw;
        if (!media?.id) throw new Error('Не удалось сохранить изображение');
        uploadedFiles.current.set(file, media.id);
        mediaIds.push(media.id);
      }
      const createdResponse = await ticketApi.create({
        subject: newSubject.trim(),
        responder: aiAvailable ? 'ai' : 'human',
        message: newMessage.trim() || 'Прикреплено изображение',
        priority: newPriority as 'low' | 'normal' | 'high' | 'urgent',
        ticket_type: newType as 'service' | 'payment' | 'other',
        ...(newType === 'service' && newServiceId ? { user_service_id: Number(newServiceId) } : {}),
        ...(mediaIds.length > 0 ? { media_ids: mediaIds } : {}),
      });

      let creationVerified = false;
      try {
        const raw = createdResponse.data?.data;
        const created = Array.isArray(raw) ? raw[0] : raw;
        if (created?.ticket_id) {
          const check = await ticketApi.get(created.ticket_id);
          const body = check.data?.data;
          const saved = Array.isArray(body) ? body[0] : body;
          creationVerified = Number(saved?.ticket_id) === Number(created.ticket_id);
        }
      } catch { /* Accepted write must not be retried because its read-back failed. */ }
      notifications.show({
        title: creationVerified ? t('common.success') : 'Запрос принят',
        message: creationVerified ? t('tickets.ticketCreated') : 'Не удалось подтвердить обращение повторным чтением. Проверьте список перед повторным созданием.',
        color: creationVerified ? 'green' : 'orange',
      });

      setCreateOpen(false);
      setNewSubject('');
      setNewMessage('');
      setNewPriority('normal');
      setNewType('other');
      setNewServiceId(null);
      setNewPaymentId(null);
      setNewFiles([]);
      await loadTickets();
    } catch (error) {
      notifications.show({
        title: t('common.error'),
        message: apiErrorMessage(error, t('tickets.createError')),
        color: 'red',
      });
    } finally {
      setCreating(false);
    }
  };

  const openTicket = useCallback(async (ticketId: number, ticket?: TicketItem) => {
    const request = ++openRequest.current;
    if (isMobile) {
      setTicketOpen(true);
    }
    setSelectedTicket(ticket ?? null);
    setReplyMessage('');
    setReplyFiles([]);
    setTicketLoading(true);

    try {
      const response = await ticketApi.get(ticketId);
      if (request !== openRequest.current) return;
      const data = response.data?.data;
      const opened = Array.isArray(data) ? data[0] : undefined;
      if (!opened) throw new Error('Ticket unavailable');
      setSelectedTicket(opened);
      if (ticketIsClosed(opened.status)) {
        setClosedExpanded(true);
        requestAnimationFrame(() => {
          ticketButtonRefs.current[ticketId]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
      }
    } catch {
      if (request !== openRequest.current) return;
      if (!ticket) setTicketOpen(false);
      notifications.show({
        title: t('common.error'),
        message: 'Не удалось открыть обращение. Попробуйте открыть его из списка.',
        color: 'red',
      });
    } finally {
      if (request === openRequest.current) setTicketLoading(false);
    }
  }, [isMobile, t]);

  useEffect(() => {
    const value = new URLSearchParams(location.search).get('ticket_id');
    if (!value || !/^[1-9]\d*$/.test(value) || openedNotification.current === location.key) return;
    const ticketId = Number(value);
    if (!Number.isSafeInteger(ticketId)) return;
    openedNotification.current = location.key;
    void openTicket(ticketId);
  }, [location.key, location.search, openTicket]);

  const downloadMedia = async (media: TicketMedia) => {
    try {
      const response = await ticketApi.downloadMedia(media.id);
      const blob = response.data;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = media.name || `file_${media.id}`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch {
      notifications.show({
        title: t('common.error'),
        message: t('tickets.sendError'),
        color: 'red',
      });
    }
  };

  const onPickFiles = (files: File[] | null) => {
    if (!files || files.length === 0) return;

    const accepted: File[] = [];
    for (const file of files) {
      if (!IMAGE_TYPES.has(file.type)) {
        notifications.show({ title: 'Формат изображения', message: 'Выберите JPEG, PNG, WebP или GIF до 5 МБ.', color: 'red' });
        continue;
      }
      if (file.size > MAX_ATTACHMENT_SIZE) {
        notifications.show({
          title: t('common.error'),
          message: t('tickets.fileTooLarge', { name: file.name }),
          color: 'red',
        });
        continue;
      }
      accepted.push(file);
    }

    if (accepted.length > 0) {
      setReplyFiles((prev) => [...prev, ...accepted]);
    }
  };

  const onPickNewFiles = (files: File[] | null) => {
    if (!files || files.length === 0) return;
    const accepted = files.filter((file) => {
      if (!IMAGE_TYPES.has(file.type)) {
        notifications.show({ title: 'Формат изображения', message: 'Выберите JPEG, PNG, WebP или GIF до 5 МБ.', color: 'red' });
        return false;
      }
      if (file.size <= MAX_ATTACHMENT_SIZE) return true;
      notifications.show({
        title: t('common.error'),
        message: t('tickets.fileTooLarge', { name: file.name }),
        color: 'red',
      });
      return false;
    });
    if (accepted.length) setNewFiles((current) => [...current, ...accepted]);
  };

  const removeNewFile = (index: number) => {
    setNewFiles((current) => current.filter((_, itemIndex) => itemIndex !== index));
  };

  const removeReplyFile = (index: number) => {
    setReplyFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const sendMessage = async () => {
    if (!selectedTicket || sending) return;
    if (!replyMessage.trim() && replyFiles.length === 0) {
      notifications.show({
        title: t('common.error'),
        message: t('tickets.fillRequired'),
        color: 'red',
      });
      return;
    }

    if (replyMessage.trim().length > MAX_MESSAGE_LENGTH) {
      notifications.show({
        title: t('common.error'),
        message: t('tickets.messageTooLong'),
        color: 'red',
      });
      return;
    }

    setUploadProgress(0);
    setSending(true);
    try {
      const mediaIds: number[] = [];
      for (const file of replyFiles) {
        const cached = uploadedFiles.current.get(file);
        if (cached) { mediaIds.push(cached); continue; }
        const base64 = await toBase64(file);
        const response = await ticketApi.uploadMedia({
          name: file.name,
          mime_type: file.type || 'application/octet-stream',
          data: base64,
        }, setUploadProgress);
        const raw = response.data?.data;
        const media = Array.isArray(raw) ? raw[0] : raw;
        if (!media?.id) throw new Error('Не удалось сохранить изображение');
        uploadedFiles.current.set(file, media.id);
        mediaIds.push(media.id);
      }

      await ticketApi.sendMessage(selectedTicket.ticket_id, {
        message: replyMessage.trim() || 'Прикреплено изображение',
        ...(mediaIds.length > 0 ? { media_ids: mediaIds } : {}),
      });

      setReplyMessage('');
      setReplyFiles([]);

      try {
        const response = await ticketApi.get(selectedTicket.ticket_id);
        const data = response.data?.data;
        if (!Array.isArray(data) || !data.length) throw new Error('Invalid ticket');
        setSelectedTicket(data[0]);
        await loadTickets();
      } catch {
        notifications.show({ color: 'orange', message: 'Сервер принял сообщение, но обновить переписку не удалось. Обновите обращение перед повторной отправкой.' });
      }
    } catch (error) {
      notifications.show({
        title: t('common.error'),
        message: apiErrorMessage(error, t('tickets.sendError')),
        color: 'red',
      });
    } finally {
      setSending(false);
    }
  };

  const closeTicket = async () => {
    if (!selectedTicket) return;

    setClosing(true);
    try {
      await ticketApi.close(selectedTicket.ticket_id);
      notifications.show({
        title: t('common.success'),
        message: t('tickets.ticketClosed'),
        color: 'green',
      });

      const response = await ticketApi.get(selectedTicket.ticket_id);
      const data = response.data?.data;
      if (Array.isArray(data) && data.length > 0) {
        setSelectedTicket(data[0]);
      }

      await loadTickets();
    } catch {
      notifications.show({
        title: t('common.error'),
        message: t('tickets.closeError'),
        color: 'red',
      });
    } finally {
      setClosing(false);
    }
  };

  const changeResponder = async (value: string | null) => {
    if (!selectedTicket || (value !== 'ai' && value !== 'human')) return;
    const ticketId = selectedTicket.ticket_id;
    setChangingResponder(true);
    try {
      await ticketApi.setResponder(ticketId, value);
      const response = await ticketApi.get(ticketId);
      const updated = response.data?.data?.[0];
      if (updated) setSelectedTicket((current) => current?.ticket_id === ticketId ? updated : current);
      const deliveryFailed = value === 'human' && updated?.telegram_error;
      notifications.show({ message: deliveryFailed ? 'ИИ отключён. Обращение сохранено, но уведомить группу пока не удалось. Нажмите «Повторить связь с оператором».' : value === 'human' ? 'Обращение передано сотруднику. ИИ больше не отвечает в этом тикете.' : 'Выбран ИИ-помощник. Напишите следующий вопрос.', color: deliveryFailed ? 'yellow' : 'green' });
    } catch (error) {
      notifications.show({ title: t('common.error'), message: apiErrorMessage(error, 'Не удалось изменить выбор. Если сотрудник уже ответил, продолжайте общение с поддержкой.'), color: 'red' });
    } finally { setChangingResponder(false); }
  };

  const ticketIsClosed = (status?: string) => status === 'closed' || status === 'archived';

  const filterTickets = (list: TicketItem[]) => {
    if (!searchQuery.trim()) return list;
    const q = searchQuery.trim().toLowerCase();
    return list.filter((ticket) =>
      ticket.subject?.toLowerCase().includes(q) ||
      ticket.messages?.some((m) => m.message?.toLowerCase().includes(q)),
    );
  };

  const activeTickets = useMemo(
    () => filterTickets(tickets.filter((ticket) => !ticketIsClosed(ticket.status))),
    [tickets, searchQuery],
  );

  const closedTickets = useMemo(
    () => filterTickets(tickets.filter((ticket) => ticketIsClosed(ticket.status))),
    [tickets, searchQuery],
  );

  const getTicketSubject = (ticket?: Pick<TicketItem, 'subject'> | null, maxLength = 30) => {
    const subject = ticket?.subject?.trim() || t('tickets.noSubject');
    return subject.length > maxLength ? `${subject.slice(0, maxLength)}…` : subject;
  };
  const getTicketStatusLabel = (status?: string) => {
    const normalized = normalizeStatus(status);
    if (normalized === 'unknown') {
      return t('tickets.status.unknown');
    }
    return t(`tickets.status.${normalized}`);
  };
  const getTicketIdText = (ticket?: Pick<TicketItem, 'ticket_id'> | null) => {
    if (typeof ticket?.ticket_id === 'number') {
      return `#${ticket.ticket_id}`;
    }
      return t('tickets.ticket');
  };

  const renderTicketCard = (ticket: TicketItem) => {
    const isSelected = selectedTicket?.ticket_id === ticket.ticket_id;
    const isWaiting = ticket.status === 'waiting';
    const lastMessage = ticket.messages && ticket.messages.length > 0
      ? ticket.messages[ticket.messages.length - 1]
      : null;

    return (
      <UnstyledButton
        key={ticket.ticket_id}
        aria-label={`${getTicketSubject(ticket, 100)} · ${getTicketIdText(ticket)}`}
        aria-current={isSelected ? true : undefined}
        onClick={() => openTicket(ticket.ticket_id, ticket)}
        ref={(node) => {
          ticketButtonRefs.current[ticket.ticket_id] = node;
        }}
      >
        <Card
          className={`ticket-list-item ${isSelected ? 'ticket-list-item--selected' : ''} ${isWaiting ? 'ticket-list-item--waiting' : ''}`}
          withBorder
          radius={0}
          p="xs"
          style={{
            textAlign: 'left',
            position: 'relative',
            borderColor: isSelected ? 'var(--ui-accent)' : undefined,
            background: isSelected ? 'var(--ui-accent-soft)' : undefined,
          }}
        >
          {isWaiting && (
            <Box
              style={{
                position: 'absolute',
                top: 8,
                right: 8,
                width: 8,
                height: 8,
                borderRadius: '50%',
                backgroundColor: 'var(--ui-accent)',
              }}
            />
          )}
          <Stack gap={4}>
            <Group justify="space-between" gap="xs" wrap="nowrap"><Text fw={600} size="sm" lineClamp={2}>{getTicketSubject(ticket, 100)}</Text><Badge size="xs" variant="light" color={statusColor(ticket.status)}>{getTicketStatusLabel(ticket.status)}</Badge></Group>
            {lastMessage?.message && (
              <Text size="xs" c="dimmed" lineClamp={2}>
                {lastMessage.message}
              </Text>
            )}
            <Text size="xs" c="dimmed">{getTicketIdText(ticket)} • {formatDate(ticket.updated || ticket.created)}</Text>
          </Stack>
        </Card>
      </UnstyledButton>
    );
  };

  const renderChatContent = () => {
    if (ticketLoading || !selectedTicket) {
      return (
        <Center py="xl" style={{ flex: 1 }}>
          <Loader size="md" />
        </Center>
      );
    }

    return (
      <Stack gap="sm" className="ticket-conversation" style={{ height: '100%', overflow: 'hidden' }}>
        <Group justify="space-between" align="center" className="ticket-conversation__header">
          <Group gap="xs" style={{ minWidth: 0 }}>
            <div className="ticket-chat-title"><Text size="xs" c="dimmed">Обращение {getTicketIdText(selectedTicket)}</Text><Text fw={650} size="md" lineClamp={2}>{getTicketSubject(selectedTicket, 150)}</Text></div>
            <Badge size="sm" color={statusColor(selectedTicket.status)}>{getTicketStatusLabel(selectedTicket.status)}</Badge>
          </Group>

          {!ticketIsClosed(selectedTicket.status) && (
            <Button
              size="xs"
              color="red"
              variant="light"
              onClick={closeTicket}
              loading={closing}
            >
              Вопрос решён
            </Button>
          )}
        </Group>

        {!ticketIsClosed(selectedTicket.status) && <Group justify="space-between" align="center" gap="sm" className="ticket-operator-row">
          <Text size="sm" c="dimmed" style={{ flex: 1 }}>
            {selectedTicket.responder === 'ai' ? 'Вам помогает ИИ-помощник' : 'Обращение у поддержки'}
          </Text>
          {(selectedTicket.responder !== 'human' || selectedTicket.telegram_error) && <Button
            size="sm" variant="light" fullWidth={isMobile} leftSection={<IconMessageCircle size={16} />}
            onClick={() => void changeResponder('human')} loading={changingResponder} disabled={sending}
          >{selectedTicket.telegram_error ? 'Повторить связь с оператором' : 'Связаться с оператором'}</Button>}
        </Group>}

        <ScrollArea style={{ flex: 1 }} offsetScrollbars viewportRef={messagesViewportRef}>
          <Stack gap="sm" pr="xs" ref={messagesContentRef}>
            {(selectedTicket.messages || []).map((message) => {
              const isAdmin = String(message.is_admin) === 'true' || String(message.is_admin) === '1';
              return (
                <Card
                  key={message.message_id}
                  className={`ticket-message ${isAdmin ? 'ticket-message--admin' : 'ticket-message--user'}`}
                  withBorder
                  p="sm"
                  radius="md"
                  style={{
                    alignSelf: isAdmin ? 'flex-start' : 'flex-end',
                    maxWidth: '72%',
                    background: isAdmin ? 'var(--ui-surface-soft)' : 'var(--ui-accent-soft)',
                  }}
                >
                  <Group gap={6} mb={6}>
                    <Avatar size={24} radius="xl" color={isAdmin ? 'gray' : 'blue'} src={isAdmin ? undefined : (avatarUrl || telegramPhoto || DEFAULT_AVATAR_URL)}>
                      {isAdmin ? <IconMessageCircle size={14} /> : (user?.full_name || user?.login || 'Вы').charAt(0).toUpperCase()}
                    </Avatar>
                    <Text size="xs" fw={600}>{isAdmin ? t('tickets.supportAuthor', { defaultValue: 'Поддержка' }) : t('tickets.youAuthor', { defaultValue: 'Вы' })}</Text><Text size="xs" c="dimmed">{formatDate(message.created)}</Text>
                  </Group>

                  <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}><TicketMessageText value={message.message || ''} /></Text>

                  {message.media && message.media.length > 0 && (
                    <Stack gap={6} mt="sm">
                      {message.media.map((media) => (
                        <MediaPreview
                          key={media.id}
                          media={media}
                          onPreview={(m, url) => setMediaPreview({ media: m, url })}
                          onDownload={downloadMedia}
                        />
                      ))}
                    </Stack>
                  )}
                </Card>
              );
            })}
          </Stack>
        </ScrollArea>

        {ticketIsClosed(selectedTicket.status) ? (
          <Text size="sm" c="dimmed" ta="center" py="xs">{t('tickets.ticketClosedNote')}</Text>
        ) : (
          <Stack gap="xs" className="ticket-reply-box">
            {sending && replyFiles.length > 0 && <Progress value={uploadProgress} aria-label="Передача вложения" />}
            {replyFiles.length > 0 && (
              <div className="ticket-pending-files" aria-label="Выбранные изображения">
                {replyFiles.map((file, index) => (
                  <PendingFilePreview key={`${file.name}_${index}`} file={file} disabled={sending} onRemove={() => removeReplyFile(index)} />
                ))}
              </div>
            )}

            <Box style={{ position: 'relative' }}>
              <Textarea
                placeholder="Напишите сообщение…"
                value={replyMessage}
                onChange={(event) => setReplyMessage(event.currentTarget.value.slice(0, MAX_MESSAGE_LENGTH))}
                onKeyDown={(event) => {
                  if (isMobile || event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                  event.preventDefault();
                  if (!event.repeat && !sending && (replyMessage.trim() || replyFiles.length)) void sendMessage();
                }}
                enterKeyHint={isMobile ? "enter" : "send"}
                aria-label={t('tickets.messagePlaceholder')}
                maxLength={MAX_MESSAGE_LENGTH}
                autosize
                minRows={1}
                maxRows={5}
              />
            </Box>
            <Group justify="space-between" wrap="nowrap" className="ticket-composer-actions">
              <FileButton onChange={onPickFiles} accept={IMAGE_ACCEPT} multiple>
                {(props) => <Button {...props} disabled={sending} variant="subtle" color="gray" leftSection={<IconPaperclip size={18} />} aria-label="Прикрепить изображение">Фото</Button>}
              </FileButton>
              <Button onClick={sendMessage} loading={sending} disabled={!replyMessage.trim() && replyFiles.length === 0} leftSection={<IconSend size={17} />} aria-label="Отправить сообщение">Отправить</Button>
            </Group>
            {!isMobile && <Text size="xs" c="dimmed">Enter — отправить · Shift + Enter — новая строка</Text>}

          </Stack>
        )}
      </Stack>
    );
  };

  return (
    <Stack
      className="tickets-page"
      gap="md"
      pb={isMobile ? 100 : 0}
    >
      <Group className="page-header" justify="space-between" align="center" wrap="nowrap">
        <div><span className="cabinet-breadcrumb">vBios Access · центр поддержки</span><Text component="h1" className="page-header__title" fw={700}>{t('tickets.title')}</Text><p className="page-header__description">Вопросы по доступу, оплате и настройкам — в одной переписке.</p></div>
        <Button className="ticket-hero-cta" leftSection={<IconPlus size={16} />} radius="xl" onClick={openCreate}>
          Начать диалог
        </Button>
      </Group>

      <section className="ticket-ai-hero" aria-labelledby="ticket-ai-title">
        <div className="ticket-ai-hero__copy">
          <div className="ticket-ai-hero__eyebrow"><span className="ticket-ai-hero__status" /> ПОДДЕРЖКА vBIOS ACCESS</div>
          <Text component="h2" id="ticket-ai-title" className="ticket-ai-hero__title">Помощь, которая <span>разбирается</span></Text>
          <Text className="ticket-ai-hero__description">Опишите ситуацию — продолжайте диалог здесь, прикладывайте файлы и при необходимости подключайте специалиста.</Text>
          <Group gap="xs" mt="lg" className="ticket-ai-hero__actions">
            <Button leftSection={<IconMessageCircle size={17} />} onClick={openCreate}>Задать вопрос</Button>
            <span className="ticket-ai-hero__availability"><i /> Обычно отвечаем в этом чате</span>
          </Group>
          <div className="ticket-ai-features" aria-label="Возможности поддержки">
            <div><IconSparkles size={17} /><span><b>{aiAvailable ? 'ИИ-помощник доступен' : 'Помощь команды'}</b><small>{aiAvailable ? 'можно выбрать при обращении' : 'все ответы в кабинете'}</small></span></div>
            <div><IconPaperclip size={17} /><span><b>Фото и вложения</b><small>покажите, что произошло</small></span></div>
            <div><IconHeadset size={17} /><span><b>Связь со специалистом</b><small>переключение из диалога</small></span></div>
          </div>
          <div className="ticket-ai-integrations" aria-label="Каналы поддержки">
            <span>Каналы поддержки</span>
            <b><IconMessageCircle size={14} /> Кабинет</b>
            <b><IconHeadset size={14} /> Telegram</b>
            {aiAvailable && <b><IconSparkles size={14} /> AI-помощник</b>}
          </div>
        </div>
        <div className="ticket-ai-preview" aria-label="Пример переписки с поддержкой">
          <div className="ticket-ai-preview__top"><span className="ticket-ai-preview__avatar"><IconSparkles size={18} /></span><span><b>vBios Access</b><small>Пример диалога</small></span><span className="ticket-ai-preview__dots">•••</span></div>
          <div className="ticket-ai-preview__messages">
            <div className="ticket-ai-preview__bubble ticket-ai-preview__bubble--assistant"><small>Помощник</small><span>Здравствуйте! Чем можем помочь с подпиской?</span></div>
            <div className="ticket-ai-preview__bubble ticket-ai-preview__bubble--user">Не получается подключить устройство</div>
            <div className="ticket-ai-preview__bubble ticket-ai-preview__bubble--assistant"><small>Помощник</small><span>Давайте проверим настройки. Если понадобится, подключим специалиста.</span><i className="ticket-ai-preview__cursor" /></div>
          </div>
          <div className="ticket-ai-preview__input"><span>Напишите сообщение…</span><i><IconSend size={15} /></i></div>
          <div className="ticket-ai-preview__foot"><span><IconSparkles size={13} /> Пример интерфейса</span><span>Защищённый кабинет</span></div>
        </div>
      </section>

      {tickets.length > 0 && <div className="ticket-search-bar"><TextInput leftSection={<IconSearch size={17} />} placeholder="Найти обращение" aria-label="Поиск обращений" value={searchQuery} onChange={event => setSearchQuery(event.currentTarget.value)} /><Text size="xs" c="dimmed">Открытых: {tickets.filter(ticket => !ticketIsClosed(ticket.status)).length}</Text></div>}
      {!loading && tickets.length === 0 ? (
        <Card withBorder radius="lg" p="xl">
          <Stack align="center" gap="md" py={48}>
            <ThemeIcon size={56} radius="xl" variant="light"><IconMessageCircle size={28} /></ThemeIcon>
            <Text fw={700} size="xl" ta="center">Как мы можем помочь?</Text>
            <Text c="dimmed" size="sm" ta="center" maw={430}>Расскажите, что не получается. Если есть ошибка, приложите скриншот — так будет проще разобраться.</Text>
            <Button leftSection={<IconPlus size={17} />} onClick={openCreate} size="md">Создать первое обращение</Button>
          </Stack>
        </Card>
      ) : isMobile ? (
        loading ? (
          <Center py="xl">
            <Loader size="md" />
          </Center>
        ) : activeTickets.length === 0 && closedTickets.length === 0 ? (
          <Card withBorder radius="lg" p="lg">
            <Text ta="center" c="dimmed">Ничего не найдено. Попробуйте другой запрос.</Text>
          </Card>
        ) : (
          <Stack gap="md" className="ticket-mobile-list">
            {activeTickets.length > 0 && (
              <Stack gap={0}>
                {activeTickets.map(renderTicketCard)}
              </Stack>
            )}
            {closedTickets.length > 0 && (
              <>
                <Divider label={t('tickets.closedAndArchived')} labelPosition="center" />
                <Stack gap={0}>
                  {closedTickets.map(renderTicketCard)}
                </Stack>
              </>
            )}
          </Stack>
        )
      ) : (
        <Group className="ticket-layout" align="stretch" grow={false} wrap="nowrap" style={{ height: 'calc(100dvh - 280px)', minHeight: 540 }}>
          <Card className="ticket-list-panel" withBorder radius="lg" p={0} style={{ width: 320, display: 'flex', flexDirection: 'column' }}>
            <Stack gap="0" style={{ height: '100%' }}>
              {loading ? (
                <Center py="xl" style={{ flex: 1 }}>
                  <Loader size="md" />
                </Center>
              ) : activeTickets.length === 0 && closedTickets.length === 0 ? (
                <Card withBorder radius="lg" p="lg">
                  <Text ta="center" c="dimmed">Ничего не найдено. Попробуйте другой запрос.</Text>
                </Card>
              ) : (
                <>
                  <ScrollArea style={{ flex: 1 }}>
                    <Stack gap={0}>
                      {activeTickets.map(renderTicketCard)}
                    </Stack>
                  </ScrollArea>

                  {closedTickets.length > 0 && (
                    <Box style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}>
                      <UnstyledButton
                        onClick={() => setClosedExpanded((v) => !v)}
                        style={{ width: '100%', padding: '8px 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}
                      >
                        <Text size="xs" c="dimmed" fw={500}>{t('tickets.closedAndArchived')} ({closedTickets.length})</Text>
                        {closedExpanded ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
                      </UnstyledButton>
                      <Collapse in={closedExpanded}>
                        <ScrollArea mah="40vh">
                          <Stack gap={0}>
                            {closedTickets.map(renderTicketCard)}
                          </Stack>
                        </ScrollArea>
                      </Collapse>
                    </Box>
                  )}
                </>
              )}
            </Stack>
          </Card>

          <Card className="ticket-chat-panel" withBorder radius="lg" p="md" style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            {selectedTicket ? renderChatContent() : (
              <Center style={{ flex: 1 }}>
                <Stack gap={6} align="center">
                  <ThemeIcon size={64} radius="xl" variant="light"><IconHeadset size={30} /></ThemeIcon>
                  <Text fw={650} mt="md">Вся помощь — в одной переписке</Text><Text c="dimmed" size="sm" ta="center" maw={280}>Выберите обращение слева или задайте новый вопрос.</Text>
                </Stack>
              </Center>
            )}
          </Card>
        </Group>
      )}

      <Modal
        opened={createOpen}
        onClose={() => { if (!creating) setCreateOpen(false); }}
        closeOnClickOutside={!creating} closeOnEscape={!creating} withCloseButton={!creating}
        title={<Group gap="sm" wrap="nowrap"><ThemeIcon size="lg" radius="md" variant="light"><IconMessageCircle size={20} /></ThemeIcon><Text component="span" fw={700}>{t('tickets.createTicket')}</Text></Group>}
        classNames={{ content: 'ticket-create', header: 'ticket-create__header' }}
        radius="lg"
        fullScreen={!!isMobile}
        size="md"
      >
        <Stack gap="md">
          <div className="ticket-create-hero">
            <div className="ticket-create-hero__icon"><IconHeadset size={22} /></div>
            <div>
              <Text className="ticket-create-hero__title">Поможем разобраться</Text>
              <Text size="sm" c="dimmed">Опишите вопрос и приложите скриншот, если он поможет разобраться.</Text>
            </div>
          </div>
          <div className="ticket-create-steps" aria-label="Как работает обращение">
            <span><b>01</b> Опишите вопрос</span>
            <span><b>02</b> Получите ответ ИИ</span>
            <span><b>03</b> Подключите оператора</span>
          </div>
          {(creating || sending) && <Progress value={uploadProgress} aria-label="Передача вложения" />}
          <Text className="ticket-create-note" size="xs" c="dimmed">{aiAvailable ? 'Сначала вам ответит ИИ-помощник. Кнопка «Связаться с оператором» доступна внутри обращения.' : 'Ваше обращение получит сотрудник поддержки.'}</Text>
          <div className="ticket-create-layout">
          <Stack gap="md" className="ticket-create-fields">
          <TextInput
            label={t('tickets.subject')}
            placeholder={t('tickets.subjectPlaceholder')}
            value={newSubject}
            onChange={(event) => setNewSubject(event.currentTarget.value)}
            withAsterisk
          />

          <div className="ticket-create__options">
          <Select
            label={t('tickets.ticketTypeLabel')}
            value={newType}
            onChange={(value) => {
              const type = value || 'other';
              setNewType(type);
              if (type === 'service') { setNewPaymentId(null); loadServices(); }
              if (type === 'payment') { setNewServiceId(null); loadPayments(); }
              if (type === 'other') { setNewServiceId(null); setNewPaymentId(null); }
            }}
            data={[
              { value: 'service', label: t('tickets.ticketType.service') },
              { value: 'payment', label: t('tickets.ticketType.payment') },
              { value: 'other', label: t('tickets.ticketType.other') },
            ]}
          />

          <details className="ticket-priority"><summary>Важность обращения</summary><Select
            label={t('tickets.priorityLabel')}
            value={newPriority}
            onChange={(value) => setNewPriority(value || 'normal')}
            data={[
              { value: 'low', label: t('tickets.priority.low') },
              { value: 'normal', label: t('tickets.priority.normal') },
              { value: 'high', label: t('tickets.priority.high') },
              { value: 'urgent', label: t('tickets.priority.urgent') },
            ]}
          /></details>

          </div>

          {newType === 'service' && (
            servicesLoading ? (
              <Center py="xs"><Loader size="sm" /></Center>
            ) : services.length === 0 ? (
              <Text size="sm" c="dimmed" ta="center" py="xs">{t('tickets.noServices')}</Text>
            ) : (
              <Select
                label={t('tickets.selectService')}
                placeholder={t('tickets.selectServicePlaceholder')}
                value={newServiceId}
                onChange={setNewServiceId}
                clearable
                data={services.map((service) => ({
                  value: String(service.user_service_id),
                  label: `${service.service?.name || service.name || 'Service'} #${service.user_service_id}`,
                }))}
              />
            )
          )}

          {newType === 'payment' && (
            paymentsLoading ? (
              <Center py="xs"><Loader size="sm" /></Center>
            ) : payments.length === 0 ? (
              <Text size="sm" c="dimmed" ta="center" py="xs">{t('tickets.noPayments')}</Text>
            ) : (
              <Select
                label={t('tickets.selectPayment')}
                placeholder={t('tickets.selectPaymentPlaceholder')}
                value={newPaymentId}
                onChange={(value) => {
                  setNewPaymentId(value);
                  if (value && !newSubject.trim()) {
                    const pay = payments.find((p) => String(p.id) === value);
                    if (pay) {
                      setNewSubject(`${t('tickets.ticketType.payment')} #${pay.id} — ${pay.money}₽${pay.date ? ` · ${formatDate(pay.date)}` : ''}`);
                    }
                  }
                }}
                clearable
                data={payments.map((pay) => ({
                  value: String(pay.id),
                  label: `#${pay.id} — ${pay.money}₽${pay.date ? ` · ${formatDate(pay.date)}` : ''}`,
                }))}
              />
            )
          )}

          <Textarea
            label={t('tickets.message')}
            placeholder={t('tickets.messagePlaceholder')}
            value={newMessage}
            onChange={(event) => setNewMessage(event.currentTarget.value.slice(0, MAX_MESSAGE_LENGTH))}
            maxLength={MAX_MESSAGE_LENGTH}
            autosize
            minRows={5}
          />

          <Stack gap="xs" className="ticket-create__attachments">
            {creating && <Progress value={uploadProgress} aria-label="Передача вложения" />}<Group gap="xs"><IconPaperclip size={17} /><Text size="sm" fw={600}>Вложения</Text>{newFiles.length > 0 && <Badge size="xs" variant="light">{newFiles.length}</Badge>}</Group>
            <Text size="xs" c="dimmed">JPEG, PNG, WebP или GIF — до 5 МБ на изображение.</Text>
            {newFiles.length > 0 && <div className="ticket-pending-files">{newFiles.map((file, index) => <PendingFilePreview key={`${file.name}_${index}`} file={file} onRemove={() => removeNewFile(index)} />)}</div>}
            <FileButton onChange={onPickNewFiles} accept={IMAGE_ACCEPT} multiple>
              {(props) => <Button {...props} variant="default" leftSection={<IconPlus size={16} />}>Прикрепить изображения</Button>}
            </FileButton>
          </Stack>
          </Stack>

          </div>
          <Group justify="space-between" className="ticket-create__actions"><Button variant="default" onClick={() => setCreateOpen(false)} disabled={creating}>{t('common.cancel')}</Button><Button onClick={createTicket} loading={creating} leftSection={<IconSend size={16} />}>{t('tickets.send')}</Button></Group>
        </Stack>
      </Modal>

      {isMobile && (
        <Modal
          opened={ticketOpen}
          closeOnEscape={!mediaPreview}
          trapFocus={!mediaPreview}
          onClose={() => setTicketOpen(false)}
          title="Поддержка"
          classNames={{ content: 'ticket-mobile-chat', body: 'ticket-mobile-chat__body' }}
          fullScreen
          size="xl"
        >
          {renderChatContent()}
        </Modal>
      )}

      {mediaPreview && <TicketImageViewer
        key={mediaPreview.media.id}
        media={mediaPreview.media}
        onClose={() => setMediaPreview(null)}
        onDownload={downloadMedia}
      />}
    </Stack>
  );
}

import './Pages.css';
