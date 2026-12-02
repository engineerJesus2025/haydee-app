<?php
declare(strict_types=1);

namespace haydee\tests;

use PHPUnit\Framework\TestCase;
use haydee\servicios\GestorComprobantesOCR;
use haydee\modelo\ComprobanteOCR;
use haydee\excepciones\NegocioException;
use haydee\ayuda\GestorImagenes;

/**
 * Tests para GestorComprobantesOCR (servicio) y ComprobanteOCR (modelo).
 *
 * Cubre sin BD:
 *   - calcularDiff             (estático, modelo ComprobanteOCR)
 *   - validarRangoFechas       (estático, modelo ComprobanteOCR)
 *   - _persistir validaciones  (modelo ComprobanteOCR, antes del get_conex)
 *   - guardarEnStaging         (filesystem, servicio GestorComprobantesOCR)
 *   - limpiarStagingAntiguo    (filesystem, servicio GestorComprobantesOCR)
 *   - persistirConfirmado      (paths de error previos a BD, servicio GestorComprobantesOCR)
 *   - exportarZip              (validación previa a BD, servicio GestorComprobantesOCR)
 */
class GestorComprobantesOCRTest extends TestCase
{
    private array $archivosTemporales = [];

    private array $archivosStaging = [];
    private string $errorLogOriginal = '';
    private string $errorLogTemp    = '';
    
    protected function setUp(): void
    {
        date_default_timezone_set('UTC');

        // Silenciar error_log() durante tests
        $this->errorLogOriginal = (string) ini_get('error_log');
        $this->errorLogTemp = tempnam(sys_get_temp_dir(), 'phpunit_err_') ?: '';
        if ($this->errorLogTemp !== '') {
            ini_set('error_log', $this->errorLogTemp);
        }

        $stagingDir = dirname(GestorImagenes::getRutaCompleta('x.json', 'comprobantes/staging'));
        if (!is_dir($stagingDir)) {
            mkdir($stagingDir, 0777, true);
        }
    }

    protected function tearDown(): void
    {
        foreach ($this->archivosStaging as $f) @unlink($f);
        foreach ($this->archivosTemporales as $f) @unlink($f);
        $this->archivosStaging = [];
        $this->archivosTemporales = [];

        if ($this->errorLogTemp !== '' && is_file($this->errorLogTemp)) {
            @unlink($this->errorLogTemp);
        }
        ini_set('error_log', $this->errorLogOriginal);
    }

    // =========================================================
    // [MODELO] ComprobanteOCR::calcularDiff (estático)
    // =========================================================

    public function test_calcularDiff_sinDiferencias_retornaVacio(): void
    {
        $ocr = [
            'numero_referencia' => '123456789',
            'monto_detectado'   => 1500.0,
            'fecha_operacion'   => '2026-11-25',
            'banco_origen'      => '0102',
            'telefono_origen'   => null,
            'cedula_origen'     => null,
        ];
        $admin = [
            'numero_referencia' => '123456789',
            'monto'             => 1500.0,
            'fecha_operacion'   => '2026-11-25',
            'banco_codigo'      => '0102',
            'telefono_origen'   => null,
            'cedula_origen'     => null,
        ];

        $this->assertSame([], ComprobanteOCR::calcularDiff($ocr, $admin));
    }

    public function test_calcularDiff_detectaMontoCorregido(): void
    {
        $diff = ComprobanteOCR::calcularDiff(
            ['monto_detectado' => 1500.00],
            ['monto'           => 1580.00]
        );

        $this->assertArrayHasKey('monto_detectado', $diff);
        $this->assertSame(1500.00, $diff['monto_detectado']['ocr']);
        $this->assertSame(1580.00, $diff['monto_detectado']['admin']);
    }

    public function test_calcularDiff_detectaReferenciaCorregida(): void
    {
        $diff = ComprobanteOCR::calcularDiff(
            ['numero_referencia' => '111'],
            ['numero_referencia' => '222']
        );

        $this->assertArrayHasKey('numero_referencia', $diff);
    }

