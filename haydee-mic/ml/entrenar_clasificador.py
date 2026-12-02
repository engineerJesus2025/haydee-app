"""
Entrena un clasificador (LogReg / HistGB / MLP) por campo con GroupKFold
agrupando por 'imagen' (evita fuga de datos entre intentos del mismo comprobante)
y compara contra un baseline heurístico que imita la prioridad del regex.

Uso:
    python entrenar_clasificador.py --entrada dataset_candidatos.jsonl --guardar_modelos
"""

import argparse
import json
import pickle
import sys
from collections import defaultdict
from datetime import datetime
from pathlib import Path

import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import GroupKFold
from sklearn.neural_network import MLPClassifier
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

# Permitir ejecutar el script desde cualquier directorio de trabajo
DIRECTORIO_RAIZ = Path(__file__).resolve().parent.parent
if str(DIRECTORIO_RAIZ) not in sys.path:
    sys.path.insert(0, str(DIRECTORIO_RAIZ))

from app.generar_candidatos import FEATURE_ORDER

CAMPOS = ["monto_detectado", "numero_referencia", "banco_origen", "fecha_operacion"]


def cargar_jsonl(ruta_archivo: Path) -> list[dict]:
    filas = []
    with ruta_archivo.open(encoding="utf-8") as archivo:
        for linea in archivo:
            linea_limpia = linea.strip()
            if linea_limpia:
                filas.append(json.loads(linea_limpia))
    return filas


def construir_matriz_caracteristicas(filas: list[dict], campo: str) -> np.ndarray:
    columnas = FEATURE_ORDER[campo]
    X = np.zeros((len(filas), len(columnas)), dtype=float)

    for indice_fila, fila in enumerate(filas):
        caracteristicas = fila["features"]
        for indice_columna, nombre_columna in enumerate(columnas):
            valor = caracteristicas.get(nombre_columna, 0)
            X[indice_fila, indice_columna] = float(valor) if valor is not None else 0.0

    return X


def calcular_puntajes_baseline(filas: list[dict], campo: str) -> np.ndarray:
    puntajes = np.zeros(len(filas))

    for indice_fila, fila in enumerate(filas):
        caracteristicas = fila["features"]
        if campo == "monto_detectado":
            puntajes[indice_fila] = (
                caracteristicas.get("prev_monto", 0) * 3
                + caracteristicas.get("next_bs", 0) * 2
                + caracteristicas.get("prev_bs", 0) * 2
                + int(bool(caracteristicas.get("plausible", False)))
                + int(bool(caracteristicas.get("tiene_coma", False)))
            )
        elif campo == "numero_referencia":
            puntajes[indice_fila] = (
                caracteristicas.get("prev_operacion", 0) * 3
                + caracteristicas.get("prev_ref", 0) * 3
                + int(bool(caracteristicas.get("solo_digitos", False)))
                + min(caracteristicas.get("long_numerica", 0), 15) * 0.1
            )
        elif campo == "banco_origen":
            puntajes[indice_fila] = (
                caracteristicas.get("prev_origen", 0) * 3
                + caracteristicas.get("prev_banco", 0) * 2
                - caracteristicas.get("prev_destino", 0) * 2
                + int(bool(caracteristicas.get("es_conocido", False)))
            )
        elif campo == "fecha_operacion":
            puntajes[indice_fila] = (
                caracteristicas.get("prev_fecha", 0) * 2
                + int(bool(caracteristicas.get("anio_plausible", False)))
            )

    return puntajes


def evaluar_baseline(filas_campo: list[dict], campo: str) -> tuple[int, int]:
    candidatos_por_imagen = defaultdict(list)
    for fila in filas_campo:
        candidatos_por_imagen[fila.get("grupo", fila["imagen"])].append(fila)

    aciertos = 0
    evaluables = 0
    for candidatos in candidatos_por_imagen.values():
        if not any(candidato["label"] == 1 for candidato in candidatos):
            continue
        puntajes = calcular_puntajes_baseline(candidatos, campo)
        indice_mejor = int(np.argmax(puntajes))
        if candidatos[indice_mejor]["label"] == 1:
            aciertos += 1
        evaluables += 1

    return aciertos, evaluables


