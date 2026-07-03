from django.contrib import admin

from .models import GoogleProfile


@admin.register(GoogleProfile)
class GoogleProfileAdmin(admin.ModelAdmin):
    list_display = ["colaborador", "user", "google_sub", "token_expiry", "has_calendar_access"]
    search_fields = ["colaborador__name", "colaborador__email", "google_sub"]
    # Los tokens nunca deben ser editables ni quedar expuestos en texto plano
    # desde /admin/: se muestran (para depurar expiración/scopes) pero no se
    # pueden modificar a mano.
    readonly_fields = ["user", "colaborador", "google_sub", "access_token", "refresh_token", "token_expiry", "granted_scopes", "updated_at"]

    def has_add_permission(self, request):
        return False
