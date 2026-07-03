"""Generación de los entregables del levantamiento: documento, prompt de IA y context.md.

Esta lógica vive en el backend (y no solo en el front) para que sea la
única fuente de verdad: cualquier cliente (la SPA, un futuro bot, un export
por lote) obtiene siempre el mismo documento a partir de los datos guardados.

El prompt de IA (`generar_prompt_ia`) está pensado para agentes de código
(Claude Code, Cursor, Copilot, etc.), no solo para lectura humana: por eso
incluye Criterios de Éxito verificables y una sección de Fuera de Alcance
explícita, que son las dos piezas que más ayudan a un agente a no inventar
alcance ni declarar "listo" prematuramente.
"""

import io
import re
import zipfile

import markdown as markdown_lib
from xhtml2pdf import pisa

from .models import Proyecto

TOOL_INSTRUCTIONS = {
    "cursor": """[INSTRUCCIONES ESPECÍFICAS PARA CURSOR / WINDSURF]
- Antes de generar nada, identifica el ORM, la librería de componentes/estilos y la arquitectura de
  capas que ya usa el repositorio destino, y síguelos; no introduzcas Prisma/Drizzle/Tailwind ni otra
  librería nueva si el proyecto ya tiene una equivalente en uso.
- Solo si el proyecto es nuevo y no tiene stack definido, una arquitectura de capas simple con
  Tailwind CSS y Lucide Icons es una opción razonable por defecto.
- Define primero los tipos y el modelo de datos correspondiente, extendiendo el esquema existente si
  ya hay uno relacionado.
- Crea el API router o los endpoints correspondientes para manejar las operaciones y validaciones.
- Escribe comentarios claros en español explicando la regla de negocio que se valida en cada controlador.""",
    "claude": """[INSTRUCCIONES ESPECÍFICAS PARA CLAUDE CODE CLI]
- Antes de escribir código, identifica el gestor de paquetes, el framework de pruebas y las
  convenciones de tipado que ya usa el repositorio, y síguelos; no asumas npm/Jest/TypeScript si el
  proyecto usa otra cosa.
- Genera código directo, limpio y de alto desempeño. Evita dependencias nuevas si ya existe una
  equivalente en el proyecto.
- Si el proyecto es nuevo y no tiene stack definido, indica los comandos necesarios para instalar
  dependencias y ejecutar el proyecto.
- Escribe pruebas unitarias esenciales que validen rigurosamente las reglas críticas del negocio,
  usando el framework de pruebas que ya use el repositorio.
- Antes de reportar la tarea como terminada, verifica uno por uno los Criterios de Éxito (sección 5) y confirma que no implementaste nada de la sección Fuera de Alcance (sección 6).""",
    "copilot": """[INSTRUCCIONES ESPECÍFICAS PARA GITHUB COPILOT / CHAT]
- Antes de generar código, revisa los patrones y componentes ya existentes en el repositorio y
  síguelos; no introduzcas un patrón nuevo si ya hay uno establecido para casos similares.
- Genera bloques de código completos y autocontenidos. No dejes marcadores "TODO" o código incompleto
  (salvo los TODO explícitos que pida AGENTS.md ante dudas de permisos).
- Proporciona explicaciones paso a paso de los patrones de diseño y controladores backend.
- Asegura que los formularios del frontend validen en tiempo real cada entrada de datos de acuerdo a las Reglas de Negocio definidas.""",
    "codex": """[INSTRUCCIONES ESPECÍFICAS PARA OPENAI CODEX / CLI AGENTS]
- Trabaja en incrementos pequeños y verificables: planifica los pasos antes de escribir código extenso de una sola vez.
- Prioriza cambios mínimos y localizados sobre reescrituras amplias; explica cualquier archivo nuevo que decidas crear.
- Ejecuta (o describe cómo ejecutar) las pruebas relevantes después de cada cambio significativo.
- Antes de reportar la tarea como terminada, verifica uno por uno los Criterios de Éxito (sección 5) y confirma que no implementaste nada de la sección Fuera de Alcance (sección 6).""",
    "generic": """[INSTRUCCIONES GENERALES DE DESARROLLO]
- Antes de implementar, identifica el stack, la arquitectura y el sistema de diseño ya establecidos
  en el repositorio destino, y respétalos estrictamente; no introduzcas uno nuevo si ya existe uno.
- Procede a implementar una solución de software completa basada en este requerimiento, integrada
  con lo que ya existe en el proyecto.
- Escribe código limpio y documentado, en el lenguaje y con el tipado que ya use el proyecto.
- Diseña una interfaz responsive alineada con el sistema de diseño ya existente; solo si el proyecto
  es nuevo, alinéate con los estándares modernos de Tecnoglass.""",
}


