"""
Selector de campos: elige, entre varios candidatos que extrae el OCR,
cuál es el valor correcto para cada campo del comprobante.

GLOSARIO
  candidato      : posible valor de un campo (ej. todos los números que
                   el OCR leyó y que *podrían* ser el monto).
  característica : ("feature" en inglés) número que describe un candidato
                   (su longitud, si está cerca de la palabra "monto", etc.).
                   El modelo usa estas características para decidir.
  modelo         : clasificador entrenado (sklearn) que asigna una
                   probabilidad a cada candidato de ser el correcto.
  modo "apagado"         : no se usa modelo, decide el regex.
  modo "solo_registrar"  : (antes "shadow") el modelo predice pero NO
                           decide; solo se anota en el log para comparar
                           contra el regex.
  modo "activo"          : el modelo decide. Si falla, se cae a regex.
  modo "red_neuronal"    : (antes "mlp") igual que "activo", pero indica
                           que el modelo es una red neuronal (para la defensa).

  Nota: la variable de entorno `RERANKER_MODO_FORZADO` conserva su nombre
  original por compatibilidad con el deploy actual de HF Spaces.
"""

from __future__ import annotations

import json
import logging
import os
import pickle
from pathlib import Path

import numpy as np

from app.control_version_modelos import obtener_path_modelo_activo
from app.configuracion import ARCHIVO_CONFIG_SELECTOR
from app.mapa_bancos import ALIAS_POR_CODIGO, CODIGOS_BANCOS
from app.generar_candidatos import (
    FEATURE_ORDER,
    candidatos_banco,
    candidatos_fecha,
    candidatos_monto,
    candidatos_referencia,
    features_banco,
    features_fecha,
    features_monto,
    features_referencia,
    normalizar_monto,
)

logger = logging.getLogger("reranker")


_FUNCIONES_CANDIDATOS = {
    "monto_detectado": candidatos_monto,
    "numero_referencia": candidatos_referencia,
    "banco_origen": candidatos_banco,
    "fecha_operacion": candidatos_fecha,
}

_FUNCIONES_CARACTERISTICAS = {
    "monto_detectado": features_monto,
    "numero_referencia": features_referencia,
    "banco_origen": features_banco,
    "fecha_operacion": features_fecha,
}


# Configuración
CONFIGURACION_POR_DEFECTO = {
    # monto: baseline 98.7%, ML 98.1% (-0.6%). NO decide, pero se monitorea
    # para decidir swap en el retrain trimestral si el ML remonta.
    "monto_detectado": {"modo": "solo_registrar", "modelo": "modelo_monto_detectado.pkl"},
    # referencia: baseline 98.1%, HistGB 98.8% (+0.6%, dentro del ruido).
    # Shadow para acumular evidencia.
    "numero_referencia": {"modo": "solo_registrar", "modelo": "modelo_numero_referencia.pkl"},
    # banco: baseline 85.0% -> MLP-4 93.1% (y LogReg 93.8%). Aquí SÍ decide.
    # Usamos MLP-4 por requisito del docente (red neuronal en producción) y
    # porque la pérdida vs LogReg es despreciable (-0.7%, dentro del ruido).
    "banco_origen": {"modo": "red_neuronal", "modelo": "modelo_banco_origen_mlp.pkl"},
    # fecha: regex 100% con features actuales (anio_plausible lo resuelve).
    # No aporta nada. Si el retrain lo mejora, se flipea a shadow/activo.
    "fecha_operacion": {"modo": "apagado", "modelo": None},
}

RUTA_CONFIG = ARCHIVO_CONFIG_SELECTOR
_MODO_FORZADO_POR_ENTORNO = os.environ.get("RERANKER_MODO_FORZADO")  # "off"|"shadow"|"activo"|"mlp"|None


def _leer_configuracion() -> dict:
    if RUTA_CONFIG.exists():
        try:
            datos_archivo = json.loads(RUTA_CONFIG.read_text(encoding="utf-8"))
            configuracion_combinada = dict(CONFIGURACION_POR_DEFECTO)
            configuracion_combinada.update(datos_archivo)
            logger.info(f"[RERANKER] Config cargada desde {RUTA_CONFIG}")
            return configuracion_combinada
        except Exception as error:
            logger.warning(f"[RERANKER] Error leyendo {RUTA_CONFIG}: {error}. Uso defaults.")
    return dict(CONFIGURACION_POR_DEFECTO)


