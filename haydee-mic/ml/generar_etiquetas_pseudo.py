"""
Ensemble interno de pseudo-labels para reentrenamiento trimestral.

Para cada imagen del dataset y cada campo, combina 6 predicciones:
  - 3 intentos OCR (raw, otsu, adaptativo) × 2 métodos (regex, reranker)

Vota por valor normalizado y produce un label con nivel de confianza.
No reemplaza el ground truth humano: lo complementa. Donde el GT humano
ya existe, se conserva y se reporta el acuerdo/desacuerdo con el
auto-label (es la métrica de calidad del ensemble).

Salidas:
  --out     dataset_entrenamiento_pseudo.json   (con campos_auto por imagen)
  --out-gt  ground_truth_extendido.json         (listo para entrenar)

Uso:
    python generar_etiquetas_pseudo.py \
        --entrada dataset_entrenamiento.json \
        --out dataset_entrenamiento_pseudo.json \
        --out-gt ground_truth_extendido.json
"""

import argparse
import json
import re
from collections import Counter
from datetime import datetime
from pathlib import Path

CAMPOS = (
    "numero_referencia",
    "monto_detectado",
    "banco_origen",
    "fecha_operacion",
    "telefono_origen",
    "cedula_origen",
)

# Campos críticos para determinar el nivel global de confianza de la imagen
CAMPOS_CRITICOS = ("numero_referencia", "monto_detectado")

ORDEN_CONFIANZA = {"sin_label": 0, "baja": 1, "media": 2, "alta": 3}


# Comparadores (misma lógica que evaluar.py para mantener consistencia)
def _coincide_referencia(valor_a, valor_b) -> bool:
    return str(valor_a or "").strip().upper() == str(valor_b or "").strip().upper()


def _coincide_monto(valor_a, valor_b) -> bool:
    try:
        return abs(float(valor_a) - float(valor_b)) <= 0.01
    except (TypeError, ValueError):
        return False


def _coincide_banco(valor_a, valor_b) -> bool:
    return str(valor_a or "").strip() == str(valor_b or "").strip()


def _coincide_fecha(valor_a, valor_b) -> bool:
    return str(valor_a or "").strip() == str(valor_b or "").strip()


def _coincide_telefono(valor_a, valor_b) -> bool:
    telefono_a = str(valor_a or "")
    telefono_b = str(valor_b or "")
    if "*" in telefono_a or "*" in telefono_b:
        return telefono_a.replace("-", "") == telefono_b.replace("-", "") and bool(telefono_a)

    digitos_a = re.sub(r"\D", "", telefono_a).lstrip("0")
    digitos_b = re.sub(r"\D", "", telefono_b).lstrip("0")
    return bool(digitos_a) and digitos_a == digitos_b


def _coincide_cedula(valor_a, valor_b) -> bool:
    digitos_a = re.sub(r"\D", "", str(valor_a or ""))
    digitos_b = re.sub(r"\D", "", str(valor_b or ""))
    return bool(digitos_a) and digitos_a == digitos_b


FUNCIONES_COMPARACION = {
    "numero_referencia": _coincide_referencia,
    "monto_detectado": _coincide_monto,
    "banco_origen": _coincide_banco,
    "fecha_operacion": _coincide_fecha,
    "telefono_origen": _coincide_telefono,
    "cedula_origen": _coincide_cedula,
}


# Votación y clasificación de confianza
def _es_valor_vacio(valor) -> bool:
    return valor is None or str(valor).strip() == ""