def _flow_steps_text(proyecto) -> str:
    nodes = (proyecto.business_flow or {}).get("nodes", [])
    if not nodes:
        return "No se ha dibujado un flujo todavía."
    return "\n".join(
        f'- [{n.get("type", "").upper()}] {n.get("label", "")}'
        + (f' ({n["description"]})' if n.get("description") else "")
        for n in nodes
    )


def _flow_edges_text(proyecto) -> str:
    flow = proyecto.business_flow or {}
    nodes_by_id = {n.get("id"): n for n in flow.get("nodes", [])}
    edges = flow.get("edges", [])
    if not edges:
        return "Sin transiciones registradas."
    lines = []
    for e in edges:
        origin = nodes_by_id.get(e.get("from"), {}).get("label", "?")
        target = nodes_by_id.get(e.get("to"), {}).get("label", "?")
        label = f' cuando [{e["label"]}]' if e.get("label") else ""
        lines.append(f'  - De "{origin}" hacia "{target}"{label}')
    return "\n".join(lines)


def _rules_text(proyecto, prefix_ai: bool = False) -> str:
    rules = proyecto.business_rules or []
    if not rules:
        return "No se han definido reglas aún."
    if prefix_ai:
        return "\n".join(f"- RULE [TG-{i + 1}]: {r}" for i, r in enumerate(rules))
    return "\n".join(f"{i + 1}. {r}" for i, r in enumerate(rules))


def _success_criteria_text(proyecto, ai_style: bool = False) -> str:
    criteria = proyecto.success_criteria or []
    if not criteria:
        return (
            "No se registraron criterios de éxito explícitos. Antes de continuar, "
            "confirme con el solicitante cómo sabrá que el requerimiento quedó resuelto."
            if ai_style
            else "No se definieron criterios de éxito todavía."
        )
    if ai_style:
        return "\n".join(f"- [ ] {c}" for c in criteria)
    return "\n".join(f"{i + 1}. {c}" for i, c in enumerate(criteria))


def _out_of_scope_text(proyecto, ai_style: bool = False) -> str:
    items = proyecto.out_of_scope or []
    if not items:
        return (
            "No se registraron exclusiones explícitas. Ante cualquier ambigüedad, "
            "prefiera siempre el alcance mínimo que cumpla los Criterios de Éxito "
            "en lugar de asumir funcionalidad adicional."
            if ai_style
            else "No se definieron exclusiones de alcance."
        )
    return "\n".join(f"- {item}" for item in items)


def _technical_context_block(proyecto, heading: str) -> str:
    """Sección opcional: solo aparece en el documento/prompt si fue diligenciada."""
    context = (proyecto.technical_context or "").strip()
    if not context:
        return ""
    return f"\n\n{heading}\n{context}"


def _attachments_text(proyecto, ai_style: bool = False, request=None) -> str:
    attachments = list(proyecto.attachments.all())
    if not attachments:
        return "Ninguno." if ai_style else "Ninguna referencia adjunta."

    def _url(a):
        if not a.file:
            return None
        return request.build_absolute_uri(a.file.url) if request else a.file.url

    lines = []
    for a in attachments:
        url = _url(a)
        if ai_style:
            line = f"- Archivo: {a.name} (Tipo: {a.type})"
            if url:
                line += f" — {url}"
        else:
            line = f"- {a.name} ({a.type} - {a.size})"
            if url:
                line += f" — {url}"
        lines.append(line)
    return "\n".join(lines)


