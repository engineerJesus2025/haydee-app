"""
Rutas centralizadas del proyecto Haydee.

ningún módulo debe construir rutas a mano con Path("...")
porque eso depende del directorio desde donde se ejecute el script
(CWD), y se rompe al mover archivos o al cambiar entre:
  - Windows local (dev)
  - Google Colab (entrenamiento)
  - Hugging Face Spaces (producción)

Aquí se resuelve todo a partir de la ubicación de ESTE archivo, que
siempre es la misma sin importar desde dónde se invoque Python.
"""

from pathlib import Path

# .../haydee-mic/ (dos niveles arriba de este archivo: app/ -> raíz)
RAIZ_PROYECTO = Path(__file__).resolve().parent.parent

# ─── Directorios ───
DIR_APP = RAIZ_PROYECTO / "app"
DIR_DATOS = RAIZ_PROYECTO / "data"
DIR_MODELOS = RAIZ_PROYECTO / "modelos"
DIR_REPORTES = RAIZ_PROYECTO / "reportes"
DIR_DATASET = DIR_DATOS / "dataset"

# ─── Archivos de configuración ───
ARCHIVO_CONFIG_SELECTOR = DIR_MODELOS / "reranker_config.json"
ARCHIVO_MODELO_ACTIVO = DIR_MODELOS / "modelo_activo.json"

# ─── Archivos de datos ───
ARCHIVO_AUDITORIA = DIR_DATOS / "auditoria.jsonl"
ARCHIVO_CACHE_OCR = DIR_DATOS / "ocr_cache.json"
ARCHIVO_GROUND_TRUTH = DIR_DATOS / "ground_truth.json"

# ─── Salidas de evaluación ───
ARCHIVO_METRICAS_JSON = DIR_REPORTES / "metricas.json"
ARCHIVO_REPORTE_MD = DIR_REPORTES / "reporte_generado.md"


def asegurar_directorios() -> None:
    """Crea los directorios de salida si no existen. Idempotente."""
    for directorio in (DIR_DATOS, DIR_MODELOS, DIR_REPORTES):
        directorio.mkdir(parents=True, exist_ok=True)