def _votar_predicciones(predicciones: list, funcion_comparacion) -> tuple[object, int, list, bool]:
    """Agrupa por valor normalizado y vota.
    Retorna (ganador, votos_ganador, distribucion, hay_empate).
    """
    grupos = []  # Lista de tuplas (representante, [votos...])
    for prediccion in predicciones:
        if _es_valor_vacio(prediccion):
            continue
        for representante, votos_grupo in grupos:
            if funcion_comparacion(prediccion, representante):
                votos_grupo.append(prediccion)
                break
        else:
            grupos.append((prediccion, [prediccion]))

    if not grupos:
        return None, 0, [], False

    grupos.sort(key=lambda grupo: -len(grupo[1]))
    representante_ganador, votos_ganador = grupos[0]

    # Si hay empate en el primer lugar, se reporta para reflejarlo en las métricas finales
    hay_empate = len(grupos) >= 2 and len(grupos[0][1]) == len(grupos[1][1])
    distribucion = [
        {"valor": representante_grupo, "votos": len(votos_grupo)}
        for representante_grupo, votos_grupo in grupos
    ]
    return representante_ganador, len(votos_ganador), distribucion, hay_empate


def _clasificar_nivel_confianza(votos: int, umbral_alto: int, umbral_medio: int) -> str:
    if votos >= umbral_alto:
        return "alta"
    if votos >= umbral_medio:
        return "media"
    return "baja"


# Extracción de las 6 predicciones por campo
def _obtener_predicciones_por_campo(textos_ocr: dict) -> tuple[dict, bool]:
    import app.selector_campos
    from app.motor_ocr import _SELECTOR_DISPONIBLE, _extraer_con_regex

    def _extraer_par_predicciones(texto: str) -> tuple[dict, dict]:
        datos_regex = _extraer_con_regex(texto)
        if not _SELECTOR_DISPONIBLE:
            return datos_regex, datos_regex
        return datos_regex, app.selector_campos.elegir_campos(texto, datos_regex)

    predicciones_por_campo = {campo: [] for campo in CAMPOS}
    for intento in ("raw", "otsu", "adaptativo"):
        texto = textos_ocr.get(intento, {}).get("texto", "")
        if not texto:
            for campo in CAMPOS:
                predicciones_por_campo[campo].extend([None, None])
            continue

        datos_regex, datos_finales = _extraer_par_predicciones(texto)
        for campo in CAMPOS:
            predicciones_por_campo[campo].append(datos_regex.get(campo))
            predicciones_por_campo[campo].append(datos_finales.get(campo))

    if _SELECTOR_DISPONIBLE:
        # 3 votos del selector_campos duplicados para mantener la estructura de 6 slots
        predicciones_por_campo["banco_origen"] = [
            valor for indice, valor in enumerate(predicciones_por_campo["banco_origen"])
            if indice % 2 == 1
        ] * 2

    return predicciones_por_campo, _SELECTOR_DISPONIBLE


