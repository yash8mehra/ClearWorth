"""Sends email through any service that offers SMTP, which nearly all of them do."""

import smtplib
import ssl
from email.message import EmailMessage

from app.config import get_settings

TIMEOUT_SECONDS = 20


class MailError(Exception):
    """Says what kind of failure it was, without the address that a mail server repeats."""


def send(to: str, subject: str, body: str) -> None:
    settings = get_settings()
    message = EmailMessage()
    message["From"] = settings.mail_from
    message["To"] = to
    message["Subject"] = subject
    message.set_content(body)
    server = (settings.smtp_host, settings.smtp_port)
    try:
        if settings.smtp_security == "tls":
            context = ssl.create_default_context()
            connection = smtplib.SMTP_SSL(*server, timeout=TIMEOUT_SECONDS, context=context)
        else:
            connection = smtplib.SMTP(*server, timeout=TIMEOUT_SECONDS)
        with connection as smtp:
            if settings.smtp_security == "starttls":
                smtp.starttls(context=ssl.create_default_context())
            if settings.smtp_username:
                smtp.login(settings.smtp_username, settings.smtp_password.get_secret_value())
            smtp.send_message(message)
    except (smtplib.SMTPException, OSError) as error:
        raise MailError(type(error).__name__) from None