CONFIGURACION_SELECCION = _leer_configuracion()


def _obtener_modo(campo: str) -> str:
    """Retorna el modo efectivo. Valida contra el set permitido; safe default = 'off'."""
    if _MODO_FORZADO_POR_ENTORNO:
        return _MODO_FORZADO_POR_ENTORNO

    configuracion_campo = CONFIGURACION_SELECCION.get(campo, {})
    modo = configuracion_campo.get("modo") if isinstance(configuracion_campo, dict) else None
    modos_permitidos = ("off", "shadow", "activo", "mlp", "apagado", "red_neuronal", "solo_registrar")

    if modo not in modos_permitidos:
        logger.warning(f"[RERANKER] modo inválido para {campo}: {modo!r}. Fallback a 'off'.")
        return "off"
    return modo


# Cache lazy de modelos
_CACHE_MODELOS: dict[str, object | None] = {}

def _obtener_modelo(ruta_rel, campo=None):
    """Carga el modelo.
    
    Prioridad:
      1. modelo_activo.json[campo_mlp | campo].archivo (resuelto contra DIR_MODELOS)
      2. ruta_rel del CONFIGURACION_SELECCION
      3. None → modo off
    """
    from app.configuracion import DIR_MODELOS

    if campo:
        modo = _obtener_modo(campo)
        path_activo = None
        if modo in ("mlp", "red_neuronal"):
            path_activo = obtener_path_modelo_activo(f"{campo}_mlp")
        if not path_activo:
            path_activo = obtener_path_modelo_activo(campo)
        if path_activo:
            ruta_rel = path_activo

    if ruta_rel is None:
        return None
    if ruta_rel in _CACHE_MODELOS:
        return _CACHE_MODELOS[ruta_rel]

    # Resolver contra DIR_MODELOS si es relativo
    ruta = Path(ruta_rel)
    if not ruta.is_absolute():
        ruta = DIR_MODELOS / ruta_rel

    if not ruta.exists():
        logger.warning(f"[SELECTOR] No existe {ruta_rel} (resuelto a {ruta}) -> fallback a regex.")
        _CACHE_MODELOS[ruta_rel] = None
        return None

    try:
        with ruta.open("rb") as f:
            payload = pickle.load(f)
        modelo = payload["modelo"]
        _CACHE_MODELOS[ruta_rel] = modelo
        logger.info(f"[SELECTOR] Modelo cargado: {ruta.name} ({type(modelo).__name__})")
        return modelo
    except ModuleNotFoundError as e:
        # es un bug de empaquetado.
        logger.error(
            f"[SELECTOR] Falta dependencia para deserializar {ruta.name}: {e}. "
            f"¿scikit-learn en requirements.txt?"
        )
        _CACHE_MODELOS[ruta_rel] = None
        return None
    except Exception as e:
        logger.warning(f"[SELECTOR] Error cargando {ruta.name}: {e}")
        _CACHE_MODELOS[ruta_rel] = None
        return None

def recargar_modelos() -> None:
    """Limpia la caché de modelos y relee reranker_config.json tras un retrain."""
    global CONFIGURACION_SELECCION
    _CACHE_MODELOS.clear()
    CONFIGURACION_SELECCION = _leer_configuracion()
    logger.info("[SELECTOR] Caché de modelos limpia y configuración recargada.")
    
# Construcción de matriz de características
def _construir_matriz_caracteristicas(candidatos: list[str], texto: str, campo: str) -> np.ndarray:
    orden_columnas = FEATURE_ORDER[campo]
    funcion_caracteristicas = _FUNCIONES_CARACTERISTICAS[campo]
    X = np.zeros((len(candidatos), len(orden_columnas)), dtype=float)

    for indice_candidato, candidato in enumerate(candidatos):
        caracteristicas = funcion_caracteristicas(candidato, texto)
        for indice_columna, nombre_columna in enumerate(orden_columnas):
            valor_caracteristica = caracteristicas.get(nombre_columna, 0)
            X[indice_candidato, indice_columna] = (
                float(valor_caracteristica) if valor_caracteristica is not None else 0.0
            )

    return X


