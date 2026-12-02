"""
caché idempotente por hash de imagen + fingerprint del pipeline.
- --importar-desde <json> inicializa el caché desde un dataset previo
  (útil para no repetir el OCR tras aplicar parches que no afectan el texto extraído).

Uso:
    # Primera vez tras este cambio: importar el caché del JSON ya existente
    python generar_dataset_entrenamiento.py \
        --dataset ./dataset --gt ground_truth.json \
        --out dataset_entrenamiento.json \
        --importar-desde dataset_entrenamiento.json
"""

import argparse
import hashlib
import json
import os
import tempfile
from datetime import datetime
from pathlib import Path

import easyocr

from motor_ocr import extraer_texto_de_imagen
from preprocesador import aplicar_filtro_adaptativo, aplicar_filtro_otsu

EXTENSIONES_IMAGEN = {".jpg", ".jpeg", ".png", ".bmp", ".tif", ".tiff", ".webp"}
DIRECTORIO_CACHE_DEFAULT = Path("cache_entrenamiento")
PIPELINE_VERSION = "1"


def _calcular_sha256(contenido: bytes) -> str:
    return hashlib.sha256(contenido).hexdigest()


def _calcular_hash_imagen(ruta_imagen: Path) -> str:
    return _calcular_sha256(ruta_imagen.read_bytes())


def _calcular_fingerprint_pipeline() -> str:
    """Calcula un hash de easyocr + preprocesador.py + motor_ocr.py + este script.
    Si alguno cambia, el caché se invalida automáticamente.
    """
    partes = [
        b"PIPELINE_VERSION=" + PIPELINE_VERSION.encode(),
        b"easyocr=" + easyocr.__version__.encode(),
    ]
    archivos_vigilados = (
        "motor_ocr.py",
        "preprocesador.py",
        "generar_dataset_entrenamiento.py",
    )
    for nombre_archivo in archivos_vigilados:
        ruta_archivo = Path(nombre_archivo)
        if ruta_archivo.exists():
            partes.append(nombre_archivo.encode() + b"=" + ruta_archivo.read_bytes())

    return _calcular_sha256(b"|".join(partes))[:16]


def _obtener_ruta_cache(directorio_cache: Path, hash_imagen: str) -> Path:
    return directorio_cache / f"{hash_imagen}.json"


def _cargar_cache(
    directorio_cache: Path,
    hash_imagen: str,
    fingerprint: str,
) -> dict | None:
    ruta_cache = _obtener_ruta_cache(directorio_cache, hash_imagen)
    if not ruta_cache.exists():
        return None

    try:
        datos_cache = json.loads(ruta_cache.read_text(encoding="utf-8"))
    except Exception:
        return None

    if datos_cache.get("fingerprint") != fingerprint:
        return None

    return datos_cache.get("intentos")


def _guardar_cache(
    directorio_cache: Path,
    hash_imagen: str,
    fingerprint: str,
    intentos: dict,
) -> None:
    directorio_cache.mkdir(exist_ok=True)
    ruta_destino = _obtener_ruta_cache(directorio_cache, hash_imagen)
    ruta_temporal = ruta_destino.with_suffix(".json.tmp")

    ruta_temporal.write_text(
        json.dumps({"fingerprint": fingerprint, "intentos": intentos}, ensure_ascii=False),
        encoding="utf-8",
    )
    ruta_temporal.replace(ruta_destino)  # Reemplazo atómico


def _importar_cache_desde_json(
    ruta_json: Path,
    directorio_cache: Path,
    fingerprint: str,
) -> int:
    """Puebla el caché desde un archivo dataset_entrenamiento.json existente."""
    if not ruta_json.exists():
        return 0

    datos_dataset = json.loads(ruta_json.read_text(encoding="utf-8"))
    cantidad_importadas = 0

    for info_imagen in datos_dataset.get("imagenes", {}).values():
        ruta_imagen = Path(info_imagen.get("ruta_original", ""))
        if not ruta_imagen.exists():
            continue

        intentos = info_imagen.get("textos_ocr")
        if not intentos or "raw" not in intentos:
            continue

        hash_imagen = _calcular_hash_imagen(ruta_imagen)
        _guardar_cache(directorio_cache, hash_imagen, fingerprint, intentos)
        cantidad_importadas += 1

    return cantidad_importadas


