# motor_ocr.py
import logging
import os
import re
import tempfile
import threading
import easyocr

from app.mapa_bancos import ALIAS_POR_CODIGO, CODIGOS_BANCOS
from app.preprocesador import aplicar_filtro_adaptativo, aplicar_filtro_otsu

logger = logging.getLogger("motor_ocr")

_READER = None
_READER_LOCK = threading.Lock()
UMBRAL_CONFIANZA_REVISION = 60.0

_PALABRAS_CLAVE_ORIGEN = (
    "banco emisor",
    "banco origen",
    "emisor",
    "origen",
    "desde",
    "ordenante",
    "debitar",
    "pagador",
)

_PALABRAS_CLAVE_DESTINO = (
    "banco receptor",
    "banco destino",
    "receptor",
    "destino",
    "acreditar",
    "beneficiario",
    "hacia",
    "al numero",
    "al número",
)


def _get_reader():
    """Inicializa EasyOCR de forma thread-safe.

    Sin el lock, dos requests concurrentes (o un request racing con el
    preload del lifespan) podían pasar el `if _READER is None` a la vez y
    cargar dos Readers distintos (~1 GB RAM cada uno) → OOM en HF Spaces.
    """
    global _READER
    if _READER is not None:
        return _READER

    with _READER_LOCK:
        if _READER is None:
            import torch
            use_gpu = torch.cuda.is_available()
            logger.info(f"[OCR] Inicializando easyocr.Reader(['es'], gpu={use_gpu})")
            _READER = easyocr.Reader(["es"], gpu=use_gpu, verbose=False)

    return _READER


try:
    import app.selector_campos as selector_campos
    from app.selector_campos import elegir_campos as _aplicar_selector
    _SELECTOR_DISPONIBLE = True
except Exception as error:
    logger.warning(f"[SELECTOR] No disponible: {error}. Se usará solo regex.")
    _SELECTOR_DISPONIBLE = False


def corregir_errores_ocr_numericos(texto_sucio: str) -> str:
    """Normaliza caracteres ambiguos típicos de OCR (alineado con candidatos_referencia: L→1, Z→2)."""
    reemplazos = {
        "O": "0", "o": "0", "U": "0", "u": "0",
        "I": "1", "i": "1", "l": "1", "L": "1", "t": "1",
        "S": "5", "s": "5",
        "Z": "2", "z": "2",
        "B": "8",
    }
    return "".join(reemplazos.get(caracter, caracter) for caracter in texto_sucio)


def _obtener_contexto_banco(texto_minusculas: str, posicion: int) -> str:
    """
    Devuelve 'origen' | 'destino' | 'sin' según qué palabra clave quede MÁS
    CERCA del nombre del banco en los 50 caracteres previos.
    Si 'receptor' y 'emisor' compiten (ej. 'IDENTIFICACIÓN RECEPTOR …
    BANCO EMISOR BANESCO'), gana el más cercano.
    """
    texto_previo = texto_minusculas[max(0, posicion - 50):posicion].lower()
    indice_origen = max(
        (texto_previo.rfind(palabra) for palabra in _PALABRAS_CLAVE_ORIGEN if palabra in texto_previo),
        default=-1,
    )
    indice_destino = max(
        (texto_previo.rfind(palabra) for palabra in _PALABRAS_CLAVE_DESTINO if palabra in texto_previo),
        default=-1,
    )

    if indice_origen == -1 and indice_destino == -1:
        return "sin"
    if indice_origen == -1:
        return "destino"
    if indice_destino == -1:
        return "origen"
    return "origen" if indice_origen > indice_destino else "destino"


