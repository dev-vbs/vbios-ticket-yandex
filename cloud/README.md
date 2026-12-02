# vBios Cloud

Сервис управления организациями, лицензиями и тарифами для коммерческого размещения SHM.

## Запуск

```bash
cd cloud
npm ci
export CLOUD_DB_HOST=mysql CLOUD_DB_USER=webface CLOUD_DB_PASSWORD='...' CLOUD_DB_NAME=webface
export CLOUD_JWT_SECRET="$(openssl rand -hex 32)"
mysql -h "$CLOUD_DB_HOST" -u "$CLOUD_DB_USER" -p "$CLOUD_DB_NAME" < sql/001_cloud.sql
npm start
```

Порт по умолчанию `8095`.

## API

`GET /health`, `POST /v1/auth/register`, `POST /v1/auth/login`, `GET /v1/organization`, `GET /v1/plans`, `POST /v1/licenses`.

Пароли и токены не записываются в логи. Платёжный провайдер подключается отдельным webhook-адаптером после выбора ЮKassa, Prodamus или Robokassa.
