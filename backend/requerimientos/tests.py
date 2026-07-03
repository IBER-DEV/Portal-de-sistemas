import json
import os
import urllib.error
import zipfile
from io import BytesIO
from unittest.mock import MagicMock, patch

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from rest_framework.test import APIClient

from accounts.test_utils import login_as_test_colaborador
from catalogs.models import Colaborador

from . import ai_client, ai_generation
from .models import Proyecto, Solicitud
from .services import (
    TOOL_INSTRUCTIONS,
    encontrar_proyectos_similares,
    generar_agents_md,
    generar_context_pack_zip,
    generar_documento_markdown,
    generar_documento_pdf,
    generar_permissions_md_seed,
    generar_project_memory_md_seed,
    generar_prompt_ia,
)


class CodigoGeneracionTests(TestCase):
    def test_codigos_secuenciales_no_se_repiten(self):
        primero = Solicitud.objects.create(name="Uno", area="Sistemas", objective="x", problem_description="y")
        segundo = Solicitud.objects.create(name="Dos", area="Sistemas", objective="x", problem_description="y")
        self.assertNotEqual(primero.code, segundo.code)
        self.assertTrue(primero.code.startswith("SOL-"))
        self.assertTrue(segundo.code.startswith("SOL-"))


class ConvertirSolicitudTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        login_as_test_colaborador(self.client)
        self.responsable = Colaborador.objects.create(name="Ana", email="ana.convertir@example.com")
        self.solicitud = Solicitud.objects.create(
            name="Control de Merma",
            area="Producción",
            objective="Reducir merma",
            problem_description="Se calcula manualmente",
            business_owner=self.responsable,
        )

    def test_convertir_crea_proyecto_con_datos_copiados(self):
        response = self.client.post(f"/api/solicitudes/{self.solicitud.id}/convertir/")
        self.assertEqual(response.status_code, 201)
        self.solicitud.refresh_from_db()
        self.assertEqual(self.solicitud.status, "Convertido")
        proyecto = Proyecto.objects.get(id=self.solicitud.converted_project_id)
        self.assertEqual(proyecto.name, self.solicitud.name)
        self.assertEqual(proyecto.objective, self.solicitud.objective)
        self.assertEqual(proyecto.responsible_person_id, self.solicitud.business_owner_id)

    def test_convertir_es_idempotente(self):
        primera = self.client.post(f"/api/solicitudes/{self.solicitud.id}/convertir/")
        segunda = self.client.post(f"/api/solicitudes/{self.solicitud.id}/convertir/")
        self.assertEqual(primera.data["id"], segunda.data["id"])
        self.assertEqual(Proyecto.objects.count(), 1)


class AsignadoPorFkTests(TestCase):
    """Cubre el bug que se está arreglando: antes se comparaba por nombre en
    texto plano (frágil ante homónimos/renombres); ahora es una FK real."""

    def setUp(self):
        self.client = APIClient()
        login_as_test_colaborador(self.client)
        self.ana = Colaborador.objects.create(name="Ana Duplicada", email="ana1@example.com")
        self.ana2 = Colaborador.objects.create(name="Ana Duplicada", email="ana2@example.com")

    def test_serializer_expone_id_y_name_de_solicitud(self):
        sol = Solicitud.objects.create(
            name="Test", area="Sistemas", business_owner=self.ana, request_leader=self.ana2
        )
        response = self.client.get(f"/api/solicitudes/{sol.id}/")
        self.assertEqual(str(response.data["businessOwnerId"]), str(self.ana.id))
        self.assertEqual(response.data["businessOwnerName"], "Ana Duplicada")
        self.assertEqual(str(response.data["requestLeaderId"]), str(self.ana2.id))

    def test_serializer_devuelve_null_sin_asignar(self):
        sol = Solicitud.objects.create(name="Sin asignar", area="Sistemas")
        response = self.client.get(f"/api/solicitudes/{sol.id}/")
        self.assertIsNone(response.data["businessOwnerId"])
        self.assertIsNone(response.data["businessOwnerName"])

    def test_proyecto_expone_requesterId_y_stepsData_responsiblePerson(self):
        proyecto = Proyecto.objects.create(name="Test", responsible_person=self.ana)
        response = self.client.get(f"/api/proyectos/{proyecto.id}/")
        self.assertEqual(str(response.data["requesterId"]), str(self.ana.id))
        self.assertEqual(response.data["requesterName"], "Ana Duplicada")
        self.assertEqual(str(response.data["stepsData"]["responsiblePersonId"]), str(self.ana.id))
        self.assertEqual(response.data["stepsData"]["responsiblePersonName"], "Ana Duplicada")

    def test_mine_filtra_solicitudes_por_fk_no_por_nombre(self):
        propia = Solicitud.objects.create(name="Mía", area="Sistemas", business_owner=self.responsable_del_login())
        Solicitud.objects.create(name="De otro con mismo nombre", area="Sistemas", business_owner=self.ana)

        response = self.client.get("/api/solicitudes/?mine=true")

        nombres = [s["name"] for s in response.data["results"]]
        self.assertIn("Mía", nombres)
        self.assertNotIn("De otro con mismo nombre", nombres)

    def test_mine_sin_colaborador_asociado_devuelve_vacio(self):
        from django.contrib.auth.models import User

        user_sin_perfil = User.objects.create(username="sinperfil-mine@example.com")
        client = APIClient()
        client.force_login(user_sin_perfil)

        response = client.get("/api/solicitudes/?mine=true")

        self.assertEqual(response.data["count"], 0)

    def responsable_del_login(self):
        # login_as_test_colaborador crea/reusa este Colaborador (ver accounts/test_utils.py)
        return Colaborador.objects.get(email="tester@example.com")


class FiltrosYPaginacionTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        login_as_test_colaborador(self.client)

    def test_filtro_area_y_priority_solicitudes_es_exacto(self):
        Solicitud.objects.create(name="A", area="Sistemas", priority="Alta")
        Solicitud.objects.create(name="B", area="Sistemas Avanzados", priority="Alta")
        Solicitud.objects.create(name="C", area="Sistemas", priority="Baja")

        response = self.client.get("/api/solicitudes/?area=Sistemas&priority=Alta")

        nombres = [s["name"] for s in response.data["results"]]
        self.assertEqual(nombres, ["A"])

    def test_filtro_status_solicitudes(self):
        Solicitud.objects.create(name="Pendiente", area="Sistemas", status="Pendiente")
        Solicitud.objects.create(name="Convertida", area="Sistemas", status="Convertido")

        response = self.client.get("/api/solicitudes/?status=Convertido")

        nombres = [s["name"] for s in response.data["results"]]
        self.assertEqual(nombres, ["Convertida"])

    def test_filtro_area_proyectos_es_exacto(self):
        Proyecto.objects.create(name="A", requesting_area="Producción")
        Proyecto.objects.create(name="B", requesting_area="Producción Norte")

        response = self.client.get("/api/proyectos/?area=Producción")

        nombres = [p["name"] for p in response.data["results"]]
        self.assertEqual(nombres, ["A"])

    def test_endpoint_dashboard_solicitudes(self):
        Solicitud.objects.create(name="P1", area="Sistemas", status="Pendiente")
        Solicitud.objects.create(name="P2", area="Sistemas", status="Pendiente")
        Solicitud.objects.create(name="C1", area="Sistemas", status="Convertido")

        response = self.client.get("/api/solicitudes/dashboard/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["pendientes"], 2)

    def test_endpoint_dashboard_proyectos_sin_datos(self):
        response = self.client.get("/api/proyectos/dashboard/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["totalProyectos"], 0)
        self.assertEqual(response.data["totalDespachado"], 0)
        self.assertIsNone(response.data["lastWorkedProject"])

    def test_endpoint_dashboard_proyectos_cuenta_despachados_y_ultimo(self):
        Proyecto.objects.create(name="Incompleto")
        completo = Proyecto.objects.create(
            name="Completo",
            objective="x",
            current_situation="y",
            business_flow={"nodes": [{"id": "n1", "type": "start", "label": "Inicio"}], "edges": []},
        )

        response = self.client.get("/api/proyectos/dashboard/")

        self.assertEqual(response.data["totalProyectos"], 2)
        self.assertEqual(response.data["totalDespachado"], 1)
        self.assertEqual(response.data["lastWorkedProject"]["id"], str(completo.id))


class AdjuntoUploadTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        login_as_test_colaborador(self.client)
        self.solicitud = Solicitud.objects.create(
            name="Test", area="Sistemas", objective="x", problem_description="y"
        )

    def test_rechaza_extension_no_permitida(self):
        archivo = SimpleUploadedFile("virus.exe", b"contenido", content_type="application/octet-stream")
        response = self.client.post(
            f"/api/solicitudes/{self.solicitud.id}/adjuntos/", {"file": archivo}, format="multipart"
        )
        self.assertEqual(response.status_code, 400)

    def test_acepta_extension_permitida(self):
        archivo = SimpleUploadedFile("mockup.png", b"contenido", content_type="image/png")
        response = self.client.post(
            f"/api/solicitudes/{self.solicitud.id}/adjuntos/", {"file": archivo}, format="multipart"
        )
        self.assertEqual(response.status_code, 201)


class GenerarDocumentoMarkdownTests(TestCase):
    def test_nodo_sin_id_no_rompe_generacion(self):
        proyecto = Proyecto.objects.create(
            name="Test",
            business_flow={"nodes": [{"type": "start", "label": "Inicio"}], "edges": []},
        )
        markdown = generar_documento_markdown(proyecto)
        self.assertIn("DOCUMENTO DE REQUERIMIENTOS", markdown)

    def test_incluye_criterios_de_exito_y_fuera_de_alcance(self):
        proyecto = Proyecto.objects.create(
            name="Test",
            success_criteria=["El reporte se genera en menos de 5 minutos."],
            out_of_scope=["No incluye integración con nómina."],
        )
        markdown = generar_documento_markdown(proyecto)
        self.assertIn("CRITERIOS DE ÉXITO", markdown)
        self.assertIn("El reporte se genera en menos de 5 minutos.", markdown)
        self.assertIn("FUERA DE ALCANCE", markdown)
        self.assertIn("No incluye integración con nómina.", markdown)

    def test_contexto_tecnico_solo_aparece_si_fue_diligenciado(self):
        sin_contexto = Proyecto.objects.create(name="Sin contexto")
        con_contexto = Proyecto.objects.create(
            name="Con contexto", technical_context="Se integra con el ERP SAP vía API REST."
        )
        self.assertNotIn("CONTEXTO TÉCNICO", generar_documento_markdown(sin_contexto))
        self.assertIn("CONTEXTO TÉCNICO", generar_documento_markdown(con_contexto))
        self.assertIn("Se integra con el ERP SAP", generar_documento_markdown(con_contexto))


class GenerarDocumentoPdfTests(TestCase):
    def test_genera_bytes_de_pdf_valido(self):
        proyecto = Proyecto.objects.create(name="Test PDF", objective="Automatizar reportes")
        contenido = generar_documento_pdf(proyecto)
        self.assertIsInstance(contenido, bytes)
        self.assertTrue(contenido.startswith(b"%PDF"))
        self.assertGreater(len(contenido), 500)

    def test_endpoint_documento_pdf_devuelve_pdf_descargable(self):
        proyecto = Proyecto.objects.create(name="Test")
        client = APIClient()
        login_as_test_colaborador(client)
        response = client.get(f"/api/proyectos/{proyecto.id}/documento-pdf/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Content-Type"], "application/pdf")
        self.assertIn(f"requirements-{proyecto.code}.pdf", response["Content-Disposition"])


class GenerarPromptIaTests(TestCase):
    def test_prompt_siempre_incluye_fallback_fuera_de_alcance_y_contexto_tecnico(self):
        proyecto = Proyecto.objects.create(name="Test")
        prompt = generar_prompt_ia(proyecto)
        self.assertIn("FUERA DE ALCANCE", prompt)
        self.assertIn("CONTEXTO TÉCNICO DEL SISTEMA DESTINO", prompt)
        self.assertIn("No se definió contexto técnico específico", prompt)


class GenerarContextPackZipTests(TestCase):
    def test_zip_incluye_requirements_y_un_prompt_por_perfil(self):
        proyecto = Proyecto.objects.create(name="Test")
        contenido = generar_context_pack_zip(proyecto)
        with zipfile.ZipFile(BytesIO(contenido)) as zf:
            nombres = set(zf.namelist())
            self.assertIn("requirements.md", nombres)
            for perfil in TOOL_INSTRUCTIONS:
                self.assertIn(f"prompt-{perfil}.md", nombres)
            self.assertIn("DOCUMENTO DE REQUERIMIENTOS", zf.read("requirements.md").decode())
            self.assertIn("FUERA DE ALCANCE", zf.read("prompt-claude.md").decode())

    def test_zip_incluye_agents_permissions_y_project_memory(self):
        proyecto = Proyecto.objects.create(name="Test")
        contenido = generar_context_pack_zip(proyecto)
        with zipfile.ZipFile(BytesIO(contenido)) as zf:
            nombres = set(zf.namelist())
            self.assertIn("AGENTS.md", nombres)
            self.assertIn("permissions.md", nombres)
            self.assertIn("project-memory.md", nombres)
            self.assertIn("permissions.md", zf.read("AGENTS.md").decode())
            self.assertIn("project-memory.md", zf.read("AGENTS.md").decode())

    def test_endpoint_context_pack_devuelve_zip_descargable(self):
        proyecto = Proyecto.objects.create(name="Test")
        client = APIClient()
        login_as_test_colaborador(client)
        response = client.get(f"/api/proyectos/{proyecto.id}/context-pack/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Content-Type"], "application/zip")
        self.assertIn(f"context-pack-{proyecto.code}.zip", response["Content-Disposition"])


