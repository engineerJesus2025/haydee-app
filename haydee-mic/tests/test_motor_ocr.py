"""
Tests de regresión para motor_ocr.py.

Cubre:
  - corregir_errores_ocr_numericos
  - _es_contexto_receptor (regresión del fix "a:" vs "fecha:")
  - _obtener_contexto_banco (origen vs destino)
  - _detectar_banco_origen (catálogo completo de bancos + casos especiales BNC)
  - extraer_cedula (con/sin puntos, prefijo V/E, contexto receptor)
  - extraer_telefono (completo, censurado, sin contexto)
  - _extraer_con_regex (integración)

No requiere EasyOCR, archivos .pkl ni conexión de red; evalúa únicamente regex y heurísticas.
"""

import pytest

from app.motor_ocr import (
    _detectar_banco_origen,
    _es_contexto_receptor,
    _extraer_con_regex,
    _obtener_contexto_banco,
    corregir_errores_ocr_numericos,
    extraer_cedula,
    extraer_telefono,
)


# corregir_errores_ocr_numericos
class TestCorrectorOCR:
    @pytest.mark.parametrize(
        "entrada,esperado",
        [
            ("0l1O", "0110"),
            ("l", "1"),
            ("L", "1"),
            ("O", "0"),
            ("U", "0"),
            ("S", "5"),
            ("Z", "2"),
            ("B", "8"),
            ("123", "123"),
            ("", ""),
        ],
    )
    def test_mapeo_basico(self, entrada, esperado):
        assert corregir_errores_ocr_numericos(entrada) == esperado

    def test_no_altera_digitos(self):
        assert corregir_errores_ocr_numericos("0123456789") == "0123456789"


# _es_contexto_receptor
class TestContextoReceptor:
    @pytest.mark.parametrize(
        "texto_previo,esperado",
        [
            ("beneficiario ", True),
            ("destino ", True),
            ("receptor ", True),
            ("cliente a: ", True),  # "A:" como token independiente
            ("comercio ", True),
            ("al numero ", True),
            ("al número ", True),
            # Regresión: "fecha:" no debe coincidir con "\ba\s*:"
            ("fecha: ", False),
            ("fecha: 11/09/2026 ", False),
            # Contexto neutro o de origen
            ("banco emisor ", False),
            ("", False),
        ],
    )
    def test_contexto(self, texto_previo, esperado):
        assert _es_contexto_receptor(texto_previo) is esperado


# _obtener_contexto_banco
class TestContextoBanco:
    def test_origen_por_emisor(self):
        texto = "banco emisor banesco"
        assert _obtener_contexto_banco(texto, posicion=len("banco emisor ")) == "origen"

    def test_destino_por_receptor(self):
        texto = "banco receptor bnc"
        assert _obtener_contexto_banco(texto, posicion=len("banco receptor ")) == "destino"

    def test_sin_keywords(self):
        texto = "algo random banesco"
        assert _obtener_contexto_banco(texto, posicion=len("algo random ")) == "sin"

    def test_gana_el_mas_cercano(self):
        # "origen" está más cerca de "banesco" que "destino"
        texto = "banco destino xxxxxxx banco origen banesco"
        posicion = texto.rfind("banesco")
        assert _obtener_contexto_banco(texto, posicion) == "origen"


# _detectar_banco_origen
class TestDetectarBanco:
    @pytest.mark.parametrize(
        "texto,esperado",
        [
            # Casos directos por nombre o alias
            ("banco emisor banesco", "0134"),
            ("banco exterior", "0115"),
            ("pagomovilbdv", "0102"),
            ("bbva provincial", "0108"),
            ("banco mercantil", "0105"),
            ("bancamiga", "0172"),
            ("bancaribe", "0114"),
            ("banco bicentenario", "0175"),
            ("banco del tesoro", "0163"),
            ("banco nacional de credito", "0191"),
            # Caso especial documentado BNC
            ("cta. ahorro naranja bnc", "0191"),
            # Casos con contexto origen y destino simultáneos
            ("banco emisor banesco, banco receptor bnc", "0134"),
            # Sin mención de banco conocido
            ("algo random sin banco", "Desconocido"),
        ],
    )
    def test_deteccion(self, texto, esperado):
        assert _detectar_banco_origen(texto.lower()) == esperado

    def test_solo_receptor_retorna_desconocido(self):
        # Si solo se menciona el banco destino, debe devolver Desconocido
        assert _detectar_banco_origen("banco receptor bnc") == "Desconocido"

    def test_bfc_0151(self):
        assert _detectar_banco_origen("fondo comun") == "0151"

    def test_bvc_0104(self):
        assert _detectar_banco_origen("banco venezolano de credito") == "0104"


