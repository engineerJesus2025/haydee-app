"""
Pipeline de reentrenamiento trimestral disparado desde PHP (cron).
Autocontenido dentro de `app/` para compatibilidad con Dockerfile/HF Spaces.
"""

from __future__ import annotations

import json
import logging
import os
import pickle
import shutil
import tempfile
import threading
import zipfile
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path

import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import GroupKFold
from sklearn.neural_network import MLPClassifier
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

import app.selector_campos as selector_campos
from app.configuracion import DIR_DATASET, DIR_MODELOS, asegurar_directorios
from app.control_version_modelos import comparar_y_promover
from app.generar_candidatos import (
    FEATURE_ORDER,
    _etiquetar_banco,
    _etiquetar_fecha,
    _etiquetar_monto,
    _etiquetar_referencia,
    candidatos_banco,
    candidatos_fecha,
    candidatos_monto,
    candidatos_referencia,
    features_banco,
    features_fecha,
    features_monto,
    features_referencia,
)
from app.motor_ocr import (
    aplicar_filtro_adaptativo,
    aplicar_filtro_otsu,
    extraer_texto_de_imagen,
)

logger = logging.getLogger("reentrenamiento")

CAMPOS = ["monto_detectado", "numero_referencia", "banco_origen", "fecha_operacion"]

ARCHIVO_DATASET_SEMILLA = DIR_MODELOS / "dataset_base.json"
ARCHIVO_DATASET_BASE = DIR_DATASET / "dataset_entrenamiento.json"
ARCHIVO_CANDIDATOS = DIR_DATASET / "dataset_candidatos.jsonl"
ARCHIVO_ESTADO_RETRAIN = DIR_DATASET / "estado_reentrenamiento.json"

_LOCK_REENTRENAMIENTO = threading.Lock()


def calcular_version_trimestral() -> str:
    ahora = datetime.now()
    trimestre = (ahora.month - 1) // 3 + 1
    return f"v{ahora.year}Q{trimestre}"


