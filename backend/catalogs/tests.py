from django.test import TestCase
from rest_framework.test import APIClient

from accounts.test_utils import login_as_test_colaborador

from .models import Area, Colaborador


class CatalogEndpointsTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        login_as_test_colaborador(self.client)
        self.area = Area.objects.create(name="Sistemas", code="SIS")
        Colaborador.objects.create(name="Ana", email="ana@example.com", area=self.area)

    def test_lista_areas(self):
        response = self.client.get("/api/areas/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["count"], 1)

    def test_lista_colaboradores_incluye_nombre_area(self):
        response = self.client.get("/api/colaboradores/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["results"][0]["area"], "Sistemas")

    def test_endpoint_sin_login_devuelve_401_o_403(self):
        response = APIClient().get("/api/areas/")
        self.assertIn(response.status_code, (401, 403))