def _ejecutar_ocr_tres_intentos(ruta_imagen: Path) -> dict:
    resultados_intentos = {}

    texto_raw, confianza_raw = extraer_texto_de_imagen(str(ruta_imagen))
    resultados_intentos["raw"] = {"texto": texto_raw, "confianza": confianza_raw}

    filtros_preprocesamiento = (
        ("otsu", aplicar_filtro_otsu),
        ("adaptativo", aplicar_filtro_adaptativo),
    )
    for nombre_etapa, aplicar_filtro in filtros_preprocesamiento:
        ruta_temporal = None
        try:
            with tempfile.NamedTemporaryFile(suffix=".jpg", delete=False) as archivo_temporal:
                ruta_temporal = archivo_temporal.name

            aplicar_filtro(str(ruta_imagen), ruta_temporal)
            texto_filtrado, confianza_filtrada = extraer_texto_de_imagen(ruta_temporal)
            resultados_intentos[nombre_etapa] = {
                "texto": texto_filtrado,
                "confianza": confianza_filtrada,
            }
        finally:
            if ruta_temporal and os.path.exists(ruta_temporal):
                os.remove(ruta_temporal)

    return resultados_intentos


def main():
    parser = argparse.ArgumentParser(
        description="Genera el dataset de entrenamiento ejecutando el OCR en 3 etapas con caché."
    )
    parser.add_argument("--dataset", type=Path, required=True)
    parser.add_argument("--gt", type=Path, required=True)
    parser.add_argument("--out", type=Path, default=Path("dataset_entrenamiento.json"))
    parser.add_argument("--cache-dir", type=Path, default=DIRECTORIO_CACHE_DEFAULT)
    parser.add_argument(
        "--sin-cache",
        action="store_true",
        help="Ignora caché y vuelve a ejecutar OCR en todas las imágenes.",
    )
    parser.add_argument(
        "--importar-desde",
        type=Path,
        default=None,
        help="Inicializa caché desde un dataset_entrenamiento.json previo.",
    )
    args = parser.parse_args()

    gt = json.loads(args.gt.read_text(encoding="utf-8"))
    imagenes = sorted(
        ruta_archivo
        for ruta_archivo in args.dataset.rglob("*")
        if ruta_archivo.suffix.lower() in EXTENSIONES_IMAGEN
    )

    fingerprint = _calcular_fingerprint_pipeline()
    print(f"[CACHE] fingerprint: {fingerprint}")

    if args.importar_desde:
        cantidad_importadas = _importar_cache_desde_json(
            args.importar_desde, args.cache_dir, fingerprint
        )
        print(f"[CACHE] Importadas {cantidad_importadas} entradas desde {args.importar_desde}")

    salida = {
        "metadata": {
            "fecha_generacion": datetime.now().isoformat(timespec="seconds"),
            "n_imagenes": len(imagenes),
            "version": "2.0",
            "pipeline_fingerprint": fingerprint,
        },
        "imagenes": {},
    }

    omitidas = 0
    ocr_nuevas = 0
    cache_hits = 0

    for indice, ruta_imagen in enumerate(imagenes, start=1):
        if ruta_imagen.name not in gt:
            print(f"[SKIP] {ruta_imagen.name}: sin GT")
            omitidas += 1
            continue

        hash_imagen = _calcular_hash_imagen(ruta_imagen)
        intentos = (
            None
            if args.sin_cache
            else _cargar_cache(args.cache_dir, hash_imagen, fingerprint)
        )

        if intentos is None:
            print(f"[{indice}/{len(imagenes)}] {ruta_imagen.name} ... OCR ...", end=" ", flush=True)
            intentos = _ejecutar_ocr_tres_intentos(ruta_imagen)
            _guardar_cache(args.cache_dir, hash_imagen, fingerprint, intentos)
            print("ok")
            ocr_nuevas += 1
        else:
            print(f"[{indice}/{len(imagenes)}] {ruta_imagen.name} ... [CACHE]")
            cache_hits += 1

        datos_gt_imagen = gt[ruta_imagen.name]
        salida["imagenes"][ruta_imagen.name] = {
            "ruta_original": str(ruta_imagen),
            "tipo": datos_gt_imagen.get("tipo", "desconocido"),
            "imagen_original": datos_gt_imagen.get("imagen_original", ruta_imagen.name),
            "es_augmentado": datos_gt_imagen.get("es_augmentado", False),
            "textos_ocr": intentos,
            "campos_correctos": {
                "numero_referencia": datos_gt_imagen.get("numero_referencia", ""),
                "monto_detectado": datos_gt_imagen.get("monto_detectado", 0.0),
                "banco_origen": datos_gt_imagen.get("banco_origen", ""),
                "fecha_operacion": datos_gt_imagen.get("fecha_operacion", ""),
            },
            "texto_completo_gt": datos_gt_imagen.get("texto_completo", ""),
        }

    args.out.write_text(json.dumps(salida, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"\n[OK] Guardado: {args.out}")
    print(f"     Imágenes: {len(salida['imagenes'])}")
    print(f"     OCR nuevas: {ocr_nuevas}")
    print(f"     Cache hits: {cache_hits}")
    print(f"     Omitidas:   {omitidas}")


if __name__ == "__main__":
    main()