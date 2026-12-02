import hashlib
import json
import logging
from datetime import datetime

from app.configuracion import ARCHIVO_AUDITORIA, asegurar_directorios

logger = logging.getLogger("auditoria")

RUTA_ARCHIVO_AUDITORIA = ARCHIVO_AUDITORIA

def calcular_hash_sha256(datos_imagen: bytes) -> str:
    """Calcula el hash SHA-256 de los bytes de la imagen."""
    return hashlib.sha256(datos_imagen).hexdigest()


def registrar_auditoria(
    hash_imagen: str,
    nombre_archivo: str,
    resultado_ocr: dict,
    configuracion_selector: dict,
) -> None:
    """
    Guarda una línea en el log estructurado (JSONL).
    Diseñado para que luego un script pueda leerlo e insertarlo en la BD (feedback_ocr).
    """
    metadatos = resultado_ocr.get("metadatos", {})
    datos = resultado_ocr.get("datos", {})

    registro = {
        "timestamp": datetime.now().isoformat(timespec="seconds"),
        "imagen_hash": hash_imagen,
        "nombre_archivo": nombre_archivo,
        "estado_pipeline": metadatos.get("estado"),
        "filtro_usado": metadatos.get("filtro"),
        "confianza_ocr": metadatos.get("confianza"),
        "requiere_revision_manual": metadatos.get("requiere_revision_manual", False),
        "campos_extraidos": {
            "numero_referencia": datos.get("numero_referencia"),
            "monto_detectado": datos.get("monto_detectado"),
            "banco_origen": datos.get("banco_origen"),
            "fecha_operacion": datos.get("fecha_operacion"),
            "telefono_origen": datos.get("telefono_origen"),
            "cedula_origen": datos.get("cedula_origen"),
        },
        "reranker_config": configuracion_selector,
    }

    try:
        asegurar_directorios()
        with RUTA_ARCHIVO_AUDITORIA.open("a", encoding="utf-8") as archivo_log:
            archivo_log.write(json.dumps(registro, ensure_ascii=False, default=str) + "\n")
        logger.info(f"[AUDITORIA] Registro guardado para hash {hash_imagen[:8]}...")
    except Exception as error:
        logger.error(f"[AUDITORIA] Error guardando log: {error}")