def _detectar_banco_origen(texto_minusculas: str) -> str:
    """Devuelve el codigo del banco del ORDENANTE, o 'Desconocido'."""
    # Caso documentado BNC
    if "ahorro naranja bnc" in texto_minusculas or "cta. ahorro naranja bnc" in texto_minusculas:
        return "0191"

    menciones = []  # Lista de tuplas (posicion, codigo)
    for codigo, alias_lista in ALIAS_POR_CODIGO.items():
        for alias in alias_lista:
            for coincidencia in re.finditer(re.escape(alias), texto_minusculas):
                menciones.append((coincidencia.start(), codigo))
    menciones.sort()

    con_origen = []
    sin_contexto = []
    con_destino = []

    for posicion, codigo in menciones:
        contexto = _obtener_contexto_banco(texto_minusculas, posicion)
        if contexto == "origen":
            con_origen.append(codigo)
        elif contexto == "destino":
            con_destino.append(codigo)
        else:
            sin_contexto.append(codigo)

    if con_origen:
        return con_origen[0]

    codigos_excluidos = set(con_destino)
    for codigo in sin_contexto:
        if codigo not in codigos_excluidos:
            return codigo

    return "Desconocido"


def _es_contexto_receptor(texto_previo: str) -> bool:
    """Devuelve True si el texto previo sugiere que el dato pertenece al BENEFICIARIO."""
    # \ba\s*: coincide con 'A:' / 'a :' como token, NO con el 'a:' interno de 'fecha:'
    if re.search(r"\ba\s*:", texto_previo):
        return True

    palabras_clave_receptor = (
        "beneficiario",
        "destino",
        "receptor",
        "comercio",
        "establecimiento",
        "al numero",
        "al número",
    )
    return any(palabra in texto_previo for palabra in palabras_clave_receptor)


def extraer_cedula(texto_original: str) -> str | None:
    """Extrae la cédula del ORDENANTE (V/E, con o sin puntos). Ignora la del receptor."""
    def _normalizar_cedula(texto_bruto: str) -> str | None:
        texto_mayusculas = texto_bruto.upper()
        prefijo = "V" if "V" in texto_mayusculas else ("E" if "E" in texto_mayusculas else None)
        digitos = re.sub(r"\D", "", texto_bruto)
        if not prefijo or not (6 <= len(digitos) <= 9):
            return None
        return f"{prefijo}{digitos}"

    # Búsqueda con etiqueta explícita: C.I., Cédula, Identidad, Documento del ordenante
    coincidencia_etiquetada = re.search(
        r"(?:c\.?i\.?|cedula|cédula|identidad|identificaci[oó]n|"
        r"documento\s+del\s+ordenante)[\s\.\:\-]*"
        r"([VEve][\s\.\-]*[\d\.\s]{6,14})",
        texto_original,
    )
    if coincidencia_etiquetada:
        texto_previo = texto_original[max(0, coincidencia_etiquetada.start() - 50):coincidencia_etiquetada.start()].lower()
        if not _es_contexto_receptor(texto_previo):
            cedula_normalizada = _normalizar_cedula(coincidencia_etiquetada.group(1))
            if cedula_normalizada:
                return cedula_normalizada

    # Búsqueda de respaldo (fallback) sin etiqueta
    for coincidencia in re.finditer(r"\b([VEve][\s\.\-]*[\d\.\s]{6,14})", texto_original):
        texto_previo = texto_original[max(0, coincidencia.start() - 50):coincidencia.start()].lower()
        if _es_contexto_receptor(texto_previo):
            continue
        cedula_normalizada = _normalizar_cedula(coincidencia.group(1))
        if cedula_normalizada:
            return cedula_normalizada

    return None