def evaluar_modelo(
    fabrica_modelo,
    X: np.ndarray,
    y: np.ndarray,
    groups: np.ndarray,
    n_splits: int = 5,
) -> tuple[int, int, list[float]]:
    group_kfold = GroupKFold(n_splits=n_splits)
    aciertos = 0
    evaluables = 0
    accuracies_por_fold = []

    for train_idx, test_idx in group_kfold.split(X, y, groups):
        modelo = fabrica_modelo()
        modelo.fit(X[train_idx], y[train_idx])

        indices_por_imagen = defaultdict(list)
        for indice in test_idx:
            indices_por_imagen[groups[indice]].append(indice)

        aciertos_fold = 0
        evaluables_fold = 0
        for indices in indices_por_imagen.values():
            y_imagen = y[indices]
            if not (y_imagen == 1).any():
                continue
            probabilidades = modelo.predict_proba(X[indices])[:, 1]
            indice_mejor = int(np.argmax(probabilidades))
            if y_imagen[indice_mejor] == 1:
                aciertos_fold += 1
            evaluables_fold += 1

        aciertos += aciertos_fold
        evaluables += evaluables_fold
        if evaluables_fold > 0:
            accuracies_por_fold.append(aciertos_fold / evaluables_fold)

    return aciertos, evaluables, accuracies_por_fold


# Fábricas de modelos. MLP-4 se usa dos veces: como candidato y como
# artefacto paralelo para el anexo/reranker.
def _crear_fabrica_mlp4():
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


