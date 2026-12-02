import argparse
import json
import re
from collections import Counter
from pathlib import Path

from app.mapa_bancos import ALIAS_POR_CODIGO, CODIGOS_BANCOS

UMBRAL_MONTO = 0.01

CODIGOS_BANCO_INEXISTENTES = ["0197", "0198", "0199"]

FEATURE_ORDER = {
    "monto_detectado": [
        "longitud",
        "tiene_coma",
        "tiene_punto",
        "es_entero",
        "empieza_con_cero",
        "prev_monto",
        "prev_bs",
        "next_bs",
        "pos_rel",
        "plausible",
    ],
    "numero_referencia": [
        "longitud",
        "solo_digitos",
        "long_numerica",
        "empieza_con_cero",
        "prev_ref",
        "prev_operacion",
        "es_codigo_banco",
        "pos_rel",
    ],
    "banco_origen": [
        "es_conocido",
        "longitud",
        "empieza_01",
        "prev_banco",
        "prev_origen",
        "prev_destino",
        "pos_rel",
        "es_banco_destino",
        "frecuencia",
    ],
    "fecha_operacion": [
        "longitud",
        "prev_fecha",
        "anio_plausible",
        "pos_rel",
    ],
}


# Utilidades generales
def normalizar_monto(valor) -> float | None:
    if valor is None:
        return None

    texto_limpio = re.sub(r"[^\d\.\,]", "", str(valor).strip())
    if not texto_limpio:
        return None

    if "." in texto_limpio and "," in texto_limpio:
        texto_limpio = texto_limpio.replace(".", "").replace(",", ".")
    elif "," in texto_limpio:
        texto_limpio = texto_limpio.replace(",", ".")

    try:
        return float(texto_limpio)
    except ValueError:
        return None


def _eliminar_duplicados(secuencia: list) -> list:
    vistos = set()
    resultado = []
    for elemento in secuencia:
        if elemento not in vistos:
            vistos.add(elemento)
            resultado.append(elemento)
    return resultado


def _extraer_contexto(texto: str, valor, ventana: int = 40) -> tuple[str, str, float]:
    valor_str = str(valor)
    posicion = texto.find(valor_str)
    if posicion < 0:
        return "", "", 0.5

    texto_previo = texto[max(0, posicion - ventana):posicion].lower()
    texto_posterior = texto[posicion + len(valor_str):posicion + len(valor_str) + ventana].lower()
    posicion_relativa = posicion / max(len(texto), 1)
    return texto_previo, texto_posterior, posicion_relativa


# Generadores de candidatos
def candidatos_banco(texto: str) -> list[str]:
    candidatos = []
    for coincidencia in re.finditer(r"\b[0Oo1lI][0Oo1lI]\d{2}\b", texto):
        codigo_normalizado = (
            coincidencia.group(0)
            .upper()
            .replace("O", "0")
            .replace("I", "1")
            .replace("L", "1")
        )
        candidatos.append(codigo_normalizado)

    texto_minusculas = texto.lower()
    for codigo, alias_lista in ALIAS_POR_CODIGO.items():
        if any(alias in texto_minusculas for alias in alias_lista):
            candidatos.append(codigo)

    candidatos.extend(CODIGOS_BANCO_INEXISTENTES)
    return _eliminar_duplicados(candidatos)


def candidatos_monto(texto: str) -> list[str]:
    texto_minusculas = texto.lower()
    candidatos = []
    patron = r"\b[\dOoIl][\dOoIl\.\,\- ]{1,15}[\dOoIl]\b"

    for coincidencia in re.finditer(patron, texto_minusculas):
        monto_limpio = (
            coincidencia.group(0)
            .upper()
            .replace("O", "0")
            .replace("I", "1")
            .replace("L", "1")
        )
        if any(caracter.isdigit() for caracter in monto_limpio):
            candidatos.append(monto_limpio)

    return _eliminar_duplicados(candidatos)


def candidatos_referencia(texto: str) -> list[str]:
    candidatos = []
    # normaliza caracteres ambiguos típicos del OCR.
    for coincidencia in re.finditer(r"\b[\dOoIlLiszSZ]{6,25}\b", texto):
        referencia_limpia = (
            coincidencia.group(0)
            .upper()
            .replace("O", "0")
            .replace("I", "1")
            .replace("L", "1")
            .replace("Z", "2")
            .replace("S", "5")
        )
        candidatos.append(referencia_limpia)

    return _eliminar_duplicados(candidatos)


def _es_fecha_plausible(dia: str, mes: str) -> bool:
    try:
        return 1 <= int(dia) <= 31 and 1 <= int(mes) <= 12
    except ValueError:
        return False


