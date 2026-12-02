"""
Champion/challenger para el ciclo de reentrenamiento trimestral.

Flujo:
  1. entrenar_clasificador.py produce un .pkl nuevo (challenger)
  2. Este módulo compara challenger vs champion (el .pkl en producción)
  3. Si challenger supera al champion en holdout → promueve
  4. Si no → rechaza, deja el champion intacto
  5. modelo_activo.json registra el ganador

El holdout es un split determinístico del dataset actual, NO datos
que el challenger haya visto en training. Eso evita overfitting al gate.
"""

from __future__ import annotations

import json
import pickle
import re
import shutil
from datetime import datetime
from pathlib import Path
from typing import Optional

import numpy as np

from app.configuracion import ARCHIVO_MODELO_ACTIVO
RUTA_MODELO_ACTIVO = ARCHIVO_MODELO_ACTIVO

UMBRAL_MEJORA_DEFAULT = 0.005  # El challenger debe superar por 0.5 puntos para reemplazar

def _importar_metricas_sklearn():
    from sklearn.metrics import accuracy_score, f1_score
    return accuracy_score, f1_score

def cargar_modelo_activo() -> dict:
    """Carga modelo_activo.json o lo inicializa con la estructura base."""
    if RUTA_MODELO_ACTIVO.exists():
        return json.loads(RUTA_MODELO_ACTIVO.read_text(encoding="utf-8"))
    return {
        "campo_modelos": {},
        "version_global": None,
        "fecha_actualizacion": None,
    }


