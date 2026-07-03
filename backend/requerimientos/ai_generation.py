"""Entregables generados con IA a partir del contexto ya levantado (los "botones" post-contexto).

A diferencia de `services.py` (templating puro, sin red), este módulo sí llama
a un LLM (Gemini). Reutiliza `generar_documento_markdown` como única fuente de
contexto de negocio, para no duplicar cómo se arma ese contexto ni arriesgar
que estos entregables queden desalineados con el documento/prompt normales.
"""

from . import ai_client, services

GENERADORES_IA = {
    "casos_prueba": (
        "Casos de Prueba",
        "Genera una lista exhaustiva de casos de prueba (positivos, negativos y de borde) "
        "en una tabla Markdown con columnas: ID, Escenario, Pasos, Resultado Esperado. "
        "Basa cada caso en las Reglas de Negocio y los Criterios de Éxito del documento; "
        "no inventes funcionalidad fuera de la sección Fuera de Alcance.",
    ),
    "historias_usuario": (
        "Historias de Usuario",
        "Redacta las Historias de Usuario necesarias para implementar este requerimiento, "
        "en formato 'Como [rol], quiero [acción], para [beneficio]', agrupadas según el flujo "
        "operativo del documento. Incluye criterios de aceptación verificables en Gherkin "
        "(Dado/Cuando/Entonces) para cada historia.",
    ),
    "plan_tecnico": (
        "Plan Técnico",
        "Redacta un plan técnico de implementación. La mayoría de las veces el repositorio "
        "destino YA tiene una arquitectura, un modelo de datos y componentes relacionados en uso: "
        "identifícalos a partir del Contexto Técnico del documento y reutilízalos o extiéndelos; "
        "solo propone algo nuevo si el documento indica que no hay nada relacionado o que el "
        "proyecto es nuevo. Incluye: arquitectura (existente a reutilizar, o nueva si aplica), "
        "componentes a crear o modificar, dependencias, riesgos técnicos y una secuencia de tareas "
        "ordenada por prioridad. Sé específico y accionable, no genérico.",
    ),
    "riesgos": (
        "Riesgos",
        "Identifica los riesgos técnicos y de negocio de implementar este requerimiento "
        "(dependencias externas, ambigüedades de alcance, supuestos no confirmados, riesgos de "
        "rendimiento o seguridad). Para cada riesgo indica probabilidad, impacto y una mitigación "
        "concreta.",
    ),
}


def construir_prompt(proyecto, tipo: str, request=None) -> str:
    if tipo not in GENERADORES_IA:
        raise ValueError(f"Tipo de generación desconocido: {tipo}")
    etiqueta, instruccion = GENERADORES_IA[tipo]
    contexto = services.generar_documento_markdown(proyecto, request=request)

    return f"""Eres un experto Ingeniero de Software y Analista de Negocio de Tecnoglass.
A partir ÚNICAMENTE del siguiente documento de requerimientos, genera: {etiqueta}.

{instruccion}

No inventes alcance que no esté sustentado en el documento. Si falta información para completar
alguna sección, indícalo explícitamente en vez de asumir.

---
DOCUMENTO DE REQUERIMIENTOS:

{contexto}
---

Genera el entregable ahora, en Markdown, listo para incluir en el Context Pack del proyecto."""


def generar_entregable_ia(proyecto, tipo: str, request=None) -> str:
    prompt = construir_prompt(proyecto, tipo, request=request)
    return ai_client.generar_texto(prompt)


# --- Autocompletar secciones vacías (texto/listas) ---------------------------
#
# A diferencia de GENERADORES_IA (texto libre para copiar), esto propone
# valores estructurados por campo para que el analista los revise y, si los
# aprueba, se apliquen directamente al proyecto. El Flujo Operativo se maneja
# aparte (ver generar_propuesta_flujo): no es un campo de texto/lista simple.
#
# clave (camelCase, como en StepsData) -> (atributo del modelo, es_lista, etiqueta)
CAMPOS_A_COMPLETAR = {
    "objective": ("objective", False, "Objetivo Principal"),
    "currentSituation": ("current_situation", False, "Situación Actual"),
    "existingProblem": ("existing_problem", False, "Falla o Problema Identificado"),
    "expectedOutcome": ("expected_outcome", False, "Resultado Esperado por el Negocio"),
    "businessRules": ("business_rules", True, "Reglas de Negocio"),
    "successCriteria": ("success_criteria", True, "Criterios de Éxito"),
    "outOfScope": ("out_of_scope", True, "Fuera de Alcance"),
    "technicalContext": ("technical_context", False, "Contexto Técnico"),
}


def campos_vacios(proyecto) -> list:
    return [clave for clave, (atributo, _, _) in CAMPOS_A_COMPLETAR.items() if not getattr(proyecto, atributo)]