def _distractores_fecha_plausibles(fechas_validas: list[str]) -> list[str]:
    """Genera fechas del mismo año con mes o día ±1 para que el modelo aprenda contexto."""
    distractores = []
    for fecha_str in fechas_validas:
        try:
            anio, mes, dia = (int(parte) for parte in fecha_str.split("-"))
        except (ValueError, AttributeError):
            continue

        for delta in (1, -1):
            nuevo_mes = mes + delta
            if 1 <= nuevo_mes <= 12:
                distractores.append(f"{anio:04d}-{nuevo_mes:02d}-{dia:02d}")

        for delta in (1, -1):
            nuevo_dia = dia + delta
            if 1 <= nuevo_dia <= 28:
                distractores.append(f"{anio:04d}-{mes:02d}-{nuevo_dia:02d}")

    return distractores


def candidatos_fecha(texto: str) -> list[str]:
    candidatos = []

    for coincidencia in re.finditer(r"\b(\d{2})[\/\-\s]+(\d{2})[\/\-\s]+(\d{4})\b", texto):
        dia, mes, anio = coincidencia.groups()
        if _es_fecha_plausible(dia, mes):
            candidatos.append(f"{anio}-{mes}-{dia}")

    for coincidencia in re.finditer(r"\b(\d{2})[\/\-](\d{2})[\/\-](\d{2})(?!\d)", texto):
        dia, mes, anio = coincidencia.groups()
        if _es_fecha_plausible(dia, mes):
            candidatos.append(f"20{anio}-{mes}-{dia}")

    for coincidencia in re.finditer(r"\b(\d{4})[\/\-](\d{2})[\/\-](\d{2})\b", texto):
        anio, mes, dia = coincidencia.groups()
        if _es_fecha_plausible(dia, mes):
            candidatos.append(f"{anio}-{mes}-{dia}")

    candidatos.extend(_distractores_fecha_plausibles(candidatos))
    return _eliminar_duplicados(candidatos)


# Extractores de características (features)
def features_monto(valor, texto: str) -> dict:
    valor_str = str(valor)
    texto_previo, texto_posterior, posicion_relativa = _extraer_contexto(texto, valor_str)
    monto_normalizado = normalizar_monto(valor_str)

    return {
        "longitud": len(valor_str),
        "tiene_coma": "," in valor_str,
        "tiene_punto": "." in valor_str,
        "es_entero": (monto_normalizado is not None and monto_normalizado == int(monto_normalizado))
        if monto_normalizado
        else False,
        "empieza_con_cero": valor_str.startswith("0"),
        "prev_monto": "monto" in texto_previo,
        "prev_bs": "bs" in texto_previo,
        "next_bs": "bs" in texto_posterior,
        "pos_rel": posicion_relativa,
        "plausible": (monto_normalizado is not None and 0 < monto_normalizado < 1e8),
    }


def features_referencia(valor, texto: str) -> dict:
    valor_str = str(valor)
    texto_previo, _, posicion_relativa = _extraer_contexto(texto, valor_str)

    return {
        "longitud": len(valor_str),
        "solo_digitos": valor_str.isdigit(),
        "long_numerica": len(re.sub(r"[^\d]", "", valor_str)),
        "empieza_con_cero": valor_str.startswith("0"),
        "prev_ref": ("referencia" in texto_previo) or ("ref" in texto_previo),
        "prev_operacion": "operaci" in texto_previo,
        "es_codigo_banco": valor_str in CODIGOS_BANCOS,
        "pos_rel": posicion_relativa,
    }


def features_banco(valor, texto: str) -> dict:
    valor_str = str(valor)
    texto_minusculas = texto.lower()

    # Buscar la posicion del codigo o del nombre asociado
    posicion = texto_minusculas.find(valor_str.lower())
    if posicion < 0:
        for codigo, alias_lista in ALIAS_POR_CODIGO.items():
            if codigo == valor_str:
                for alias in alias_lista:
                    posicion = texto_minusculas.find(alias)
                    if posicion >= 0:
                        break
                if posicion >= 0:
                    break

    # Calcular contexto real
    if posicion < 0:
        texto_previo = ""
        posicion_relativa = 0.5
    else:
        texto_previo = texto_minusculas[max(0, posicion - 60):posicion]
        posicion_relativa = posicion / max(len(texto), 1)

    # Indicador de banco receptor/destino
    es_banco_destino = int("beneficiario" in texto_previo or "banco:" in texto_previo)

    # Frecuencia: cuantas veces aparece el codigo o su nombre
    frecuencia = texto_minusculas.count(valor_str.lower())
    if frecuencia == 0:
        for codigo, alias_lista in ALIAS_POR_CODIGO.items():
            if codigo == valor_str:
                frecuencia = sum(texto_minusculas.count(alias) for alias in alias_lista)
                break

    return {
        "es_conocido": valor_str in CODIGOS_BANCOS,
        "longitud": len(valor_str),
        "empieza_01": valor_str.startswith("01"),
        "prev_banco": "banco" in texto_previo,
        "prev_origen": ("origen" in texto_previo) or ("debitar" in texto_previo),
        "prev_destino": ("destino" in texto_previo) or ("acreditar" in texto_previo),
        "pos_rel": posicion_relativa,
        "es_banco_destino": es_banco_destino,
        "frecuencia": frecuencia,
    }


