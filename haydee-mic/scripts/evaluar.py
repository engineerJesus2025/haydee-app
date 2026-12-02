#!/usr/bin/env python3
"""
evaluar.py — Evaluación automática del pipeline OCR Haydee.

Genera TODAS las métricas del "Reporte técnico de métricas de entrenamiento
y validación del componente inteligente OCR" y las deja en tablas Markdown
listas para pegar.

Flujo de uso:
    1) python evaluar.py --plantilla --dataset ./dataset --out ground_truth.json
    2) Editar ground_truth.json a mano (llenar los campos por imagen)
    3) python evaluar.py --dataset ./dataset --gt ground_truth.json --out reporte_generado.md

Requisitos:
    pip install jiwer easyocr opencv-python-headless
"""

import argparse
import hashlib
import json
import os
import re
import sys
import tempfile
from collections import Counter, defaultdict
from pathlib import Path

# Permitir ejecutar el script desde cualquier directorio de trabajo
DIRECTORIO_RAIZ = Path(__file__).resolve().parent.parent
if str(DIRECTORIO_RAIZ) not in sys.path:
    sys.path.insert(0, str(DIRECTORIO_RAIZ))

try:
    import jiwer
    JIWER_DISPONIBLE = True
except ImportError:
    JIWER_DISPONIBLE = False

try:
    from app.configuracion import ARCHIVO_CACHE_OCR
    from app.motor_ocr import (
        extraer_campos_comprobante,
        extraer_texto_de_imagen,
    )
    from app.preprocesador import (
        aplicar_filtro_adaptativo,
        aplicar_filtro_otsu,
    )
except ImportError as error:
    print(f"[ERROR] No se pudo importar el sistema OCR: {error}")
    print("Ejecuta este script desde la carpeta raíz del proyecto.")
    sys.exit(1)


CACHE_PATH = ARCHIVO_CACHE_OCR
CACHE_VERSION = 1

EXTENSIONES_IMAGEN = {".jpg", ".jpeg", ".png", ".bmp", ".tif", ".tiff", ".webp"}
UMBRAL_CONFIANZA = 60.0  # Umbral utilizado en la sección 7.2 del reporte

# Muestra mínima para reportar un campo en la tabla principal.
# Debajo de este umbral, el campo se documenta como "limitación de dominio"
MUESTRA_MINIMA_REPORTE = 10


# Gestión de caché
def _calcular_hash_imagen(ruta_imagen: Path) -> str:
    hash_corto = hashlib.sha256(Path(ruta_imagen).read_bytes()).hexdigest()[:16]
    return f"v{CACHE_VERSION}_{hash_corto}"


