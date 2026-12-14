import { Group, Text, Stack, Paper, Button } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { IconArrowUpRight, IconShieldLock } from '@tabler/icons-react';
import { config } from '../config';
import { useLegalDocuments } from '../hooks/useLegalDocuments';
import { documentIcons } from './documentIcons';
import './LegalLinks.css';

export function LegalLinks() {
  const { t } = useTranslation();
  const { entries, status, retry } = useLegalDocuments();
  const contacts = [
    config.CONTACT_EMAIL && { href: 'mailto:' + config.CONTACT_EMAIL, label: config.CONTACT_EMAIL },
    config.CONTACT_PHONE && { href: 'tel:' + config.CONTACT_PHONE, label: config.CONTACT_PHONE },
  ];

  return (
    <Stack gap="sm" className="legal-center">
      <Paper className="legal-center__panel" withBorder>
        <div className="legal-center__heading">
          <Text component="h2" fw={700}>Документы {config.APP_NAME}</Text>
          <IconShieldLock size={20} aria-hidden="true" />
        </div>
        {!entries.length && (
          <Group gap="xs" role="status">
            <Text className="legal-center__status" size="sm">{status === 'loading' ? 'Загружаем документы…' : status === 'error' ? 'Не удалось загрузить документы' : 'Документы пока не добавлены'}</Text>
            {status === 'error' && <Button size="compact-xs" variant="light" onClick={retry}>Повторить</Button>}
          </Group>
        )}
        <div className="legal-center__grid">
          {entries.map(({ slug, href, document }) => {
            const Icon = documentIcons[slug];
            return (
              <Link key={slug} className="legal-document" to={href}>
                <span className="legal-document__icon"><Icon size={20} aria-hidden="true" /></span>
                <span className="legal-document__copy">
                  <b>{document.title}</b>
                  {document.summary && <small>{document.summary}</small>}
                  {(document.updated_at || !!document.draft) && <small>{document.draft ? 'Черновик' : 'Редакция от ' + document.updated_at}</small>}
                </span>
                <IconArrowUpRight className="legal-document__arrow" size={16} aria-hidden="true" />
              </Link>
            );
          })}
        </div>
      </Paper>
      {contacts.some(Boolean) && (
        <Group justify="center" gap="md" wrap="wrap" py="xs">
          <Text size="xs" c="dimmed">{t('common.contacts')}</Text>
          {contacts.map(link => link && <Text key={link.href} component="a" href={link.href} size="xs" c="dimmed" td="underline">{link.label}</Text>)}
        </Group>
      )}
    </Stack>
  );
}
