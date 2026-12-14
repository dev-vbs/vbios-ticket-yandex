import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { IconArrowLeft, IconArrowUpRight, IconFileText, IconPrinter, IconRefresh, IconScale, IconShieldCheck, IconShieldLock, IconUserCheck } from '@tabler/icons-react';
import { config } from '../config';
import './LegalDocuments.css';

type DocumentSlug = 'offer' | 'terms' | 'privacy' | 'consent' | 'refund';
type LegalSection = { title: string; paragraphs?: string[]; bullets?: string[] };
type LegalDocument = { title: string; shortTitle: string; summary: string; updated_at?: string; draft?: number; sections: LegalSection[] };

const documentMeta = {
  offer: { Icon: IconScale, shortTitle: "Оферта" },
  terms: { Icon: IconFileText, shortTitle: "Условия" },
  privacy: { Icon: IconShieldLock, shortTitle: "Конфиденциальность" },
  consent: { Icon: IconUserCheck, shortTitle: "Согласие на обработку данных" },
  refund: { Icon: IconRefresh, shortTitle: "Возвраты" },
};

const documentOrder: DocumentSlug[] = ['offer', 'terms', 'privacy', 'consent', 'refund'];

function slugFromPath(pathname: string): DocumentSlug | null {
  const segments = pathname.split('/').filter(Boolean);
  const slug = segments[segments.length - 1];
  return slug && documentOrder.some(item => item === slug) ? slug as DocumentSlug : null;
}

export default function LegalDocuments() {
  const location = useLocation();
  const slug = slugFromPath(location.pathname);
  const [documents, setDocuments] = useState<Partial<Record<DocumentSlug, LegalDocument>>>({});
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const activeDocument = slug ? documents[slug] : null;

  useEffect(() => {
    const controller = new AbortController();
    void fetch('/shm/v1/system/documents', { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error('Documents request failed');
      const body = await response.json();
      const payload = body.data ?? body;
      setDocuments((Array.isArray(payload) ? payload[0] : payload) ?? {});
      setStatus('ready');
    }).catch(() => {
      if (!controller.signal.aborted) setStatus('error');
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    window.document.title = `${activeDocument?.title || 'Документы'} — ${config.APP_NAME}`;
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [activeDocument?.title]);

  if (!slug || !activeDocument) {
    return <main className="legal-page" data-theme="dark"><section className="legal-page__not-found"><h1>{!slug ? 'Документ не найден' : status === 'loading' ? 'Загрузка документа…' : status === 'error' ? 'Не удалось загрузить документ' : 'Документ пока не опубликован'}</h1><Link to="/">Вернуться в кабинет</Link></section></main>;
  }

  const DocumentIcon = documentMeta[slug].Icon;

  return (
    <div className="legal-page" data-theme="dark">
      <a className="legal-page__skip" href="#legal-content">Перейти к документу</a>
      <header className="legal-page__header">
        <Link to="/" className="legal-page__brand" aria-label={`${config.APP_NAME} — кабинет`}>
          {config.LOGO_URL && <img src={config.LOGO_URL} alt="" />}
          <span>{config.APP_NAME}</span>
        </Link>
        <Link to="/" className="legal-page__back"><IconArrowLeft size={16} aria-hidden="true" /> В личный кабинет</Link>
      </header>

      <main className="legal-page__main" id="legal-content">
        <div className="legal-page__intro">
          <div className="legal-page__breadcrumb"><Link to="/">{config.APP_NAME}</Link><span>/</span><span>Документы</span></div>
          <div className="legal-page__title-row">
            <span className="legal-page__title-icon"><DocumentIcon size={23} aria-hidden="true" /></span>
            <div><p className="legal-page__eyebrow">ДОКУМЕНТЫ СЕРВИСА</p><h1>{activeDocument.title}</h1></div>
          </div>
          <p className="legal-page__summary">{activeDocument.summary}</p>
          {activeDocument.updated_at && <div className="legal-page__updated">Редакция от <strong>{activeDocument.updated_at}</strong></div>}
        </div>

        {!!activeDocument.draft && <div className="legal-page__notice" role="note">
          <IconShieldCheck size={19} aria-hidden="true" />
          <p><strong>Шаблон для настройки сервиса.</strong> До публикации заполните выделенные поля, проверьте соответствие реальным процессам vBios Access и применимому законодательству.</p>
        </div>}

        <div className="legal-page__body">
          <nav className="legal-page__nav" aria-label="Документы сервиса">
            <p>ДОКУМЕНТЫ</p>
            {documentOrder.map((item) => {
              const ItemIcon = documentMeta[item].Icon;
              return <Link key={item} to={`/documents/${item}`} aria-current={item === slug ? 'page' : undefined} className={item === slug ? 'is-active' : ''}><ItemIcon size={16} aria-hidden="true" /><span>{documents[item]?.shortTitle || documentMeta[item].shortTitle}</span><IconArrowUpRight className="legal-page__nav-arrow" size={14} aria-hidden="true" /></Link>;
            })}
          </nav>

          <article className="legal-page__article">
            {activeDocument.sections.map((section, index) => {
              const id = `section-${index + 1}`;
              return (
                <section key={section.title} id={id} className="legal-page__section">
                  <span className="legal-page__section-number">{String(index + 1).padStart(2, '0')}</span>
                  <div><h2>{section.title}</h2>{section.paragraphs?.map((paragraph, paragraphIndex) => <p key={paragraphIndex}>{paragraph}</p>)}{section.bullets && <ul>{section.bullets.map((bullet) => <li key={bullet}>{bullet}</li>)}</ul>}</div>
                </section>
              );
            })}
            <div className="legal-page__article-footer">
              <span><IconShieldLock size={16} aria-hidden="true" /> {config.APP_NAME}</span>
              <button type="button" onClick={() => window.print()}><IconPrinter size={16} aria-hidden="true" /> Распечатать</button>
            </div>
          </article>
        </div>
      </main>

      <footer className="legal-page__footer">
        <span>© {new Date().getFullYear()} {config.APP_NAME}</span>
        <span>{config.CONTACT_EMAIL ? <a href={`mailto:${config.CONTACT_EMAIL}`}>{config.CONTACT_EMAIL}</a> : null}</span>
        {config.SUPPORT_LINK && <a href={config.SUPPORT_LINK} target="_blank" rel="noopener noreferrer">Поддержка <IconArrowUpRight size={13} aria-hidden="true" /></a>}
      </footer>
    </div>
  );
}
