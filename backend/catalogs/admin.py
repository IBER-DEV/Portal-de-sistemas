from django.contrib import admin

from .models import Area, Colaborador


@admin.register(Area)
class AreaAdmin(admin.ModelAdmin):
    list_display = ["name", "code"]
    search_fields = ["name", "code"]


@admin.register(Colaborador)
class ColaboradorAdmin(admin.ModelAdmin):
    list_display = ["name", "email", "role", "area", "active"]
    list_filter = ["area", "active"]
    search_fields = ["name", "email"]