    public function test_calcularDiff_soloUnLadoTieneValor(): void
    {
        $diff = ComprobanteOCR::calcularDiff(
            ['monto_detectado' => 100.0],
            ['monto'           => null]
        );

        $this->assertArrayHasKey('monto_detectado', $diff);
        $this->assertSame(100.0, $diff['monto_detectado']['ocr']);
        $this->assertNull($diff['monto_detectado']['admin']);
    }

    public function test_calcularDiff_intVsStringMismoValor_noEsDiff(): void
    {
        $diff = ComprobanteOCR::calcularDiff(
            ['monto_detectado' => 100],
            ['monto'           => "100"]
        );
        $this->assertArrayNotHasKey('monto_detectado', $diff);
    }

    public function test_calcularDiff_intVsStringDistintoValor_esDiff(): void
    {
        $diff = ComprobanteOCR::calcularDiff(
            ['monto_detectado' => 100],
            ['monto'           => "100.50"]
        );
        $this->assertArrayHasKey('monto_detectado', $diff);
    }

    public function test_calcularDiff_mapeaBancoOrigenABancoCodigo(): void
    {
        $diff = ComprobanteOCR::calcularDiff(
            ['banco_origen' => '0102'],
            ['banco_codigo' => '0105']
        );

        $this->assertArrayHasKey('banco_origen', $diff);
        $this->assertSame('0102', $diff['banco_origen']['ocr']);
        $this->assertSame('0105', $diff['banco_origen']['admin']);
    }

    // =========================================================
    // [MODELO] ComprobanteOCR::validarRangoFechas (estático)
    // =========================================================

    public function test_validarRangoFechas_rangoValido_retornaDiasCorrectos(): void
    {
        $rango = ComprobanteOCR::validarRangoFechas('2026-01-15', '2026-01-20');

        $this->assertSame('2026-01-15 00:00:00', $rango['desde_dt']);
        $this->assertSame('2026-01-20 23:59:59', $rango['hasta_dt']);
    }

    public function test_validarRangoFechas_mismoDia_esValido(): void
    {
        $rango = ComprobanteOCR::validarRangoFechas('2026-06-01', '2026-06-01');

        $this->assertSame('2026-06-01 00:00:00', $rango['desde_dt']);
        $this->assertSame('2026-06-01 23:59:59', $rango['hasta_dt']);
    }

    public function test_validarRangoFechas_formatoInvalido_lanzaExcepcion(): void
    {
        $this->expectException(NegocioException::class);
        $this->expectExceptionMessageMatches('/Fechas inválidas/');

        ComprobanteOCR::validarRangoFechas('not-a-date', '2026-01-01');
    }

    public function test_validarRangoFechas_desdeMayorQueHasta_lanzaExcepcion(): void
    {
        $this->expectException(NegocioException::class);
        $this->expectExceptionMessageMatches('/posterior/');

        ComprobanteOCR::validarRangoFechas('2026-12-31', '2026-01-01');
    }

    public function test_validarRangoFechas_masDeUnAnio_lanzaExcepcion(): void
    {
        $this->expectException(NegocioException::class);
        $this->expectExceptionMessageMatches('/máximo es de 1 año/');

        ComprobanteOCR::validarRangoFechas('2025-01-01', '2026-06-01');
    }

    public function test_validarRangoFechas_exactamenteUnAnio_esValido(): void
    {
        // 2025-01-01 → 2026-01-01 = 365 días < 366 → OK
        $rango = ComprobanteOCR::validarRangoFechas('2025-01-01', '2026-01-01');

        $this->assertArrayHasKey('desde_dt', $rango);
        $this->assertArrayHasKey('hasta_dt', $rango);
    }

    // =========================================================
    // [MODELO] ComprobanteOCR::_persistir — validaciones (antes de BD)
    // =========================================================

    public function test_persistir_rechazaOrigenInvalido(): void
    {
        $this->expectException(NegocioException::class);
        $this->expectExceptionMessageMatches('/origen_tipo inválido/');

        $m = new ComprobanteOCR();
        $m->set_imagen_hash(str_repeat('a', 64));
        $m->set_origen_tipo('otro');
        $m->set_admin_id(1);
        $m->realizar_consulta('persistir');
    }