def extraer_telefono(texto_original: str) -> str | None:
    """
    Extrae el teléfono del ORDENANTE. Soporta:
      - Banesco censurado: 04**-***7448, 0414-***5678, 04**-****
      - Completo:          4163657166, 0414-5656620, +58 414 123 4567
    Ignora los teléfonos del beneficiario/receptor. Devuelve '0AAA-XXXXXXX'.
    """
    texto_normalizado = corregir_errores_ocr_numericos(texto_original)

    # Teléfono censurado (con asteriscos). finditer revisa todas las coincidencias.
    for coincidencia in re.finditer(
        r"(?<!\d)(0?4[\d\*]{2}[\s\.\-]*(?:[\d\*][\s\.\-]*){6,9})(?!\d)",
        texto_normalizado,
    ):
        valor = coincidencia.group(1)
        cantidad_caracteres_utiles = sum(1 for caracter in valor if caracter.isdigit() or caracter == "*")
        if "*" not in valor or cantidad_caracteres_utiles < 9:
            continue  # Es un número completo → lo procesa el bloque siguiente

        # Se lee el contexto desde texto_original (no texto_normalizado) para evitar
        # que 'beneficiario' pase a '8eneficiari0' y falle el filtro contextual.
        texto_previo = texto_original[max(0, coincidencia.start() - 50):coincidencia.start()].lower()
        if _es_contexto_receptor(texto_previo):
            continue
        return re.sub(r"[^\d\*\-]", "", valor)

    # Telefono completo (sin asteriscos)
    for coincidencia in re.finditer(
        r"(?:\+?58[\s\-\.]*)?0?(4(?:12|14|16|22|24|26))[\s\.\-]*(\d{3})[\s\.\-]*(\d{4})\b",
        texto_normalizado,
    ):
        texto_previo = texto_original[max(0, coincidencia.start() - 50):coincidencia.start()].lower()
        if _es_contexto_receptor(texto_previo):
            continue
        return f"0{coincidencia.group(1)}-{coincidencia.group(2)}{coincidencia.group(3)}"

    return None


def _extraer_con_regex(texto: str) -> dict:
    datos = {
        "numero_referencia": None,
        "monto_detectado": None,
        "banco_origen": "Desconocido",
        "fecha_operacion": None,
        "telefono_origen": None,
        "cedula_origen": None,
    }
    texto_minusculas = texto.lower()
    datos["banco_origen"] = _detectar_banco_origen(texto_minusculas)

    coincidencia_referencia = re.search(
        r"(?:(?:nro\.?|número|numero)\s*(?:de\s*)?)?"
        r"(?:ref(?:erenc(?:ia|la))?|operaci[óo]n(?:es)?|doc(?:umento)?|recibo)"
        r"[\s\.\:\-]*(?:es\b)?[\s\.\:\-]*(?:nro\.?|no\.?)?[\s\.\:\-]*"
        r"([0-9oilsz]{6,25})\b",
        texto_minusculas,
        re.IGNORECASE,
    )
    if coincidencia_referencia:
        referencia_sucia = coincidencia_referencia.group(1).strip()
        datos["numero_referencia"] = corregir_errores_ocr_numericos(referencia_sucia).upper()
    else:
        numeros_largos = re.findall(r"\b\d{6,20}\b", texto)
        prefijos_ignorados = tuple(ALIAS_POR_CODIGO.keys())
        tiene_contexto_referencia = bool(re.search(r"referencia|operaci[oó]n|ref\b", texto_minusculas))

        for numero in numeros_largos:
            if numero.startswith(prefijos_ignorados):
                continue
            # Descartar teléfonos (10 dígitos empezando por 4) si no hay contexto de referencia
            if not tiene_contexto_referencia and numero.startswith("4") and len(numero) == 10:
                continue
            datos["numero_referencia"] = corregir_errores_ocr_numericos(numero)
            break

    coincidencia_monto_explicito = re.search(
        r"monto.*?([\d\.\,\-]+(?:[ \t]+[\d\.\,\-]+)*)",
        texto_minusculas,
    )
    monto_str = None
    if coincidencia_monto_explicito:
        monto_str = coincidencia_monto_explicito.group(1)
    else:
        coincidencia_bolivares = re.search(
            r"(?:bs\.?[ \t]*([\d\.\,\-]+(?:[ \t]+[\d\.\,\-]+)*)|([\d\.\,\-]+(?:[ \t]+[\d\.\,\-]+)*)[ \t]*bs\.?)",
            texto_minusculas,
        )
        if coincidencia_bolivares:
            monto_str = coincidencia_bolivares.group(1) or coincidencia_bolivares.group(2)

    if monto_str:
        monto_str = re.sub(r"[^\d\.\,]", "", monto_str)
        if "." in monto_str and "," in monto_str:
            monto_str = monto_str.replace(".", "").replace(",", ".")
        elif "," in monto_str:
            monto_str = monto_str.replace(",", ".")
        try:
            datos["monto_detectado"] = float(monto_str)
        except ValueError:
            pass

    coincidencia_fecha = re.search(
        r"\b(\d{2})[\/\-](\d{2})[\/\-](\d{4}|\d{2})(?!\d)",
        texto_minusculas,
    )
    if coincidencia_fecha:
        dia, mes, anio_bruto = coincidencia_fecha.groups()
        if len(anio_bruto) == 4:
            anio = anio_bruto
        else:
            siglo = "20" if int(anio_bruto) < 70 else "19"
            anio = f"{siglo}{anio_bruto}"
        datos["fecha_operacion"] = f"{anio}-{mes}-{dia}"

    # Cedula y teléfono del ORDENANTE (con filtro contextual para evitar datos del beneficiario)
    datos["cedula_origen"] = extraer_cedula(texto_minusculas)
    datos["telefono_origen"] = extraer_telefono(texto_minusculas)

    return datos