def _cargar_cache() -> dict:
    if CACHE_PATH.exists():
        try:
            return json.loads(CACHE_PATH.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


def _guardar_cache(cache: dict) -> None:
    CACHE_PATH.write_text(
        json.dumps(cache, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )


# Utilidades de archivos y fusión de intentos
def listar_imagenes(carpeta: Path) -> list[Path]:
    return sorted(
        ruta for ruta in carpeta.rglob("*")
        if ruta.suffix.lower() in EXTENSIONES_IMAGEN
    )


def _combinar_campos_etapa(resultado_actual: dict, campos_nuevos: dict) -> dict:
    """Aplica una etapa de fusión replicando la lógica de ejecutar_pipeline_ocr."""
    combinado = dict(resultado_actual)

    campos_prioritarios = (
        "numero_referencia",
        "monto_detectado",
        "fecha_operacion",
        "telefono_origen",
        "cedula_origen",
    )
    for campo in campos_prioritarios:
        if not combinado.get(campo):
            combinado[campo] = campos_nuevos.get(campo)

    valores_vacios_banco = (None, "Desconocido", "")
    if combinado.get("banco_origen") in valores_vacios_banco:
        if campos_nuevos.get("banco_origen") not in valores_vacios_banco:
            combinado["banco_origen"] = campos_nuevos["banco_origen"]

    return combinado


def _combinar_todos_los_intentos(intentos: dict) -> dict:
    resultado_combinado = dict(intentos[1]["campos"])
    resultado_combinado = _combinar_campos_etapa(resultado_combinado, intentos[2]["campos"])
    resultado_combinado = _combinar_campos_etapa(resultado_combinado, intentos[3]["campos"])
    return resultado_combinado


def _obtener_numero_intento_exitoso(intentos: dict) -> int:
    """Devuelve el número de etapa (1, 2 o 3) en que se completaron referencia y monto, o 0 si falló."""
    campos_acumulados = intentos[1]["campos"]
    if campos_acumulados.get("numero_referencia") and campos_acumulados.get("monto_detectado"):
        return 1

    campos_acumulados = _combinar_campos_etapa(campos_acumulados, intentos[2]["campos"])
    if campos_acumulados.get("numero_referencia") and campos_acumulados.get("monto_detectado"):
        return 2

    campos_acumulados = _combinar_campos_etapa(campos_acumulados, intentos[3]["campos"])
    if campos_acumulados.get("numero_referencia") and campos_acumulados.get("monto_detectado"):
        return 3

    return 0


# Funciones de normalización y comparación (Ground Truth vs. Predicción)
def _normalizar_texto(texto: str) -> str:
    if not texto:
        return ""
    return re.sub(r"\s+", " ", texto).strip()


def _calcular_cer_wer(texto_predicho: str, texto_gt: str) -> tuple[float | None, float | None]:
    if not JIWER_DISPONIBLE or not texto_gt:
        return None, None
    try:
        prediccion_limpia = _normalizar_texto(texto_predicho)
        gt_limpio = _normalizar_texto(texto_gt)
        return jiwer.cer(gt_limpio, prediccion_limpia), jiwer.wer(gt_limpio, prediccion_limpia)
    except Exception:
        return None, None


def _coincide_referencia(predicho, esperado) -> bool:
    predicho_str = (predicho or "").strip().upper()
    esperado_str = (esperado or "").strip().upper()
    return predicho_str == esperado_str


def _coincide_monto(predicho, esperado) -> bool:
    try:
        if predicho is None or esperado is None:
            return False
        return abs(float(predicho) - float(esperado)) <= 0.01
    except (TypeError, ValueError):
        return False


def _coincide_banco(predicho, esperado) -> bool:
    return (predicho or "").strip() == (esperado or "").strip()


def _coincide_fecha(predicho, esperado) -> bool:
    return (predicho or "").strip() == (esperado or "").strip()


def _coincide_telefono(predicho, esperado) -> bool:
    if not predicho or not esperado:
        return False

    predicho_str = str(predicho).strip()
    esperado_str = str(esperado).strip()

    # Comparación directa cuando el número viene parcialmente enmascarado con asteriscos
    if "*" in predicho_str or "*" in esperado_str:
        return (
            predicho_str.replace("-", "") == esperado_str.replace("-", "")
            and bool(predicho_str)
        )

    digitos_predicho = re.sub(r"\D", "", predicho_str)
    digitos_esperado = re.sub(r"\D", "", esperado_str)

    if digitos_predicho.startswith("58"):
        digitos_predicho = "0" + digitos_predicho[2:]
    if digitos_esperado.startswith("58"):
        digitos_esperado = "0" + digitos_esperado[2:]

    return (
        digitos_predicho.lstrip("0") == digitos_esperado.lstrip("0")
        and bool(digitos_predicho)
    )


def _coincide_cedula(predicho, esperado) -> bool:
    if not predicho or not esperado:
        return False
    digitos_predicho = re.sub(r"\D", "", str(predicho))
    digitos_esperado = re.sub(r"\D", "", str(esperado))
    return bool(digitos_predicho) and digitos_predicho == digitos_esperado


# Ejecución del pipeline OCR por imagen
def procesar_imagen(ruta_imagen: Path, cache: dict | None = None) -> tuple[dict, dict | None]:
    resultado = {"ruta": str(ruta_imagen), "intentos": {}}
    hash_imagen = _calcular_hash_imagen(ruta_imagen)

    # Si existe en cachw, solo se re-ejecuta la extracción de campos sobre el texto guardado
    if cache is not None and hash_imagen in cache:
        for etapa_str, datos_cacheados in cache[hash_imagen].items():
            etapa = int(etapa_str)
            resultado["intentos"][etapa] = {
                "texto": datos_cacheados["texto"],
                "confianza": datos_cacheados["confianza"],
                "campos": extraer_campos_comprobante(datos_cacheados["texto"]),
            }
        resultado["combinado"] = _combinar_todos_los_intentos(resultado["intentos"])
        resultado["intento_exito"] = _obtener_numero_intento_exitoso(resultado["intentos"])
        return resultado, cache

    # Etapa 1: OCR sobre la imagen original sin filtros
    texto_crudo, confianza_cruda = extraer_texto_de_imagen(str(ruta_imagen))
    resultado["intentos"][1] = {
        "texto": texto_crudo,
        "confianza": confianza_cruda,
        "campos": extraer_campos_comprobante(texto_crudo),
    }

    # Etapas 2 y 3: OCR aplicando binarización Otsu y umbral adaptativo
    filtros_etapas = (
        (2, aplicar_filtro_otsu),
        (3, aplicar_filtro_adaptativo),
    )
    for etapa, aplicar_filtro in filtros_etapas:
        ruta_temporal = None
        try:
            with tempfile.NamedTemporaryFile(suffix=".jpg", delete=False) as archivo_temporal:
                ruta_temporal = archivo_temporal.name

            aplicar_filtro(str(ruta_imagen), ruta_temporal)
            texto_extraido, confianza = extraer_texto_de_imagen(ruta_temporal)
            resultado["intentos"][etapa] = {
                "texto": texto_extraido,
                "confianza": confianza,
                "campos": extraer_campos_comprobante(texto_extraido),
            }
        finally:
            if ruta_temporal and os.path.exists(ruta_temporal):
                os.remove(ruta_temporal)

    resultado["combinado"] = _combinar_todos_los_intentos(resultado["intentos"])
    resultado["intento_exito"] = _obtener_numero_intento_exitoso(resultado["intentos"])

    # Guardar solo texto y confianza para permitir re-evaluar extractores sin repetir el OCR
    if cache is not None:
        cache[hash_imagen] = {
            str(etapa): {
                "texto": resultado["intentos"][etapa]["texto"],
                "confianza": resultado["intentos"][etapa]["confianza"],
            }
            for etapa in (1, 2, 3)
        }

    return resultado, cache


# Cálculo de métricas de evaluación
def _calcular_metricas_campo(pares_evaluacion: list, ignorar_gt_vacio: bool = False) -> dict:
    tp = 0  # True Positives
    fp = 0  # False Positives
    fn = 0  # False Negatives

    for valor_predicho, valor_gt, funcion_comparacion in pares_evaluacion:
        gt_existe = valor_gt is not None and str(valor_gt).strip() != ""
        pred_existe = valor_predicho is not None and str(valor_predicho).strip() != ""

        if ignorar_gt_vacio and not gt_existe:
            continue

        if pred_existe and gt_existe and funcion_comparacion(valor_predicho, valor_gt):
            tp += 1
        elif pred_existe and gt_existe:
            fp += 1
            fn += 1
        elif pred_existe and not gt_existe:
            fp += 1  # Alucinación: se extrajo un valor donde no existía en GT
        elif gt_existe and not pred_existe:
            fn += 1  # Omisión: existía en GT pero no fue detectado

    precision = tp / (tp + fp) if (tp + fp) else 0.0
    recall = tp / (tp + fn) if (tp + fn) else 0.0
    f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) else 0.0

    total_evaluables = sum(
        1 for _, valor_gt, _ in pares_evaluacion
        if valor_gt is not None and str(valor_gt).strip() != ""
    )
    exactitud = tp / total_evaluables if total_evaluables else 0.0

    return {
        "precision": precision,
        "recall": recall,
        "f1": f1,
        "exactitud": exactitud,
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "n": total_evaluables,
    }


def calcular_metricas(resultados: list[dict], gt: dict) -> dict:
    # Métricas por campo (sobre el resultado combinado)
    pares_referencia = []
    pares_monto = []
    pares_banco = []
    pares_fecha = []
    pares_telefono = []
    pares_cedula = []

    for resultado in resultados:
        nombre_archivo = Path(resultado["ruta"]).name
        datos_gt = gt[nombre_archivo]
        campos_combinados = resultado["combinado"]

        pares_referencia.append(
            (campos_combinados.get("numero_referencia"), datos_gt.get("numero_referencia"), _coincide_referencia)
        )
        pares_monto.append(
            (campos_combinados.get("monto_detectado"), datos_gt.get("monto_detectado"), _coincide_monto)
        )
        pares_banco.append(
            (campos_combinados.get("banco_origen"), datos_gt.get("banco_origen"), _coincide_banco)
        )
        pares_fecha.append(
            (campos_combinados.get("fecha_operacion"), datos_gt.get("fecha_operacion"), _coincide_fecha)
        )
        pares_telefono.append(
            (campos_combinados.get("telefono_origen"), datos_gt.get("telefono_origen", ""), _coincide_telefono)
        )
        pares_cedula.append(
            (campos_combinados.get("cedula_origen"), datos_gt.get("cedula_origen", ""), _coincide_cedula)
        )

    metricas_por_campo = {
        "numero_referencia": _calcular_metricas_campo(pares_referencia),
        "monto_detectado": _calcular_metricas_campo(pares_monto),
        "banco_origen": _calcular_metricas_campo(pares_banco),
        "fecha_operacion": _calcular_metricas_campo(pares_fecha, ignorar_gt_vacio=True),
        "telefono_origen": _calcular_metricas_campo(pares_telefono, ignorar_gt_vacio=True),
    }

    metricas_cedula = _calcular_metricas_campo(pares_cedula, ignorar_gt_vacio=True)
    cedula_reportada = metricas_cedula["n"] >= MUESTRA_MINIMA_REPORTE
    if cedula_reportada:
        metricas_por_campo["cedula_origen"] = metricas_cedula

    # CER / WER (sobre el texto crudo del intento 1)
    lista_cer = []
    lista_wer = []
    for resultado in resultados:
        nombre_archivo = Path(resultado["ruta"]).name
        texto_gt = gt[nombre_archivo].get("texto_completo", "")
        if not texto_gt:
            continue
        cer, wer = _calcular_cer_wer(resultado["intentos"][1]["texto"], texto_gt)
        if cer is not None:
            lista_cer.append(cer)
            lista_wer.append(wer)

    cer_medio = sum(lista_cer) / len(lista_cer) if lista_cer else None
    wer_medio = sum(lista_wer) / len(lista_wer) if lista_wer else None

    # Ablación por intento
    resueltos_por_intento = Counter(resultado["intento_exito"] for resultado in resultados)
    total_imagenes = len(resultados)
    confianza_por_intento = {}
    cer_por_intento = {}

    for etapa in (1, 2, 3):
        confianzas_etapa = [resultado["intentos"][etapa]["confianza"] for resultado in resultados]
        confianza_por_intento[etapa] = (
            sum(confianzas_etapa) / len(confianzas_etapa) if confianzas_etapa else 0.0
        )

        valores_cer_etapa = []
        for resultado in resultados:
            texto_gt = gt[Path(resultado["ruta"]).name].get("texto_completo", "")
            if not texto_gt:
                continue
            cer, _ = _calcular_cer_wer(resultado["intentos"][etapa]["texto"], texto_gt)
            if cer is not None:
                valores_cer_etapa.append(cer)

        cer_por_intento[etapa] = (
            sum(valores_cer_etapa) / len(valores_cer_etapa) if valores_cer_etapa else None
        )

    # Matriz de confusión de banco
    matriz_confusion = defaultdict(Counter)
    clases_banco = set()
    for resultado in resultados:
        banco_real = gt[Path(resultado["ruta"]).name].get("banco_origen", "")
        if not banco_real:
            continue
        banco_predicho = resultado["combinado"].get("banco_origen") or "No detectado"
        matriz_confusion[banco_real][banco_predicho] += 1
        clases_banco.add(banco_real)
        clases_banco.add(banco_predicho)

    # Distribución por tipo de imagen
    distribucion_por_tipo = defaultdict(Counter)
    for resultado in resultados:
        tipo_imagen = gt[Path(resultado["ruta"]).name].get("tipo", "desconocido")
        distribucion_por_tipo[tipo_imagen]["total"] += 1
        if resultado["intento_exito"] == 0:
            distribucion_por_tipo[tipo_imagen]["fallo"] += 1
        else:
            distribucion_por_tipo[tipo_imagen][f"intento{resultado['intento_exito']}"] += 1

    # Casos para análisis de errores
    casos_confianza_baja = sum(
        1 for resultado in resultados
        if resultado["intento_exito"] != 0
        and resultado["intentos"][resultado["intento_exito"]]["confianza"] < UMBRAL_CONFIANZA
    )

    casos_exito_campo_malo = 0
    for resultado in resultados:
        if resultado["intento_exito"] == 0:
            continue
        datos_gt = gt[Path(resultado["ruta"]).name]
        campos_combinados = resultado["combinado"]
        banco_gt = (datos_gt.get("banco_origen") or "").strip()
        fecha_gt = (datos_gt.get("fecha_operacion") or "").strip()

        banco_incorrecto = bool(banco_gt) and not _coincide_banco(
            campos_combinados.get("banco_origen"), banco_gt
        )
        fecha_incorrecta = bool(fecha_gt) and not _coincide_fecha(
            campos_combinados.get("fecha_operacion"), fecha_gt
        )
        if banco_incorrecto or fecha_incorrecta:
            casos_exito_campo_malo += 1

    casos_adaptativo_mejor = 0
    if JIWER_DISPONIBLE:
        for resultado in resultados:
            if resultado["intento_exito"] != 2:
                continue
            texto_gt = gt[Path(resultado["ruta"]).name].get("texto_completo", "")
            if not texto_gt:
                continue
            cer_otsu, _ = _calcular_cer_wer(resultado["intentos"][2]["texto"], texto_gt)
            cer_adaptativo, _ = _calcular_cer_wer(resultado["intentos"][3]["texto"], texto_gt)
            if cer_otsu is not None and cer_adaptativo is not None and cer_adaptativo < cer_otsu:
                casos_adaptativo_mejor += 1

    return {
        "n": total_imagenes,
        "metricas_por_campo": metricas_por_campo,
        "cedula_reportada": cedula_reportada,
        "cedula_metricas": metricas_cedula,
        "cer_medio": cer_medio,
        "wer_medio": wer_medio,
        "resueltos_por_intento": dict(resueltos_por_intento),
        "confianza_por_intento": confianza_por_intento,
        "cer_por_intento": cer_por_intento,
        "matriz_confusion_banco": {
            banco: dict(conteos) for banco, conteos in matriz_confusion.items()
        },
        "clases_banco": sorted(clases_banco),
        "por_tipo": {
            tipo: dict(conteos) for tipo, conteos in distribucion_por_tipo.items()
        },
        "casos_conf_baja": casos_confianza_baja,
        "casos_exito_campo_malo": casos_exito_campo_malo,
        "casos_adaptativo_mejor_que_otsu": casos_adaptativo_mejor,
        "umbral_confianza": UMBRAL_CONFIANZA,
        "n_minimo_reporte": MUESTRA_MINIMA_REPORTE,
    }


# Renderizado del reporte Markdown
def _formatear_numero(valor: float | None, decimales: int = 3) -> str:
    if valor is None:
        return "—"
    return f"{valor:.{decimales}f}"


def renderizar_markdown(metricas: dict) -> str:
    total_imagenes = metricas["n"]
    resueltos = metricas["resueltos_por_intento"]
    lineas = []

    lineas.append("# Métricas generadas automáticamente\n")
    lineas.append(f"**Total de imágenes evaluadas:** {total_imagenes}\n")

    # Sección 6.1
    lineas.append("## 6.1 Métricas por campo (resultado combinado)\n")
    lineas.append("| Campo | n | Precisión | Recall | F1-score | Exactitud |")
    lineas.append("|---|---|---|---|---|---|")
    for campo, valores in metricas["metricas_por_campo"].items():
        lineas.append(
            f"| `{campo}` | {valores['n']} | {_formatear_numero(valores['precision'])} | "
            f"{_formatear_numero(valores['recall'])} | {_formatear_numero(valores['f1'])} | "
            f"{_formatear_numero(valores['exactitud'])} |"
        )
    lineas.append("")

    if not metricas["cedula_reportada"]:
        metricas_cedula = metricas["cedula_metricas"]
        lineas.append(
            f"> **Nota sobre `cedula_origen`:** El campo se omite de la tabla porque "
            f"la muestra es insuficiente (n={metricas_cedula['n']} < {metricas['n_minimo_reporte']} mínimo "
            f"para reportar). Los comprobantes de Pago Móvil en Venezuela muestran la "
            f"cédula del **beneficiario**, no la del **ordenante**. Solo aparece en "
            f"comprobantes de transferencia con formato detallado (minoría). "
            f"El extractor está implementado en el pipeline y se activará cuando "
            f"se incorporen ese tipo de comprobantes al dataset."
        )
        lineas.append("")

    # Sección 6.2
    lineas.append("## 6.2 Métricas del OCR crudo (texto)\n")
    lineas.append("| Métrica | Valor |")
    lineas.append("|---|---|")
    lineas.append(f"| CER medio | {_formatear_numero(metricas['cer_medio'])} |")
    lineas.append(f"| WER medio | {_formatear_numero(metricas['wer_medio'])} |")
    lineas.append("")

    # Sección 6.3
    lineas.append("## 6.3 Análisis de ablación por filtro\n")
    lineas.append("| Intento | Filtro | Imágenes resueltas | Tasa de éxito acumulada (%) | Confianza promedio (%) | CER medio |")
    lineas.append("|---|---|---|---|---|---|")
    acumulado = 0
    etapas_descripcion = (
        (1, "Ninguno (cruda)"),
        (2, "Otsu"),
        (3, "Adaptativo"),
    )
    for etapa, nombre_filtro in etapas_descripcion:
        cantidad_etapa = resueltos.get(etapa, 0)
        acumulado += cantidad_etapa
        tasa_acumulada = (acumulado / total_imagenes * 100) if total_imagenes else 0
        lineas.append(
            f"| {etapa} | {nombre_filtro} | {cantidad_etapa} | {tasa_acumulada:.1f} | "
            f"{metricas['confianza_por_intento'][etapa]:.1f} | "
            f"{_formatear_numero(metricas['cer_por_intento'][etapa])} |"
        )

    cantidad_fallos = resueltos.get(0, 0)
    tasa_fallos = (cantidad_fallos / total_imagenes * 100) if total_imagenes else 0
    lineas.append(f"| — | **Fallo total** | {cantidad_fallos} | {tasa_fallos:.1f} | — | — |")
    lineas.append("")

    # Sección 6.4
    lineas.append("## 6.4 Matriz de confusión del clasificador de banco\n")
    clases_banco = metricas["clases_banco"]
    lineas.append("| Real \\ Predicho | " + " | ".join(clases_banco) + " |")
    lineas.append("|---" + "|---" * len(clases_banco) + "|")
    for banco_real in clases_banco:
        fila_conteos = [
            str(metricas["matriz_confusion_banco"].get(banco_real, {}).get(banco_predicho, 0))
            for banco_predicho in clases_banco
        ]
        lineas.append(f"| **{banco_real}** | " + " | ".join(fila_conteos) + " |")
    lineas.append("")

    # Sección 6.5
    lineas.append("## 6.5 Distribución por tipo de imagen\n")
    lineas.append("| Tipo | Total | Intento 1 | Intento 2 | Intento 3 | Fallo |")
    lineas.append("|---|---|---|---|---|---|")
    for tipo_imagen, conteos in metricas["por_tipo"].items():
        lineas.append(
            f"| {tipo_imagen} | {conteos.get('total', 0)} | {conteos.get('intento1', 0)} | "
            f"{conteos.get('intento2', 0)} | {conteos.get('intento3', 0)} | {conteos.get('fallo', 0)} |"
        )
    lineas.append("")

    # Sección 7.x
    lineas.append("## 7.x Datos para análisis de errores\n")
    lineas.append(
        f"- Casos con `confianza < {metricas['umbral_confianza']:.0f}%` pero marcados como éxito: "
        f"**{metricas['casos_conf_baja']}**"
    )
    lineas.append(
        f"- Casos marcados como éxito con `banco_origen` o `fecha_operacion` incorrectos "
        f"(solo se cuentan casos con GT presente): "
        f"**{metricas['casos_exito_campo_malo']}**"
    )
    lineas.append(
        f"- Casos resueltos en intento 2 donde el adaptativo habría dado mejor CER: "
        f"**{metricas['casos_adaptativo_mejor_que_otsu']}**"
    )
    lineas.append("")

    # Sección 8
    lineas.append("## 8. Resumen para conclusiones\n")
    total_exitos = sum(resueltos.get(etapa, 0) for etapa in (1, 2, 3))
    tasa_exitos = (total_exitos / total_imagenes * 100) if total_imagenes else 0
    lineas.append(
        f"- Tasa de resolución automática (sin revisión humana): "
        f"**{tasa_exitos:.1f}%** ({total_exitos}/{total_imagenes})"
    )
    lineas.append(
        f"- Tasa de fallo total (requiere revisión manual): "
        f"**{tasa_fallos:.1f}%** ({cantidad_fallos}/{total_imagenes})"
    )
    if metricas["cer_medio"] is not None:
        lineas.append(f"- CER medio del pipeline completo: **{metricas['cer_medio']:.3f}**")
        lineas.append(f"- WER medio del pipeline completo: **{metricas['wer_medio']:.3f}**")
    lineas.append("")

    return "\n".join(lineas)


# Punto de entrada CLI
def main():
    parser = argparse.ArgumentParser(description="Evaluación automática del pipeline OCR Haydee")
    parser.add_argument("--dataset", type=Path, required=True, help="Carpeta con las imágenes")
    parser.add_argument("--gt", type=Path, help="JSON de ground truth")
    parser.add_argument("--out", type=Path, default=Path("reporte_generado.md"))
    parser.add_argument("--plantilla", action="store_true", help="Genera plantilla de ground truth")
    parser.add_argument("--json-out", type=Path, default=Path("metricas.json"))
    parser.add_argument("--limit", type=int, help="Procesar solo las primeras N imágenes")
    args = parser.parse_args()

    imagenes = listar_imagenes(args.dataset)
    if args.limit:
        imagenes = imagenes[:args.limit]
    if not imagenes:
        print(f"[ERROR] No hay imágenes en {args.dataset}")
        sys.exit(1)

    if args.plantilla:
        plantilla = {
            ruta_imagen.name: {
                "tipo": "digital",
                "numero_referencia": "",
                "monto_detectado": 0.0,
                "banco_origen": "",
                "fecha_operacion": "YYYY-MM-DD",
                "texto_completo": "",
            }
            for ruta_imagen in imagenes
        }
        args.gt.write_text(json.dumps(plantilla, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"[OK] Plantilla generada: {args.gt}  ({len(imagenes)} imágenes)")
        print("Edita ese archivo y vuelve a correr sin --plantilla.")
        return

    if not args.gt or not args.gt.exists():
        print("[ERROR] Falta --gt o el archivo no existe. Usa --plantilla primero.")
        sys.exit(1)

    gt = json.loads(args.gt.read_text(encoding="utf-8"))

    imagenes_faltantes = [ruta_imagen.name for ruta_imagen in imagenes if ruta_imagen.name not in gt]
    if imagenes_faltantes:
        print(f"[ALERTA] {len(imagenes_faltantes)} imágenes sin entrada en GT. Se omiten.")
        imagenes = [ruta_imagen for ruta_imagen in imagenes if ruta_imagen.name in gt]

    if not JIWER_DISPONIBLE:
        print("[ALERTA] jiwer no está instalado. Se omite CER/WER (secciones 6.2 y 6.3).")

    sin_texto = sum(1 for ruta_imagen in imagenes if not gt[ruta_imagen.name].get("texto_completo"))
    if JIWER_DISPONIBLE and sin_texto:
        print(
            f"[ALERTA] {sin_texto}/{len(imagenes)} imágenes sin 'texto_completo' en GT. "
            f"Esas no cuentan para CER/WER."
        )

    cache = _cargar_cache()
    print(f"[CACHE] {len(cache)} entradas previas en {CACHE_PATH}")

    resultados = []
    for indice, ruta_imagen in enumerate(imagenes, start=1):
        hash_imagen = _calcular_hash_imagen(ruta_imagen)
        estaba_en_cache = hash_imagen in cache

        print(f"[{indice}/{len(imagenes)}] {ruta_imagen.name} ...", end=" ", flush=True)
        resultado, cache = procesar_imagen(ruta_imagen, cache)
        print(f"intento={resultado['intento_exito']}" + (" [CACHE]" if estaba_en_cache else ""))

        resultados.append(resultado)
        if indice % 20 == 0:
            _guardar_cache(cache)

    _guardar_cache(cache)

    metricas = calcular_metricas(resultados, gt)

    args.json_out.write_text(json.dumps(metricas, indent=2, ensure_ascii=False), encoding="utf-8")
    reporte_markdown = renderizar_markdown(metricas)
    args.out.write_text(reporte_markdown, encoding="utf-8")

    print("\n" + "=" * 60)
    print(f"[OK] Reporte Markdown: {args.out}")
    print(f"[OK] Métricas JSON:    {args.json_out}")
    print("=" * 60)
    print(reporte_markdown)


if __name__ == "__main__":
    main()