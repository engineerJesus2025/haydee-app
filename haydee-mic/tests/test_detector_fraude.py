# tests/test_detector_fraude.py
"""
Tests del detector de fraude heurístico.

No requiere conexión de red ni modelos entrenados; evalúa únicamente lógica y reglas.
"""

from datetime import date, timedelta

from app.detector_fraude import evaluar_riesgo_comprobante

HOY = date.today().strftime("%Y-%m-%d")
MANANA = (date.today() + timedelta(days=1)).strftime("%Y-%m-%d")
HACE_60_DIAS = (date.today() - timedelta(days=60)).strftime("%Y-%m-%d")


def _crear_datos_validos() -> dict:
    return {
        "numero_referencia": "123456789",
        "monto_detectado": 1500.0,
        "banco_origen": "0102",
        "fecha_operacion": HOY,
        "telefono_origen": None,
        "cedula_origen": None,
    }


def _crear_metadatos_validos() -> dict:
    return {"confianza": 85.0}


# Casos sin alertas
class TestSinAlertas:
    def test_datos_completos_sin_contexto(self):
        resultado = evaluar_riesgo_comprobante(
            _crear_datos_validos(),
            _crear_metadatos_validos(),
            {},
        )
        assert resultado["nivel_riesgo"] == "BAJO"
        assert resultado["es_sospechoso"] is False
        assert resultado["score_riesgo"] == 0
        assert resultado["total_alertas"] == 0

    def test_datos_completos_con_contexto_match(self):
        contexto = {
            "cuota_esperada": 1500.0,
            "referencias_existentes": [],
            "max_antiguedad_dias": 45,
        }
        resultado = evaluar_riesgo_comprobante(
            _crear_datos_validos(),
            _crear_metadatos_validos(),
            contexto,
        )
        assert resultado["nivel_riesgo"] == "BAJO"
        assert resultado["es_sospechoso"] is False


