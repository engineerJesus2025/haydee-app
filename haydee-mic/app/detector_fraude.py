from __future__ import annotations

import re
from datetime import date, datetime

UMBRAL_CONFIANZA_MINIMA = 60.0
UMBRAL_RIESGO_ALTO = 60
UMBRAL_RIESGO_MEDIO = 25


def evaluar_riesgo_comprobante(
    datos: dict,
    metadatos_ocr: dict,
    contexto_condominio: dict | None = None,
) -> dict:
    """
    Evalúa anomalías y posibles fraudes de forma heurística sobre los datos
    extraídos de un comprobante de pago de condominio.

    contexto_condominio (opcional, enviado por el sistema administrativo):
      - cuota_esperada: float | None
      - tolerancia_monto_pct: float (default 0.05 -> 5%)
      - referencias_existentes: list[str] | set[str]
      - cedulas_autorizadas: list[str] | set[str]
      - telefonos_autorizados: list[str] | set[str]
      - mes_cobro: str | None ("YYYY-MM")
      - max_antiguedad_dias: int (default 45)
    """
    contexto = contexto_condominio or {}
    alertas: list[dict] = []
    score_riesgo = 0  # Escala de 0 a 100

    def agregar_alerta(codigo: str, severidad: str, puntos: int, mensaje: str) -> None:
        nonlocal score_riesgo
        alertas.append({
            "codigo": codigo,
            "severidad": severidad,  # "ALTA" | "MEDIA" | "BAJA"
            "mensaje": mensaje,
        })
        score_riesgo = min(100, score_riesgo + puntos)

    numero_referencia = (datos.get("numero_referencia") or "").strip().upper()
    monto = datos.get("monto_detectado")
    banco = datos.get("banco_origen")
    fecha_operacion_str = datos.get("fecha_operacion")
    cedula = re.sub(r"\D", "", str(datos.get("cedula_origen") or ""))
    telefono = re.sub(r"\D", "", str(datos.get("telefono_origen") or "")).lstrip("0")

    # Integridad minima del comprobante
    if not numero_referencia or monto is None:
        agregar_alerta(
            "DATOS_INCOMPLETOS",
            "ALTA",
            50,
            "No se pudo extraer número de referencia o monto válido del comprobante.",
        )

    confianza_ocr = metadatos_ocr.get("confianza", 100.0)
    if confianza_ocr < UMBRAL_CONFIANZA_MINIMA:
        agregar_alerta(
            "BAJA_CONFIANZA_OCR",
            "MEDIA",
            20,
            f"Lectura OCR con baja confianza ({metadatos_ocr.get('confianza')}%), posible imagen alterada o borrosa.",
        )

    # Referencia duplicada o con longitud anomala
    referencias_previas = {
        str(referencia).strip().upper()
        for referencia in contexto.get("referencias_existentes", [])
    }
    if numero_referencia and numero_referencia in referencias_previas:
        agregar_alerta(
            "REFERENCIA_DUPLICADA",
            "ALTA",
            85,
            f"La referencia {numero_referencia} ya fue registrada previamente en el sistema.",
        )

    if numero_referencia and not (6 <= len(numero_referencia) <= 20):
        agregar_alerta(
            "FORMATO_REFERENCIA_ATIPICO",
            "MEDIA",
            25,
            f"Longitud inusual en número de referencia ({len(numero_referencia)} caracteres).",
        )

    # Validacion de monto contra la cuota del condominio
    cuota_esperada = contexto.get("cuota_esperada")
    if monto is not None:
        if monto <= 0:
            agregar_alerta(
                "MONTO_INVALIDO",
                "ALTA",
                70,
                "El monto detectado es menor o igual a cero.",
            )
        elif cuota_esperada is not None and cuota_esperada > 0:
            tolerancia_monto = float(contexto.get("tolerancia_monto_pct", 0.05))
            diferencia_porcentual = abs(float(monto) - float(cuota_esperada)) / float(cuota_esperada)
            if float(monto) < float(cuota_esperada) * (1 - tolerancia_monto):
                agregar_alerta(
                    "MONTO_INFERIOR_CUOTA",
                    "ALTA",
                    45,
                    f"Monto pagado (Bs. {monto:,.2f}) inferior a la cuota esperada (Bs. {cuota_esperada:,.2f}).",
                )
            elif diferencia_porcentual > tolerancia_monto:
                agregar_alerta(
                    "MONTO_DIFIERE_CUOTA",
                    "BAJA",
                    15,
                    f"Monto pagado (Bs. {monto:,.2f}) difiere en {diferencia_porcentual:.1%} de la cuota esperada.",
                )

    # Validacion temporal de la fecha de operacion
    if fecha_operacion_str:
        try:
            fecha_operacion = datetime.strptime(fecha_operacion_str, "%Y-%m-%d").date()
            hoy = date.today()
            if fecha_operacion > hoy:
                agregar_alerta(
                    "FECHA_FUTURA",
                    "ALTA",
                    80,
                    f"La fecha del comprobante ({fecha_operacion_str}) es posterior a la fecha actual.",
                )
            else:
                dias_antiguedad = (hoy - fecha_operacion).days
                maximo_dias_antiguedad = int(contexto.get("max_antiguedad_dias", 45))
                if dias_antiguedad > maximo_dias_antiguedad:
                    agregar_alerta(
                        "COMPROBANTE_ANTIGUO",
                        "MEDIA",
                        35,
                        f"El comprobante tiene {dias_antiguedad} días de antigüedad (límite: {maximo_dias_antiguedad}).",
                    )
        except ValueError:
            agregar_alerta(
                "FECHA_INVALIDA",
                "MEDIA",
                30,
                f"Formato de fecha inválido: {fecha_operacion_str}",
            )

    # Validacion de identidad del pagador contra directorio del apartamento
    cedulas_autorizadas = {
        re.sub(r"\D", "", str(cedula_autorizada))
        for cedula_autorizada in contexto.get("cedulas_autorizadas", [])
        if cedula_autorizada
    }
    telefonos_autorizados = {
        re.sub(r"\D", "", str(telefono_autorizado)).lstrip("0")
        for telefono_autorizado in contexto.get("telefonos_autorizados", [])
        if telefono_autorizado
    }

    if cedulas_autorizadas and cedula and cedula not in cedulas_autorizadas:
        agregar_alerta(
            "CEDULA_NO_ASOCIADA",
            "MEDIA",
            30,
            "La cédula del ordenante no coincide con los propietarios/residentes registrados.",
        )

    telefono_crudo = str(datos.get("telefono_origen", ""))
    if (
        telefonos_autorizados
        and telefono
        and "*" not in telefono_crudo
        and telefono not in telefonos_autorizados
    ):
        agregar_alerta(
            "TELEFONO_NO_ASOCIADO",
            "BAJA",
            15,
            "El teléfono de origen no está registrado en el directorio del apartamento.",
        )

    if not banco or banco == "Desconocido":
        agregar_alerta(
            "BANCO_NO_IDENTIFICADO",
            "BAJA",
            15,
            "No se pudo determinar el banco emisor con certeza.",
        )

    if score_riesgo >= UMBRAL_RIESGO_ALTO:
        nivel_riesgo = "ALTO"
    elif score_riesgo >= UMBRAL_RIESGO_MEDIO:
        nivel_riesgo = "MEDIO"
    else:
        nivel_riesgo = "BAJO"

    return {
        "es_sospechoso": score_riesgo >= UMBRAL_RIESGO_MEDIO,
        "nivel_riesgo": nivel_riesgo,
        "score_riesgo": score_riesgo,
        "total_alertas": len(alertas),
        "alertas": alertas,
    }