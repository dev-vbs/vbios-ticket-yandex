import { useState } from 'react';
import type { MouseEvent } from 'react';
import { Group, Text, Stack, Paper } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { config } from '../config';
import DocumentModal from './DocumentModal';
import { IconArrowUpRight, IconFileText, IconRefresh, IconScale, IconShieldLock, IconUserCheck } from '@tabler/icons-react';
import './LegalLinks.css';

function isPdf(value: string) {
  return value.toLowerCase().endsWith('.pdf');
}

export function LegalLinks() {
  const { t } = useTranslation();
  const [docUrl, setDocUrl] = useState<string | null>(null);
  const [docTitle, setDocTitle] = useState('');

  const legalLinks = [
    { href: config.PUBLIC_OFFER_URL, label: 'Публичная оферта', description: 'Условия договора и предоставления доступа.', Icon: IconScale },
    { href: config.TERMS_OF_USE_URL, label: 'Условия использования', description: 'Правила пользования подпиской и сервисом.', Icon: IconFileText },
    { href: config.PRIVACY_POLICY_URL, label: 'Политика конфиденциальности', description: 'Как используются данные подписки, оплаты и поддержки.', Icon: IconShieldLock },
    { href: config.PERSONAL_DATA_CONSENT_URL, label: 'Согласие на обработку данных', description: 'Условия обработки персональных данных.', Icon: IconUserCheck },
    { href: config.RETURN_POLICY_URL, label: 'Политика возврата', description: 'Порядок рассмотрения запроса на возврат.', Icon: IconRefresh },
    ...(config.USER_AGREEMENT_URL ? [{ href: config.USER_AGREEMENT_URL, label: t('common.userAgreement'), description: 'Дополнительные условия использования кабинета.', Icon: IconFileText }] : []),
  ].filter((link) => Boolean(link.href));

  const contactLinks = [
    config.CONTACT_EMAIL ? { href: `mailto:${config.CONTACT_EMAIL}`, label: config.CONTACT_EMAIL } : null,
    config.CONTACT_PHONE ? { href: `tel:${config.CONTACT_PHONE}`, label: config.CONTACT_PHONE } : null,
  ].filter(Boolean) as { href: string; label: string }[];

  const hasContacts = contactLinks.length > 0;
  const hasLegal = legalLinks.length > 0;

  if (!hasLegal && !hasContacts) return null;

  return (
    <>
      <DocumentModal
        opened={!!docUrl}
        onClose={() => setDocUrl(null)}
        url={docUrl || ''}
        title={docTitle}
      />
      <Stack gap="sm" className="legal-center">
        {hasLegal && (
          <Paper className="legal-center__panel" withBorder>
            <div className="legal-center__heading">
              <div><Text fw={700} size="sm">Документы {config.APP_NAME}</Text><Text size="xs" c="dimmed">Условия сервиса, платежей и защиты данных</Text></div>
              <IconShieldLock size={20} aria-hidden="true" />
            </div>
            <div className="legal-center__grid">
              {legalLinks.map(({ href, label, description, Icon }) => {
                const openDocument = (event: MouseEvent<HTMLAnchorElement>) => {
                  if (!isPdf(href)) return;
                  event.preventDefault();
                  setDocTitle(label);
                  setDocUrl(href);
                };
                return (
                  <a
                    key={href}
                    className="legal-document"
                    href={href}
                    target={isPdf(href) ? undefined : '_blank'}
                    rel={isPdf(href) ? undefined : 'noopener noreferrer'}
                    onClick={openDocument}
                  >
                    <span className="legal-document__icon"><Icon size={17} /></span>
                    <span className="legal-document__copy"><b>{label}</b><small>{description}</small></span>
                    <IconArrowUpRight className="legal-document__arrow" size={15} />
                  </a>
                );
              })}
            </div>
          </Paper>
        )}
        {hasContacts && (
          <Group justify="center" gap="md" wrap="wrap" py="xs">
            <Text size="xs" c="dimmed">{t('common.contacts')}:</Text>
            {contactLinks.map((link) => (
              <Text
                key={link.href}
                component="a"
                href={link.href}
                size="xs"
                c="dimmed"
                td="underline"
              >
                {link.label}
              </Text>
            ))}
          </Group>
        )}
      </Stack>
    </>
  );
}