# extraer_cedula
class TestCedula:
    @pytest.mark.parametrize(
        "texto,esperado",
        [
            # Casos con etiqueta explícita
            ("C.I. V12345678", "V12345678"),
            ("C.I. V-12.345.678", "V12345678"),
            ("Cédula: V 12345678", "V12345678"),
            ("C.I. E-12.345.678", "E12345678"),
            ("identificacion V12345678", "V12345678"),
            # Casos sin etiqueta (fallback)
            ("El cliente V12345678 pago", "V12345678"),
            # Sin cedula válida
            ("Pago movil sin cedula", None),
            ("123456789", None),  # Solo digitos sin prefijo V/E
            # Contexto receptor (debe ignorarse)
            ("Beneficiario C.I. V12345678", None),
            ("Cliente A: V12345678", None),
        ],
    )
    def test_extraccion(self, texto, esperado):
        assert extraer_cedula(texto) == esperado

    def test_fecha_no_bloquea(self):
        # Regresion: "fecha:" no debe activar _es_contexto_receptor
        texto = "FECHA: 11/09/2026\nC.I. V12345678"
        assert extraer_cedula(texto) == "V12345678"


# extraer_telefono
class TestTelefono:
    @pytest.mark.parametrize(
        "texto,esperado",
        [
            # Teléfonos completos
            ("Desde 0414-5656620", "0414-5656620"),
            ("04141234567", "0414-1234567"),
            ("+58 414 123 4567", "0414-1234567"),
            ("0416 365 7166", "0416-3657166"),
            ("0424-552-1280", "0424-5521280"),
            # Sin teléfono
            ("Pago movil sin numero", None),
            # Contexto receptor (debe ignorarse)
            ("Beneficiario: 0414-5656620", None),
        ],
    )
    def test_telefono_completo(self, texto, esperado):
        assert extraer_telefono(texto) == esperado

    def test_banesco_censurado(self):
        # Regresión: finditer permite saltar teléfonos completos del destino
        # y capturar el número censurado del origen.
        texto = (
            "BANCO EMISOR BANESCO\n"
            "NUMERO CELULAR DE DESTINO 0414-5656620\n"
            "REFERENCIA 000022603\n"
            "NUMERO CELULAR DE ORIGEN 04**-***7448"
        )
        assert extraer_telefono(texto) == "04**-***7448"

    def test_banesco_censurado_con_beneficiario(self):
        # El teléfono censurado del beneficiario no debe extraerse
        texto = "BENEFICIARIO: 04**-***7448"
        assert extraer_telefono(texto) is None

    def test_exterior_con_fecha_antes(self):
        # Regresión: "fecha:" no debe bloquear la extracción del teléfono
        texto = "Fecha: 15/03/2024\nDesde Número: 0426-3018258"
        assert extraer_telefono(texto) == "0426-3018258"


# _extraer_con_regex — integración
class TestExtraerConRegex:
    def test_banesco_completo(self):
        texto = (
            "BANCO EMISOR BANESCO\n"
            "NUMERO CELULAR DE DESTINO 0414-5656620\n"
            "REFERENCIA 000022603\n"
            "NUMERO CELULAR DE ORIGEN 04**-***7448\n"
            "FECHA 11/09/2026\n"
            "MONTO Bs 29140,00"
        )
        resultado = _extraer_con_regex(texto)
        assert resultado["banco_origen"] == "0134"
        assert resultado["numero_referencia"] == "000022603"
        assert resultado["monto_detectado"] == pytest.approx(29140.0)
        assert resultado["fecha_operacion"] == "2026-09-11"
        assert resultado["telefono_origen"] == "04**-***7448"
        assert resultado["cedula_origen"] is None

    def test_exterior_completo(self):
        texto = (
            "Banco Exterior\n"
            "Desde Número: 0426-3018258\n"
            "Monto: Bs. 1500,00\n"
            "Fecha: 15/03/2024\n"
            "Referencia: 123456789"
        )
        resultado = _extraer_con_regex(texto)
        assert resultado["banco_origen"] == "0115"
        assert resultado["telefono_origen"] == "0426-3018258"
        assert resultado["monto_detectado"] == pytest.approx(1500.0)
        assert resultado["fecha_operacion"] == "2024-03-15"
        assert resultado["numero_referencia"] == "123456789"

    def test_bdv_pago_movil(self):
        texto = (
            "Pago movil BDV\n"
            "Referencia 123456789\n"
            "Monto Bs. 1500,00\n"
            "Fecha 15/03/2024"
        )
        resultado = _extraer_con_regex(texto)
        assert resultado["banco_origen"] == "0102"
        assert resultado["monto_detectado"] == pytest.approx(1500.0)
        assert resultado["fecha_operacion"] == "2024-03-15"

    def test_monto_con_coma_decimal(self):
        # Formato venezolano: "1.500,00"
        texto = "Monto: 1.500,00 Fecha: 15/03/2024 Ref: 123456789"
        resultado = _extraer_con_regex(texto)
        assert resultado["monto_detectado"] == pytest.approx(1500.0)

    def test_monto_con_bs_sin_monto_keyword(self):
        texto = "Se debitó Bs. 1500,00 de su cuenta"
        resultado = _extraer_con_regex(texto)
        assert resultado["monto_detectado"] == pytest.approx(1500.0)

    def test_fecha_anio_2_digitos(self):
        # Fallback: dd/mm/yy asume siglo 20xx
        texto = "Fecha 15/03/24 Referencia 123456789"
        resultado = _extraer_con_regex(texto)
        assert resultado["fecha_operacion"] == "2024-03-15"

    def test_texto_vacio(self):
        resultado = _extraer_con_regex("")
        assert resultado["banco_origen"] == "Desconocido"
        assert resultado["numero_referencia"] is None
        assert resultado["monto_detectado"] is None