def _nombre_responsable(proyecto) -> str:
    return proyecto.responsible_person.name if proyecto.responsible_person_id else "No definido"


def generar_documento_markdown(proyecto, request=None) -> str:
    tecnico = _technical_context_block(proyecto, "## 8. CONTEXTO TÉCNICO PARA EL EQUIPO DE DESARROLLO")
    obs_num = 9 if tecnico else 8

    return f"""# DOCUMENTO DE REQUERIMIENTOS FUNCIONALES

## 1. INFORMACIÓN GENERAL
- **Nombre de la Iniciativa:** {proyecto.name or "No definido"}
- **Área Solicitante:** {proyecto.requesting_area or "No definido"}
- **Líder/Responsable:** {_nombre_responsable(proyecto)}
- **Prioridad del Requerimiento:** {proyecto.priority or "No definido"}
- **Objetivo Principal:**
  {proyecto.objective or "No redactado aún."}

## 2. DIAGNÓSTICO DEL PROBLEMA
- **Situación Actual (¿Qué sucede hoy?):**
  {proyecto.current_situation or "No ingresada."}
- **Falla Crítica/Problema Identificado:**
  {proyecto.existing_problem or "No ingresada."}
- **Resultado Esperado por el Negocio:**
  {proyecto.expected_outcome or "No ingresado."}

## 3. FLUJO OPERATIVO DEL NEGOCIO
Este flujo resume el comportamiento secuencial deseado para que el desarrollador comprenda el proceso del software:

### Pasos Clave del Flujo:
{_flow_steps_text(proyecto)}

### Transiciones y Decisiones:
{_flow_edges_text(proyecto)}

## 4. REGLAS DE NEGOCIO OBLIGATORIAS
Estas reglas de control y validación deben ser programadas rigurosamente:
{_rules_text(proyecto)}

## 5. CRITERIOS DE ÉXITO
¿Cómo sabrá el solicitante que este requerimiento quedó resuelto?
{_success_criteria_text(proyecto)}

## 6. FUERA DE ALCANCE
Esta solución explícitamente NO debe incluir:
{_out_of_scope_text(proyecto)}

## 7. REFERENCIAS Y ADJUNTOS CENTRALIZADOS
Archivos de guía, layouts, mockups o documentación de apoyo:
{_attachments_text(proyecto, request=request)}
{tecnico}

## {obs_num}. OBSERVACIONES ADICIONALES
{proyecto.observations or "Sin observaciones adicionales."}

---
*Documento autogenerado en Tecnoglass - Estandarización de Requisitos Rápidos.*""".strip()


_PDF_CSS = """
<style>
  body { font-family: Helvetica, Arial, sans-serif; font-size: 10pt; color: #1e293b; line-height: 1.5; }
  h1 { font-size: 17pt; color: #1e3a8a; border-bottom: 2px solid #1e3a8a; padding-bottom: 6px; }
  h2 { font-size: 13pt; color: #1e3a8a; margin-top: 18px; border-bottom: 1px solid #cbd5e1; padding-bottom: 3px; page-break-after: avoid; }
  h3 { font-size: 11pt; color: #334155; margin-top: 12px; }
  ul, ol { margin-left: 0; padding-left: 16px; }
  li { margin-bottom: 3px; }
  hr { border: none; border-top: 1px solid #cbd5e1; margin: 14px 0; }
  strong { color: #0f172a; }
  em { color: #475569; }
</style>
"""


