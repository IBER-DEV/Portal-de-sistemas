import json
import os
import urllib.error
from datetime import timedelta
from io import BytesIO
from unittest.mock import MagicMock, patch

from django.contrib.auth.models import User
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from catalogs.models import Colaborador

from . import google_client, views
from .google_client import GoogleAuthError, GoogleCalendarError
from .models import GoogleProfile
from .test_utils import login_as_test_colaborador


def _set_session_state(client, state):
    session = client.session
    session["oauth_state"] = state
    session.save()


class GoogleLoginRedirectTests(TestCase):
    def test_redirige_a_google_con_state_en_sesion(self):
        with patch.dict(
            os.environ,
            {
                "GOOGLE_CLIENT_ID": "cid",
                "GOOGLE_CLIENT_SECRET": "secret",
                "GOOGLE_REDIRECT_URI": "http://localhost:8000/api/auth/google/callback/",
            },
        ):
            response = APIClient().get("/api/auth/google/login/")
        self.assertEqual(response.status_code, 302)
        self.assertIn("accounts.google.com", response.url)
        self.assertIn("state=", response.url)
        self.assertIn("calendar.events", response.url)

    def test_sin_credenciales_configuradas_redirige_con_error_config(self):
        with patch.dict(
            os.environ, {"GOOGLE_CLIENT_ID": "", "GOOGLE_CLIENT_SECRET": "", "GOOGLE_REDIRECT_URI": ""}
        ):
            response = APIClient().get("/api/auth/google/login/")
        self.assertEqual(response.status_code, 302)
        self.assertIn("auth_error=config", response.url)


class GoogleCallbackTests(TestCase):
    def setUp(self):
        self.client = APIClient()

    def test_state_invalido_rechaza_sin_crear_nada(self):
        _set_session_state(self.client, "correcto")
        response = self.client.get("/api/auth/google/callback/", {"state": "otro", "code": "abc"})
        self.assertEqual(response.status_code, 302)
        self.assertIn("auth_error=state", response.url)

    @patch("accounts.views.google_client.fetch_userinfo")
    @patch("accounts.views.google_client.exchange_code_for_tokens")
    def test_email_sin_colaborador_es_rechazado_sin_crear_usuario(self, mock_exchange, mock_userinfo):
        _set_session_state(self.client, "estado-1")
        mock_exchange.return_value = {"access_token": "tok", "expires_in": 3600, "scope": "openid email profile"}
        mock_userinfo.return_value = {"email": "nadie@example.com", "sub": "sub-1"}

        response = self.client.get("/api/auth/google/callback/", {"state": "estado-1", "code": "abc"})

        self.assertIn("auth_error=not_authorized", response.url)
        self.assertFalse(User.objects.filter(username="nadie@example.com").exists())

    @patch("accounts.views.google_client.fetch_userinfo")
    @patch("accounts.views.google_client.exchange_code_for_tokens")
    def test_colaborador_inactivo_es_rechazado(self, mock_exchange, mock_userinfo):
        Colaborador.objects.create(name="Inactivo", email="inactivo@example.com", active=False)
        _set_session_state(self.client, "estado-2")
        mock_exchange.return_value = {"access_token": "tok", "expires_in": 3600, "scope": "openid email profile"}
        mock_userinfo.return_value = {"email": "inactivo@example.com", "sub": "sub-2"}

        response = self.client.get("/api/auth/google/callback/", {"state": "estado-2", "code": "abc"})

        self.assertIn("auth_error=not_authorized", response.url)
        self.assertFalse(User.objects.filter(username="inactivo@example.com").exists())

    @patch("accounts.views.google_client.fetch_userinfo")
    @patch("accounts.views.google_client.exchange_code_for_tokens")
    def test_colaborador_activo_inicia_sesion_case_insensitive(self, mock_exchange, mock_userinfo):
        Colaborador.objects.create(name="Ana", email="Ana@Example.com", active=True)
        _set_session_state(self.client, "estado-3")
        mock_exchange.return_value = {
            "access_token": "tok",
            "refresh_token": "refresh-1",
            "expires_in": 3600,
            "scope": "openid email profile https://www.googleapis.com/auth/calendar.events",
        }
        mock_userinfo.return_value = {"email": "ana@example.com", "sub": "sub-3", "given_name": "Ana"}

        response = self.client.get("/api/auth/google/callback/", {"state": "estado-3", "code": "abc"})

        self.assertEqual(response.status_code, 302)
        self.assertEqual(response.url, views.FRONTEND_URL)
        profile = User.objects.get(username="ana@example.com").google_profile
        self.assertEqual(profile.refresh_token, "refresh-1")
        self.assertTrue(profile.has_calendar_access)

        me_response = self.client.get("/api/auth/me/")
        self.assertEqual(me_response.status_code, 200)
        self.assertEqual(me_response.data["email"], "ana@example.com")

    @patch("accounts.views.google_client.fetch_userinfo")
    @patch("accounts.views.google_client.exchange_code_for_tokens")
    def test_relogin_conserva_refresh_token_si_google_no_lo_reenvia(self, mock_exchange, mock_userinfo):
        colaborador = Colaborador.objects.create(name="Ana", email="ana2@example.com", active=True)
        user = User.objects.create(username="ana2@example.com", email="ana2@example.com")
        GoogleProfile.objects.create(
            user=user,
            colaborador=colaborador,
            google_sub="sub-4",
            access_token="viejo",
            refresh_token="refresh-viejo",
            token_expiry=timezone.now() + timedelta(hours=1),
            granted_scopes="openid email profile",
        )
        _set_session_state(self.client, "estado-4")
        mock_exchange.return_value = {"access_token": "nuevo", "expires_in": 3600, "scope": "openid email profile"}
        mock_userinfo.return_value = {"email": "ana2@example.com", "sub": "sub-4"}

        self.client.get("/api/auth/google/callback/", {"state": "estado-4", "code": "abc"})

        user.refresh_from_db()
        self.assertEqual(user.google_profile.refresh_token, "refresh-viejo")
        self.assertEqual(user.google_profile.access_token, "nuevo")


