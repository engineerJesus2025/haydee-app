"""
aumentar_dataset.py — Sprint 2, Ruta A.

Genera versiones aumentadas de las imágenes del dataset para robustecer
el clasificador MLP-8 de banco_origen (Banesco/BNC fallan en producción
porque el dataset es 80% BDV y las imágenes sintéticas son "demasiado limpias").

Cada imagen aumentada se registra en ground_truth.json con:
  - imagen_original: nombre del archivo fuente (para GroupKFold sin fuga de datos)
  - es_augmentado: true (para filtrar en evaluación si hace falta)
  - El resto de campos se copian idénticos del original.

Uso típico:
    # 1. Aumentar solo Banesco y BNC (los que fallan)
    python aumentar_dataset.py --filtro Banesco --filtro BNC

    # 2. Reentrenar el pipeline completo
    python generar_dataset_entrenamiento.py --dataset ./dataset --gt ground_truth.json
    python generar_candidatos.py
    python entrenar_clasificador.py --guardar_modelos

Requisitos:
    pip install albumentations opencv-python-headless
"""

import argparse
import json
import shutil
from pathlib import Path

import cv2
import numpy as np

try:
    import albumentations as A
except ImportError:
    raise SystemExit("Instala albumentations: pip install albumentations opencv-python-headless")


EXTENSIONES_VALIDAS = {".jpg", ".jpeg", ".png", ".webp"}

# 3 perfiles: cada uno simula un escenario real distinto.
# Si los 3 usaran el mismo pipeline con distinto seed, generarían variaciones
# muy parecidas; con perfiles distintos el modelo ve degradaciones diferentes.
PERFILES_AUMENTACION = {
    1: A.Compose(
        [  # Compresión tipo WhatsApp (suave)
            A.ImageCompression(quality_range=(60, 90), p=1.0),
            A.GaussNoise(std_range=(0.02, 0.08), p=0.5),
        ],
        seed=42,
    ),
    2: A.Compose(
        [  # Foto movida / desenfoque (leve)
            A.OneOf(
                [
                    A.GaussianBlur(blur_limit=(3, 5), p=1.0),
                    A.MotionBlur(blur_limit=(3, 5), p=1.0),
                ],
                p=0.8,
            ),
            A.Rotate(limit=3, border_mode=cv2.BORDER_REPLICATE, p=0.7),
            A.ImageCompression(quality_range=(70, 90), p=0.5),
        ],
        seed=7,
    ),
    3: A.Compose(
        [  # Poca luz / contraste (leve)
            A.RandomBrightnessContrast(brightness_limit=0.15, contrast_limit=0.15, p=0.9),
            A.GaussNoise(std_range=(0.01, 0.05), p=0.5),
            A.ImageCompression(quality_range=(75, 95), p=0.5),
        ],
        seed=99,
    ),
}


def aumentar_imagen(ruta_imagen: Path, numero_perfil: int) -> np.ndarray:
    imagen_bgr = cv2.imread(str(ruta_imagen))
    if imagen_bgr is None:
        raise ValueError(f"No se pudo leer: {ruta_imagen}")

    imagen_rgb = cv2.cvtColor(imagen_bgr, cv2.COLOR_BGR2RGB)
    resultado_rgb = PERFILES_AUMENTACION[numero_perfil](image=imagen_rgb)["image"]
    return cv2.cvtColor(resultado_rgb, cv2.COLOR_RGB2BGR)