class GenerarAgentsMdYPermisosTests(TestCase):
    def test_agents_md_sin_convencion_pide_proponer_una(self):
        proyecto = Proyecto.objects.create(name="Test")
        contenido = generar_agents_md(proyecto)
        self.assertIn("No se sugirió una convención", contenido)
        self.assertIn("permissions.md", contenido)
        self.assertIn("project-memory.md", contenido)

    def test_agents_md_siempre_prioriza_revisar_el_repositorio_existente(self):
        proyecto = Proyecto.objects.create(name="Test")
        contenido = generar_agents_md(proyecto)
        self.assertIn("YA tiene un sistema", contenido)
        self.assertIn("nunca crees una convención paralela", contenido)

    def test_agents_md_con_convencion_la_incluye_explicitamente(self):
        proyecto = Proyecto.objects.create(name="Test", permission_convention="[modulo].[accion]")
        contenido = generar_agents_md(proyecto)
        self.assertIn("[modulo].[accion]", contenido)

    def test_permissions_seed_refleja_convencion_definida(self):
        proyecto = Proyecto.objects.create(name="Test", permission_convention="PERM_[MODULO]_[ACCION]")
        contenido = generar_permissions_md_seed(proyecto)
        self.assertIn("PERM_[MODULO]_[ACCION]", contenido)

    def test_permissions_seed_sin_convencion_indica_que_falta_definirla(self):
        proyecto = Proyecto.objects.create(name="Test")
        contenido = generar_permissions_md_seed(proyecto)
        self.assertIn("aún no definida", contenido)

    def test_project_memory_seed_incluye_encabezados_esperados(self):
        proyecto = Proyecto.objects.create(name="Test")
        contenido = generar_project_memory_md_seed(proyecto)
        self.assertIn("## Convenciones", contenido)
        self.assertIn("## Decisiones de Arquitectura", contenido)

    def test_prompt_ia_incluye_bloque_de_control_de_permisos(self):
        proyecto = Proyecto.objects.create(name="Test", permission_convention="[modulo].[accion]")
        prompt = generar_prompt_ia(proyecto)
        self.assertIn("CONTROL DE PERMISOS", prompt)
        self.assertIn("[modulo].[accion]", prompt)


