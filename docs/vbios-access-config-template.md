# Шаблон оформления личного кабинета vBios Access

В этом проекте бренд и юридические ссылки кабинета задаются публичными настройками клиента, а не SHM-шаблоном `config.main`. В Docker-установке заполните корневой `.env` рядом с `docker-compose.yml`, затем пересоздайте клиентский контейнер.

```dotenv
APP_NAME=vBios Access
APP_DESCRIPTION=Защищённый доступ, подписка и поддержка в одном личном кабинете
DEFAULT_LANGUAGE=ru

# Публикуйте собственные документы vBios Access на HTTPS и указывайте их адреса.
PUBLIC_OFFER_URL=https://<ваш-домен>/documents/offer
TERMS_OF_USE_URL=https://<ваш-домен>/documents/terms
PRIVACY_POLICY_URL=https://<ваш-домен>/documents/privacy
PERSONAL_DATA_CONSENT_URL=https://<ваш-домен>/documents/consent
RETURN_POLICY_URL=https://<ваш-домен>/documents/refund

# Необязательные контакты поддержки
SUPPORT_LINK=https://t.me/<ваш-аккаунт-поддержки>
CONTACT_EMAIL=<адрес-поддержки>
CONTACT_PHONE=
```

После публикации примените настройки:

```sh
docker compose up -d --force-recreate client
```

Ссылки с пустыми значениями не показываются. Ссылки на PDF открываются в просмотрщике кабинета, остальные — в новой вкладке. Перед публикацией самостоятельно заполните документы реквизитами и условиями именно вашего сервиса. Примеры Sigma VPN — только ориентир по структуре, использовать их как действующие документы vBios Access нельзя.

Для локальной Vite-сборки используйте аналогичные переменные с префиксом `VITE_` из `client/.env.example` и перезапустите сборку.