    public function test_persistir_rechazaPagoSinIdPago(): void
    {
        $this->expectException(NegocioException::class);
        $this->expectExceptionMessageMatches('/requiere id_pago/');

        $m = new ComprobanteOCR();
        $m->set_imagen_hash(str_repeat('a', 64));
        $m->set_origen_tipo('pago');
        $m->set_admin_id(1);
        // sin id_pago
        $m->realizar_consulta('persistir');
    }

    public function test_persistir_rechazaGastoSinIdGasto(): void
    {
        $this->expectException(NegocioException::class);
        $this->expectExceptionMessageMatches('/requiere id_gasto/');

        $m = new ComprobanteOCR();
        $m->set_imagen_hash(str_repeat('a', 64));
        $m->set_origen_tipo('gasto');
        $m->set_admin_id(1);
        // sin id_gasto
        $m->realizar_consulta('persistir');
    }

    public function test_persistir_rechazaPagoConAmbosIdsSeteados(): void
    {
        $this->expectException(NegocioException::class);
        $this->expectExceptionMessageMatches('/requiere id_pago/');

        $m = new ComprobanteOCR();
        $m->set_imagen_hash(str_repeat('a', 64));
        $m->set_origen_tipo('pago');
        $m->set_id_pago(1);
        $m->set_id_gasto(1); // no debe estar
        $m->set_admin_id(1);
        $m->realizar_consulta('persistir');
    }

    public function test_persistir_rechazaHashInvalido(): void
    {
        $this->expectException(NegocioException::class);
        $this->expectExceptionMessageMatches('/SHA256/');

        $m = new ComprobanteOCR();
        $m->set_imagen_hash('no-es-hash');
        $m->set_origen_tipo('pago');
        $m->set_id_pago(1);
        $m->set_admin_id(1);
        $m->realizar_consulta('persistir');
    }

    public function test_persistir_rechazaAdminIdCero(): void
    {
        $this->expectException(NegocioException::class);
        $this->expectExceptionMessageMatches('/admin_id es obligatorio/');

        $m = new ComprobanteOCR();
        $m->set_imagen_hash(str_repeat('a', 64));
        $m->set_origen_tipo('pago');
        $m->set_id_pago(1);
        $m->set_admin_id(0);
        $m->realizar_consulta('persistir');
    }

    // =========================================================
    // [SERVICIO] GestorComprobantesOCR::guardarEnStaging (filesystem)
    // =========================================================

    public function test_guardarEnStaging_archivoValido_creaImagenYSidecar(): void
    {
        $contenido = 'fake-img-' . bin2hex(random_bytes(8));
        $tmp = $this->crearArchivoTemporal($contenido);
        $hashEsperado = hash('sha256', $contenido);

        $hash = GestorComprobantesOCR::guardarEnStaging(
            $tmp,
            'capture.jpg',
            [
                'datos'           => ['monto_detectado' => 100.0],
                'metadatos'       => ['confianza' => 95],
                'analisis_fraude' => ['nivel_riesgo' => 'BAJO'],
            ],
            ['cuota_esperada' => 100.0]
        );

        $this->assertSame($hashEsperado, $hash);

        $rutaImg  = GestorImagenes::getRutaCompleta($hash . '.jpg',  'comprobantes/staging');
        $rutaJson = GestorImagenes::getRutaCompleta($hash . '.json', 'comprobantes/staging');
        $this->archivosStaging[] = $rutaImg;
        $this->archivosStaging[] = $rutaJson;

        $this->assertFileExists($rutaImg);
        $this->assertFileExists($rutaJson);
        $this->assertFileDoesNotExist($tmp, 'tmp original debe haberse movido (rename)');

        $sidecar = json_decode(file_get_contents($rutaJson), true);
        $this->assertSame(100.0, $sidecar['datos']['monto_detectado']);
        $this->assertSame('jpg', $sidecar['imagen_ext']);
        $this->assertArrayHasKey('timestamp', $sidecar);
        $this->assertSame(['cuota_esperada' => 100.0], $sidecar['contexto']);
    }

