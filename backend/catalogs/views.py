from rest_framework import viewsets

from .models import Area, Colaborador
from .serializers import AreaSerializer, ColaboradorSerializer


class AreaViewSet(viewsets.ReadOnlyModelViewSet):
    """Solo lectura: el frontend únicamente consulta estos catálogos.

    La API no tiene autenticación (herramienta interna); exponer CRUD
    completo aquí permitiría a cualquiera modificar/borrar áreas sin
    necesidad. Altas/bajas se gestionan desde /admin/.
    """

    queryset = Area.objects.all()
    serializer_class = AreaSerializer


class ColaboradorViewSet(viewsets.ReadOnlyModelViewSet):
    """Solo lectura: el frontend únicamente consulta estos catálogos.

    Ver nota en AreaViewSet.
    """

    queryset = Colaborador.objects.select_related("area").all()
    serializer_class = ColaboradorSerializer