def generar_documento_pdf(proyecto, request=None) -> bytes:
    """El mismo requirements.md, en PDF descargable.

    Reutiliza generar_documento_markdown como única fuente de contenido: el
    PDF nunca puede quedar desalineado del documento/prompt, solo cambia el
    formato de salida (Markdown -> HTML -> PDF, sin tocar cómo se arma el
    contenido).
    """
    texto_md = generar_documento_markdown(proyecto, request=request)
    html_cuerpo = markdown_lib.markdown(texto_md, extensions=["tables", "nl2br"])
    html_completo = f"<html><head>{_PDF_CSS}</head><body>{html_cuerpo}</body></html>"

    buffer = io.BytesIO()
    resultado = pisa.CreatePDF(html_completo, dest=buffer)
    if resultado.err:
        raise ValueError("No se pudo generar el PDF del documento.")
    return buffer.getvalue()


def _permission_convention_block(proyecto) -> str:
    convencion = (proyecto.permission_convention or "").strip()
    prioridad = (
        "PRIORIDAD: la mayoría de las veces el repositorio destino YA tiene un sistema de "
        "permisos/roles funcionando (tabla de permisos, decoradores, constantes, políticas de "
        "autorización). Antes de nombrar cualquier permiso, revísalo y sigue exactamente esa "
        "convención real, aunque difiera de lo indicado abajo — nunca crees una convención "
        "paralela ni dupliques un permiso que ya exista con otro nombre."
    )
    if not convencion:
        return (
            "\n\n### 9. CONTROL DE PERMISOS\n"
            f"{prioridad}\n\n"
            "Solo si confirmas que el repositorio destino es nuevo y no tiene ningún sistema de "
            "permisos previo, propone una convención razonable (ej. `[modulo].[accion]` o "
            "`PERM_[MODULO]_[ACCION]`), regístrala al inicio de `permissions.md` y de ahí en "
            "adelante síguela siempre. Ver `AGENTS.md` en el Context Pack para el procedimiento "
            "completo."
        )
    return (
        "\n\n### 9. CONTROL DE PERMISOS\n"
        f"{prioridad}\n\n"
        f"Si el repositorio destino no tiene un sistema de permisos previo, se sugirió para este "
        f"requerimiento la convención `{convencion}`; úsala en ese caso. Antes de crear un permiso, "
        "revisa `permissions.md`: si ya existe uno equivalente (real o registrado ahí), reutilízalo "
        "en vez de duplicarlo. Ver `AGENTS.md` en el Context Pack para el procedimiento completo."
    )


