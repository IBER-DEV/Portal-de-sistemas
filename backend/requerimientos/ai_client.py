"""Cliente minimalista para la API de Gemini (capa gratuita).

Se usa `urllib` de la librería estándar en vez del SDK de Google para no
añadir una dependencia nueva por una sola llamada HTTP saliente: esta es la
única integración con un servicio de IA externo en todo el backend.
"""

import json
import os
import time
import urllib.error
import urllib.request

GEMINI_API_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"

# Códigos HTTP y fallas de red que vale la pena reintentar: son transitorios
# (cuota momentánea, sobrecarga del servicio, timeout de lectura), a diferencia
# de un 400/401/403 que fallará siempre igual sin importar cuántas veces se
# reintente.
CODIGOS_REINTENTABLES = {429, 500, 502, 503, 504}
INTENTOS_POR_DEFECTO = 3
ESPERA_BASE_SEGUNDOS = 2


class GeminiError(Exception):
    """Cualquier falla al generar texto con Gemini: config, red, cuota o contenido bloqueado."""


def _llamar_gemini(
    prompt: str, generation_config: dict | None, *, timeout: int, intentos: int
) -> dict:
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        raise GeminiError(
            "GEMINI_API_KEY no está configurada en el entorno del backend. "
            "Agréguela a backend/.env para habilitar la generación con IA."
        )
    model = os.getenv("GEMINI_MODEL", "gemini-flash-latest")
    url = f"{GEMINI_API_URL.format(model=model)}?key={api_key}"
    payload = {"contents": [{"parts": [{"text": prompt}]}]}
    if generation_config:
        payload["generationConfig"] = generation_config
    body = json.dumps(payload).encode("utf-8")

    ultimo_error: GeminiError | None = None
    for intento in range(1, intentos + 1):
        req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            detalle = exc.read().decode("utf-8", errors="ignore")
            if exc.code not in CODIGOS_REINTENTABLES:
                raise GeminiError(f"Gemini respondió con error {exc.code}: {detalle}") from exc
            mensaje = (
                "Se alcanzó el límite de la capa gratuita de Gemini."
                if exc.code == 429
                else f"Gemini respondió con error {exc.code} (temporal): {detalle}"
            )
            ultimo_error = GeminiError(mensaje)
        except urllib.error.URLError as exc:
            ultimo_error = GeminiError(f"No se pudo conectar con Gemini: {exc.reason}")
        except (TimeoutError, json.JSONDecodeError) as exc:
            ultimo_error = GeminiError(f"Gemini tardó demasiado en responder o devolvió una respuesta inválida: {exc}")

        if intento < intentos:
            time.sleep(ESPERA_BASE_SEGUNDOS * intento)

    raise ultimo_error


def _extraer_texto(data: dict) -> str:
    bloqueo = data.get("promptFeedback", {}).get("blockReason")
    if bloqueo:
        raise GeminiError(f"Gemini bloqueó la generación (motivo: {bloqueo}).")
    try:
        return data["candidates"][0]["content"]["parts"][0]["text"].strip()
    except (KeyError, IndexError) as exc:
        raise GeminiError("Gemini devolvió una respuesta vacía o con formato inesperado.") from exc


def generar_texto(prompt: str, *, timeout: int = 90, intentos: int = INTENTOS_POR_DEFECTO) -> str:
    data = _llamar_gemini(prompt, None, timeout=timeout, intentos=intentos)
    return _extraer_texto(data)


def generar_json(
    prompt: str, esquema: dict, *, timeout: int = 90, intentos: int = INTENTOS_POR_DEFECTO
) -> dict:
    """Como `generar_texto`, pero exige que Gemini responda JSON válido según `esquema`.

    Evita tener que parsear markdown libre con regex para extraer valores
    estructurados: se le pide el JSON directamente vía `responseSchema`.
    """
    generation_config = {"responseMimeType": "application/json", "responseSchema": esquema}
    data = _llamar_gemini(prompt, generation_config, timeout=timeout, intentos=intentos)
    texto = _extraer_texto(data)
    try:
        return json.loads(texto)
    except json.JSONDecodeError as exc:
        raise GeminiError("Gemini devolvió una propuesta con JSON inválido.") from exc