# Alertas individuales
class TestAlertasIndividuales:
    def test_datos_incompletos_sin_ref(self):
        datos = _crear_datos_validos()
        datos["numero_referencia"] = None
        resultado = evaluar_riesgo_comprobante(datos, _crear_metadatos_validos(), {})
        assert any(alerta["codigo"] == "DATOS_INCOMPLETOS" for alerta in resultado["alertas"])
        # 50 pts >= 25 → sospechoso
        assert resultado["es_sospechoso"] is True

    def test_datos_incompletos_sin_monto(self):
        datos = _crear_datos_validos()
        datos["monto_detectado"] = None
        resultado = evaluar_riesgo_comprobante(datos, _crear_metadatos_validos(), {})
        assert any(alerta["codigo"] == "DATOS_INCOMPLETOS" for alerta in resultado["alertas"])

    def test_baja_confianza_ocr(self):
        metadatos = {"confianza": 50.0}
        resultado = evaluar_riesgo_comprobante(_crear_datos_validos(), metadatos, {})
        assert any(alerta["codigo"] == "BAJA_CONFIANZA_OCR" for alerta in resultado["alertas"])
        # Solo 20 pts → aún BAJO (umbral es 25)
        assert resultado["nivel_riesgo"] == "BAJO"

    def test_referencia_duplicada_es_alto(self):
        contexto = {"referencias_existentes": ["123456789"]}
        resultado = evaluar_riesgo_comprobante(
            _crear_datos_validos(),
            _crear_metadatos_validos(),
            contexto,
        )
        assert any(alerta["codigo"] == "REFERENCIA_DUPLICADA" for alerta in resultado["alertas"])
        # 85 pts > 60 → ALTO
        assert resultado["nivel_riesgo"] == "ALTO"

    def test_monto_invalido(self):
        datos = _crear_datos_validos()
        datos["monto_detectado"] = -100.0
        resultado = evaluar_riesgo_comprobante(datos, _crear_metadatos_validos(), {})
        assert any(alerta["codigo"] == "MONTO_INVALIDO" for alerta in resultado["alertas"])
        # 70 pts > 60 → ALTO
        assert resultado["nivel_riesgo"] == "ALTO"

    def test_monto_inferior_cuota(self):
        datos = _crear_datos_validos()
        datos["monto_detectado"] = 1000.0  # Cuota 1500, tolerancia 5% → 1425 mínimo
        contexto = {"cuota_esperada": 1500.0, "tolerancia_monto_pct": 0.05}
        resultado = evaluar_riesgo_comprobante(datos, _crear_metadatos_validos(), contexto)
        assert any(alerta["codigo"] == "MONTO_INFERIOR_CUOTA" for alerta in resultado["alertas"])

    def test_monto_difiere_cuota(self):
        # Monto mayor pero fuera de tolerancia
        datos = _crear_datos_validos()
        datos["monto_detectado"] = 2000.0  # Cuota 1500, tolerancia 5% → 1575 máximo
        contexto = {"cuota_esperada": 1500.0, "tolerancia_monto_pct": 0.05}
        resultado = evaluar_riesgo_comprobante(datos, _crear_metadatos_validos(), contexto)
        assert any(alerta["codigo"] == "MONTO_DIFIERE_CUOTA" for alerta in resultado["alertas"])

    def test_fecha_futura(self):
        datos = _crear_datos_validos()
        datos["fecha_operacion"] = MANANA
        resultado = evaluar_riesgo_comprobante(datos, _crear_metadatos_validos(), {})
        assert any(alerta["codigo"] == "FECHA_FUTURA" for alerta in resultado["alertas"])
        # 80 pts > 60 → ALTO
        assert resultado["nivel_riesgo"] == "ALTO"

    def test_comprobante_antiguo(self):
        datos = _crear_datos_validos()
        datos["fecha_operacion"] = HACE_60_DIAS
        contexto = {"max_antiguedad_dias": 45}
        resultado = evaluar_riesgo_comprobante(datos, _crear_metadatos_validos(), contexto)
        assert any(alerta["codigo"] == "COMPROBANTE_ANTIGUO" for alerta in resultado["alertas"])

    def test_banco_no_identificado(self):
        datos = _crear_datos_validos()
        datos["banco_origen"] = "Desconocido"
        resultado = evaluar_riesgo_comprobante(datos, _crear_metadatos_validos(), {})
        assert any(alerta["codigo"] == "BANCO_NO_IDENTIFICADO" for alerta in resultado["alertas"])

    def test_cedula_no_asociada(self):
        datos = _crear_datos_validos()
        datos["cedula_origen"] = "V99999999"
        contexto = {"cedulas_autorizadas": ["V12345678"]}
        resultado = evaluar_riesgo_comprobante(datos, _crear_metadatos_validos(), contexto)
        assert any(alerta["codigo"] == "CEDULA_NO_ASOCIADA" for alerta in resultado["alertas"])

    def test_telefono_no_asociado(self):
        datos = _crear_datos_validos()
        datos["telefono_origen"] = "0414-9999999"
        contexto = {"telefonos_autorizados": ["0414-1234567"]}
        resultado = evaluar_riesgo_comprobante(datos, _crear_metadatos_validos(), contexto)
        assert any(alerta["codigo"] == "TELEFONO_NO_ASOCIADO" for alerta in resultado["alertas"])

    def test_telefono_censurado_no_dispara_falso_positivo(self):
        # Teléfonos con asterisco no deben evaluarse contra el directorio
        datos = _crear_datos_validos()
        datos["telefono_origen"] = "04**-***7448"
        contexto = {"telefonos_autorizados": ["0414-1234567"]}
        resultado = evaluar_riesgo_comprobante(datos, _crear_metadatos_validos(), contexto)
        assert not any(alerta["codigo"] == "TELEFONO_NO_ASOCIADO" for alerta in resultado["alertas"])


# Agregación de múltiples alertas
class TestAgregacion:
    def test_multiples_alertas_es_alto(self):
        datos = _crear_datos_validos()
        datos["monto_detectado"] = 500.0  # Inferior a la cuota
        datos["fecha_operacion"] = MANANA  # Fecha futura
        contexto = {"cuota_esperada": 1500.0, "tolerancia_monto_pct": 0.05}
        resultado = evaluar_riesgo_comprobante(datos, _crear_metadatos_validos(), contexto)
        # 45 (monto inferior) + 80 (fecha futura) = 125 → limitado a 100
        assert resultado["score_riesgo"] == 100
        assert resultado["nivel_riesgo"] == "ALTO"
        assert resultado["total_alertas"] >= 2

    def test_score_no_excede_100(self):
        datos = _crear_datos_validos()
        datos["numero_referencia"] = None
        datos["monto_detectado"] = -100.0
        datos["fecha_operacion"] = MANANA
        resultado = evaluar_riesgo_comprobante(datos, {"confianza": 30.0}, {})
        assert resultado["score_riesgo"] <= 100