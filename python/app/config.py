from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file='.env', env_file_encoding='utf-8', extra='ignore')

    app_name: str = 'MooDuSh OpenEdu Бэкенд'
    app_env: str = 'development'
    app_host: str = '0.0.0.0'
    app_port: int = 8000

    database_host: str = Field(default='postgres', alias='DATABASE_HOST')
    database_port: int = Field(default=5432, alias='DATABASE_PORT')
    database_name: str = Field(default='paramext', alias='DATABASE_NAME')
    database_user: str = Field(default='paramext', alias='DATABASE_USER')
    database_password: str = Field(default='paramext', alias='DATABASE_PASSWORD')
    database_min_connections: int = Field(default=4, alias='DATABASE_MIN_CONNECTIONS')
    database_max_connections: int = Field(default=40, alias='DATABASE_MAX_CONNECTIONS')
    database_repair_interval_seconds: int = Field(default=300, alias='DATABASE_REPAIR_INTERVAL_SECONDS')

    trusted_proxy_cidrs: str = Field('10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,127.0.0.1/32,::1/128', alias='TRUSTED_PROXY_CIDRS')
    api_bearer_token: str = Field(default='', alias='API_BEARER_TOKEN')
    api_token: str = Field(default='', alias='API_TOKEN')
    admin_token: str = Field(default='changeme-admin-token', alias='ADMIN_TOKEN')
    admin_secret_key: str = Field(default='change-me-admin-secret', alias='ADMIN_SECRET_KEY')

    bot_link: str = Field(default='', alias='BOT_LINK')

    telegram_bot_token: str = Field(default='', alias='TELEGRAM_BOT_TOKEN')
    telegram_chat_id: str = Field(default='', alias='TELEGRAM_CHAT_ID')
    telegram_topic_id: int = Field(default=0, alias='TELEGRAM_TOPIC_ID')
    telegram_proxy_url: str = Field(default='', alias='TELEGRAM_PROXY_URL')

    extension_project_version: str = Field(default='', alias='EXTENSION_PROJECT_VERSION')
    extension_latest_version: str = Field(default='3.5.1', alias='EXTENSION_LATEST_VERSION')
    extension_release_url: str = Field(default='', alias='EXTENSION_RELEASE_URL')
    extension_repository_url: str = Field(default='', alias='EXTENSION_REPOSITORY_URL')
    extension_required_version: str = Field(default='', alias='EXTENSION_REQUIRED_VERSION')
    extension_known_build_ids: str = Field(default='', alias='EXTENSION_KNOWN_BUILD_IDS')
    openedu_known_parser_versions: str = Field(default='', alias='OPENEDU_KNOWN_PARSER_VERSIONS')
    lms_v3_enabled: bool = Field(True, alias='LMS_V3_ENABLED')
    lms_v3_max_batch_items: int = Field(50, ge=1, le=50, alias='LMS_V3_MAX_BATCH_ITEMS')
    lms_v3_max_body_bytes: int = Field(262144, ge=1, alias='LMS_V3_MAX_BODY_BYTES')
    lms_v3_rate_limit_per_minute: int = Field(240, ge=1, alias='LMS_V3_RATE_LIMIT_PER_MINUTE')
    lms_v3_site_rate_limit_per_minute: int = Field(3000, ge=1, alias='LMS_V3_SITE_RATE_LIMIT_PER_MINUTE')
    lms_v3_signing_secret: str = Field('', alias='LMS_V3_SIGNING_SECRET')
    v2_rate_limit_per_minute: int = Field(default=240, alias='V2_RATE_LIMIT_PER_MINUTE')
    extension_events_rate_limit_per_minute: int = Field(default=60, alias='EXTENSION_EVENTS_RATE_LIMIT_PER_MINUTE')
    unknown_tasks_rate_limit_per_minute: int = Field(default=30, alias='UNKNOWN_TASKS_RATE_LIMIT_PER_MINUTE')
    apply_events_rate_limit_per_minute: int = Field(default=60, alias='APPLY_EVENTS_RATE_LIMIT_PER_MINUTE')
    trusted_proxy_ips: str = Field(default='', alias='TRUSTED_PROXY_IPS')
    client_logs_retention_days: int = Field(default=30, alias='CLIENT_LOGS_RETENTION_DAYS')
    parse_reports_retention_days: int = Field(default=30, alias='PARSE_REPORTS_RETENTION_DAYS')


settings = Settings()