def generar_propuestas_completar(proyecto, request=None) -> dict:
    """Propone contenido solo para los campos de texto/listas que estén vacíos.

    Devuelve {} si no hay nada que completar (evita una llamada a Gemini
    innecesaria). No escribe nada en el proyecto: eso lo hace el frontend
    solo si el analista aprueba la propuesta.
    """
    claves = campos_vacios(proyecto)
    if not claves:
        return {}

    contexto = services.generar_documento_markdown(proyecto, request=request)
    descripcion_campos = "\n".join(f'- "{clave}": {CAMPOS_A_COMPLETAR[clave][2]}' for clave in claves)

    prompt = f"""Eres un Analista de Negocio experto de Tecnoglass.
El siguiente documento de requerimientos tiene secciones vacías. Redacta una propuesta de
contenido en lenguaje de negocio (no técnico) para cada una, basándote únicamente en las pistas
ya presentes en el documento (nombre del proyecto, objetivo, situación actual, problema, reglas
ya definidas, etc.). No agregues prefijos ni marcadores de advertencia: escribe el contenido tal
cual iría en el campo, porque la interfaz que lo mostrará ya lo presenta como una propuesta
pendiente de aprobación del analista.

Secciones a completar:
{descripcion_campos}

---
DOCUMENTO DE REQUERIMIENTOS:

{contexto}
---"""

    esquema = {
        "type": "OBJECT",
        "properties": {
            clave: (
                {"type": "ARRAY", "items": {"type": "STRING"}}
                if CAMPOS_A_COMPLETAR[clave][1]
                else {"type": "STRING"}
            )
            for clave in claves
        },
        "required": claves,
    }
    return ai_client.generar_json(prompt, esquema)


# --- Autocompletar el Flujo Operativo ---------------------------------------
#
# El flujo es un grafo (nodos + transiciones), no texto plano, pero lo único
# realmente frágil de generarlo con IA son las coordenadas x/y del canvas: no
# hay una posición "correcta" que un LLM pueda inferir de forma confiable. En
# vez de pedírselas, se le pide únicamente el contenido semántico (tipo de
# paso, etiqueta, descripción, transiciones) y las posiciones se calculan acá
# con un layout vertical simple y determinístico — el mismo tipo de
# posicionamiento que ya usa el editor manual al crear un nodo nuevo. El
# resultado queda tan editable como un flujo hecho a mano: el analista lo
# ajusta arrastrando nodos en el editor visual existente.
TIPOS_NODO_VALIDOS = ["start", "activity", "decision", "end"]


def generar_propuesta_flujo(proyecto, request=None) -> dict:
    """Propone nodos/transiciones del Flujo Operativo solo si aún no hay ninguno.

    Devuelve {} si el proyecto ya tiene un flujo (para no pisar trabajo manual)
    o si Gemini no propone ningún nodo utilizable.
    """
    flujo_actual = proyecto.business_flow or {}
    if flujo_actual.get("nodes"):
        return {}

    contexto = services.generar_documento_markdown(proyecto, request=request)
    prompt = f"""Eres un Analista de Negocio experto de Tecnoglass.
A partir del siguiente documento de requerimientos, propone el Flujo Operativo del negocio: la
secuencia de pasos que debe seguir el proceso, desde que inicia hasta que termina.

Reglas:
- El primer nodo debe ser de tipo "start" y el último de tipo "end".
- Usa "decision" solo en los puntos donde el flujo se bifurca según una condición.
- El resto de los pasos son de tipo "activity".
- Ordena el arreglo "nodes" en la secuencia lógica real del flujo, de inicio a fin.
- Cada nodo necesita un "id" corto y único (ej. "n1", "n2"...) para que las transiciones
  ("edges") puedan referenciarlo por "from"/"to".
- No inventes pasos que no estén sustentados en el documento; si la información es
  insuficiente, propone el flujo mínimo razonable implícito en el objetivo y las reglas.

---
DOCUMENTO DE REQUERIMIENTOS:

{contexto}
---"""

    esquema = {
        "type": "OBJECT",
        "properties": {
            "nodes": {
                "type": "ARRAY",
                "items": {
                    "type": "OBJECT",
                    "properties": {
                        "id": {"type": "STRING"},
                        "type": {"type": "STRING", "enum": TIPOS_NODO_VALIDOS},
                        "label": {"type": "STRING"},
                        "description": {"type": "STRING"},
                    },
                    "required": ["id", "type", "label"],
                },
            },
            "edges": {
                "type": "ARRAY",
                "items": {
                    "type": "OBJECT",
                    "properties": {
                        "from": {"type": "STRING"},
                        "to": {"type": "STRING"},
                        "label": {"type": "STRING"},
                    },
                    "required": ["from", "to"],
                },
            },
        },
        "required": ["nodes", "edges"],
    }

    data = ai_client.generar_json(prompt, esquema)
    nodos = data.get("nodes") or []
    if not nodos:
        return {}

    for indice, nodo in enumerate(nodos):
        if nodo.get("type") not in TIPOS_NODO_VALIDOS:
            nodo["type"] = "activity"
        nodo["x"] = 200
        nodo["y"] = 100 + indice * 130
        nodo.setdefault("description", "")

    ids_validos = {nodo["id"] for nodo in nodos}
    edges = [
        {"id": f"edge-{indice}", "from": edge["from"], "to": edge["to"], "label": edge.get("label", "")}
        for indice, edge in enumerate(data.get("edges") or [])
        if edge.get("from") in ids_validos and edge.get("to") in ids_validos
    ]

    return {"nodes": nodos, "edges": edges}