def _guardar_estado(estado: dict) -> None:
    asegurar_directorios()
    DIR_DATASET.mkdir(parents=True, exist_ok=True)
    ARCHIVO_ESTADO_RETRAIN.write_text(
        json.dumps(estado, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )


def obtener_estado_reentrenamiento() -> dict:
    en_ejecucion = _LOCK_REENTRENAMIENTO.locked()
    if ARCHIVO_ESTADO_RETRAIN.exists():
        try:
            datos = json.loads(ARCHIVO_ESTADO_RETRAIN.read_text(encoding="utf-8"))
            datos["en_ejecucion"] = en_ejecucion
            return datos
        except Exception:
            pass
    return {
        "estado": "procesando" if en_ejecucion else "sin_ejecuciones",
        "en_ejecucion": en_ejecucion,
    }


def _extraer_zip_seguro(ruta_zip: Path, destino: Path) -> None:
    destino_resuelto = destino.resolve()
    with zipfile.ZipFile(ruta_zip, "r") as zf:
        for miembro in zf.infolist():
            ruta_salida = (destino / miembro.filename).resolve()
            if not str(ruta_salida).startswith(str(destino_resuelto)):
                raise ValueError(f"Entrada ZIP inválida: {miembro.filename}")
        zf.extractall(destino)


def _extraer_tres_vistas_ocr(ruta_imagen: Path) -> dict:
    texto_raw, _ = extraer_texto_de_imagen(str(ruta_imagen))

    with tempfile.NamedTemporaryFile(suffix=".jpg", delete=False) as tmp:
        ruta_tmp = tmp.name

    try:
        aplicar_filtro_otsu(str(ruta_imagen), ruta_tmp)
        texto_otsu, _ = extraer_texto_de_imagen(ruta_tmp)

        aplicar_filtro_adaptativo(str(ruta_imagen), ruta_tmp)
        texto_adaptativo, _ = extraer_texto_de_imagen(ruta_tmp)
    finally:
        if os.path.exists(ruta_tmp):
            os.remove(ruta_tmp)

    return {
        "raw": {"texto": texto_raw},
        "otsu": {"texto": texto_otsu},
        "adaptativo": {"texto": texto_adaptativo},
    }


def _cargar_o_inicializar_dataset() -> dict:
    if ARCHIVO_DATASET_BASE.exists():
        return json.loads(ARCHIVO_DATASET_BASE.read_text(encoding="utf-8"))
    if ARCHIVO_DATASET_SEMILLA.exists():
        logger.info("[RETRAIN] Inicializando corpus desde modelos/dataset_base.json")
        return json.loads(ARCHIVO_DATASET_SEMILLA.read_text(encoding="utf-8"))
    return {"imagenes": {}}


def _actualizar_dataset_entrenamiento(dir_extraido: Path) -> dict:
    ruta_gt = dir_extraido / "ground_truth.json"
    if not ruta_gt.exists():
        raise FileNotFoundError("El ZIP no contiene ground_truth.json")

    registros_zip = json.loads(ruta_gt.read_text(encoding="utf-8"))
    dataset = _cargar_o_inicializar_dataset()

    imagenes_db = dataset.setdefault("imagenes", {})
    nuevas_ocr = 0
    actualizadas = 0
    omitidas_sin_imagen = 0

    for reg in registros_zip:
        rel_img = reg.get("imagen")
        if not rel_img:
            omitidas_sin_imagen += 1
            continue

        ruta_img = dir_extraido / rel_img
        if not ruta_img.is_file():
            omitidas_sin_imagen += 1
            continue

        nombre_clave = ruta_img.name
        hash_base = ruta_img.stem
        conf = reg.get("datos_confirmados") or {}

        campos_correctos = {
            "monto_detectado": conf.get("monto"),
            "numero_referencia": conf.get("numero_referencia"),
            "banco_origen": conf.get("banco_codigo"),
            "fecha_operacion": conf.get("fecha_operacion"),
        }

        if nombre_clave in imagenes_db and "textos_ocr" in imagenes_db[nombre_clave]:
            imagenes_db[nombre_clave]["campos_correctos"] = campos_correctos
            actualizadas += 1
        else:
            textos_ocr = _extraer_tres_vistas_ocr(ruta_img)
            imagenes_db[nombre_clave] = {
                "imagen_original": hash_base,
                "campos_correctos": campos_correctos,
                "textos_ocr": textos_ocr,
            }
            nuevas_ocr += 1

    ARCHIVO_DATASET_BASE.write_text(
        json.dumps(dataset, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    return {
        "total_historico": len(imagenes_db),
        "nuevas_procesadas_ocr": nuevas_ocr,
        "actualizadas_gt": actualizadas,
        "omitidas_sin_imagen": omitidas_sin_imagen,
    }


def _generar_jsonl_candidatos(dataset: dict) -> int:
    lineas = []
    for nombre_imagen, info_imagen in dataset.get("imagenes", {}).items():
        gt = info_imagen.get("campos_correctos", {})
        grupo_gkf = info_imagen.get("imagen_original", nombre_imagen)

        for intento, payload in info_imagen.get("textos_ocr", {}).items():
            texto = payload.get("texto", "")
            if not texto:
                continue

            especificaciones = [
                ("monto_detectado", candidatos_monto(texto), features_monto, _etiquetar_monto, gt.get("monto_detectado")),
                ("numero_referencia", candidatos_referencia(texto), features_referencia, _etiquetar_referencia, gt.get("numero_referencia")),
                ("banco_origen", candidatos_banco(texto), features_banco, _etiquetar_banco, gt.get("banco_origen")),
                ("fecha_operacion", candidatos_fecha(texto), features_fecha, _etiquetar_fecha, gt.get("fecha_operacion")),
            ]

            for campo, candidatos, fn_features, fn_etiquetar, valor_gt in especificaciones:
                for valor in candidatos:
                    lineas.append({
                        "imagen": nombre_imagen,
                        "grupo": grupo_gkf,
                        "intento": intento,
                        "campo": campo,
                        "valor": valor,
                        "features": fn_features(valor, texto),
                        "label": fn_etiquetar(valor, valor_gt),
                    })

    with ARCHIVO_CANDIDATOS.open("w", encoding="utf-8") as f:
        for linea in lineas:
            f.write(json.dumps(linea, ensure_ascii=False) + "\n")

    return len(lineas)


def _construir_matriz(filas: list[dict], campo: str) -> np.ndarray:
    columnas = FEATURE_ORDER[campo]
    X = np.zeros((len(filas), len(columnas)), dtype=float)
    for i, fila in enumerate(filas):
        feats = fila["features"]
        for j, col in enumerate(columnas):
            val = feats.get(col, 0)
            X[i, j] = float(val) if val is not None else 0.0
    return X


def _evaluar_cv(fabrica_modelo, X: np.ndarray, y: np.ndarray, groups: np.ndarray, n_splits: int = 5) -> float:
    gkf = GroupKFold(n_splits=n_splits)
    aciertos = 0
    evaluables = 0

    for train_idx, test_idx in gkf.split(X, y, groups):
        modelo = fabrica_modelo()
        modelo.fit(X[train_idx], y[train_idx])

        por_grupo = defaultdict(list)
        for idx in test_idx:
            por_grupo[groups[idx]].append(idx)

        for indices in por_grupo.values():
            y_img = y[indices]
            if not (y_img == 1).any():
                continue
            probs = modelo.predict_proba(X[indices])[:, 1]
            if y_img[int(np.argmax(probs))] == 1:
                aciertos += 1
            evaluables += 1

    return aciertos / evaluables if evaluables else 0.0


def _crear_mlp4():
    return make_pipeline(
        StandardScaler(),
        MLPClassifier(
            hidden_layer_sizes=(8,),
            activation="relu",
            solver="lbfgs",
            alpha=0.01,
            max_iter=2000,
            random_state=42,
        ),
    )


def _entrenar_y_promover(version: str, umbral_mejora: float = 0.005, force_promote: bool = False) -> dict:
    filas = []
    with ARCHIVO_CANDIDATOS.open(encoding="utf-8") as f:
        for linea in f:
            if linea.strip():
                filas.append(json.loads(linea))

    resultados_campos = {}

    for campo in CAMPOS:
        filas_campo = [f for f in filas if f["campo"] == campo]
        if not filas_campo:
            resultados_campos[campo] = {"accion": "omitido", "motivo": "sin_datos"}
            continue

        cantidad_grupos = len({f.get("grupo", f["imagen"]) for f in filas_campo})
        if cantidad_grupos < 5:
            resultados_campos[campo] = {
                "accion": "omitido",
                "motivo": f"insuficientes_grupos ({cantidad_grupos} < 5)",
            }
            continue

        X = _construir_matriz(filas_campo, campo)
        y = np.array([f["label"] for f in filas_campo])
        groups = np.array([f.get("grupo", f["imagen"]) for f in filas_campo])

        candidatos_modelos = [
            ("LogReg", lambda: make_pipeline(StandardScaler(), LogisticRegression(max_iter=2000, class_weight="balanced", C=1.0))),
            ("HistGB", lambda: HistGradientBoostingClassifier(max_iter=250, learning_rate=0.05, max_depth=4, min_samples_leaf=10, l2_regularization=1.0)),
            ("MLP-4", _crear_mlp4),
        ]

        evaluaciones = {
            nombre: (_evaluar_cv(fabrica, X, y, groups, n_splits=5), fabrica)
            for nombre, fabrica in candidatos_modelos
        }
        mejor_nombre = max(evaluaciones, key=lambda k: evaluaciones[k][0])
        mejor_acc, mejor_fabrica = evaluaciones[mejor_nombre]

        modelo_final = mejor_fabrica()
        modelo_final.fit(X, y)
        ruta_pkl = DIR_MODELOS / f"modelo_{campo}_{version}.pkl"
        with ruta_pkl.open("wb") as f_pkl:
            pickle.dump({"modelo": modelo_final, "features": FEATURE_ORDER[campo]}, f_pkl)

        res_gate = comparar_y_promover(
            campo=campo,
            challenger_path=ruta_pkl,
            X=X,
            y=y,
            groups=groups,
            umbral_mejora=umbral_mejora,
            force=force_promote,
        )

        detalle = {
            "mejor_cv_modelo": mejor_nombre,
            "mejor_cv_acc": round(mejor_acc, 4),
            "gate": res_gate,
        }

        if campo == "banco_origen":
            mlp_paralelo = _crear_mlp4()
            mlp_paralelo.fit(X, y)
            ruta_mlp = DIR_MODELOS / f"modelo_{campo}_mlp_{version}.pkl"
            with ruta_mlp.open("wb") as f_pkl:
                pickle.dump({"modelo": mlp_paralelo, "features": FEATURE_ORDER[campo]}, f_pkl)

            detalle["gate_mlp"] = comparar_y_promover(
                campo="banco_origen_mlp",
                challenger_path=ruta_mlp,
                X=X,
                y=y,
                groups=groups,
                umbral_mejora=umbral_mejora,
                force=force_promote,
            )

        resultados_campos[campo] = detalle

    return resultados_campos


def ejecutar_reentrenamiento_desde_zip(
    ruta_zip: Path,
    version: str | None = None,
    force_promote: bool = False,
) -> None:
    if not _LOCK_REENTRENAMIENTO.acquire(blocking=False):
        logger.warning("[RETRAIN] Ejecución omitida: ya existe un proceso activo.")
        return

    version_efectiva = version or calcular_version_trimestral()
    inicio = datetime.now().isoformat(timespec="seconds")
    dir_temp = Path(tempfile.mkdtemp(prefix="haydee_retrain_"))

    _guardar_estado({
        "estado": "procesando",
        "version": version_efectiva,
        "inicio": inicio,
        "fin": None,
    })

    try:
        asegurar_directorios()
        DIR_DATASET.mkdir(parents=True, exist_ok=True)

        _extraer_zip_seguro(ruta_zip, dir_temp)
        stats_dataset = _actualizar_dataset_entrenamiento(dir_temp)

        dataset = json.loads(ARCHIVO_DATASET_BASE.read_text(encoding="utf-8"))
        total_candidatos = _generar_jsonl_candidatos(dataset)

        resultados = _entrenar_y_promover(
            version=version_efectiva,
            force_promote=force_promote,
        )

        selector_campos.recargar_modelos()

        _guardar_estado({
            "estado": "completado",
            "version": version_efectiva,
            "inicio": inicio,
            "fin": datetime.now().isoformat(timespec="seconds"),
            "dataset": stats_dataset,
            "total_candidatos": total_candidatos,
            "resultados": resultados,
        })
        logger.info(f"[RETRAIN] Ciclo {version_efectiva} completado con éxito.")

    except Exception as error:
        logger.exception(f"[RETRAIN] Error: {error}")
        _guardar_estado({
            "estado": "error",
            "version": version_efectiva,
            "inicio": inicio,
            "fin": datetime.now().isoformat(timespec="seconds"),
            "detalle_error": str(error),
        })
    finally:
        shutil.rmtree(dir_temp, ignore_errors=True)
        if ruta_zip.exists():
            ruta_zip.unlink(missing_ok=True)
        _LOCK_REENTRENAMIENTO.release()