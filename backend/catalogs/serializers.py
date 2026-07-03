from rest_framework import serializers

from .models import Area, Colaborador


class AreaSerializer(serializers.ModelSerializer):
    class Meta:
        model = Area
        fields = ["id", "name", "code"]


class ColaboradorSerializer(serializers.ModelSerializer):
    area = serializers.CharField(source="area.name", read_only=True, default="")

    class Meta:
        model = Colaborador
        fields = ["id", "name", "email", "role", "area", "active"]
