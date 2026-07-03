from django.core.management.base import BaseCommand

from catalogs.models import Area, Colaborador
from requerimientos.models import Proyecto, Solicitud


class Command(BaseCommand):
    help = "Carga catálogos y requerimientos de ejemplo para desarrollo/demo."

    def handle(self, *args, **options):
        areas = {
            "Sistemas": "SIS",
            "Logística": "LOG",
            "Producción": "PROD",
            "Ventas": "VEN",
            "Finanzas": "FIN",
            "Talento Humano": "TH",
            "Calidad": "CAL",
        }
        area_objs = {}
        for name, code in areas.items():
            area_objs[name], _ = Area.objects.get_or_create(name=name, defaults={"code": code})

        colaboradores = [
            ("Iber Masco", "iber.masco@energiasolarsa.com", "Líder Técnico", "Sistemas"),
            ("Carlos Perez", "carlos.perez@tecnoglass.com", "Analista Funcional", "Sistemas"),
            ("Diana Rincon", "diana.rincon@tecnoglass.com", "Analista Funcional", "Sistemas"),
            ("Luis Martinez", "luis.martinez@tecnoglass.com", "Usuario Clave (Key User)", "Logística"),
            ("Marta Gomez", "marta.gomez@tecnoglass.com", "Director de Sistemas", "Sistemas"),
            ("Andrés Holguín", "andres.holguin@tecnoglass.com", "Jefe de Producción", "Producción"),
            ("Mónica Vargas", "monica.vargas@tecnoglass.com", "Analista de Talento Humano", "Talento Humano"),
        ]
        colaborador_objs = {}
        for name, email, role, area_name in colaboradores:
            colaborador_objs[name], _ = Colaborador.objects.get_or_create(
                email=email, defaults={"name": name, "role": role, "area": area_objs[area_name]}
            )

        if Solicitud.objects.exists() or Proyecto.objects.exists():
            self.stdout.write(self.style.WARNING("Ya existen solicitudes/proyectos, se omite la carga de ejemplo."))
            return

        sol_merma = Solicitud.objects.create(
            name="Control de Merma en Hornos de Templado",
            area="Producción",
            business_owner=colaborador_objs["Andrés Holguín"],
            request_leader=colaborador_objs["Andrés Holguín"],
            priority="Crítica",
            objective="Registrar la merma de vidrio crudo que ingresa a los hornos de templado en tiempo real para optimizar la eficiencia del material.",
            problem_description="La merma se calcula de manera mensual de forma manual, lo que impide tomar medidas correctivas inmediatas ante fallas repetitivas en la calibración de los hornos.",
            benefit_expected="Ahorro proyectado del 3% de materia prima mensual mediante alertas inmediatas ante variaciones de temperatura o calibración.",
            required_date="2026-08-15",
        )

        Solicitud.objects.create(
            name="Sistema de Registro de Contratistas",
            area="Talento Humano",
            business_owner=colaborador_objs["Mónica Vargas"],
            request_leader=colaborador_objs["Mónica Vargas"],
            priority="Media",
            objective="Digitalizar el control de ingreso, afiliaciones de seguridad social y autorizaciones de contratistas externos que realizan labores dentro de la planta industrial.",
            problem_description="La portería recibe carpetas físicas de documentos que deben ser verificados manualmente uno por uno, generando demoras de hasta 30 minutos por persona en las horas pico.",
            benefit_expected="Habilitar un prerregistro web para contratistas de forma que al llegar solo se valide su huella o cédula en portería en menos de 10 segundos.",
            required_date="2026-10-01",
        )

        Proyecto.objects.create(
            name="Portal de Despachos Alusina",
            status="Borrador",
            requesting_area="Logística",
            responsible_person=colaborador_objs["Luis Martinez"],
            priority="Alta",
            objective="Estandarizar y automatizar el agendamiento y despacho de camiones con producto terminado (vidrio y aluminio) hacia las obras, reduciendo tiempos de espera en báscula.",
            current_situation="El coordinador de Tecnoglass envía un correo con la lista de despachos del día siguiente a la empresa transportadora.",
            existing_problem="La transportadora responde con la lista de camiones y conductores asignados en un archivo de Excel. El guardia en portería verifica manualmente la planilla impresa, solicita los documentos físicos y autoriza el ingreso de forma verbal. El camión hace fila esperando un muelle libre. Los conductores experimentan cuellos de botella de hasta 4 horas.",
            expected_outcome="Reducir el tiempo promedio de despacho de 4 horas a 45 minutos. Eliminar errores en las planillas de carga y mantener informado al cliente en tiempo real sobre el estado de su despacho.",
            business_flow={
                "nodes": [
                    {"id": "n1", "type": "start", "label": "Inicio: Orden SAP", "x": 100, "y": 150, "description": "Se detecta orden de venta liberada."},
                    {"id": "n2", "type": "activity", "label": "Autoprogramación en Portal", "x": 280, "y": 150, "description": "Transportista ingresa y selecciona muelle."},
                    {"id": "n3", "type": "decision", "label": "¿Documentación OK?", "x": 480, "y": 150, "description": "El sistema valida SOAT y licencias en línea."},
                    {"id": "n4", "type": "activity", "label": "Ingreso Express por QR", "x": 680, "y": 150, "description": "Guardia escanea QR en portería."},
                    {"id": "n5", "type": "end", "label": "Fin: Envío y Pesaje", "x": 880, "y": 150, "description": "Báscula registra peso final."},
                ],
                "edges": [
                    {"id": "e1", "from": "n1", "to": "n2"},
                    {"id": "e2", "from": "n2", "to": "n3"},
                    {"id": "e3", "from": "n3", "to": "n4", "label": "Sí"},
                    {"id": "e4", "from": "n4", "to": "n5"},
                    {"id": "e5", "from": "n3", "to": "n2", "label": "No: Corregir"},
                ],
            },
            business_rules=[
                "Solo el supervisor de logística puede anular o reasignar un muelle ya reservado.",
                "No permitir agendamiento de vehículos con SOAT o tecnomecánica vencida o que venza en menos de 5 días.",
                "El peso bruto del camión en báscula de entrada no debe superar la capacidad nominal del camión registrada en su tarjeta de propiedad.",
            ],
            success_criteria=[
                "El tiempo de espera en báscula baja de 4 horas a 45 minutos en promedio.",
                "El guardia de portería ya no digita nada: solo escanea el QR del transportista.",
                "El coordinador puede ver en una pantalla cuántos camiones están agendados para el día siguiente.",
            ],
            out_of_scope=[
                "No incluye la facturación ni el cobro del flete al transportista.",
                "No aplica para despachos internacionales, solo para obras dentro de Colombia.",
            ],
            technical_context="Debe integrarse con el módulo de Ventas de SAP (mismo ERP que usa Producción) para leer la orden liberada. Usar el mismo stack del Portal de Sistemas (Django REST + React/Vite) para mantener un solo backend interno.",
            observations="Es crítico que la interfaz de portería sea sumamente ligera y responsive, ya que los guardias la operarán principalmente desde tabletas industriales de 10 pulgadas bajo luz solar directa.",
        )

        proj_merma = Proyecto.objects.create(
            name="Control de Merma en Hornos de Templado",
            status="Borrador",
            requesting_area="Producción",
            responsible_person=colaborador_objs["Andrés Holguín"],
            priority="Crítica",
            objective=sol_merma.objective,
            current_situation="La merma de vidrio crudo se calcula manualmente al final de cada mes sin trazabilidad inmediata.",
            existing_problem="No es posible aplicar acciones correctivas al instante cuando se presentan desviaciones sistemáticas en la temperatura del horno o en la calidad de la carga.",
            expected_outcome="Lograr un registro digital ágil al pie de horno con alertas en tiempo real al equipo de calidad, proyectando una reducción del 3% en desperdicios mensuales.",
            business_rules=[
                "Todo descarte superior al 5% del lote actual debe requerir justificación obligatoria seleccionando una causa predefinida.",
                "Se deben bloquear nuevos ingresos de carga al horno si se detecta un pico de temperatura fuera del rango de tolerancia (620°C - 650°C).",
            ],
            success_criteria=[
                "El operador registra la merma de cada lote en menos de 1 minuto desde el piso de planta.",
                "Calidad recibe una alerta automática apenas se supera el 5% de descarte en un lote.",
                "Al cierre de mes, el ahorro de material se puede ver reflejado en un reporte sin trabajo manual.",
            ],
            out_of_scope=[
                "No incluye el mantenimiento predictivo de los hornos, solo el registro de merma.",
                "No aplica todavía a la planta de Barranquilla, solo a Cartagena en esta primera fase.",
            ],
            technical_context="Debe integrarse directamente con los PLC de los hornos para jalar la temperatura de manera automática sin digitación manual del operador.",
            observations="La interfaz debe funcionar en las tabletas resistentes que ya usa el equipo de calidad en piso de planta.",
        )
        sol_merma.status = "Convertido"
        sol_merma.converted_project = proj_merma
        sol_merma.save(update_fields=["status", "converted_project"])

        self.stdout.write(self.style.SUCCESS("Datos de ejemplo cargados correctamente."))
