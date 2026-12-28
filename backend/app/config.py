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

    # Whether people can make an account. Demo accounts don't depend on this.
    signups_open: bool = True
    # For each visitor's address.
    signups_per_hour: int = 20
    demos_per_hour: int = 10

    plaid_client_id: str = ""
    plaid_secret: SecretStr = SecretStr("")

    @model_validator(mode="after")
    def check_plaid_keys(self) -> "Settings":
        if bool(self.plaid_client_id) != bool(self.plaid_secret.get_secret_value()):
            raise ValueError("Set both PLAID_CLIENT_ID and PLAID_SECRET, or neither.")
        return self

    @property
    def bank_provider(self) -> str:
        """New connections use Plaid when its keys are set, and the demo bank otherwise."""
        return "plaid" if self.plaid_client_id else "demo"


@lru_cache
def get_settings() -> Settings:
    return Settings()
