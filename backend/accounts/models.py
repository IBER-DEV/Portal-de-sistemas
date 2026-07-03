from django.conf import settings
from django.db import models

from catalogs.models import Colaborador

# Alcance de Calendar que este proyecto solicita: lectura/escritura de eventos
# (no gestión completa del calendario). Se usa tanto al construir la URL de
# autorización como para verificar qué se concedió realmente.
CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events"


class GoogleProfile(models.Model):
    """Identidad de Google + tokens de un Colaborador que ya inició sesión.

    No reemplaza a `Colaborador` (el directorio de la empresa): lo complementa.
    Solo puede existir un `GoogleProfile` por Colaborador y por `User`, porque
    el login solo se permite para colaboradores activos ya registrados (ver
    `accounts.views.google_callback`).
    """

    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="google_profile")
    colaborador = models.OneToOneField(Colaborador, on_delete=models.CASCADE, related_name="google_profile")

    google_sub = models.CharField(max_length=64, unique=True)
    access_token = models.TextField()
    refresh_token = models.TextField(blank=True, default="")
    token_expiry = models.DateTimeField()
    granted_scopes = models.TextField(blank=True, default="")

    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"GoogleProfile({self.colaborador.email})"

    @property
    def has_calendar_access(self) -> bool:
        return CALENDAR_SCOPE in self.granted_scopes.split()
