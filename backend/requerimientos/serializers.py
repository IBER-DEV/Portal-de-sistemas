from rest_framework import serializers

from .models import PRIORITY_CHOICES, Adjunto, Proyecto, Solicitud


class AdjuntoSerializer(serializers.ModelSerializer):
    uploadedAt = serializers.SerializerMethodField()

    class Meta:
        model = Adjunto
        fields = ["id", "name", "size", "type", "uploadedAt", "file"]
        read_only_fields = ["id", "size", "type", "uploadedAt"]

    def get_uploadedAt(self, obj):
        return obj.uploaded_at.strftime("%Y-%m-%d %H:%M")


class SolicitudSerializer(serializers.ModelSerializer):
    businessOwner = serializers.CharField(source="business_owner", allow_blank=True, required=False)
    requestLeader = serializers.CharField(source="request_leader", allow_blank=True, required=False)
    dateRequested = serializers.DateField(source="date_requested", read_only=True)
    problemDescription = serializers.CharField(source="problem_description", allow_blank=True, required=False)
    benefitExpected = serializers.CharField(source="benefit_expected", allow_blank=True, required=False)
    requiredDate = serializers.DateField(source="required_date", allow_null=True, required=False)
    convertedProjectId = serializers.CharField(source="converted_project_id", read_only=True)
    attachments = AdjuntoSerializer(many=True, read_only=True)

    class Meta:
        model = Solicitud
        fields = [
            "id", "code", "name", "area", "businessOwner", "requestLeader", "dateRequested",
            "priority", "objective", "problemDescription", "benefitExpected", "requiredDate",
            "attachments", "status", "convertedProjectId",
        ]
        read_only_fields = ["id", "code", "status"]


class StepsDataSerializer(serializers.Serializer):
    """Representa el subconjunto de campos de Proyecto que el Wizard edita.

    Usa source='*' para que sus campos (cada uno con su propio `source`
    hacia el modelo) se fusionen directamente en el validated_data del
    ProyectoSerializer padre, sin necesidad de un `update()` manual.
    """

    requirementName = serializers.CharField(source="name")
    requestingArea = serializers.CharField(source="requesting_area", allow_blank=True, required=False)
    responsiblePerson = serializers.CharField(source="responsible_person", allow_blank=True, required=False)
    priority = serializers.ChoiceField(choices=PRIORITY_CHOICES)
    objective = serializers.CharField(allow_blank=True, required=False)
    currentSituation = serializers.CharField(source="current_situation", allow_blank=True, required=False)
    existingProblem = serializers.CharField(source="existing_problem", allow_blank=True, required=False)
    expectedOutcome = serializers.CharField(source="expected_outcome", allow_blank=True, required=False)
    businessFlow = serializers.JSONField(source="business_flow", required=False)
    businessRules = serializers.JSONField(source="business_rules", required=False)
    successCriteria = serializers.JSONField(source="success_criteria", required=False)
    outOfScope = serializers.JSONField(source="out_of_scope", required=False)
    technicalContext = serializers.CharField(source="technical_context", allow_blank=True, required=False)
    permissionConvention = serializers.CharField(source="permission_convention", allow_blank=True, required=False)
    observations = serializers.CharField(allow_blank=True, required=False)
    attachments = AdjuntoSerializer(many=True, read_only=True)


class ProyectoSerializer(serializers.ModelSerializer):
    requester = serializers.CharField(source="responsible_person", read_only=True)
    area = serializers.CharField(source="requesting_area", read_only=True)
    dateCreated = serializers.DateTimeField(source="date_created", format="%Y-%m-%d", read_only=True)
    dateModified = serializers.DateTimeField(source="date_modified", format="%Y-%m-%d", read_only=True)
    stepsData = StepsDataSerializer(source="*")

    class Meta:
        model = Proyecto
        fields = ["id", "code", "name", "status", "requester", "area", "dateCreated", "dateModified", "priority", "stepsData"]
        read_only_fields = ["id", "code", "name", "status", "priority"]