def extraer_campos_comprobante(texto: str) -> dict:
    datos = _extraer_con_regex(texto)
    if not _SELECTOR_DISPONIBLE:
        return datos
    return _aplicar_selector(texto, datos)


def extraer_texto_de_imagen(ruta_imagen: str) -> tuple[str, float]:
    try:
        lector = _get_reader()
        bloques = lector.readtext(ruta_imagen)
        if not bloques:
            return "", 0.0

        textos = [str(bloque[1]) for bloque in bloques]
        confianzas = [float(bloque[2]) for bloque in bloques]
        texto_completo = " ".join(textos)
        confianza_promedio = float(round((sum(confianzas) / len(confianzas)) * 100, 2))
        return texto_completo, confianza_promedio
    except Exception as error:
        logger.error(f"[ERROR OCR] {error}")
        return "", 0.0


def ejecutar_pipeline_ocr(ruta_imagen_original: str) -> dict:
    with tempfile.NamedTemporaryFile(suffix=".jpg", delete=False) as archivo_temporal:
        ruta_temporal = archivo_temporal.name

    # INTENTO 1: RAW (Imagen cruda sin filtros)
    logger.info("[PIPELINE] -> INTENTO 1: Lectura Cruda (Sin filtros)...")
    texto_raw, confianza_raw = extraer_texto_de_imagen(ruta_imagen_original)
    logger.info(f"[DIAGNÓSTICO RAW] -> {texto_raw} (Confianza: {confianza_raw}%)")
    resultado = extraer_campos_comprobante(texto_raw)

    if resultado["numero_referencia"] and resultado["monto_detectado"]:
        logger.info("[PIPELINE] Éxito en Intento 1 (Imagen Cruda)")
        requiere_revision = bool(confianza_raw < UMBRAL_CONFIANZA_REVISION)
        if requiere_revision:
            logger.warning(f"[PIPELINE] Baja confianza ({confianza_raw}%), marcando para revisión manual.")
        if os.path.exists(ruta_temporal):
            os.remove(ruta_temporal)
        return {
            "metadatos": {
                "estado": "exito",
                "filtro": "NINGUNO",
                "confianza": confianza_raw,
                "requiere_revision_manual": requiere_revision,
            },
            "datos": resultado,
        }

    # INTENTO 2: OTSU
    logger.info("[PIPELINE] -> INTENTO 2: Filtro Otsu...")
    aplicar_filtro_otsu(ruta_imagen_original, ruta_temporal)
    texto_otsu, confianza_otsu = extraer_texto_de_imagen(ruta_temporal)
    logger.info(f"[DIAGNÓSTICO OTSU] -> {texto_otsu} (Confianza: {confianza_otsu}%)")
    resultado_otsu = extraer_campos_comprobante(texto_otsu)

    resultado["numero_referencia"] = resultado["numero_referencia"] or resultado_otsu["numero_referencia"]
    resultado["monto_detectado"] = resultado["monto_detectado"] or resultado_otsu["monto_detectado"]
    if resultado["banco_origen"] == "Desconocido":
        resultado["banco_origen"] = resultado_otsu["banco_origen"]
    if not resultado.get("fecha_operacion"):
        resultado["fecha_operacion"] = resultado_otsu.get("fecha_operacion")
    if not resultado.get("telefono_origen"):
        resultado["telefono_origen"] = resultado_otsu.get("telefono_origen")
    if not resultado.get("cedula_origen"):
        resultado["cedula_origen"] = resultado_otsu.get("cedula_origen")

    confianzas_validas = [valor for valor in (confianza_raw, confianza_otsu) if valor > 0]
    confianza_final = (
        float(round(sum(confianzas_validas) / len(confianzas_validas), 2))
        if confianzas_validas else 0.0
    )

    if resultado["numero_referencia"] and resultado["monto_detectado"]:
        logger.info("[PIPELINE] Éxito acumulado en Intento 2 (Otsu)")
        if os.path.exists(ruta_temporal):
            os.remove(ruta_temporal)
        requiere_revision = bool(confianza_final < UMBRAL_CONFIANZA_REVISION)
        if requiere_revision:
            logger.warning(f"[PIPELINE] Baja confianza ({confianza_final}%), marcando para revisión manual.")
        return {
            "metadatos": {
                "estado": "exito",
                "filtro": "COMBINADO_OTSU",
                "confianza": confianza_final,
                "requiere_revision_manual": requiere_revision,
            },
            "datos": resultado,
        }

    # INTENTO 3: ADAPTATIVO
    logger.info("[PIPELINE] -> INTENTO 3: Filtro Adaptativo...")
    aplicar_filtro_adaptativo(ruta_imagen_original, ruta_temporal)
    texto_adaptativo, confianza_adaptativo = extraer_texto_de_imagen(ruta_temporal)
    logger.info(f"[DIAGNÓSTICO ADAPTATIVO] -> {texto_adaptativo} (Confianza: {confianza_adaptativo}%)")
    resultado_adaptativo = extraer_campos_comprobante(texto_adaptativo)

    if os.path.exists(ruta_temporal):
        os.remove(ruta_temporal)

    resultado["numero_referencia"] = resultado["numero_referencia"] or resultado_adaptativo["numero_referencia"]
    resultado["monto_detectado"] = resultado["monto_detectado"] or resultado_adaptativo["monto_detectado"]
    if resultado["banco_origen"] == "Desconocido":
        resultado["banco_origen"] = resultado_adaptativo["banco_origen"]
    if not resultado.get("fecha_operacion"):
        resultado["fecha_operacion"] = resultado_adaptativo.get("fecha_operacion")
    if not resultado.get("telefono_origen"):
        resultado["telefono_origen"] = resultado_adaptativo.get("telefono_origen")
    if not resultado.get("cedula_origen"):
        resultado["cedula_origen"] = resultado_adaptativo.get("cedula_origen")

    confianzas_validas = [
        valor for valor in (confianza_raw, confianza_otsu, confianza_adaptativo) if valor > 0
    ]
    confianza_final = (
        float(round(sum(confianzas_validas) / len(confianzas_validas), 2))
        if confianzas_validas else 0.0
    )

    if resultado["numero_referencia"] and resultado["monto_detectado"]:
        logger.info("[PIPELINE] Éxito acumulado en Intento 3 (Adaptativo)")
        requiere_revision = bool(confianza_final < UMBRAL_CONFIANZA_REVISION)
        if requiere_revision:
            logger.warning(f"[PIPELINE] Baja confianza ({confianza_final}%), marcando para revisión manual.")
        return {
            "metadatos": {
                "estado": "exito",
                "filtro": "COMBINADO_ADAPTATIVO",
                "confianza": confianza_final,
                "requiere_revision_manual": requiere_revision,
            },
            "datos": resultado,
        }

    logger.warning("[PIPELINE] Los 3 intentos fallaron parcialmente. Requiere revisión manual.")
    return {
        "metadatos": {
            "estado": "parcial",
            "requiere_revision_manual": True,
            "confianza": confianza_final,
        },
        "datos": resultado,
    }