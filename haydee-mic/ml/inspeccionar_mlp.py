"""
Muestra las 'neuronas' del MLP por campo.

Prioridad de inspección:
  1) modelo_<campo>_mlp.pkl  → MLP-4 entrenado sobre todos los datos
                                (existe siempre que se corra con --guardar_modelos)
  2) modelo_<campo>.pkl      → el modelo realmente desplegado (puede ser LogReg/HistGB)

Además reporta qué tipo de modelo está desplegado, para el anexo de defensa.

Uso:
    python inspeccionar_mlp.py | tee anexo_neuronas_mlp.txt
"""

import pickle
from pathlib import Path

import numpy as np

CAMPOS = ("monto_detectado", "numero_referencia", "banco_origen", "fecha_operacion")


def _es_mlp(modelo) -> bool:
    if hasattr(modelo, "named_steps") and "mlpclassifier" in modelo.named_steps:
        return True
    return hasattr(modelo, "coefs_")


def _obtener_tipo_legible(modelo) -> str:
    if hasattr(modelo, "named_steps"):
        pasos = [type(paso).__name__ for paso in modelo.named_steps.values()]
        return "Pipeline[" + " -> ".join(pasos) + "]"
    return type(modelo).__name__


def _reportar_modelo_desplegado(campo: str) -> None:
    ruta_modelo = Path(f"modelo_{campo}.pkl")
    if not ruta_modelo.exists():
        print(f"  [desplegado] modelo_{campo}.pkl NO existe")
        return

    with ruta_modelo.open("rb") as archivo_pkl:
        payload = pickle.load(archivo_pkl)
    modelo = payload["modelo"]
    print(f"  [desplegado] modelo_{campo}.pkl -> {_obtener_tipo_legible(modelo)}")


def inspeccionar(campo: str) -> None:
    ruta_mlp = Path(f"modelo_{campo}_mlp.pkl")
    ruta_base = Path(f"modelo_{campo}.pkl")

    print(f"\n{'=' * 72}")
    print(f"{campo.upper()}")
    print(f"{'=' * 72}")
    _reportar_modelo_desplegado(campo)

    if ruta_mlp.exists():
        ruta_objetivo = ruta_mlp
        etiqueta = "MLP-4 paralelo (anexo / modo 'mlp')"
    elif ruta_base.exists():
        ruta_objetivo = ruta_base
        etiqueta = "desplegado"
    else:
        print("  [inspección] sin .pkl, saltando.\n")
        return

    with ruta_objetivo.open("rb") as archivo_pkl:
        payload = pickle.load(archivo_pkl)
    modelo = payload["modelo"]
    features = payload["features"]

    if not _es_mlp(modelo):
        print(
            f"  [inspección] {ruta_objetivo.name} no es MLP "
            f"({_obtener_tipo_legible(modelo)}). Nada que inspeccionar."
        )
        return

    mlp = modelo.named_steps["mlpclassifier"]
    W1, b1 = mlp.coefs_[0], mlp.intercepts_[0]
    W2, b2 = mlp.coefs_[1], mlp.intercepts_[1]

    print(f"\n  [{etiqueta}] archivo: {ruta_objetivo.name}")
    print(f"  Neuronas ocultas: {W1.shape[1]}")
    print(f"  Features: {features}")
    print(f"  W1: {W1.shape[0]}×{W1.shape[1]} = {W1.size} pesos + {b1.size} sesgos")
    print(f"  W2: {W2.shape[0]}×{W2.shape[1]} = {W2.size} pesos + {b2.size} sesgo")
    print()

    encabezados_features = " ".join(f"{nombre[:10]:>10s}" for nombre in features)
    print(f"{'neurona':>8s} | {encabezados_features} |  sesgo")
    print("-" * (10 + 11 * len(features) + 8))

    for indice_neurona in range(W1.shape[1]):
        fila_pesos = " ".join(
            f"{W1[indice_feature, indice_neurona]:>10.2f}"
            for indice_feature in range(len(features))
        )
        print(f"{indice_neurona:>8d} | {fila_pesos} | {b1[indice_neurona]:>7.2f}")

    print("\n  ¿A qué atiende cada neurona? (top-3 features por |peso|):")
    for indice_neurona in range(W1.shape[1]):
        pesos_absolutos = np.abs(W1[:, indice_neurona])
        indices_top3 = np.argsort(pesos_absolutos)[-3:][::-1]
        descripcion_top3 = ", ".join(
            f"{features[indice_feature]}({W1[indice_feature, indice_neurona]:+.2f})"
            for indice_feature in indices_top3
        )
        print(f"    Neurona {indice_neurona}: {descripcion_top3}")


if __name__ == "__main__":
    for campo in CAMPOS:
        inspeccionar(campo)