def main():
    parser = argparse.ArgumentParser(
        description="Genera versiones aumentadas de las imágenes del dataset."
    )
    parser.add_argument("--dataset", type=Path, default=Path("dataset"))
    parser.add_argument("--gt", type=Path, default=Path("ground_truth.json"))
    parser.add_argument("--factor", type=int, default=3, help="Versiones por imagen (1-3)")
    parser.add_argument(
        "--filtro",
        action="append",
        default=None,
        help="Prefijo del nombre a aumentar (ej: Banesco). Repetible. "
        "Sin filtro: aumenta todas las imágenes no-_aug.",
    )
    parser.add_argument(
        "--forzar",
        action="store_true",
        help="Regenerar aunque ya existan _aug (sobreescribe).",
    )
    parser.add_argument(
        "--excluir",
        action="append",
        default=None,
        help="Prefijo del nombre a NO aumentar (ej: BDV). Repetible.",
    )
    args = parser.parse_args()

    if not args.gt.exists():
        raise SystemExit(f"No existe {args.gt}")
    if not (1 <= args.factor <= 3):
        raise SystemExit("--factor debe ser 1, 2 o 3")

    ruta_backup = args.gt.with_suffix(".json.bak")
    shutil.copy(args.gt, ruta_backup)
    print(f"[BACKUP] {ruta_backup}")

    gt = json.loads(args.gt.read_text(encoding="utf-8"))

    imagenes = sorted(
        ruta_archivo
        for ruta_archivo in args.dataset.rglob("*")
        if ruta_archivo.suffix.lower() in EXTENSIONES_VALIDAS and "_aug" not in ruta_archivo.stem
    )
    if args.filtro:
        imagenes = [
            ruta_archivo
            for ruta_archivo in imagenes
            if any(ruta_archivo.name.startswith(prefijo) for prefijo in args.filtro)
        ]
    if args.excluir:
        imagenes = [
            ruta_archivo
            for ruta_archivo in imagenes
            if not any(ruta_archivo.name.startswith(prefijo) for prefijo in args.excluir)
        ]
    if not imagenes:
        raise SystemExit("No hay imágenes que coincidan con los filtros.")

    imagenes_aumentadas_existentes = {
        ruta_archivo.name
        for ruta_archivo in args.dataset.rglob("*")
        if "_aug" in ruta_archivo.stem and ruta_archivo.suffix.lower() in EXTENSIONES_VALIDAS
    }

    procesadas = 0
    creadas = 0
    saltadas = 0
    sin_gt = 0

    for ruta_imagen in imagenes:
        nombre_original = ruta_imagen.name
        if nombre_original not in gt:
            print(f"[SKIP] {nombre_original}: sin entrada en GT")
            sin_gt += 1
            continue

        for numero_perfil in range(1, args.factor + 1):
            extension = ruta_imagen.suffix.lower()
            nombre_aumentada = f"{ruta_imagen.stem}_aug{numero_perfil}{extension}"
            ruta_aumentada = ruta_imagen.parent / nombre_aumentada

            if nombre_aumentada in imagenes_aumentadas_existentes and not args.forzar:
                if nombre_aumentada not in gt:
                    gt[nombre_aumentada] = {
                        **gt[nombre_original],
                        "imagen_original": nombre_original,
                        "es_augmentado": True,
                    }
                    creadas += 1
                else:
                    saltadas += 1
                continue

            try:
                imagen_procesada = aumentar_imagen(ruta_imagen, numero_perfil)
                cv2.imwrite(str(ruta_aumentada), imagen_procesada)
            except Exception as error:
                print(f"[ERROR] {nombre_original} aug{numero_perfil}: {error}")
                continue

            gt[nombre_aumentada] = {
                **gt[nombre_original],
                "imagen_original": nombre_original,
                "es_augmentado": True,
            }
            procesadas += 1
            creadas += 1

    args.gt.write_text(json.dumps(gt, indent=2, ensure_ascii=False), encoding="utf-8")
    print()
    print(f"[OK] Imágenes aumentadas generadas: {procesadas}")
    print(f"[OK] Entradas nuevas/actualizadas en GT: {creadas}")
    print(f"[SKIP] Ya existían: {saltadas}")
    print(f"[SKIP] Sin GT original: {sin_gt}")
    print(f"[OK] GT total: {len(gt)} entradas")
    print(f"[OK] Backup: {ruta_backup}")


if __name__ == "__main__":
    main()