def generar_prompt_ia(proyecto, perfil: str = "generic", request=None) -> str:
    tool_instructions = TOOL_INSTRUCTIONS.get(perfil, TOOL_INSTRUCTIONS["generic"])
    tecnico = _technical_context_block(
        proyecto, "### 8. CONTEXTO TÉCNICO DEL SISTEMA DESTINO"
    ) or (
        "\n\n### 8. CONTEXTO TÉCNICO DEL SISTEMA DESTINO\n"
        "No se definió contexto técnico específico. Antes de generar código, identifique "
        "y respete las convenciones, el stack y la arquitectura del repositorio donde va a "
        "implementar esta solución; no asuma un stack nuevo si ya existe uno establecido."
    )
    permisos = _permission_convention_block(proyecto)

    return f"""Usted es un experto Ingeniero de Software Principal y Arquitecto de Soluciones para Tecnoglass.
Su tarea es implementar el siguiente requerimiento basándose ÚNICAMENTE en el contexto de negocio provisto abajo. La sección "FUERA DE ALCANCE" es tan obligatoria como los "CRITERIOS DE ÉXITO": no infiera ni agregue funcionalidad que no esté sustentada en este documento.

---

### 1. CONTEXTO DEL NEGOCIO e INFORMACIÓN GENERAL
- **Iniciativa de Software:** {proyecto.name or "No definido"}
- **Área Solicitante:** {proyecto.requesting_area or "No definido"}
- **Líder Operativo de Tecnoglass:** {_nombre_responsable(proyecto)}
- **Prioridad Técnica:** {proyecto.priority or "No definido"}
- **Objetivo del Software:** {proyecto.objective or "No definido"}

### 2. EL PROBLEMA A RESOLVER
- **Situación Actual Operativa:** {proyecto.current_situation or "No especificado"}
- **Falla o Cuello de Botella Crítico:** {proyecto.existing_problem or "No especificado"}
- **Resultado de Negocio Esperado:** {proyecto.expected_outcome or "No especificado"}

### 3. FLUJO OPERATIVO DEL SISTEMA (LOGICA DE PASOS)
El sistema debe reproducir exactamente la siguiente lógica y secuencia de estados:
{_flow_steps_text(proyecto)}

**Transiciones de Estados:**
{_flow_edges_text(proyecto)}

### 4. REGLAS DE NEGOCIO OBLIGATORIAS (CRÍTICAS)
Debes codificar validaciones duras tanto en el frontend como en el backend para forzar el cumplimiento de estas reglas:
{_rules_text(proyecto, prefix_ai=True)}

### 5. CRITERIOS DE ÉXITO — DEFINITION OF DONE
Esta implementación se considera terminada ÚNICAMENTE cuando se cumplen, de forma verificable, todos los siguientes criterios (redactados por el usuario de negocio que solicitó el requerimiento, en su propio lenguaje, sin jerga técnica):
{_success_criteria_text(proyecto, ai_style=True)}

### 6. FUERA DE ALCANCE (NO IMPLEMENTAR)
{_out_of_scope_text(proyecto, ai_style=True)}

### 7. REFERENCIAS Y ARCHIVOS ADJUNTOS
Considera que el usuario ha provisto los siguientes recursos o plantillas que deberás reproducir o leer (incluye la URL directa al archivo cuando esté disponible):
{_attachments_text(proyecto, ai_style=True, request=request)}
{tecnico}
{permisos}

---

{tool_instructions}

---

### ENTREGABLES ESPERADOS:
1. **Modelo de Datos**: si el repositorio destino ya tiene tablas/entidades relacionadas, extiéndelas siguiendo su convención; solo diseñe un esquema nuevo si de verdad no existe nada relacionado.
2. **Controladores y APIs**: métodos backend de validación (especialmente controlando las Reglas de Negocio indicadas), siguiendo el framework y los patrones ya usados en el repositorio.
3. **Frontend / Componentes**: vistas de usuario que correspondan con los pasos del flujo, usando el mismo sistema de diseño, librería de componentes y estilos ya establecidos en el repositorio destino; solo si el proyecto es nuevo y no tiene ninguno, Tailwind CSS es una opción razonable por defecto.
4. **Instrucciones de Integración/Despliegue**: cómo instalar cualquier dependencia nueva y cómo correr/probar el cambio dentro del proyecto existente; si es un proyecto nuevo desde cero, incluya además cómo arrancarlo.
5. **Verificación final**: antes de reportar la tarea como terminada, confirme uno por uno los Criterios de Éxito de la sección 5 y confirme que nada de la sección 6 (Fuera de Alcance) fue implementado.

Por favor, genere la solución ahora de manera profesional, detallada y ceñida estrictamente al alcance definido arriba.""".strip()


def generar_contexto_md(proyecto, request=None) -> str:
    """Entregable único: todo el contexto del requerimiento + el prompt de IA en un solo archivo.

    Pensado para dejarlo junto al código (ej. como CONTEXT.md) y que cualquier
    asistente de programación lo tome como fuente de verdad del negocio.
    """
    documento = generar_documento_markdown(proyecto, request=request)
    prompt = generar_prompt_ia(proyecto, "generic", request=request)

    return f"""{documento}

---

## ANEXO: PROMPT LISTO PARA ASISTENTES DE IA
Copie y pegue la siguiente sección directamente en Claude Code, Cursor, Codex o GitHub Copilot para iniciar el desarrollo respetando este contexto:

{prompt}
""".strip() + "\n"