def main():
    parser = argparse.ArgumentParser(
        description="Entrena clasificadores por campo mediante GroupKFold."
    )
    parser.add_argument("--entrada", type=Path, default=Path("dataset_candidatos.jsonl"))
    parser.add_argument("--folds", type=int, default=5)
    parser.add_argument("--guardar_modelos", action="store_true")
    parser.add_argument(
        "--version",
        type=str,
        default=None,
        help="Etiqueta de versión (ej: v2027Q1). Default: timestamp YYYYMMDD.",
    )
    parser.add_argument(
        "--umbral-mejora",
        type=float,
        default=0.005,
        help="Δ accuracy mínima para promover challenger (default: 0.005 = 0.5%%)",
    )
    parser.add_argument(
        "--force-promote",
        action="store_true",
        help="Promover aunque no supere al champion (solo para bootstrap)",
    )
    args = parser.parse_args()

    filas = cargar_jsonl(args.entrada)
    print(f"Total candidatos cargados: {len(filas)}\n")

    resumen = {}

    for campo in CAMPOS:
        filas_campo = [fila for fila in filas if fila["campo"] == campo]
        if not filas_campo:
            print(f"[{campo}] sin datos, saltando.\n")
            continue

        cantidad_imagenes = len({fila["imagen"] for fila in filas_campo})
        cantidad_positivos = sum(fila["label"] for fila in filas_campo)
        print(f"=== {campo} ===")
        print(
            f"  Candidatos: {len(filas_campo)}  |  Imágenes: {cantidad_imagenes}  |  "
            f"Positivos: {cantidad_positivos} ({cantidad_positivos / len(filas_campo):.1%})"
        )

        aciertos_baseline, evaluables_baseline = evaluar_baseline(filas_campo, campo)
        accuracy_baseline = (
            aciertos_baseline / evaluables_baseline if evaluables_baseline else 0.0
        )
        print(
            f"  Baseline heurístico: {aciertos_baseline}/{evaluables_baseline} = "
            f"{accuracy_baseline:.1%}"
        )

        X = construir_matriz_caracteristicas(filas_campo, campo)
        y = np.array([fila["label"] for fila in filas_campo])
        groups = np.array([fila.get("grupo", fila["imagen"]) for fila in filas_campo])

        modelos_candidatos = [
            (
                "LogReg",
                lambda: make_pipeline(
                    StandardScaler(),
                    LogisticRegression(max_iter=2000, class_weight="balanced", C=1.0),
                ),
            ),
            (
                "HistGB",
                lambda: HistGradientBoostingClassifier(
                    max_iter=250,
                    learning_rate=0.05,
                    max_depth=4,
                    min_samples_leaf=10,
                    l2_regularization=1.0,
                ),
            ),
            (
                "MLP-8",
                lambda: make_pipeline(
                    StandardScaler(),
                    MLPClassifier(
                        hidden_layer_sizes=(8,),
                        activation="relu",
                        solver="lbfgs",
                        alpha=0.01,
                        max_iter=2000,
                        random_state=42,
                    ),
                ),
            ),
            ("MLP-4", _crear_fabrica_mlp4),
        ]

        resultados = {}
        for nombre_modelo, fabrica in modelos_candidatos:
            aciertos, evaluables, accuracies_folds = evaluar_modelo(
                fabrica, X, y, groups, args.folds
            )
            accuracy = aciertos / evaluables if evaluables else 0.0
            resultados[nombre_modelo] = (accuracy, aciertos, evaluables, fabrica)
            folds_formateados = " ".join(f"{valor_acc:.0%}" for valor_acc in accuracies_folds)
            print(
                f"  {nombre_modelo:8s} GroupKFold: {aciertos}/{evaluables} = "
                f"{accuracy:.1%}   (folds: {folds_formateados})"
            )

        mejor_nombre = max(resultados, key=lambda nombre_modelo: resultados[nombre_modelo][0])
        mejor_accuracy, _, mejores_evaluables, mejor_fabrica = resultados[mejor_nombre]
        delta = mejor_accuracy - accuracy_baseline
        print(
            f"  → Mejor modelo: {mejor_nombre} ({mejor_accuracy:.1%}, Δ vs baseline: "
            f"{'+' if delta >= 0 else ''}{delta:.1%})"
        )

        resumen[campo] = {
            "baseline_acc": accuracy_baseline,
            "mejor_modelo": mejor_nombre,
            "mejor_acc": mejor_accuracy,
            "delta": delta,
            "evaluables": mejores_evaluables,
        }

        if args.guardar_modelos:
            from app.control_version_modelos import comparar_y_promover

            version = args.version or f"v{datetime.now():%Y%m%d}"

            # ─── Modelo principal (ganador entre LogReg/HistGB/MLP) ───
            modelo_final = mejor_fabrica()
            modelo_final.fit(X, y)
            ruta_versionada = Path(f"modelo_{campo}_{version}.pkl")
            with ruta_versionada.open("wb") as archivo_pkl:
                pickle.dump(
                    {"modelo": modelo_final, "features": FEATURE_ORDER[campo]},
                    archivo_pkl,
                )
            print(f"  Guardado: {ruta_versionada}")

            # Gate de promoción champion/challenger
            print(f"\n  ▶ Gate champion/challenger para {campo}...")
            resultado = comparar_y_promover(
                campo=campo,
                challenger_path=ruta_versionada,
                X=X,
                y=y,
                groups=groups,
                umbral_mejora=args.umbral_mejora,
                force=args.force_promote,
            )
            print(f"    Acción: {resultado['accion']}")
            if resultado["accion"] == "promovido":
                print(f"    Version: {resultado['version']}")
                print(f"    Δ accuracy: {resultado.get('delta_accuracy', 0):+.4f}")
                if resultado.get("backup_champion"):
                    print(f"    Backup: {resultado['backup_champion']}")
            elif resultado["accion"] == "rechazado":
                print(f"    {resultado['mensaje']}")
            elif resultado["accion"] == "sin_champion":
                print(f"    {resultado['mensaje']}")
                print(f"    (.pkl versionado disponible: {ruta_versionada})")

            # MLP-4 en paralelo (para banco_origen modo 'red_neuronal')
            mlp_paralelo = _crear_fabrica_mlp4()
            mlp_paralelo.fit(X, y)
            ruta_mlp = Path(f"modelo_{campo}_mlp_{version}.pkl")
            with ruta_mlp.open("wb") as archivo_pkl:
                pickle.dump(
                    {"modelo": mlp_paralelo, "features": FEATURE_ORDER[campo]},
                    archivo_pkl,
                )
            print(f"  Guardado (paralelo MLP-4): {ruta_mlp}")

            # Para banco_origen, el gate también aplica al MLP (que es el que decide en prod)
            if campo == "banco_origen":
                print("\n  ▶ Gate champion/challenger para banco_origen (MLP-4)...")
                resultado_mlp = comparar_y_promover(
                    campo="banco_origen_mlp",
                    challenger_path=ruta_mlp,
                    X=X,
                    y=y,
                    groups=groups,
                    umbral_mejora=args.umbral_mejora,
                    force=args.force_promote,
                )
                print(f"    Acción: {resultado_mlp['accion']}")
                if resultado_mlp["accion"] == "promovido":
                    print(f"    Version: {resultado_mlp['version']}")

        print()

    print("=" * 60)
    print("RESUMEN FINAL")
    print("=" * 60)
    print(f"{'campo':20s} {'baseline':>10s} {'modelo':>10s} {'delta':>8s} {'evaluables':>12s}")
    for campo, metricas_campo in resumen.items():
        print(
            f"{campo:20s} {metricas_campo['baseline_acc']:>9.1%} "
            f"{metricas_campo['mejor_acc']:>9.1%} "
            f"{metricas_campo['delta']:>+7.1%} {metricas_campo['evaluables']:>11d}"
        )


if __name__ == "__main__":
    main()