class MeAndLogoutTests(TestCase):
    def test_me_sin_login_no_autorizado(self):
        response = APIClient().get("/api/auth/me/")
        self.assertIn(response.status_code, (401, 403))

    def test_me_con_login_devuelve_datos(self):
        client = APIClient()
        login_as_test_colaborador(client, email="me@example.com", name="Nombre Prueba")
        response = client.get("/api/auth/me/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["email"], "me@example.com")
        self.assertTrue(response.data["hasCalendarAccess"])

    def test_logout_cierra_sesion(self):
        client = APIClient()
        login_as_test_colaborador(client, email="logout@example.com")
        client.post("/api/auth/logout/")
        response = client.get("/api/auth/me/")
        self.assertIn(response.status_code, (401, 403))


class CalendarEventosViewTests(TestCase):
    def setUp(self):
        self.client = APIClient()

    def test_sin_perfil_devuelve_409_reauth_required(self):
        user = User.objects.create(username="sinperfil@example.com", email="sinperfil@example.com")
        self.client.force_login(user)
        response = self.client.get("/api/auth/calendar/eventos/")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.data["code"], "calendar_reauth_required")

    @patch("accounts.views.google_client.fetch_upcoming_events")
    def test_token_vigente_devuelve_eventos_normalizados(self, mock_fetch):
        login_as_test_colaborador(self.client, email="eventos@example.com")
        mock_fetch.return_value = [{"id": "1", "title": "Reunión", "start": "2026-01-01T10:00:00", "location": "", "hangoutLink": "", "attendees": []}]

        response = self.client.get("/api/auth/calendar/eventos/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data[0]["title"], "Reunión")
        mock_fetch.assert_called_once()

    @patch("accounts.views.google_client.refresh_access_token")
    @patch("accounts.views.google_client.fetch_upcoming_events")
    def test_token_expirado_se_refresca_automaticamente(self, mock_fetch, mock_refresh):
        user = login_as_test_colaborador(self.client, email="expirado@example.com")
        profile = user.google_profile
        profile.token_expiry = timezone.now() - timedelta(minutes=5)
        profile.save()
        mock_refresh.return_value = {"access_token": "nuevo-token", "expires_in": 3600}
        mock_fetch.return_value = []

        response = self.client.get("/api/auth/calendar/eventos/")

        self.assertEqual(response.status_code, 200)
        mock_refresh.assert_called_once()
        profile.refresh_from_db()
        self.assertEqual(profile.access_token, "nuevo-token")

    @patch("accounts.views.google_client.refresh_access_token")
    def test_refresh_fallido_devuelve_409(self, mock_refresh):
        user = login_as_test_colaborador(self.client, email="revocado@example.com")
        profile = user.google_profile
        profile.token_expiry = timezone.now() - timedelta(minutes=5)
        profile.save()
        mock_refresh.side_effect = GoogleAuthError("revocado")

        response = self.client.get("/api/auth/calendar/eventos/")

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.data["code"], "calendar_reauth_required")

    @patch("accounts.views.google_client.create_event")
    def test_post_crea_evento(self, mock_create):
        login_as_test_colaborador(self.client, email="crear@example.com")
        mock_create.return_value = {
            "id": "nuevo-1", "title": "Levantamiento", "start": "2026-02-01T10:00:00",
            "location": "", "hangoutLink": "", "attendees": ["ana@example.com"],
        }

        response = self.client.post(
            "/api/auth/calendar/eventos/",
            {
                "title": "Levantamiento",
                "start": "2026-02-01T10:00:00",
                "end": "2026-02-01T10:30:00",
                "attendees": ["ana@example.com"],
            },
            format="json",
        )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data["id"], "nuevo-1")
        mock_create.assert_called_once()
        self.assertEqual(mock_create.call_args.kwargs["title"], "Levantamiento")

    def test_post_sin_campos_obligatorios_devuelve_400(self):
        login_as_test_colaborador(self.client, email="incompleto@example.com")
        response = self.client.post("/api/auth/calendar/eventos/", {"title": "Sin fechas"}, format="json")
        self.assertEqual(response.status_code, 400)

    @patch("accounts.views.google_client.create_event")
    def test_post_sin_calendario_conectado_devuelve_409(self, mock_create):
        user = User.objects.create(username="sinperfil2@example.com", email="sinperfil2@example.com")
        self.client.force_login(user)
        response = self.client.post(
            "/api/auth/calendar/eventos/",
            {"title": "X", "start": "2026-01-01T10:00:00", "end": "2026-01-01T10:30:00"},
            format="json",
        )
        self.assertEqual(response.status_code, 409)
        mock_create.assert_not_called()


