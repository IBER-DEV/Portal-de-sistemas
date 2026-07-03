from django.urls import path

from . import views

urlpatterns = [
    path("google/login/", views.google_login_redirect),
    path("google/callback/", views.google_callback),
    path("me/", views.me),
    path("logout/", views.logout_view),
    path("calendar/eventos/", views.calendar_eventos),
    path("calendar/eventos/<str:event_id>/", views.calendar_evento_detalle),
]