def guardar_modelo_activo(datos_modelos: dict) -> None:
    datos_modelos["fecha_actualizacion"] = datetime.now().isoformat(timespec="seconds")
    RUTA_MODELO_ACTIVO.write_text(
        json.dumps(datos_modelos, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )


def obtener_path_modelo_activo(campo: str, default: Optional[str] = None) -> Optional[str]:
    """Retorna el path del .pkl activo para el campo, o default.
    """
    from app.configuracion import DIR_MODELOS

    data = cargar_modelo_activo()
    entry = data.get("campo_modelos", {}).get(campo)
    if not entry:
        return default

    archivo = entry.get("archivo")
    if not archivo:
        return default

    ruta = Path(archivo)
    if not ruta.is_absolute():
        ruta = DIR_MODELOS / archivo

    if ruta.exists():
        return str(ruta)
    return default


# Evaluación en holdout
def _cargar_archivo_pkl(ruta_archivo: Path):
    with ruta_archivo.open("rb") as archivo_pkl:
        payload = pickle.load(archivo_pkl)
    return payload["modelo"], payload.get("features", [])


def _predecir(modelo, X: np.ndarray) -> np.ndarray:
    """Convierte probabilidades de predict_proba a predicción de clase binaria."""
    if hasattr(modelo, "predict_proba"):
        return (modelo.predict_proba(X)[:, 1] >= 0.5).astype(int)
    return modelo.predict(X)


def _holdout_split(
    X: np.ndarray,
    y: np.ndarray,
    groups: np.ndarray,
    test_size: float = 0.2,
    seed: int = 42,
):
    """Divide por grupo para evitar fuga de datos entre aumentaciones del mismo original.
    El holdout resultante es el conjunto de prueba donde se comparan champion y challenger.
    """
    grupos_unicos = np.unique(groups)
    cantidad_grupos_test = max(1, int(len(grupos_unicos) * test_size))
    rng = np.random.default_rng(seed)
    grupos_test = set(rng.choice(grupos_unicos, size=cantidad_grupos_test, replace=False))
    mascara_test = np.array([grupo in grupos_test for grupo in groups])
    return X[~mascara_test], y[~mascara_test], X[mascara_test], y[mascara_test]


# Gate de promoción
def comparar_y_promover(
    campo: str,
    challenger_path: Path,
    X: np.ndarray,
    y: np.ndarray,
    groups: np.ndarray,
    umbral_mejora: float = UMBRAL_MEJORA_DEFAULT,
    force: bool = False,
) -> dict:
    """
    Compara challenger vs champion en el conjunto holdout.

    Retorna dict con:
      - accion: "promovido" | "rechazado" | "sin_champion" | "error"
      - metricas_champion / metricas_challenger
      - delta_accuracy / delta_f1
      - backup_champion (ruta del .pkl anterior si se reemplazó)
    """
    accuracy_score, f1_score = _importar_metricas_sklearn()

    if not challenger_path.exists():
        return {"accion": "error", "mensaje": f"No existe {challenger_path}"}

    modelo_challenger, _ = _cargar_archivo_pkl(challenger_path)

    # Holdout determinístico (mismas particiones siempre → comparación justa)
    X_train, y_train, X_test, y_test = _holdout_split(X, y, groups)

    # Evaluar challenger en holdout (no fue entrenado con esos grupos)
    y_pred_challenger = _predecir(modelo_challenger, X_test)
    accuracy_challenger = accuracy_score(y_test, y_pred_challenger)
    f1_challenger = f1_score(y_test, y_pred_challenger, zero_division=0)

    # Verificar si existe un champion actual
    champion_path_str = obtener_path_modelo_activo(campo)
    if champion_path_str is None:
        if force:
            metricas_iniciales = {
                "accuracy": accuracy_challenger,
                "f1": f1_challenger,
                "n_holdout": len(y_test),
            }
            res = _promover(campo, challenger_path, metricas_iniciales, None)
            registrar_historial_gate(campo, res)
            return res

        res = {
            "accion": "sin_champion",
            "metricas_challenger": {
                "accuracy": accuracy_challenger,
                "f1": f1_challenger,
                "n_holdout": len(y_test),
            },
            "mensaje": (
                f"Sin champion para {campo}. Usar force=True para promover "
                f"el challenger como baseline inicial."
            ),
        }
        registrar_historial_gate(campo, res)
        return res

    champion_path = Path(champion_path_str)
    modelo_champion, _ = _cargar_archivo_pkl(champion_path)
    y_pred_champion = _predecir(modelo_champion, X_test)
    accuracy_champion = accuracy_score(y_test, y_pred_champion)
    f1_champion = f1_score(y_test, y_pred_champion, zero_division=0)

    delta_accuracy = accuracy_challenger - accuracy_champion
    delta_f1 = f1_challenger - f1_champion

    metricas = {
        "champion": {
            "archivo": champion_path.name,
            "accuracy": accuracy_champion,
            "f1": f1_champion,
        },
        "challenger": {
            "archivo": challenger_path.name,
            "accuracy": accuracy_challenger,
            "f1": f1_challenger,
        },
        "delta_accuracy": delta_accuracy,
        "delta_f1": delta_f1,
        "n_holdout": int(len(y_test)),
        "umbral_mejora": umbral_mejora,
    }

    if force or delta_accuracy >= umbral_mejora:
        res = _promover(campo, challenger_path, metricas, champion_path)
    else:
        res = {
            "accion": "rechazado",
            **metricas,
            "mensaje": (
                f"Challenger no superó al champion por margen suficiente "
                f"(Δacc={delta_accuracy:+.4f} < {umbral_mejora:+.4f}). "
                f"Champion {champion_path.name} se mantiene."
            ),
        }

    registrar_historial_gate(campo, res)
    return res


def _promover(
    campo: str,
    challenger_path: Path,
    metricas: dict,
    champion_path: Optional[Path],
) -> dict:
    """Promueve el challenger: respalda el champion y actualiza modelo_activo.json."""
    backup_path = None
    if champion_path and champion_path.exists():
        backup_path = champion_path.with_suffix(
            champion_path.suffix + f".backup_{datetime.now():%Y%m%d_%H%M%S}"
        )
        shutil.copy2(champion_path, backup_path)

    datos_modelos = cargar_modelo_activo()
    version = _extraer_version(challenger_path.name)
    datos_modelos.setdefault("campo_modelos", {})[campo] = {
        "archivo": str(challenger_path),
        "version": version,
        "fecha_promocion": datetime.now().isoformat(timespec="seconds"),
        "metricas": metricas,
    }
    datos_modelos["version_global"] = version
    guardar_modelo_activo(datos_modelos)

    return {
        "accion": "promovido",
        "challenger": str(challenger_path),
        "backup_champion": str(backup_path) if backup_path else None,
        "version": version,
        **metricas,
    }


def _extraer_version(nombre_pkl: str) -> str:
    """Extrae 'v2026Q4' o 'v20261129' de 'modelo_banco_origen_v2026Q4.pkl'."""
    coincidencia = re.search(r"(v\d{4}Q[1-4]|v\d{8})", nombre_pkl)
    return coincidencia.group(1) if coincidencia else "unknown"


# Rollback
def rollback(campo: str, backup_path: str) -> dict:
    """Revierte el modelo activo al archivo de respaldo especificado."""
    ruta_backup = Path(backup_path)
    if not ruta_backup.exists():
        return {"accion": "error", "mensaje": f"No existe backup {backup_path}"}

    datos_modelos = cargar_modelo_activo()
    registro_campo = datos_modelos.get("campo_modelos", {}).get(campo)
    if not registro_campo:
        return {"accion": "error", "mensaje": f"No hay modelo activo para {campo}"}

    datos_modelos["campo_modelos"][campo] = {
        "archivo": str(ruta_backup),
        "version": f"rollback_{datetime.now():%Y%m%d_%H%M%S}",
        "fecha_promocion": datetime.now().isoformat(timespec="seconds"),
        "metricas": registro_campo.get("metricas", {}),
    }
    guardar_modelo_activo(datos_modelos)
    return {"accion": "rollback", "campo": campo, "archivo": str(ruta_backup)}

def registrar_historial_gate(campo: str, resultado_gate: dict) -> None:
    """Guarda un registro append-only de cada evaluación champion/challenger."""
    from app.configuracion import DIR_MODELOS

    ruta_historial = DIR_MODELOS / "historial_promociones.jsonl"
    entrada = {
        "timestamp": datetime.now().isoformat(timespec="seconds"),
        "campo": campo,
        **resultado_gate,
    }
    with ruta_historial.open("a", encoding="utf-8") as f:
        f.write(json.dumps(entrada, ensure_ascii=False) + "\n")