# rerankear un campo
def _elegir_mejor_candidato(campo: str, texto: str, valor_regex):
    modo = _obtener_modo(campo)
    if modo in ("off", "apagado"):
        return None

    candidatos = _FUNCIONES_CANDIDATOS[campo](texto)
    if not candidatos:
        return None

    modelo = _obtener_modelo(CONFIGURACION_SELECCION[campo].get("modelo"), campo=campo)
    if modelo is None:
        return None

    try:
        X = _construir_matriz_caracteristicas(candidatos, texto, campo)
        probabilidades = modelo.predict_proba(X)[:, 1]
    except Exception as error:
        logger.warning(f"[RERANKER] {campo}: fallo predict_proba: {error}")
        return None

    # Filtro pre-argmax para banco: un código inválido nunca debe ganar
    if campo == "banco_origen":
        indices_validos = [
            indice for indice, candidato in enumerate(candidatos)
            if candidato in CODIGOS_BANCOS
        ]
        if not indices_validos:
            return None
        indice_mejor = indices_validos[int(np.argmax(probabilidades[indices_validos]))]
    else:
        indice_mejor = int(np.argmax(probabilidades))

    candidato_elegido = candidatos[indice_mejor]
    probabilidad_elegido = float(probabilidades[indice_mejor])

    # Post-procesamiento por campo
    if campo == "monto_detectado":
        valor = normalizar_monto(candidato_elegido)
        if valor is None:
            return None
    elif campo == "numero_referencia":
        valor = str(candidato_elegido).strip().upper()
    elif campo == "banco_origen":
        valor = candidato_elegido
    elif campo == "fecha_operacion":
        valor = str(candidato_elegido).strip()
    else:
        return None

    # Modo shadow: registra en log pero NO decide
    if modo in ("shadow", "solo_registrar"):
        logger.info(
            f"[RERANKER-SHADOW] {campo}: regex={valor_regex!r} "
            f"ml={valor!r} prob={probabilidad_elegido:.3f}"
        )
        return None

    # Blindaje final: solo modos activos deciden
    if modo not in ("activo", "mlp", "red_neuronal"):
        return None

    logger.info(
        f"[RERANKER-{modo.upper()}] {campo}: regex={valor_regex!r} "
        f"ml={valor!r} prob={probabilidad_elegido:.3f}"
    )
    return valor


# API publica
def elegir_campos(texto: str, datos_regex: dict) -> dict:
    """Reranquea por campo respetando CONFIGURACION_SELECCION."""
    resultado = dict(datos_regex)
    if not texto:
        return resultado

    campos_evaluables = ("monto_detectado", "numero_referencia", "banco_origen", "fecha_operacion")
    for campo in campos_evaluables:
        modo = _obtener_modo(campo)
        if modo in ("off", "apagado"):
            continue
        valor_seleccionado = _elegir_mejor_candidato(campo, texto, datos_regex.get(campo))
        if valor_seleccionado is not None:  # shadow ya retorna None; activo/mlp retornan valor
            resultado[campo] = valor_seleccionado

    return resultado


# Diagnostico (util al arrancar y para la defensa)
def mostrar_configuracion() -> None:
    print("=" * 72)
    print("CONFIGURACION_SELECCION")
    print("=" * 72)
    if _MODO_FORZADO_POR_ENTORNO:
        print(f"   MODO FORZADO POR ENV VAR: {_MODO_FORZADO_POR_ENTORNO}")

    for campo, configuracion_campo in CONFIGURACION_SELECCION.items():
        modo = configuracion_campo["modo"]
        modelo = configuracion_campo["modelo"] or "—"
        if configuracion_campo["modelo"]:
            try:
                modelo_cargado = _obtener_modelo(configuracion_campo["modelo"], campo=campo)
                estado = "OK " if modelo_cargado is not None else "FAIL"
            except Exception:
                estado = "FAIL"
        else:
            estado = "—  "
        print(f"  {campo:22s} modo={modo:8s} modelo={modelo} [{estado}]")
    print()


# Smoke test sin OCR
if __name__ == "__main__":
    mostrar_configuracion()

    texto_demo = (
        "Pago movil BDV 0102 referencia 123456789 "
        "monto Bs. 1500,00 fecha 15/03/2024"
    )
    datos_regex = {
        "numero_referencia": None,
        "monto_detectado": None,
        "banco_origen": "Desconocido",
        "fecha_operacion": None,
    }
    print("INPUT :", texto_demo)
    print("OUTPUT:", elegir_campos(texto_demo, datos_regex))