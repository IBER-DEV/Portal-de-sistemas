"""Helper para autenticar un test client sin repetir el flujo OAuth completo.

Usado por los tests de `catalogs` y `requerimientos`, que necesitan un cliente
autenticado pero no están probando el login en sí mismo (eso lo cubre
`accounts/tests.py`). Deliberadamente NO crea ningún `Area`, para no alterar
conteos que otros tests ya asumen (ver `catalogs/tests.py::test_lista_areas`).
"""

from datetime import timedelta

from django.contrib.auth.models import User
from django.utils import timezone

from catalogs.models import Colaborador

from .models import CALENDAR_SCOPE, GoogleProfile


def login_as_test_colaborador(client, *, email: str = "tester@example.com", name: str = "Tester Autom") -> User:
    colaborador, _ = Colaborador.objects.get_or_create(email=email, defaults={"name": name, "active": True})
    user, _ = User.objects.get_or_create(username=email, defaults={"email": email})
    GoogleProfile.objects.get_or_create(
        user=user,
        defaults={
            "colaborador": colaborador,
            "google_sub": "test-sub",
            "access_token": "test-access-token",
            "refresh_token": "test-refresh-token",
            "token_expiry": timezone.now() + timedelta(days=1),
            "granted_scopes": f"openid email profile {CALENDAR_SCOPE}",
        },
    )
    client.force_login(user)
    return user