    public function test_guardarEnStaging_extensionMayuscula_seNormaliza(): void
    {
        $contenido = 'fake-png-' . bin2hex(random_bytes(8));
        $tmp = $this->crearArchivoTemporal($contenido);
        $hash = hash('sha256', $contenido);

        GestorComprobantesOCR::guardarEnStaging($tmp, 'capture.PNG', [], []);

        $rutaImg  = GestorImagenes::getRutaCompleta($hash . '.png',  'comprobantes/staging');
        $rutaJson = GestorImagenes::getRutaCompleta($hash . '.json', 'comprobantes/staging');
        $this->archivosStaging[] = $rutaImg;
        $this->archivosStaging[] = $rutaJson;

        $this->assertFileExists($rutaImg);

        $sidecar = json_decode(file_get_contents($rutaJson), true);
        $this->assertSame('png', $sidecar['imagen_ext']);
    }

    public function test_guardarEnStaging_extensionInvalida_caeAJpg(): void
    {
        $contenido = 'fake-exe-' . bin2hex(random_bytes(8));
        $tmp = $this->crearArchivoTemporal($contenido);
        $hash = hash('sha256', $contenido);

        GestorComprobantesOCR::guardarEnStaging($tmp, 'malware.exe', [], []);

        $rutaImg  = GestorImagenes::getRutaCompleta($hash . '.jpg',  'comprobantes/staging');
        $rutaJson = GestorImagenes::getRutaCompleta($hash . '.json', 'comprobantes/staging');
        $this->archivosStaging[] = $rutaImg;
        $this->archivosStaging[] = $rutaJson;

        $this->assertFileExists($rutaImg);

        $sidecar = json_decode(file_get_contents($rutaJson), true);
        $this->assertSame('jpg', $sidecar['imagen_ext']);
    }

    public function test_guardarEnStaging_archivoInexistente_retornaNull(): void
    {
        $hash = GestorComprobantesOCR::guardarEnStaging(
            '/ruta/inexistente_' . bin2hex(random_bytes(8)) . '.jpg',
            'x.jpg',
            [],
            []
        );

        $this->assertNull($hash);
    }

    public function test_guardarEnStaging_mismoContenido_mismoHash(): void
    {
        $contenido = 'same-' . bin2hex(random_bytes(8));
        $tmp1 = $this->crearArchivoTemporal($contenido);
        $tmp2 = $this->crearArchivoTemporal($contenido);

        $h1 = GestorComprobantesOCR::guardarEnStaging($tmp1, 'a.jpg', [], []);
        $h2 = GestorComprobantesOCR::guardarEnStaging($tmp2, 'b.jpg', [], []);

        $this->assertSame($h1, $h2);

        $this->archivosStaging[] = GestorImagenes::getRutaCompleta($h1 . '.jpg',  'comprobantes/staging');
        $this->archivosStaging[] = GestorImagenes::getRutaCompleta($h1 . '.json', 'comprobantes/staging');
    }

    // =========================================================
    // [SERVICIO] GestorComprobantesOCR::limpiarStagingAntiguo (filesystem)
    // =========================================================

    public function test_limpiarStagingAntiguo_archivosRecientes_noSeBorran(): void
    {
        $contenido = 'reciente-' . bin2hex(random_bytes(8));
        $tmp = $this->crearArchivoTemporal($contenido);
        $hash = hash('sha256', $contenido);
        GestorComprobantesOCR::guardarEnStaging($tmp, 'x.jpg', [], []);

        $rutaImg  = GestorImagenes::getRutaCompleta($hash . '.jpg',  'comprobantes/staging');
        $rutaJson = GestorImagenes::getRutaCompleta($hash . '.json', 'comprobantes/staging');
        $this->archivosStaging[] = $rutaImg;
        $this->archivosStaging[] = $rutaJson;

        GestorComprobantesOCR::limpiarStagingAntiguo(24);

        $this->assertFileExists($rutaImg);
        $this->assertFileExists($rutaJson);
    }