# Procesamiento por imagen
def _procesar_imagen(
    info_imagen: dict,
    umbral_alto: int,
    umbral_medio: int,
    reranker_ok: bool,
) -> dict:
    textos_ocr = info_imagen.get("textos_ocr", {})
    gt_humano = info_imagen.get("campos_correctos", {})

    if reranker_ok:
        predicciones_por_campo, _ = _obtener_predicciones_por_campo(textos_ocr)
    else:
        # Sin reranker: 3 textos × 1 método = 3 predicciones, duplicadas para mantener 6 slots
        from app.motor_ocr import _extraer_con_regex
        predicciones_por_campo = {campo: [] for campo in CAMPOS}
        for intento in ("raw", "otsu", "adaptativo"):
            texto = textos_ocr.get(intento, {}).get("texto", "")
            datos_regex = _extraer_con_regex(texto) if texto else {}
            for campo in CAMPOS:
                valor_regex = datos_regex.get(campo) if datos_regex else None
                predicciones_por_campo[campo].extend([valor_regex, valor_regex])

    campos_auto = {}
    for campo in CAMPOS:
        predicciones = predicciones_por_campo[campo]
        ganador, votos, distribucion, hay_empate = _votar_predicciones(
            predicciones, FUNCIONES_COMPARACION[campo]
        )
        cantidad_no_vacias = sum(1 for prediccion in predicciones if not _es_valor_vacio(prediccion))

        valor_gt_humano = gt_humano.get(campo)
        acuerdo_gt = None
        if not _es_valor_vacio(valor_gt_humano) and ganador is not None:
            acuerdo_gt = bool(FUNCIONES_COMPARACION[campo](ganador, valor_gt_humano))

        if ganador is None:
            campos_auto[campo] = {
                "valor": None,
                "votos": 0,
                "confianza": "sin_label",
                "candidatos": [],
                "n_predicciones_no_vacias": cantidad_no_vacias,
                "empate": False,
                "gt_humano": valor_gt_humano,
                "acuerdo_gt": acuerdo_gt,
            }
            continue

        confianza = _clasificar_nivel_confianza(votos, umbral_alto, umbral_medio)
        campos_auto[campo] = {
            "valor": ganador,
            "votos": votos,
            "confianza": confianza,
            "candidatos": distribucion,
            "n_predicciones_no_vacias": cantidad_no_vacias,
            "empate": hay_empate,
            "gt_humano": valor_gt_humano,
            "acuerdo_gt": acuerdo_gt,
        }

    niveles_criticos = [campos_auto[campo]["confianza"] for campo in CAMPOS_CRITICOS]
    if all(nivel == "alta" for nivel in niveles_criticos):
        nivel_global = "alta"
    elif all(nivel in ("alta", "media") for nivel in niveles_criticos):
        nivel_global = "media"
    else:
        nivel_global = "baja"

    return {
        "ruta_original": info_imagen.get("ruta_original"),
        "tipo": info_imagen.get("tipo", "desconocido"),
        "imagen_original": info_imagen.get("imagen_original"),
        "es_augmentado": info_imagen.get("es_augmentado", False),
        "textos_ocr": textos_ocr,
        "campos_correctos": gt_humano,
        "texto_completo_gt": info_imagen.get("texto_completo_gt", ""),
        "campos_auto": campos_auto,
        "nivel_label": nivel_global,
    }


# Ground truth extendido (compatible con generar_dataset_entrenamiento.py
# y evaluar.py: usa 'texto_completo', no 'texto_completo_gt')
def _construir_gt_extendido(imagenes_procesadas: dict, umbral_minimo: str) -> tuple[dict, dict]:
    nivel_minimo_requerido = ORDEN_CONFIANZA[umbral_minimo]
    gt_extendido = {}
    estadisticas = Counter()

    for nombre_imagen, info_imagen in imagenes_procesadas.items():
        gt_humano = info_imagen.get("campos_correctos", {})
        campos_auto = info_imagen.get("campos_auto", {})

        entrada = {
            "tipo": info_imagen.get("tipo", "desconocido"),
            "imagen_original": info_imagen.get("imagen_original"),
            "es_augmentado": info_imagen.get("es_augmentado", False),
            "numero_referencia": gt_humano.get("numero_referencia", ""),
            "monto_detectado": gt_humano.get("monto_detectado", 0.0),
            "banco_origen": gt_humano.get("banco_origen", ""),
            "fecha_operacion": gt_humano.get("fecha_operacion", ""),
            "telefono_origen": gt_humano.get("telefono_origen", ""),
            "cedula_origen": gt_humano.get("cedula_origen", ""),
            "texto_completo": info_imagen.get("texto_completo_gt", ""),
        }

        for campo in CAMPOS:
            if not _es_valor_vacio(entrada.get(campo)):
                estadisticas[f"{campo}_gt_humano"] += 1
                continue

            datos_auto = campos_auto.get(campo, {})
            nivel_campo = ORDEN_CONFIANZA.get(datos_auto.get("confianza", "sin_label"), 0)
            if nivel_campo >= nivel_minimo_requerido:
                entrada[campo] = datos_auto.get("valor")
                estadisticas[f"{campo}_auto_{datos_auto['confianza']}"] += 1
            else:
                estadisticas[f"{campo}_vacio"] += 1

        gt_extendido[nombre_imagen] = entrada

    return gt_extendido, dict(estadisticas)