class CalendarEventoDetalleViewTests(TestCase):
    def setUp(self):
        self.client = APIClient()

    @patch("accounts.views.google_client.update_event")
    def test_patch_edita_evento(self, mock_update):
        login_as_test_colaborador(self.client, email="editar@example.com")
        mock_update.return_value = {
            "id": "ev-1", "title": "Nuevo título", "start": "2026-02-01T11:00:00",
            "location": "", "hangoutLink": "", "attendees": [],
        }

        response = self.client.patch(
            "/api/auth/calendar/eventos/ev-1/", {"title": "Nuevo título"}, format="json"
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["title"], "Nuevo título")
        mock_update.assert_called_once()
        self.assertEqual(mock_update.call_args.args[1], "ev-1")

    @patch("accounts.views.google_client.delete_event")
    def test_delete_elimina_evento(self, mock_delete):
        login_as_test_colaborador(self.client, email="eliminar@example.com")
        response = self.client.delete("/api/auth/calendar/eventos/ev-2/")
        self.assertEqual(response.status_code, 204)
        mock_delete.assert_called_once()

    @patch("accounts.views.google_client.update_event")
    def test_patch_propaga_error_de_google_como_502(self, mock_update):
        login_as_test_colaborador(self.client, email="error502@example.com")
        mock_update.side_effect = GoogleCalendarError("evento no encontrado")

        response = self.client.patch("/api/auth/calendar/eventos/no-existe/", {"title": "X"}, format="json")

        self.assertEqual(response.status_code, 502)


