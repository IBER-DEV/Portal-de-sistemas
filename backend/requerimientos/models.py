import datetime
import uuid

from django.contrib.contenttypes.fields import GenericForeignKey, GenericRelation
from django.contrib.contenttypes.models import ContentType
from django.db import IntegrityError, models, transaction

from catalogs.models import Colaborador

PRIORITY_CHOICES = [
    ("Baja", "Baja"),
    ("Media", "Media"),
    ("Alta", "Alta"),
    ("Crítica", "Crítica"),
]


def human_readable_size(num_bytes: int) -> str:
    size_mb = num_bytes / (1024 * 1024)
    if size_mb > 0.1:
        return f"{size_mb:.2f} MB"
    return f"{num_bytes / 1024:.0f} KB"


class Adjunto(models.Model):
    """Archivo de referencia adjuntado a una Solicitud o a un Proyecto."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=255)
    file = models.FileField(upload_to="adjuntos/%Y/%m/")
    size = models.CharField(max_length=20, blank=True)
    type = models.CharField(max_length=20, blank=True)
    uploaded_at = models.DateTimeField(auto_now_add=True)

    content_type = models.ForeignKey(ContentType, on_delete=models.CASCADE)
    object_id = models.UUIDField()
    content_object = GenericForeignKey("content_type", "object_id")

    class Meta:
        ordering = ["uploaded_at"]

    def save(self, *args, **kwargs):
        if self.file and not self.size:
            self.size = human_readable_size(self.file.size)
        if self.name and not self.type:
            self.type = self.name.rsplit(".", 1)[-1].upper() if "." in self.name else "Doc"
        super().save(*args, **kwargs)

    def __str__(self):
        return self.name


class Solicitud(models.Model):
    STATUS_CHOICES = [
        ("Pendiente", "Pendiente"),
        ("Convertido", "Convertido"),
        ("Rechazado", "Rechazado"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    code = models.CharField(max_length=30, unique=True, editable=False)
    name = models.CharField(max_length=200)
    area = models.CharField(max_length=120)
    business_owner = models.ForeignKey(
        Colaborador, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    request_leader = models.ForeignKey(
        Colaborador, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    date_requested = models.DateField(auto_now_add=True)
    priority = models.CharField(max_length=10, choices=PRIORITY_CHOICES, default="Media")
    objective = models.TextField(blank=True)
    problem_description = models.TextField(blank=True)
    benefit_expected = models.TextField(blank=True)
    required_date = models.DateField(null=True, blank=True)
    status = models.CharField(max_length=12, choices=STATUS_CHOICES, default="Pendiente")
    converted_project = models.ForeignKey(
        "requerimientos.Proyecto", on_delete=models.SET_NULL, null=True, blank=True, related_name="source_solicitud"
    )

    attachments = GenericRelation(Adjunto)

    class Meta:
        ordering = ["-date_requested"]

    def __str__(self):
        return f"{self.code} - {self.name}"

    def save(self, *args, **kwargs):
        if self.code:
            super().save(*args, **kwargs)
            return
        year = (self.date_requested or datetime.date.today()).year
        with transaction.atomic():
            last = (
                Solicitud.objects.select_for_update()
                .filter(code__startswith=f"SOL-{year}-")
                .order_by("-code")
                .first()
            )
            next_num = int(last.code.rsplit("-", 1)[1]) + 1 if last else 1
            self.code = f"SOL-{year}-{next_num:03d}"
            super().save(*args, **kwargs)


class Proyecto(models.Model):
    STATUS_CHOICES = [
        ("Borrador", "Borrador"),
        ("Completado", "Completado"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    code = models.CharField(max_length=30, unique=True, editable=False)
    status = models.CharField(max_length=12, choices=STATUS_CHOICES, default="Borrador")
    date_created = models.DateTimeField(auto_now_add=True)
    date_modified = models.DateTimeField(auto_now=True)

    # --- Módulo 2: Información General ---
    name = models.CharField(max_length=200)
    requesting_area = models.CharField(max_length=120, blank=True)
    responsible_person = models.ForeignKey(
        Colaborador, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    priority = models.CharField(max_length=10, choices=PRIORITY_CHOICES, default="Media")
    objective = models.TextField(blank=True)

    # --- Módulo 3: Problema ---
    current_situation = models.TextField(blank=True)
    existing_problem = models.TextField(blank=True)
    expected_outcome = models.TextField(blank=True)

    # --- Módulo 4: Flujo del Negocio ({"nodes": [...], "edges": [...]}) ---
    business_flow = models.JSONField(default=dict, blank=True)

    # --- Módulo 6: Reglas del Negocio (lista simple de strings) ---
    business_rules = models.JSONField(default=list, blank=True)

    # --- Módulo 7: Criterios de Éxito, en lenguaje de negocio verificable
    # (p.ej. "el reporte sale en menos de 5 minutos"). No son criterios
    # técnicos: los llena el mismo usuario funcional que pide el requerimiento.
    success_criteria = models.JSONField(default=list, blank=True)

    # --- Módulo 8: Fuera de Alcance, también en lenguaje de negocio ---
    out_of_scope = models.JSONField(default=list, blank=True)

    # --- Módulo 9: Contexto técnico opcional para el equipo de desarrollo
    # (stack/sistema destino, integraciones existentes, restricciones).
    # Lo diligencia el analista/líder técnico durante la reunión, no el
    # usuario de negocio que solicita el requerimiento.
    technical_context = models.TextField(blank=True)

    # --- Convención de nomenclatura de permisos (ej. "[modulo].[accion]" o
    # "PERM_[MODULO]_[ACCION]"). Se define una sola vez y de ahí se propaga a
    # AGENTS.md, permissions.md y los prompts de IA, para que cualquier agente
    # de código nombre los permisos de forma consistente en todo el proyecto.
    permission_convention = models.CharField(max_length=200, blank=True)

    # --- Módulo 10: Observaciones ---
    observations = models.TextField(blank=True)

    attachments = GenericRelation(Adjunto)

    class Meta:
        ordering = ["-date_modified"]

    def __str__(self):
        return f"{self.code} - {self.name}"

    def save(self, *args, **kwargs):
        if not self.business_flow:
            self.business_flow = {"nodes": [], "edges": []}
        if self.code:
            super().save(*args, **kwargs)
            return
        # Reintenta ante colisión: dos altas casi simultáneas pueden calcular
        # el mismo count() antes de que cualquiera confirme su INSERT.
        for _ in range(5):
            year = datetime.date.today().year
            count = Proyecto.objects.filter(code__startswith=f"TG-PRJ-{year}-").count() + 1
            self.code = f"TG-PRJ-{year}-{count:03d}"
            try:
                with transaction.atomic():
                    super().save(*args, **kwargs)
                return
            except IntegrityError:
                self.code = ""
        raise IntegrityError("No se pudo generar un código único para el Proyecto tras varios intentos.")