    public function test_limpiarStagingAntiguo_archivosViejos_seBorranConSuSidecar(): void
    {
        $contenido = 'viejo-' . bin2hex(random_bytes(8));
        $tmp = $this->crearArchivoTemporal($contenido);
        $hash = hash('sha256', $contenido);
        GestorComprobantesOCR::guardarEnStaging($tmp, 'x.jpg', [], []);

        $rutaImg  = GestorImagenes::getRutaCompleta($hash . '.jpg',  'comprobantes/staging');
        $rutaJson = GestorImagenes::getRutaCompleta($hash . '.json', 'comprobantes/staging');

        // Envejecemos mtime: 48h atrás
        $viejo = time() - (48 * 3600);
        touch($rutaJson, $viejo);
        touch($rutaImg,  $viejo);

        $borrados = GestorComprobantesOCR::limpiarStagingAntiguo(24);

        $this->assertGreaterThanOrEqual(1, $borrados);
        $this->assertFileDoesNotExist($rutaJson);
        $this->assertFileDoesNotExist($rutaImg);
    }

    public function test_limpiarStagingAntiguo_mixto_soloBorraLosViejos(): void
    {
        $tmpViejo = $this->crearArchivoTemporal('v-' . bin2hex(random_bytes(8)));
        $tmpNuevo = $this->crearArchivoTemporal('n-' . bin2hex(random_bytes(8)));

        $hashViejo = GestorComprobantesOCR::guardarEnStaging($tmpViejo, 'a.jpg', [], []);
        $hashNuevo = GestorComprobantesOCR::guardarEnStaging($tmpNuevo, 'b.jpg', [], []);

        $rutaViejaImg  = GestorImagenes::getRutaCompleta($hashViejo . '.jpg',  'comprobantes/staging');
        $rutaViejaJson = GestorImagenes::getRutaCompleta($hashViejo . '.json', 'comprobantes/staging');
        $rutaNuevaImg  = GestorImagenes::getRutaCompleta($hashNuevo . '.jpg',  'comprobantes/staging');
        $rutaNuevaJson = GestorImagenes::getRutaCompleta($hashNuevo . '.json', 'comprobantes/staging');

        $this->archivosStaging[] = $rutaNuevaImg;
        $this->archivosStaging[] = $rutaNuevaJson;

        $viejo = time() - (48 * 3600);
        touch($rutaViejaJson, $viejo);
        touch($rutaViejaImg,  $viejo);

        GestorComprobantesOCR::limpiarStagingAntiguo(24);

        $this->assertFileDoesNotExist($rutaViejaJson);
        $this->assertFileDoesNotExist($rutaViejaImg);
        $this->assertFileExists($rutaNuevaImg);
        $this->assertFileExists($rutaNuevaJson);
    }

    // =========================================================
    // [SERVICIO] GestorComprobantesOCR::persistirConfirmado — paths de error
    // =========================================================

    public function test_persistirConfirmado_hashInvalido_retornaNull(): void
    {
        $r = GestorComprobantesOCR::persistirConfirmado(
            'pago', 1, 'short_hash', ['monto' => 100], 1
        );

        $this->assertNull($r);
    }

    public function test_persistirConfirmado_sidecarInexistente_retornaNull(): void
    {
        $hashFalso = hash('sha256', 'no-existe-' . bin2hex(random_bytes(8)));

        $r = GestorComprobantesOCR::persistirConfirmado(
            'pago', 1, $hashFalso, ['monto' => 100], 1
        );

        $this->assertNull($r);
    }

    public function test_persistirConfirmado_imagenHermanaInexistente_retornaNull(): void
    {
        $hash = hash('sha256', 'sin-img-' . bin2hex(random_bytes(8)));
        $rutaJson = GestorImagenes::getRutaCompleta($hash . '.json', 'comprobantes/staging');
        file_put_contents($rutaJson, json_encode(['imagen_ext' => 'jpg', 'datos' => []]));
        $this->archivosStaging[] = $rutaJson;

        $r = GestorComprobantesOCR::persistirConfirmado(
            'pago', 1, $hash, ['monto' => 100], 1
        );

        $this->assertNull($r);
    }