class GoogleClientEventosTests(TestCase):
    """Cubre create_event/update_event/delete_event: cuerpo enviado y reintentos."""

    def _mock_respuesta(self, payload: dict):
        mock_resp = MagicMock()
        mock_resp.read.return_value = json.dumps(payload).encode("utf-8")
        mock_resp.__enter__.return_value = mock_resp
        mock_resp.__exit__.return_value = False
        return mock_resp

    @patch("urllib.request.urlopen")
    def test_create_event_envia_zona_horaria_por_defecto(self, mock_urlopen):
        mock_urlopen.return_value = self._mock_respuesta(
            {"id": "1", "summary": "Reunión", "start": {"dateTime": "2026-01-01T10:00:00"}}
        )
        google_client.create_event(
            "token", title="Reunión", start="2026-01-01T10:00:00", end="2026-01-01T10:30:00"
        )
        cuerpo_enviado = json.loads(mock_urlopen.call_args[0][0].data.decode("utf-8"))
        self.assertEqual(cuerpo_enviado["start"]["timeZone"], google_client.ZONA_HORARIA_DEFECTO)

    @patch("urllib.request.urlopen")
    def test_create_event_completa_segundos_faltantes(self, mock_urlopen):
        """Regresión: <input type="datetime-local"> manda 'YYYY-MM-DDTHH:MM'
        sin segundos, y Google Calendar respondía 400 Bad Request con eso."""
        mock_urlopen.return_value = self._mock_respuesta({"id": "1", "summary": "Reunión"})
        google_client.create_event("token", title="Reunión", start="2026-01-01T10:00", end="2026-01-01T10:30")
        cuerpo_enviado = json.loads(mock_urlopen.call_args[0][0].data.decode("utf-8"))
        self.assertEqual(cuerpo_enviado["start"]["dateTime"], "2026-01-01T10:00:00")
        self.assertEqual(cuerpo_enviado["end"]["dateTime"], "2026-01-01T10:30:00")

    def test_normalizar_fecha_hora_no_altera_si_ya_tiene_segundos(self):
        self.assertEqual(google_client._normalizar_fecha_hora("2026-01-01T10:00:00"), "2026-01-01T10:00:00")

    def test_normalizar_fecha_hora_completa_segundos(self):
        self.assertEqual(google_client._normalizar_fecha_hora("2026-01-01T10:00"), "2026-01-01T10:00:00")

    @patch("urllib.request.urlopen")
    def test_update_event_solo_incluye_campos_provistos(self, mock_urlopen):
        mock_urlopen.return_value = self._mock_respuesta({"id": "1", "summary": "Editado"})
        google_client.update_event("token", "ev-1", title="Editado")
        cuerpo_enviado = json.loads(mock_urlopen.call_args[0][0].data.decode("utf-8"))
        self.assertEqual(cuerpo_enviado, {"summary": "Editado"})

    @patch("accounts.google_client.time.sleep")
    @patch("urllib.request.urlopen")
    def test_delete_event_reintenta_ante_503(self, mock_urlopen, mock_sleep):
        mock_resp = MagicMock()
        mock_resp.read.return_value = b""
        mock_resp.__enter__.return_value = mock_resp
        mock_resp.__exit__.return_value = False
        mock_urlopen.side_effect = [
            urllib.error.HTTPError(url="x", code=503, msg="unavailable", hdrs=None, fp=BytesIO(b"overload")),
            mock_resp,
        ]
        google_client.delete_event("token", "ev-1")
        self.assertEqual(mock_urlopen.call_count, 2)


class GoogleClientRetryTests(TestCase):
    """Mismo patrón que requerimientos/tests.py::GenerarTextoReintentosTests."""

    def _mock_respuesta_exitosa(self):
        mock_resp = MagicMock()
        mock_resp.read.return_value = json.dumps(
            {"items": [{"id": "1", "summary": "X", "start": {"dateTime": "2026-01-01T10:00:00Z"}}]}
        ).encode("utf-8")
        mock_resp.__enter__.return_value = mock_resp
        mock_resp.__exit__.return_value = False
        return mock_resp

    @patch("accounts.google_client.time.sleep")
    @patch("urllib.request.urlopen")
    def test_fetch_upcoming_events_reintenta_ante_503(self, mock_urlopen, mock_sleep):
        mock_urlopen.side_effect = [
            urllib.error.HTTPError(url="x", code=503, msg="unavailable", hdrs=None, fp=BytesIO(b"overload")),
            self._mock_respuesta_exitosa(),
        ]
        eventos = google_client.fetch_upcoming_events("token")
        self.assertEqual(len(eventos), 1)
        self.assertEqual(eventos[0]["title"], "X")
        self.assertEqual(mock_urlopen.call_count, 2)

    @patch("accounts.google_client.time.sleep")
    @patch("urllib.request.urlopen")
    def test_fetch_upcoming_events_no_reintenta_ante_401(self, mock_urlopen, mock_sleep):
        mock_urlopen.side_effect = urllib.error.HTTPError(
            url="x", code=401, msg="unauthorized", hdrs=None, fp=BytesIO(b"bad token")
        )
        with self.assertRaises(GoogleCalendarError):
            google_client.fetch_upcoming_events("token")
        self.assertEqual(mock_urlopen.call_count, 1)

    def test_exchange_code_for_tokens_sin_credenciales_lanza_error(self):
        with patch.dict(
            os.environ, {"GOOGLE_CLIENT_ID": "", "GOOGLE_CLIENT_SECRET": "", "GOOGLE_REDIRECT_URI": ""}
        ):
            with self.assertRaises(GoogleAuthError):
                google_client.exchange_code_for_tokens("code")
