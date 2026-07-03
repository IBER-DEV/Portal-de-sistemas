from django.contrib import admin
from django.contrib.contenttypes.admin import GenericTabularInline

from .models import Adjunto, Proyecto, Solicitud


class AdjuntoInline(GenericTabularInline):
    model = Adjunto
    extra = 0


@admin.register(Solicitud)
class SolicitudAdmin(admin.ModelAdmin):
    list_display = ["code", "name", "area", "priority", "status", "date_requested"]
    list_filter = ["status", "priority", "area"]
    search_fields = ["code", "name"]
    inlines = [AdjuntoInline]


@admin.register(Proyecto)
class ProyectoAdmin(admin.ModelAdmin):
    list_display = ["code", "name", "status", "priority", "date_modified"]
    list_filter = ["status", "priority"]
    search_fields = ["code", "name"]
    inlines = [AdjuntoInline]
