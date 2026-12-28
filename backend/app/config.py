from functools import lru_cache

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

    @model_validator(mode="after")
    def check_plaid_keys(self) -> "Settings":
        # A client ID alone is fine, because it is the same for Plaid's sandbox.
        if self.plaid_production_secret.get_secret_value() and not self.plaid_client_id:
            raise ValueError("PLAID_PRODUCTION_SECRET also needs PLAID_CLIENT_ID.")
        return self

    @property
    def can_connect_banks(self) -> bool:
        """Without Plaid's keys, accounts can only be added by hand and filled from files."""
        return bool(self.plaid_production_secret.get_secret_value())


@lru_cache
def get_settings() -> Settings:
    return Settings()
