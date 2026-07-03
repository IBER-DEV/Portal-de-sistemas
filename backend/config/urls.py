from django.conf import settings
from django.conf.urls.static import static
from django.contrib import admin
from django.urls import include, path
from rest_framework.routers import DefaultRouter

from catalogs.views import AreaViewSet, ColaboradorViewSet
from requerimientos.views import AdjuntoViewSet, ProyectoViewSet, SolicitudViewSet

router = DefaultRouter()
router.register("areas", AreaViewSet)
router.register("colaboradores", ColaboradorViewSet)
router.register("solicitudes", SolicitudViewSet)
router.register("proyectos", ProyectoViewSet)
router.register("adjuntos", AdjuntoViewSet)

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/auth/", include("accounts.urls")),
    path("api/", include(router.urls)),
]

if settings.DEBUG:
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