def generar_agents_md(proyecto) -> str:
    """Instrucciones de procedimiento para agentes de código (Claude Code, Codex, Cursor, etc.).

    A diferencia de requirements.md/prompt-*.md, este archivo casi no cambia entre
    proyectos: no describe el negocio, describe el PROCEDIMIENTO que el agente debe
    seguir (permisos, memoria del proyecto). Por eso es templating puro, sin IA.
    """
    convencion = (proyecto.permission_convention or "").strip()
    bloque_convencion = (
        f"Si el repositorio destino no tiene un sistema de permisos previo, se sugirió para este "
        f"requerimiento la convención `{convencion}`; úsala en ese caso."
        if convencion
        else (
            "No se sugirió una convención para este requerimiento. Solo si confirmas que el "
            "repositorio destino es nuevo y no tiene ningún sistema de permisos previo, propone "
            "una convención razonable (ej. `[modulo].[accion]` o `PERM_[MODULO]_[ACCION]`) y "
            "regístrala al inicio de `permissions.md`."
        )
    )

    return f"""# Instrucciones para el Agente de Código

Este documento define cómo debes trabajar en este proyecto ({proyecto.name or proyecto.code}).
Léelo antes de generar código, y de nuevo al inicio de cada sesión nueva.

## Memoria del proyecto

Antes de generar código, lee `project-memory.md`. Si durante el desarrollo descubres una
convención nueva, una decisión de arquitectura o una política que no esté documentada, agrégala
a ese archivo para que el conocimiento quede disponible en futuras sesiones. Nunca elimines
entradas existentes de `project-memory.md`: solo agrega o corrige.

## Control de permisos

Este proyecto utiliza control de permisos basado en módulos y acciones.

**Antes que nada:** verifica si el repositorio donde vas a implementar esto YA tiene un sistema
de permisos funcionando (tabla de permisos, roles, decoradores, constantes, políticas de
autorización, etc. — la mayoría de las veces sí lo tiene). Si existe, síguelo exactamente como
está en el código; nunca crees una convención paralela ni dupliques un permiso que ya exista con
otro nombre. {bloque_convencion}

Cada vez que durante el desarrollo identifiques un(a) nuevo(a):
- Módulo
- Vista o Página
- Endpoint
- Acción

debes verificar si requiere permisos. Si los requiere:

1. Primero revisa si el código YA tiene un permiso equivalente; si existe, reutilízalo tal cual
   está (no lo renombres ni lo dupliques).
2. Si de verdad es nuevo, nómbralo siguiendo la convención real del proyecto (la que ya exista en
   el código; solo usa la sugerida arriba si confirmaste que el proyecto es nuevo).
3. Agrega el permiso a `permissions.md`, en la sección del módulo correspondiente, con el nombre
   exacto que quedó en el código.
4. Si tienes dudas sobre si algo requiere permiso o sobre qué convención sigue el proyecto, deja
   un comentario `TODO` en el código en vez de asumir.

Nunca modifiques `permissions.md` eliminando permisos existentes. Solo agrega nuevos cuando sean
necesarios.

---
*Instrucciones generadas por Tecnoglass - Estandarización de Requisitos Rápidos.*""".strip() + "\n"


def generar_permissions_md_seed(proyecto) -> str:
    """Semilla de permissions.md: crece con el desarrollo, la mantienen los agentes."""
    convencion = (proyecto.permission_convention or "").strip()
    linea_convencion = (
        f"Convención sugerida (solo si el proyecto es nuevo y no tiene permisos previos): `{convencion}`"
        if convencion
        else "Convención de nomenclatura: aún no definida (el agente solo debe proponer una si el "
        "proyecto es nuevo y no tiene permisos previos)."
    )
    return f"""# Permisos del Proyecto

{linea_convencion}

Si el repositorio destino ya tenía un sistema de permisos antes de este Context Pack, este
archivo debe reflejar esos permisos reales (los del código), no los sugeridos arriba.

Este archivo lo mantienen los agentes de IA a medida que descubren módulos, vistas, endpoints y
acciones durante el desarrollo (ver `AGENTS.md`). No elimines permisos existentes; solo agrega
nuevos cuando sean necesarios.

<!--
Ejemplo de cómo se ve un módulo ya registrado:

## Usuarios

### Ver usuarios
- Módulo: Usuarios
- Acción: Leer
- Permiso: (nombrado según la convención de arriba)
-->
"""


