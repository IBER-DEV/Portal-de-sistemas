from django.db.models import Q
from django.http import HttpResponse
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response

from . import ai_generation, services
from .ai_client import GeminiError
from .models import Adjunto, Proyecto, Solicitud
from .serializers import AdjuntoSerializer, ProyectoSerializer, SolicitudSerializer


def _colaborador_autenticado(request):
    """El Colaborador ligado al usuario logueado, o None (p.ej. superusuario sin GoogleProfile)."""
    return getattr(getattr(request.user, "google_profile", None), "colaborador", None)


ALLOWED_ADJUNTO_EXTENSIONS = {
    "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx",
    "png", "jpg", "jpeg", "gif", "webp",
    "mp4", "mov", "avi",
    "txt", "csv",
}


def _upload_adjunto(request, owner):
    file_obj = request.FILES.get("file")
    if not file_obj:
        return Response({"detail": "No se recibió ningún archivo."}, status=status.HTTP_400_BAD_REQUEST)
    extension = file_obj.name.rsplit(".", 1)[-1].lower() if "." in file_obj.name else ""
    if extension not in ALLOWED_ADJUNTO_EXTENSIONS:
        return Response(
            {"detail": f"Tipo de archivo no permitido: .{extension or '?'}"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    adjunto = Adjunto.objects.create(
        content_object=owner,
        name=request.data.get("name") or file_obj.name,
        file=file_obj,
    )
    return Response(AdjuntoSerializer(adjunto, context={"request": request}).data, status=status.HTTP_201_CREATED)


class SolicitudViewSet(viewsets.ModelViewSet):
    queryset = Solicitud.objects.prefetch_related("attachments").all()
    serializer_class = SolicitudSerializer

    def get_queryset(self):
        qs = super().get_queryset()
        params = self.request.query_params
        search = params.get("search")
        if search:
            qs = qs.filter(name__icontains=search) | qs.filter(code__icontains=search) | qs.filter(objective__icontains=search)
        if params.get("area"):
            qs = qs.filter(area=params["area"])
        if params.get("priority"):
            qs = qs.filter(priority=params["priority"])
        if params.get("status"):
            qs = qs.filter(status=params["status"])
        if params.get("mine") in ("true", "1"):
            colaborador = _colaborador_autenticado(self.request)
            qs = qs.filter(Q(business_owner=colaborador) | Q(request_leader=colaborador)) if colaborador else qs.none()
        return qs

    @action(detail=True, methods=["post"], parser_classes=[MultiPartParser, FormParser])
    def adjuntos(self, request, pk=None):
        return _upload_adjunto(request, self.get_object())

    @action(detail=False, methods=["get"], url_path="dashboard")
    def dashboard(self, request):
        return Response({"pendientes": Solicitud.objects.filter(status="Pendiente").count()})

    @action(detail=False, methods=["post"])
    def similares(self, request):
        texto = " ".join(
            request.data.get(campo, "") or ""
            for campo in ("name", "objective", "problemDescription")
        )
        coincidencias = services.encontrar_proyectos_similares(texto)
        data = [
            {
                "id": str(proyecto.id),
                "code": proyecto.code,
                "name": proyecto.name,
                "requestingArea": proyecto.requesting_area,
                "objective": proyecto.objective,
                "score": round(score, 2),
            }
            for score, proyecto in coincidencias
        ]
        return Response(data)

    @action(detail=True, methods=["post"])
    def convertir(self, request, pk=None):
        solicitud = self.get_object()
        if solicitud.status == "Convertido" and solicitud.converted_project_id:
            return Response(ProyectoSerializer(solicitud.converted_project, context={"request": request}).data)

        proyecto = Proyecto.objects.create(
            name=solicitud.name,
            requesting_area=solicitud.area,
            responsible_person=solicitud.business_owner,
            priority=solicitud.priority,
            objective=solicitud.objective,
            current_situation=solicitud.problem_description,
            existing_problem=solicitud.problem_description,
            expected_outcome=solicitud.benefit_expected,
        )
        for adjunto in solicitud.attachments.all():
            Adjunto.objects.create(
                content_object=proyecto,
                name=adjunto.name,
                file=adjunto.file,
                size=adjunto.size,
                type=adjunto.type,
            )

        solicitud.status = "Convertido"
        solicitud.converted_project = proyecto
        solicitud.save(update_fields=["status", "converted_project"])

        return Response(ProyectoSerializer(proyecto, context={"request": request}).data, status=status.HTTP_201_CREATED)


class ProyectoViewSet(viewsets.ModelViewSet):
    queryset = Proyecto.objects.prefetch_related("attachments").all()
    serializer_class = ProyectoSerializer
    parser_classes = [JSONParser, MultiPartParser, FormParser]

    def get_queryset(self):
        qs = super().get_queryset()
        params = self.request.query_params
        search = params.get("search")
        if search:
            qs = qs.filter(name__icontains=search) | qs.filter(code__icontains=search) | qs.filter(requesting_area__icontains=search)
        if params.get("area"):
            qs = qs.filter(requesting_area=params["area"])
        if params.get("priority"):
            qs = qs.filter(priority=params["priority"])
        if params.get("mine") in ("true", "1"):
            colaborador = _colaborador_autenticado(self.request)
            qs = qs.filter(responsible_person=colaborador) if colaborador else qs.none()
        return qs

    @action(detail=True, methods=["post"], parser_classes=[MultiPartParser, FormParser])
    def adjuntos(self, request, pk=None):
        return _upload_adjunto(request, self.get_object())

    @action(detail=False, methods=["get"], url_path="dashboard")
    def dashboard(self, request):
        total_proyectos = Proyecto.objects.count()

        # Traer solo las 4 columnas necesarias (sin hidratar filas completas ni
        # serializers) para no pagar el costo de cargar cada Proyecto entero
        # solo para contar cuántos están "despachados".
        despachados = 0
        for fila in Proyecto.objects.values("name", "objective", "current_situation", "business_flow"):
            flujo = fila["business_flow"] or {}
            if fila["name"] and fila["objective"] and fila["current_situation"] and flujo.get("nodes"):
                despachados += 1

        ultimo = Proyecto.objects.order_by("-date_modified").first()
        return Response(
            {
                "totalProyectos": total_proyectos,
                "totalDespachado": despachados,
                "lastWorkedProject": ProyectoSerializer(ultimo, context={"request": request}).data if ultimo else None,
            }
        )

    @action(detail=True, methods=["get"])
    def documento(self, request, pk=None):
        proyecto = self.get_object()
        return Response({"markdown": services.generar_documento_markdown(proyecto, request=request)})

    @action(detail=True, methods=["get"], url_path="documento-pdf")
    def documento_pdf(self, request, pk=None):
        proyecto = self.get_object()
        try:
            contenido = services.generar_documento_pdf(proyecto, request=request)
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
        response = HttpResponse(contenido, content_type="application/pdf")
        response["Content-Disposition"] = f'attachment; filename="requirements-{proyecto.code}.pdf"'
        return response

    @action(detail=True, methods=["get"])
    def prompt(self, request, pk=None):
        proyecto = self.get_object()
        perfil = request.query_params.get("perfil", "generic")
        return Response({"prompt": services.generar_prompt_ia(proyecto, perfil, request=request)})

    @action(detail=True, methods=["get"], url_path="exportar-contexto")
    def exportar_contexto(self, request, pk=None):
        proyecto = self.get_object()
        contenido = services.generar_contexto_md(proyecto, request=request)
        response = HttpResponse(contenido, content_type="text/markdown; charset=utf-8")
        response["Content-Disposition"] = f'attachment; filename="context-{proyecto.code}.md"'
        return response

    @action(detail=True, methods=["get"], url_path="context-pack")
    def context_pack(self, request, pk=None):
        proyecto = self.get_object()
        contenido = services.generar_context_pack_zip(proyecto, request=request)
        response = HttpResponse(contenido, content_type="application/zip")
        response["Content-Disposition"] = f'attachment; filename="context-pack-{proyecto.code}.zip"'
        return response

    @action(detail=True, methods=["post"], url_path="generar-ia")
    def generar_ia(self, request, pk=None):
        proyecto = self.get_object()
        tipo = request.data.get("tipo")
        if tipo not in ai_generation.GENERADORES_IA:
            return Response({"detail": "Tipo de generación inválido."}, status=status.HTTP_400_BAD_REQUEST)
        try:
            markdown = ai_generation.generar_entregable_ia(proyecto, tipo, request=request)
        except GeminiError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)
        return Response({"markdown": markdown})

    @action(detail=True, methods=["post"], url_path="completar-secciones")
    def completar_secciones(self, request, pk=None):
        proyecto = self.get_object()
        try:
            propuestas = ai_generation.generar_propuestas_completar(proyecto, request=request)
        except GeminiError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)
        return Response({"propuestas": propuestas})

    @action(detail=True, methods=["post"], url_path="completar-flujo")
    def completar_flujo(self, request, pk=None):
        proyecto = self.get_object()
        try:
            propuesta = ai_generation.generar_propuesta_flujo(proyecto, request=request)
        except GeminiError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)
        return Response({"propuesta": propuesta})


class AdjuntoViewSet(viewsets.ModelViewSet):
    queryset = Adjunto.objects.all()
    serializer_class = AdjuntoSerializer
    http_method_names = ["delete"]
