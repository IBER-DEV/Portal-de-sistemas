"""Cliente minimalista de OAuth2 + Google Calendar.

Igual que `requerimientos/ai_client.py`: se usa `urllib` de la librería
estándar en vez de `google-auth`/`google-api-python-client`, para no sumar
dependencias nuevas por unas pocas llamadas HTTP bien documentadas.
"""

import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request

from .models import CALENDAR_SCOPE

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo"
GOOGLE_CALENDAR_EVENTS_URL = "https://www.googleapis.com/calendar/v3/calendars/primary/events"

# openid/email/profile: identidad para el login. calendar.events: lectura y
# escritura de eventos (no gestión completa del calendario) — ver CALENDAR_SCOPE.
SCOPES = f"openid email profile {CALENDAR_SCOPE}"

# Igual que en ai_client.py: solo se reintenta ante fallas transitorias.
CODIGOS_REINTENTABLES = {429, 500, 502, 503, 504}
INTENTOS_POR_DEFECTO = 3
ESPERA_BASE_SEGUNDOS = 2


class GoogleAuthError(Exception):
    """Falla de configuración, credenciales inválidas, o consentimiento rechazado."""


class GoogleCalendarError(Exception):
    """Falla llamando a la Calendar API (token expirado/revocado, red, etc.)."""


def _credenciales_oauth() -> tuple[str, str, str]:
    client_id = os.getenv("GOOGLE_CLIENT_ID")
    client_secret = os.getenv("GOOGLE_CLIENT_SECRET")
    redirect_uri = os.getenv("GOOGLE_REDIRECT_URI")
    if not client_id or not client_secret or not redirect_uri:
        raise GoogleAuthError(
            "GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET/GOOGLE_REDIRECT_URI no están configurados "
            "en el entorno del backend. Agréguelos a backend/.env para habilitar el login con Google."
        )
    return client_id, client_secret, redirect_uri


def build_authorization_url(state: str) -> str:
    client_id, _secret, redirect_uri = _credenciales_oauth()
    # access_type=offline + prompt=consent: sin esto Google solo reenvía un
    # refresh_token la primera vez que la persona autoriza la app; forzándolo
    # se garantiza que cada login deje un refresh_token utilizable.
    params = {
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": SCOPES,
        "access_type": "offline",
        "prompt": "consent",
        "include_granted_scopes": "true",
        "state": state,
    }
    return f"{GOOGLE_AUTH_URL}?{urllib.parse.urlencode(params)}"


def _post_form(url: str, data: dict) -> dict:
    body = urllib.parse.urlencode(data).encode("utf-8")
    req = urllib.request.Request(
        url, data=body, headers={"Content-Type": "application/x-www-form-urlencoded"}, method="POST"
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detalle = exc.read().decode("utf-8", errors="ignore")
        raise GoogleAuthError(f"Google respondió con error {exc.code} al intercambiar el token: {detalle}") from exc
    except urllib.error.URLError as exc:
        raise GoogleAuthError(f"No se pudo conectar con Google: {exc.reason}") from exc


def exchange_code_for_tokens(code: str) -> dict:
    client_id, client_secret, redirect_uri = _credenciales_oauth()
    return _post_form(
        GOOGLE_TOKEN_URL,
        {
            "code": code,
            "client_id": client_id,
            "client_secret": client_secret,
            "redirect_uri": redirect_uri,
            "grant_type": "authorization_code",
        },
    )


def refresh_access_token(refresh_token: str) -> dict:
    client_id, client_secret, _redirect_uri = _credenciales_oauth()
    return _post_form(
        GOOGLE_TOKEN_URL,
        {
            "refresh_token": refresh_token,
            "client_id": client_id,
            "client_secret": client_secret,
            "grant_type": "refresh_token",
        },
    )


def fetch_userinfo(access_token: str) -> dict:
    req = urllib.request.Request(GOOGLE_USERINFO_URL, headers={"Authorization": f"Bearer {access_token}"})
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detalle = exc.read().decode("utf-8", errors="ignore")
        raise GoogleAuthError(f"Google respondió con error {exc.code} al leer el perfil: {detalle}") from exc
    except urllib.error.URLError as exc:
        raise GoogleAuthError(f"No se pudo conectar con Google: {exc.reason}") from exc


def _normalizar_evento(item: dict) -> dict:
    inicio = item.get("start", {})
    return {
        "id": item.get("id", ""),
        "title": item.get("summary", "(Sin título)"),
        "start": inicio.get("dateTime") or inicio.get("date", ""),
        "location": item.get("location", ""),
        "hangoutLink": item.get("hangoutLink", ""),
        "attendees": [a.get("email", "") for a in item.get("attendees", []) if a.get("email")],
    }


def fetch_upcoming_events(
    access_token: str, *, max_results: int = 10, timeout: int = 15, intentos: int = INTENTOS_POR_DEFECTO
) -> list:
    params = urllib.parse.urlencode(
        {
            "timeMin": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime()),
            "orderBy": "startTime",
            "singleEvents": "true",
            "maxResults": max_results,
        }
    )
    url = f"{GOOGLE_CALENDAR_EVENTS_URL}?{params}"
    headers = {"Authorization": f"Bearer {access_token}"}

    ultimo_error: GoogleCalendarError | None = None
    for intento in range(1, intentos + 1):
        req = urllib.request.Request(url, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            return [_normalizar_evento(item) for item in data.get("items", [])]
        except urllib.error.HTTPError as exc:
            detalle = exc.read().decode("utf-8", errors="ignore")
            if exc.code not in CODIGOS_REINTENTABLES:
                raise GoogleCalendarError(f"Google Calendar respondió con error {exc.code}: {detalle}") from exc
            ultimo_error = GoogleCalendarError(f"Google Calendar respondió con error {exc.code} (temporal): {detalle}")
        except urllib.error.URLError as exc:
            ultimo_error = GoogleCalendarError(f"No se pudo conectar con Google Calendar: {exc.reason}")
        except (TimeoutError, json.JSONDecodeError) as exc:
            ultimo_error = GoogleCalendarError(f"Google Calendar tardó demasiado o devolvió una respuesta inválida: {exc}")

        if intento < intentos:
            time.sleep(ESPERA_BASE_SEGUNDOS * intento)

    raise ultimo_error
