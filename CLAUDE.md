# CLAUDE.md
# CCE MCP — Reglas de uso

## Obligatorio

NUNCA busques código con grep/Bash sin antes llamar cce_query.
NUNCA abras un archivo desconocido con Read sin antes llamar cce_explain o cce_list_entities.
NUNCA toques una función con importadores sin antes llamar cce_graph_neighbors.
Al inicio de cada tarea: llama cce_explain_architecture().
USA LA SKILL DE CAVEMAN

## Protocolo al inicio de cada tarea

1. cce_explain_architecture() — orientación general.
2. cce_query("<descripción de lo que busco>") — localizar el área relevante.
3. cce_list_entities(path_relevante) — inventario de lo que hay.
4. Solo entonces: Read del archivo específico que necesito editar.

## Cadena correcta

**Explorar:** cce_query → cce_list_entities → Read solo del archivo exacto  
**Entender impacto:** cce_graph_neighbors → Read de afectados → editar  
**Contexto del repo:** cce_memory_get antes de suposiciones sobre estado persistido

## Cuándo está bien usar grep/Read directamente

Cuando CCE ya te dio la ruta exacta del archivo.
Cuando necesitas el estado actual post-edición (CCE puede tener lag de indexación).
Cuando buscas texto literal exacto que CCE semántico no buscaría bien.
This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.