def features_fecha(valor, texto: str) -> dict:
    valor_str = str(valor)
    texto_previo, _, posicion_relativa = _extraer_contexto(texto, valor_str)
    anio_plausible = False

    if len(valor_str) >= 4 and valor_str[:4].isdigit():
        anio_plausible = 2020 <= int(valor_str[:4]) <= 2030

    return {
        "longitud": len(valor_str),
        "prev_fecha": "fecha" in texto_previo,
        "anio_plausible": anio_plausible,
        "pos_rel": posicion_relativa,
    }


# Funciones de etiquetado (Ground Truth)
def _etiquetar_monto(valor, gt) -> int:
    if not gt:
        return 0
    monto_normalizado = normalizar_monto(valor)
    return int(monto_normalizado is not None and abs(monto_normalizado - float(gt)) <= UMBRAL_MONTO)


def _etiquetar_referencia(valor, gt) -> int:
    if not gt:
        return 0
    return int(str(valor).strip().upper() == str(gt).strip().upper())


def _etiquetar_banco(valor, gt) -> int:
    if not gt:
        return 0
    return int(str(valor).strip() == str(gt).strip())


def _etiquetar_fecha(valor, gt) -> int:
    if not gt:
        return 0
    return int(str(valor).strip() == str(gt).strip())


# Punto de entrada CLI
def main():
    parser = argparse.ArgumentParser(description="Genera candidatos y features para entrenamiento")
    parser.add_argument("--entrada", type=Path, default=Path("dataset_entrenamiento.json"))
    parser.add_argument("--out", type=Path, default=Path("dataset_candidatos.jsonl"))
    args = parser.parse_args()

    datos = json.loads(args.entrada.read_text(encoding="utf-8"))

    estadisticas = Counter()
    sin_positivo = Counter()
    lineas_salida = []

    campos_objetivo = ("monto_detectado", "numero_referencia", "banco_origen", "fecha_operacion")
    tiene_gt_esperado = {
        "monto_detectado": lambda campos_gt: bool(campos_gt.get("monto_detectado")),
        "numero_referencia": lambda campos_gt: bool(campos_gt.get("numero_referencia")),
        "banco_origen": lambda campos_gt: bool(campos_gt.get("banco_origen")),
        "fecha_operacion": lambda campos_gt: bool(campos_gt.get("fecha_operacion")),
    }

    for nombre_imagen, info_imagen in datos["imagenes"].items():
        gt = info_imagen["campos_correctos"]
        tiene_positivo_por_campo = {campo: False for campo in campos_objetivo}

        for intento, payload in info_imagen["textos_ocr"].items():
            texto = payload["texto"]
            if not texto:
                continue

            especificaciones = [
                ("monto_detectado", candidatos_monto(texto), features_monto, _etiquetar_monto, gt.get("monto_detectado")),
                ("numero_referencia", candidatos_referencia(texto), features_referencia, _etiquetar_referencia, gt.get("numero_referencia")),
                ("banco_origen", candidatos_banco(texto), features_banco, _etiquetar_banco, gt.get("banco_origen")),
                ("fecha_operacion", candidatos_fecha(texto), features_fecha, _etiquetar_fecha, gt.get("fecha_operacion")),
            ]

            for campo, candidatos, funcion_features, funcion_etiquetar, valor_gt in especificaciones:
                for valor in candidatos:
                    label = funcion_etiquetar(valor, valor_gt)
                    if label == 1:
                        tiene_positivo_por_campo[campo] = True

                    grupo_gkf = info_imagen.get("imagen_original", nombre_imagen)
                    lineas_salida.append({
                        "imagen": nombre_imagen,
                        "grupo": grupo_gkf,
                        "intento": intento,
                        "campo": campo,
                        "valor": valor,
                        "features": funcion_features(valor, texto),
                        "label": label,
                    })
                    estadisticas[f"{campo}_{label}"] += 1

        for campo, tiene_positivo in tiene_positivo_por_campo.items():
            if not tiene_positivo and tiene_gt_esperado[campo](gt):
                sin_positivo[campo] += 1

    with args.out.open("w", encoding="utf-8") as archivo_salida:
        for linea in lineas_salida:
            archivo_salida.write(json.dumps(linea, ensure_ascii=False) + "\n")

    print(f"[OK] Guardado: {args.out}")
    print(f"     Total candidatos: {len(lineas_salida)}\n")
    print("     Distribución por campo (positivos / negativos / ratio):")
    for campo in campos_objetivo:
        positivos = estadisticas.get(f"{campo}_1", 0)
        negativos = estadisticas.get(f"{campo}_0", 0)
        total = positivos + negativos
        ratio = positivos / total if total else 0
        print(f"       {campo:20s}: {positivos:4d} / {negativos:4d}  ({ratio:.1%} positivos)")

    if sin_positivo:
        print("\n     [ALERTA] Imágenes sin ningún candidato positivo para algún campo:")
        for campo, cantidad in sin_positivo.items():
            print(f"       {campo}: {cantidad}/{len(datos['imagenes'])} imágenes")


if __name__ == "__main__":
    main()