class EncontrarProyectosSimilaresTests(TestCase):
    def setUp(self):
        Proyecto.objects.create(
            name="Control de Inventario de Bodega",
            requesting_area="Producción",
            objective="Llevar el control del inventario de vidrio en bodega",
            current_situation="Se registra en Excel de forma manual",
            existing_problem="No hay trazabilidad de existencias",
        )
        Proyecto.objects.create(
            name="Portal de Vacaciones",
            requesting_area="Recursos Humanos",
            objective="Permitir a empleados solicitar vacaciones en línea",
            current_situation="Se solicita por correo electrónico",
            existing_problem="No hay control centralizado de solicitudes",
        )

    def test_encuentra_proyecto_con_vocabulario_similar(self):
        resultados = encontrar_proyectos_similares(
            "Necesitamos controlar el inventario de vidrio en la bodega de producción"
        )
        self.assertEqual(len(resultados), 1)
        score, proyecto = resultados[0]
        self.assertEqual(proyecto.name, "Control de Inventario de Bodega")
        self.assertGreater(score, 0)

    def test_texto_sin_relacion_no_devuelve_resultados(self):
        resultados = encontrar_proyectos_similares("Facturación electrónica para clientes internacionales")
        self.assertEqual(resultados, [])

    def test_texto_vacio_no_devuelve_resultados(self):
        self.assertEqual(encontrar_proyectos_similares(""), [])

    def test_endpoint_similares_devuelve_coincidencias_ordenadas(self):
        client = APIClient()
        login_as_test_colaborador(client)
        response = client.post(
            "/api/solicitudes/similares/",
            {
                "name": "Inventario de Bodega 2",
                "objective": "Controlar inventario de vidrio en bodega",
                "problemDescription": "Hoy se lleva en Excel",
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.data), 1)
        self.assertEqual(response.data[0]["name"], "Control de Inventario de Bodega")
        self.assertIn("score", response.data[0])


class GenerarIaTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        login_as_test_colaborador(self.client)
        self.proyecto = Proyecto.objects.create(name="Test", objective="Automatizar reportes")

    def test_construir_prompt_incluye_contexto_y_etiqueta(self):
        prompt = ai_generation.construir_prompt(self.proyecto, "casos_prueba")
        self.assertIn("Casos de Prueba", prompt)
        self.assertIn("DOCUMENTO DE REQUERIMIENTOS", prompt)
        self.assertIn("Automatizar reportes", prompt)

    def test_tipo_desconocido_lanza_value_error(self):
        with self.assertRaises(ValueError):
            ai_generation.construir_prompt(self.proyecto, "tipo_inexistente")

    def test_endpoint_tipo_invalido_devuelve_400(self):
        response = self.client.post(
            f"/api/proyectos/{self.proyecto.id}/generar-ia/", {"tipo": "no_existe"}, format="json"
        )
        self.assertEqual(response.status_code, 400)

    @patch("requerimientos.ai_client.generar_texto")
    def test_endpoint_generar_ia_devuelve_texto_generado(self, mock_generar_texto):
        mock_generar_texto.return_value = "| ID | Escenario |\n|----|-----------|\n| 1 | Login exitoso |"
        response = self.client.post(
            f"/api/proyectos/{self.proyecto.id}/generar-ia/", {"tipo": "casos_prueba"}, format="json"
        )
        self.assertEqual(response.status_code, 200)
        self.assertIn("Login exitoso", response.data["markdown"])
        mock_generar_texto.assert_called_once()

    @patch("requerimientos.ai_client.generar_texto")
    def test_endpoint_propaga_error_de_gemini_como_502(self, mock_generar_texto):
        mock_generar_texto.side_effect = ai_client.GeminiError("cuota agotada")
        response = self.client.post(
            f"/api/proyectos/{self.proyecto.id}/generar-ia/", {"tipo": "riesgos"}, format="json"
        )
        self.assertEqual(response.status_code, 502)
        self.assertIn("cuota agotada", response.data["detail"])


class CompletarSeccionesTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        login_as_test_colaborador(self.client)

    def test_campos_vacios_detecta_solo_los_no_diligenciados(self):
        proyecto = Proyecto.objects.create(
            name="Test",
            objective="Ya definido",
            business_rules=["Una regla"],
        )
        vacios = ai_generation.campos_vacios(proyecto)
        self.assertNotIn("objective", vacios)
        self.assertNotIn("businessRules", vacios)
        self.assertIn("currentSituation", vacios)
        self.assertIn("successCriteria", vacios)

    def test_no_llama_a_gemini_si_no_hay_nada_que_completar(self):
        proyecto = Proyecto.objects.create(
            name="Test",
            objective="x",
            current_situation="x",
            existing_problem="x",
            expected_outcome="x",
            business_rules=["x"],
            success_criteria=["x"],
            out_of_scope=["x"],
            technical_context="x",
        )
        with patch("requerimientos.ai_client.generar_json") as mock_generar_json:
            propuestas = ai_generation.generar_propuestas_completar(proyecto)
        self.assertEqual(propuestas, {})
        mock_generar_json.assert_not_called()

    @patch("requerimientos.ai_client.generar_json")
    def test_pide_solo_los_campos_vacios_con_su_tipo_correcto(self, mock_generar_json):
        proyecto = Proyecto.objects.create(name="Test", objective="Ya definido")
        mock_generar_json.return_value = {"currentSituation": "propuesta", "businessRules": ["regla propuesta"]}

        propuestas = ai_generation.generar_propuestas_completar(proyecto)

        self.assertEqual(propuestas["currentSituation"], "propuesta")
        self.assertEqual(propuestas["businessRules"], ["regla propuesta"])
        _, esquema = mock_generar_json.call_args[0]
        self.assertNotIn("objective", esquema["properties"])  # ya diligenciado, no se pide
        self.assertEqual(esquema["properties"]["businessRules"]["type"], "ARRAY")
        self.assertEqual(esquema["properties"]["currentSituation"]["type"], "STRING")

    @patch("requerimientos.ai_client.generar_json")
    def test_endpoint_completar_secciones_devuelve_propuestas(self, mock_generar_json):
        proyecto = Proyecto.objects.create(name="Test")
        mock_generar_json.return_value = {"objective": "propuesta de objetivo"}

        response = self.client.post(f"/api/proyectos/{proyecto.id}/completar-secciones/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["propuestas"]["objective"], "propuesta de objetivo")

    @patch("requerimientos.ai_client.generar_json")
    def test_endpoint_propaga_error_de_gemini_como_502(self, mock_generar_json):
        proyecto = Proyecto.objects.create(name="Test")
        mock_generar_json.side_effect = ai_client.GeminiError("JSON inválido")

        response = self.client.post(f"/api/proyectos/{proyecto.id}/completar-secciones/")

        self.assertEqual(response.status_code, 502)


class CompletarFlujoTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        login_as_test_colaborador(self.client)

    def test_no_propone_flujo_si_ya_existe_uno(self):
        proyecto = Proyecto.objects.create(
            name="Test", business_flow={"nodes": [{"id": "n1", "type": "start", "label": "Inicio"}], "edges": []}
        )
        with patch("requerimientos.ai_client.generar_json") as mock_generar_json:
            propuesta = ai_generation.generar_propuesta_flujo(proyecto)
        self.assertEqual(propuesta, {})
        mock_generar_json.assert_not_called()

    @patch("requerimientos.ai_client.generar_json")
    def test_calcula_posiciones_y_normaliza_tipo_invalido(self, mock_generar_json):
        proyecto = Proyecto.objects.create(name="Test")
        mock_generar_json.return_value = {
            "nodes": [
                {"id": "n1", "type": "start", "label": "Inicio"},
                {"id": "n2", "type": "tipo_raro", "label": "Paso intermedio"},
                {"id": "n3", "type": "end", "label": "Fin"},
            ],
            "edges": [{"from": "n1", "to": "n2"}, {"from": "n2", "to": "n3", "label": "aprobado"}],
        }

        propuesta = ai_generation.generar_propuesta_flujo(proyecto)

        self.assertEqual(len(propuesta["nodes"]), 3)
        self.assertEqual(propuesta["nodes"][1]["type"], "activity")  # tipo inválido -> normalizado
        # posiciones calculadas, no inventadas por Gemini
        self.assertTrue(all("x" in n and "y" in n for n in propuesta["nodes"]))
        self.assertLess(propuesta["nodes"][0]["y"], propuesta["nodes"][1]["y"])
        self.assertEqual(len(propuesta["edges"]), 2)

    @patch("requerimientos.ai_client.generar_json")
    def test_descarta_edges_con_referencias_a_nodos_inexistentes(self, mock_generar_json):
        proyecto = Proyecto.objects.create(name="Test")
        mock_generar_json.return_value = {
            "nodes": [{"id": "n1", "type": "start", "label": "Inicio"}],
            "edges": [{"from": "n1", "to": "no-existe"}],
        }

        propuesta = ai_generation.generar_propuesta_flujo(proyecto)

        self.assertEqual(propuesta["edges"], [])

    @patch("requerimientos.ai_client.generar_json")
    def test_endpoint_completar_flujo_devuelve_propuesta(self, mock_generar_json):
        proyecto = Proyecto.objects.create(name="Test")
        mock_generar_json.return_value = {
            "nodes": [{"id": "n1", "type": "start", "label": "Inicio"}, {"id": "n2", "type": "end", "label": "Fin"}],
            "edges": [{"from": "n1", "to": "n2"}],
        }

        response = self.client.post(f"/api/proyectos/{proyecto.id}/completar-flujo/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.data["propuesta"]["nodes"]), 2)

    @patch("requerimientos.ai_client.generar_json")
    def test_endpoint_propaga_error_de_gemini_como_502(self, mock_generar_json):
        proyecto = Proyecto.objects.create(name="Test")
        mock_generar_json.side_effect = ai_client.GeminiError("cuota agotada")

        response = self.client.post(f"/api/proyectos/{proyecto.id}/completar-flujo/")

        self.assertEqual(response.status_code, 502)


class GenerarTextoReintentosTests(TestCase):
    """El timeout de lectura (ssl.py) llega como TimeoutError puro, no como
    urllib.error.URLError: sin manejarlo explícitamente, escapaba como 500."""

    def _mock_respuesta_exitosa(self, texto="ok"):
        mock_resp = MagicMock()
        mock_resp.read.return_value = json.dumps(
            {"candidates": [{"content": {"parts": [{"text": texto}]}}]}
        ).encode("utf-8")
        mock_resp.__enter__.return_value = mock_resp
        mock_resp.__exit__.return_value = False
        return mock_resp

    @patch("requerimientos.ai_client.time.sleep")
    @patch("urllib.request.urlopen")
    def test_reintenta_ante_timeout_y_al_final_tiene_exito(self, mock_urlopen, mock_sleep):
        mock_urlopen.side_effect = [
            TimeoutError("The read operation timed out"),
            TimeoutError("The read operation timed out"),
            self._mock_respuesta_exitosa("listo"),
        ]
        with patch.dict(os.environ, {"GEMINI_API_KEY": "fake-key"}):
            resultado = ai_client.generar_texto("prompt de prueba")
        self.assertEqual(resultado, "listo")
        self.assertEqual(mock_urlopen.call_count, 3)

    @patch("requerimientos.ai_client.time.sleep")
    @patch("urllib.request.urlopen")
    def test_agota_reintentos_y_lanza_gemini_error(self, mock_urlopen, mock_sleep):
        mock_urlopen.side_effect = TimeoutError("The read operation timed out")
        with patch.dict(os.environ, {"GEMINI_API_KEY": "fake-key"}):
            with self.assertRaises(ai_client.GeminiError):
                ai_client.generar_texto("prompt de prueba")
        self.assertEqual(mock_urlopen.call_count, ai_client.INTENTOS_POR_DEFECTO)

    @patch("requerimientos.ai_client.time.sleep")
    @patch("urllib.request.urlopen")
    def test_no_reintenta_ante_error_http_no_transitorio(self, mock_urlopen, mock_sleep):
        mock_urlopen.side_effect = urllib.error.HTTPError(
            url="x", code=400, msg="bad request", hdrs=None, fp=BytesIO(b"solicitud invalida")
        )
        with patch.dict(os.environ, {"GEMINI_API_KEY": "fake-key"}):
            with self.assertRaises(ai_client.GeminiError):
                ai_client.generar_texto("prompt de prueba")
        self.assertEqual(mock_urlopen.call_count, 1)

    @patch("requerimientos.ai_client.time.sleep")
    @patch("urllib.request.urlopen")
    def test_reintenta_ante_503_transitorio(self, mock_urlopen, mock_sleep):
        mock_urlopen.side_effect = [
            urllib.error.HTTPError(url="x", code=503, msg="unavailable", hdrs=None, fp=BytesIO(b"sobrecarga")),
            self._mock_respuesta_exitosa("listo"),
        ]
        with patch.dict(os.environ, {"GEMINI_API_KEY": "fake-key"}):
            resultado = ai_client.generar_texto("prompt de prueba")
        self.assertEqual(resultado, "listo")
        self.assertEqual(mock_urlopen.call_count, 2)
