import os
import secrets
from datetime import timedelta

from django.contrib.auth import login as auth_login
from django.contrib.auth import logout as auth_logout
from django.contrib.auth.models import User
from django.http import HttpResponseRedirect
from django.middleware.csrf import get_token
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from catalogs.models import Colaborador

from . import google_client
from .google_client import GoogleAuthError, GoogleCalendarError
from .models import GoogleProfile

# El callback lo invoca Google navegando el navegador DIRECTO al backend
# (no pasa por el proxy de Vite), así que la redirección final tiene que
# apuntar a una URL absoluta del frontend, no a una ruta relativa: una ruta
# relativa como "/" resolvería contra el propio origen del backend
# (localhost:8000), que no sirve la SPA — de ahí el 404.
FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:3000")


def google_login_redirect(request):
    """Vista Django simple (no DRF): redirige a la pantalla de consentimiento de Google.

    No requiere autenticación por definición (es el punto de entrada para
    autenticarse), así que no pasa por el permiso IsAuthenticated de DRF —
    de hecho ni siquiera es una vista DRF.
    """
    state = secrets.token_urlsafe(32)
    request.session["oauth_state"] = state
    try:
        url = google_client.build_authorization_url(state)
    except GoogleAuthError:
        return HttpResponseRedirect(f"{FRONTEND_URL}?auth_error=config")
    return HttpResponseRedirect(url)


def google_callback(request):
    """Callback de Google: intercambia el código, valida el acceso y abre sesión."""
    state = request.GET.get("state")
    expected_state = request.session.pop("oauth_state", None)
    if not state or state != expected_state:
        return HttpResponseRedirect(f"{FRONTEND_URL}?auth_error=state")

    code = request.GET.get("code")
    if not code:
        return HttpResponseRedirect(f"{FRONTEND_URL}?auth_error=denied")

    try:
        tokens = google_client.exchange_code_for_tokens(code)
        userinfo = google_client.fetch_userinfo(tokens.get("access_token", ""))
    except GoogleAuthError:
        return HttpResponseRedirect(f"{FRONTEND_URL}?auth_error=google")

    email = (userinfo.get("email") or "").strip()
    colaborador = Colaborador.objects.filter(email__iexact=email, active=True).first()
    if not colaborador:
        # No se crea ningún User/GoogleProfile: solo colaboradores activos
        # ya registrados en el catálogo pueden usar la herramienta.
        return HttpResponseRedirect(f"{FRONTEND_URL}?auth_error=not_authorized")

    user, _ = User.objects.get_or_create(
        username=email, defaults={"email": email, "first_name": (userinfo.get("given_name") or "")[:150]}
    )

    # Si Google no reenvía un refresh_token en este login (puede pasar aunque
    # se pida prompt=consent), conservar el que ya estaba guardado en vez de
    # borrarlo con un valor vacío.
    perfil_existente = GoogleProfile.objects.filter(user=user).first()
    refresh_token = tokens.get("refresh_token") or (perfil_existente.refresh_token if perfil_existente else "")
    expires_in = tokens.get("expires_in", 3600)

    GoogleProfile.objects.update_or_create(
        user=user,
        defaults={
            "colaborador": colaborador,
            "google_sub": userinfo.get("sub", ""),
            "access_token": tokens.get("access_token", ""),
            "refresh_token": refresh_token,
            "token_expiry": timezone.now() + timedelta(seconds=expires_in),
            "granted_scopes": tokens.get("scope", ""),
        },
    )

    auth_login(request, user)
    return HttpResponseRedirect(FRONTEND_URL)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def me(request):
    # Garantiza que la cookie csrftoken quede seteada desde el primer request
    # autenticado, antes de que el frontend necesite hacer su primer POST.
    get_token(request)

    profile = getattr(request.user, "google_profile", None)
    colaborador = profile.colaborador if profile else None
    return Response(
        {
            "email": request.user.email,
            "name": colaborador.name if colaborador else (request.user.get_full_name() or request.user.username),
            "colaborador": (
                {
                    "id": str(colaborador.id),
                    "name": colaborador.name,
                    "role": colaborador.role,
                    "area": colaborador.area.name if colaborador.area else None,
                }
                if colaborador
                else None
            ),
            "hasCalendarAccess": profile.has_calendar_access if profile else False,
        }
    )


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def logout_view(request):
    auth_logout(request)
    return Response(status=status.HTTP_204_NO_CONTENT)


class CalendarReauthRequired(Exception):
    """Señal interna: no hay token de Calendar utilizable, hace falta reconectar."""


def _access_token_vigente(user) -> str:
    """Devuelve un access_token listo para usar, refrescándolo si ya expiró.

    Centraliza la lógica que antes vivía solo en `calendar_eventos`, ahora
    compartida también por crear/editar/eliminar eventos.
    """
    profile = getattr(user, "google_profile", None)
    if not profile or not profile.has_calendar_access:
        raise CalendarReauthRequired

    if profile.token_expiry > timezone.now():
        return profile.access_token

    if not profile.refresh_token:
        raise CalendarReauthRequired
    try:
        tokens = google_client.refresh_access_token(profile.refresh_token)
    except GoogleAuthError:
        raise CalendarReauthRequired

    access_token = tokens.get("access_token", "")
    profile.access_token = access_token
    profile.token_expiry = timezone.now() + timedelta(seconds=tokens.get("expires_in", 3600))
    profile.save(update_fields=["access_token", "token_expiry", "updated_at"])
    return access_token


def _reauth_required_response():
    return Response({"code": "calendar_reauth_required"}, status=status.HTTP_409_CONFLICT)


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def calendar_eventos(request):
    try:
        access_token = _access_token_vigente(request.user)
    except CalendarReauthRequired:
        return _reauth_required_response()

    if request.method == "POST":
        payload = request.data
        if not payload.get("title") or not payload.get("start") or not payload.get("end"):
            return Response({"detail": "title, start y end son obligatorios."}, status=status.HTTP_400_BAD_REQUEST)
        try:
            evento = google_client.create_event(
                access_token,
                title=payload["title"],
                start=payload["start"],
                end=payload["end"],
                description=payload.get("description", ""),
                location=payload.get("location", ""),
                attendees=payload.get("attendees"),
            )
        except GoogleCalendarError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)
        return Response(evento, status=status.HTTP_201_CREATED)

    try:
        eventos = google_client.fetch_upcoming_events(access_token)
    except GoogleCalendarError as exc:
        return Response({"detail": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)
    return Response(eventos)


@api_view(["PATCH", "DELETE"])
@permission_classes([IsAuthenticated])
def calendar_evento_detalle(request, event_id):
    try:
        access_token = _access_token_vigente(request.user)
    except CalendarReauthRequired:
        return _reauth_required_response()

    if request.method == "DELETE":
        try:
            google_client.delete_event(access_token, event_id)
        except GoogleCalendarError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)
        return Response(status=status.HTTP_204_NO_CONTENT)

    payload = request.data
    try:
        evento = google_client.update_event(
            access_token,
            event_id,
            title=payload.get("title"),
            start=payload.get("start"),
            end=payload.get("end"),
            description=payload.get("description"),
            location=payload.get("location"),
            attendees=payload.get("attendees"),
        )
    except GoogleCalendarError as exc:
        return Response({"detail": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)
    return Response(evento)