    public function test_persistirConfirmado_sidecarCorrupto_retornaNull(): void
    {
        $hash = hash('sha256', 'corrupto-' . bin2hex(random_bytes(8)));
        $rutaJson = GestorImagenes::getRutaCompleta($hash . '.json', 'comprobantes/staging');
        $rutaImg  = GestorImagenes::getRutaCompleta($hash . '.jpg',  'comprobantes/staging');
        file_put_contents($rutaJson, 'esto-no-es-json{{{');
        file_put_contents($rutaImg,  'bytes');
        $this->archivosStaging[] = $rutaJson;
        $this->archivosStaging[] = $rutaImg;

        $r = GestorComprobantesOCR::persistirConfirmado(
            'pago', 1, $hash, ['monto' => 100], 1
        );

        $this->assertNull($r);
    }

    // =========================================================
    // [SERVICIO] GestorComprobantesOCR::exportarZip — validación previa
    // =========================================================

    public function test_exportarZip_rangoInvertido_lanzaExcepcionAntesDeBD(): void
    {
        $this->expectException(NegocioException::class);
        $this->expectExceptionMessageMatches('/posterior/');

        GestorComprobantesOCR::exportarZip('2026-12-31', '2026-01-01');
    }

    public function test_exportarZip_rangoMayorAUnAnio_lanzaExcepcionAntesDeBD(): void
    {
        $this->expectException(NegocioException::class);
        $this->expectExceptionMessageMatches('/máximo es de 1 año/');

        GestorComprobantesOCR::exportarZip('2024-01-01', '2026-06-01');
    }

    public function test_exportarZip_fechasInvalidas_lanzaExcepcionAntesDeBD(): void
    {
        $this->expectException(NegocioException::class);
        $this->expectExceptionMessageMatches('/Fechas inválidas/');

        GestorComprobantesOCR::exportarZip('foo', 'bar');
    }

    // =========================================================
    // TESTS DE INTEGRACIÓN — requieren BD de prueba
    // =========================================================
    // Cuando configures haydee_db_test + bootstrap condicional, descomentá.

    public function test_persistirConfirmado_exito_persisteEnBD(): void
    {
        $this->markTestSkipped('Requiere BD de prueba (haydee_db_test)');
        // 1. Crear pago dummy en `pagos`
        // 2. GestorComprobantesOCR::guardarEnStaging con contenido único
        // 3. GestorComprobantesOCR::persistirConfirmado('pago', $idPago, $hash, [...], $adminId)
        // 4. SELECT * FROM comprobantes_ocr WHERE imagen_hash = $hash
        // 5. assertSame($idPago, $row['id_pago'])
        // 6. assertSame('pago', $row['origen_tipo'])
        // 7. assertFileExists(final)
    }

    public function test_persistirConfirmado_hashDuplicado_idempotente(): void
    {
        $this->markTestSkipped('Requiere BD de prueba');
        // Mismo hash 2 veces → 1 fila, sin excepción
    }

    public function test_persistirConfirmado_pagoEliminado_idPagoSetNull(): void
    {
        $this->markTestSkipped('Requiere BD de prueba');
        // DELETE FROM pagos WHERE id_pago = X
        // SELECT id_pago FROM comprobantes_ocr WHERE imagen_hash = $hash → NULL
        // La fila de comprobantes_ocr persiste (corpus de entrenamiento intacto)
    }

    public function test_exportarZip_generaZipConGroundTruth(): void
    {
        $this->markTestSkipped('Requiere BD de prueba + registros existentes');
        // Crear 2 comprobantes con datos conocidos
        // GestorComprobantesOCR::exportarZip → abrir ZIP → verificar ground_truth.json + manifest + imagenes/
    }

    // =========================================================
    // Helpers
    // =========================================================

    private function crearArchivoTemporal(string $contenido): string
    {
        $path = tempnam(sys_get_temp_dir(), 'ocr_test_');
        if ($path === false) {
            $this->fail('No se pudo crear archivo temporal');
        }
        file_put_contents($path, $contenido);
        $this->archivosTemporales[] = $path;
        return $path;
    }
}