# CLI
def main():
    parser = argparse.ArgumentParser(
        description="Genera pseudo-labels mediante votación ensemble para reentrenamiento."
    )
    parser.add_argument("--entrada", type=Path, default=Path("dataset_entrenamiento.json"))
    parser.add_argument("--out", type=Path, default=Path("dataset_entrenamiento_pseudo.json"))
    parser.add_argument("--out-gt", type=Path, default=Path("ground_truth_extendido.json"))
    parser.add_argument("--umbral-alto", type=int, default=4)
    parser.add_argument("--umbral-medio", type=int, default=3)
    parser.add_argument(
        "--umbral-minimo-gt",
        choices=["media", "alta"],
        default="alta",
        help="Nivel mínimo para escribir un auto-label en el GT extendido (default: 'alta')",
    )
    parser.add_argument(
        "--sin-gt",
        action="store_true",
        help="No generar ground_truth_extendido.json",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Reportar sin escribir archivos",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=None,
        help="Procesar solo las primeras N imágenes (testing)",
    )
    args = parser.parse_args()

    datos = json.loads(args.entrada.read_text(encoding="utf-8"))
    imagenes = datos.get("imagenes", {})
    nombres_imagenes = list(imagenes.keys())
    if args.limit:
        nombres_imagenes = nombres_imagenes[:args.limit]

    from motor_ocr import _RERANKER_OK
    if not _RERANKER_OK:
        print(
            "[WARN] Reranker NO disponible. Se usarán 3 señales efectivas (regex "
            "duplicado) en vez de 6. Los umbrales del CLI siguen aplicando, pero "
            "el máximo de votos por campo será 6 con solo 3 valores únicos."
        )

    print(f"[INFO] Procesando {len(nombres_imagenes)} imágenes...")
    imagenes_procesadas = {}
    estadisticas_confianza = Counter()
    estadisticas_por_campo = {campo: Counter() for campo in CAMPOS}
    estadisticas_acuerdo = Counter()
    estadisticas_empates = Counter()

    for indice, nombre_imagen in enumerate(nombres_imagenes, start=1):
        imagen_procesada = _procesar_imagen(
            imagenes[nombre_imagen],
            args.umbral_alto,
            args.umbral_medio,
            reranker_ok=_RERANKER_OK,
        )
        imagenes_procesadas[nombre_imagen] = imagen_procesada
        estadisticas_confianza[imagen_procesada["nivel_label"]] += 1

        for campo in CAMPOS:
            datos_auto = imagen_procesada["campos_auto"][campo]
            estadisticas_por_campo[campo][datos_auto["confianza"]] += 1
            if datos_auto["empate"]:
                estadisticas_empates[campo] += 1
            if datos_auto["acuerdo_gt"] is True:
                estadisticas_acuerdo[f"{campo}_acuerdo"] += 1
            elif datos_auto["acuerdo_gt"] is False:
                estadisticas_acuerdo[f"{campo}_desacuerdo"] += 1

        if indice % 100 == 0 or indice == len(nombres_imagenes):
            print(f"  [{indice}/{len(nombres_imagenes)}]")

    salida = {
        "metadata": {
            "fecha_generacion": datetime.now().isoformat(timespec="seconds"),
            "n_imagenes": len(imagenes_procesadas),
            "umbral_alto": args.umbral_alto,
            "umbral_medio": args.umbral_medio,
            "reranker_activo": _RERANKER_OK,
            "version": "1.0",
        },
        "imagenes": imagenes_procesadas,
    }

    gt_extendido, estadisticas_gt = (None, {})
    if not args.sin_gt:
        gt_extendido, estadisticas_gt = _construir_gt_extendido(
            imagenes_procesadas, args.umbral_minimo_gt
        )

    if args.dry_run:
        print("\n[DRY-RUN] No se escriben archivos.")
    else:
        args.out.write_text(json.dumps(salida, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"\n[OK] {args.out}")
        if gt_extendido is not None:
            args.out_gt.write_text(
                json.dumps(gt_extendido, indent=2, ensure_ascii=False), encoding="utf-8"
            )
            print(f"[OK] {args.out_gt}  (umbral mínimo: {args.umbral_minimo_gt})")

    # Reporte 
    print("\n" + "=" * 72)
    print("NIVEL GLOBAL POR IMAGEN")
    print("=" * 72)
    total_imagenes = sum(estadisticas_confianza.values())
    for nivel in ("alta", "media", "baja"):
        cantidad = estadisticas_confianza.get(nivel, 0)
        porcentaje = (cantidad / total_imagenes * 100) if total_imagenes else 0
        print(f"  {nivel:6s}: {cantidad:5d}  ({porcentaje:5.1f}%)")

    print("\n" + "=" * 72)
    print("DISTRIBUCIÓN POR CAMPO (confianza del auto-label)")
    print("=" * 72)
    print(f"  {'campo':20s}  {'alta':>6s}  {'media':>6s}  {'baja':>6s}  {'sin':>6s}  {'empates':>8s}")
    for campo in CAMPOS:
        conteos_campo = estadisticas_por_campo[campo]
        print(
            f"  {campo:20s}  {conteos_campo.get('alta', 0):>6d}  "
            f"{conteos_campo.get('media', 0):>6d}  {conteos_campo.get('baja', 0):>6d}  "
            f"{conteos_campo.get('sin_label', 0):>6d}  {estadisticas_empates.get(campo, 0):>8d}"
        )

    tiene_comparaciones_gt = any(
        clave.endswith("_acuerdo") or clave.endswith("_desacuerdo")
        for clave in estadisticas_acuerdo
    )
    if tiene_comparaciones_gt:
        print("\n" + "=" * 72)
        print("ACUERDO AUTO-LABEL vs GT HUMANO  (donde el humano ya etiquetó)")
        print("=" * 72)
        print(f"  {'campo':20s}  {'acuerdo':>8s}  {'desac.':>8s}  {'% ac.':>7s}")
        for campo in CAMPOS:
            acuerdos = estadisticas_acuerdo.get(f"{campo}_acuerdo", 0)
            desacuerdos = estadisticas_acuerdo.get(f"{campo}_desacuerdo", 0)
            total_evaluados = acuerdos + desacuerdos
            if total_evaluados:
                print(
                    f"  {campo:20s}  {acuerdos:>8d}  {desacuerdos:>8d}  "
                    f"{acuerdos / total_evaluados * 100:>6.1f}%"
                )
        print("\n  Interpretación: si el % de acuerdo <85% en ref/monto/banco,")
        print("  NO confíes en los auto-labels de ese campo. Probable bug en el")
        print("  pipeline o umbrales demasiado laxos.")

    if estadisticas_gt:
        print("\n" + "=" * 72)
        print(f"GT EXTENDIDO  (umbral mínimo: {args.umbral_minimo_gt})")
        print("=" * 72)
        print(f"  {'campo':20s}  {'gt_humano':>10s}  {'auto_alta':>10s}  {'auto_media':>11s}  {'vacío':>7s}")
        for campo in CAMPOS:
            print(
                f"  {campo:20s}  {estadisticas_gt.get(f'{campo}_gt_humano', 0):>10d}  "
                f"{estadisticas_gt.get(f'{campo}_auto_alta', 0):>10d}  "
                f"{estadisticas_gt.get(f'{campo}_auto_media', 0):>11d}  "
                f"{estadisticas_gt.get(f'{campo}_vacio', 0):>7d}"
            )


if __name__ == "__main__":
    main()