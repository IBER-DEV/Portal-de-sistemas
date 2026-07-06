from django.contrib import admin
from unfold.admin import ModelAdmin

from .models import Area, Colaborador


@admin.register(Area)
class AreaAdmin(ModelAdmin):
    list_display = ["name", "code"]
    search_fields = ["name", "code"]


@admin.register(Colaborador)
class ColaboradorAdmin(ModelAdmin):
    list_display = ["name", "email", "role", "area", "active"]
    list_filter = ["area", "active"]
    search_fields = ["name", "email"]