def generar_project_memory_md_seed(proyecto) -> str:
    """Semilla de project-memory.md: memoria técnica viva entre sesiones de agentes."""
    return f"""# Memoria del Proyecto — {proyecto.name or proyecto.code}

Este archivo lo mantienen los agentes de IA (Claude Code, Codex, Cursor, etc.) durante el
desarrollo (ver `AGENTS.md`). Documenta aquí convenciones descubiertas, decisiones de
arquitectura y políticas que deban persistir entre sesiones. No elimines entradas existentes:
solo agrega o corrige.

## Convenciones

## Decisiones de Arquitectura

## Pendientes / Preguntas Abiertas
"""


def generar_context_pack_zip(proyecto, request=None) -> bytes:
    """El Context Pack: la carpeta de entregables del analista en un solo .zip.

    Contiene el documento de requerimientos, un prompt de IA por cada perfil
    soportado, y los archivos de "memoria viva" para agentes de código
    (AGENTS.md, permissions.md, project-memory.md) que evitan que cada sesión
    nueva tenga que redescubrir convenciones ya establecidas en sesiones previas.
    """
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("requirements.md", generar_documento_markdown(proyecto, request=request))
        for perfil in TOOL_INSTRUCTIONS:
            zf.writestr(
                f"prompt-{perfil}.md",
                generar_prompt_ia(proyecto, perfil, request=request),
            )
        zf.writestr("AGENTS.md", generar_agents_md(proyecto))
        zf.writestr("permissions.md", generar_permissions_md_seed(proyecto))
        zf.writestr("project-memory.md", generar_project_memory_md_seed(proyecto))
    return buffer.getvalue()


_STOPWORDS_ES = {
    "de", "la", "el", "los", "las", "un", "una", "unos", "unas", "y", "o", "a",
    "en", "por", "para", "que", "se", "su", "sus", "es", "del", "al", "con",
    "no", "lo", "como", "más", "este", "esta", "estos", "estas", "sin", "sobre",
    "the", "and", "for", "que", "yo", "nos", "les", "le",
}
_WORD_RE = re.compile(r"[a-záéíóúñü0-9]+")


def _tokenizar(texto: str) -> set:
    palabras = _WORD_RE.findall((texto or "").lower())
    return {p for p in palabras if len(p) > 2 and p not in _STOPWORDS_ES}


def _tokens_proyecto(proyecto) -> set:
    partes = [
        proyecto.name,
        proyecto.requesting_area,
        proyecto.objective,
        proyecto.current_situation,
        proyecto.existing_problem,
    ]
    return _tokenizar(" ".join(p for p in partes if p))


def encontrar_proyectos_similares(texto: str, *, limite: int = 5, umbral: float = 0.12):
    """Reutilización sin IA: similitud de Jaccard sobre el vocabulario de negocio.

    Compara el borrador de una nueva solicitud contra el nombre/objetivo/problema
    de los proyectos ya levantados, para sugerir "esto ya se hizo antes" antes de
    levantar un requerimiento desde cero. No usa embeddings ni LLM: solo
    superposición de palabras, suficiente para detectar duplicados obvios.
    """
    tokens_consulta = _tokenizar(texto)
    if not tokens_consulta:
        return []

    coincidencias = []
    for proyecto in Proyecto.objects.all():
        tokens = _tokens_proyecto(proyecto)
        if not tokens:
            continue
        interseccion = tokens_consulta & tokens
        if not interseccion:
            continue
        union = tokens_consulta | tokens
        score = len(interseccion) / len(union)
        if score >= umbral:
            coincidencias.append((score, proyecto))

    coincidencias.sort(key=lambda par: par[0], reverse=True)
    return coincidencias[:limite]
