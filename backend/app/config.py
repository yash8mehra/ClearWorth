from functools import lru_cache
from typing import Literal

from pydantic import SecretStr, model_validator
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    """Configuration, read only from environment variables."""

    database_url: str
    redis_url: str = "redis://localhost:6379/0"

    # Comma-separated Fernet keys. The first encrypts; all of them can decrypt, so a
    # key is rotated by putting the new one in front.
    token_encryption_keys: SecretStr

    cookie_secure: bool = True
    session_days: int = 14
    # Interactive API documentation. Off by default, because it runs scripts from a CDN.
    api_docs: bool = False

    # For each visitor's address.
    signups_per_hour: int = 20

    plaid_client_id: str = ""
    # For real banks. The sandbox has a secret of its own, which isn't used.
    plaid_production_secret: SecretStr = SecretStr("")

    # The address people open the site at. Links in emails start with it.
    site_url: str = "http://localhost:8080"

    # Any email service that offers SMTP. Without a host no email is sent, and signing up works
    # without one.
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_security: Literal["starttls", "tls", "none"] = "starttls"
    smtp_username: str = ""
    smtp_password: SecretStr = SecretStr("")
    # Such as "ClearWorth <hello@clearworth.example>".
    mail_from: str = ""

    @model_validator(mode="after")
    def check_email(self) -> "Settings":
        if self.smtp_host and not self.mail_from:
            raise ValueError("SMTP_HOST also needs MAIL_FROM.")
        if self.smtp_username and self.smtp_security == "none":
            raise ValueError("SMTP_SECURITY=none would send SMTP_PASSWORD without encryption.")
        return self

    @model_validator(mode="after")
    def check_plaid_keys(self) -> "Settings":
        # A client ID alone is fine, because it is the same for Plaid's sandbox.
        if self.plaid_production_secret.get_secret_value() and not self.plaid_client_id:
            raise ValueError("PLAID_PRODUCTION_SECRET also needs PLAID_CLIENT_ID.")
        return self

    @property
    def can_send_email(self) -> bool:
        return bool(self.smtp_host)

    @property
    def can_connect_banks(self) -> bool:
        """Without Plaid's keys, accounts can only be added by hand and filled from files."""
        return bool(self.plaid_production_secret.get_secret_value())


@lru_cache
def get_settings() -> Settings:
    return Settings()
