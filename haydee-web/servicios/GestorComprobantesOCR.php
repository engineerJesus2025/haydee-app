<?php
namespace haydee\servicios;

use haydee\ayuda\GestorImagenes;
use haydee\modelo\ComprobanteOCR;
use haydee\modelo\Banco;
use ZipArchive;

/**
 * Servicio de orquestación: filesystem (staging, sidecar, ZIP) + coordinación.
 */
class GestorComprobantesOCR
{
    private const STAGING_CARPETA = 'comprobantes/staging';
    private const FINAL_CARPETA   = 'comprobantes';
    private const EXT_VALIDAS     = ['jpg','jpeg','png','webp'];
    // STAGING (durante procesarPeticion)

    /**
     * Mueve el tmp upload a staging, escribe sidecar JSON y devuelve hash.
     * Devuelve null si falla (no bloquea el flujo OCR — solo pierde persistencia).
     */
    public static function guardarEnStaging(
        string $rutaTmp,
        string $nombreOriginal,
        array $datosOCR,
        array $contexto
    ): ?string {
        if (!is_file($rutaTmp)) {
            error_log("GestorComprobantesOCR: tmp no existe ($rutaTmp)");
            return null;
        }

        $hash = hash_file('sha256', $rutaTmp);
        if ($hash === false) {
            error_log('ComprobantesOCR: fallo hash_file');
            return null;
        }

        $ext = strtolower(pathinfo($nombreOriginal, PATHINFO_EXTENSION));
        if (!in_array($ext, self::EXT_VALIDAS, true)) {
            $ext = 'jpg';
        }

        $rutaStagingImg = GestorImagenes::getRutaCompleta($hash . '.' . $ext, self::STAGING_CARPETA);
        $rutaStagingJs  = GestorImagenes::getRutaCompleta($hash . '.json', self::STAGING_CARPETA);

        $dir = dirname($rutaStagingImg);
        if (!is_dir($dir) && !mkdir($dir, 0777, true)) {
            error_log("GestorComprobantesOCR: no se pudo crear $dir");
            return null;
        }

        if (!@rename($rutaTmp, $rutaStagingImg)) {
            error_log("GestorComprobantesOCR: rename falló ($rutaTmp → $rutaStagingImg)");
            return null;
        }

        $sidecar = [
            'datos'           => $datosOCR['datos']          ?? [],
            'metadatos'       => $datosOCR['metadatos']      ?? [],
            'analisis_fraude' => $datosOCR['analisis_fraude'] ?? null,
            'contexto'        => $contexto,
            'imagen_ext'      => $ext,
            'timestamp'       => time(),
        ];
        if (file_put_contents(
            $rutaStagingJs,
            json_encode($sidecar, JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION)
        ) === false) {
            error_log("GestorComprobantesOCR: no se pudo escribir sidecar $rutaStagingJs");
            return null;
        }

        return $hash;
    }

    // PERSISTENCIA (al confirmar el pago)

    /**
     * Persiste el comprobante confirmado. Coordina: lee sidecar, mueve archivo,
     * delega el INSERT al modelo.
     */
    public static function persistirConfirmado(
        string $origenTipo,
        int $origenId,
        string $hash,
        array $datosConfirmados,
        int $adminId
    ): ?int {
        if (!preg_match('/^[a-f0-9]{64}$/', $hash)) {
            error_log("GestorComprobantesOCR: hash inválido ($hash)");
            return null;
        }

        $rutaStagingJs = GestorImagenes::getRutaCompleta($hash . '.json', self::STAGING_CARPETA);
        if (!is_file($rutaStagingJs)) {
            error_log("GestorComprobantesOCR: sidecar no encontrado (staging expirado?) hash=$hash");
            return null;
        }
        $sidecar = json_decode((string) file_get_contents($rutaStagingJs), true);
        if (!is_array($sidecar)) {
            error_log("GestorComprobantesOCR: sidecar corrupto hash=$hash");
            return null;
        }

        $ext            = $sidecar['imagen_ext'] ?? 'jpg';
        $rutaStagingImg = GestorImagenes::getRutaCompleta($hash . '.' . $ext, self::STAGING_CARPETA);
        if (!is_file($rutaStagingImg)) {
            error_log("GestorComprobantesOCR: imagen staging no encontrada hash=$hash");
            return null;
        }

        // Mover archivo al destino final
        $subcarpeta   = self::FINAL_CARPETA . '/' . date('Y/m');
        $nombreImg    = $hash . '.' . $ext;
        $rutaFinalImg = GestorImagenes::getRutaCompleta($nombreImg, $subcarpeta);
        $dirFinal     = dirname($rutaFinalImg);

        if (!is_dir($dirFinal) && !mkdir($dirFinal, 0777, true)) {
            error_log("GestorComprobantesOCR: no se pudo crear $dirFinal");
            return null;
        }
        if (!@rename($rutaStagingImg, $rutaFinalImg)) {
            error_log("GestorComprobantesOCR: rename falló ($rutaStagingImg → $rutaFinalImg)");
            return null;
        }

        // INSERT al modelo
        try {
            $modelo = new ComprobanteOCR();
            $modelo->set_imagen_hash($hash);
            $modelo->set_imagen_path($subcarpeta . '/' . $nombreImg);
            $modelo->set_origen_tipo($origenTipo);
            $origenTipo === 'pago'
                ? $modelo->set_id_pago($origenId)
                : $modelo->set_id_gasto($origenId);
            $modelo->set_datos_ocr($sidecar['datos'] ?? []);
            $modelo->set_datos_confirmados_por_admin($datosConfirmados);
            $modelo->set_analisis_fraude($sidecar['analisis_fraude'] ?? null);
            $modelo->set_metadatos($sidecar['metadatos'] ?? []);
            $modelo->set_admin_id($adminId);

            $resultado = $modelo->realizar_consulta('persistir');
        } catch (\Throwable $e) {
            // Rollback best-effort: si el INSERT falla, devolvemos el archivo a staging
            @rename($rutaFinalImg, $rutaStagingImg);
            throw $e;
        }

        // Cleanup sidecar
        @unlink($rutaStagingJs);

        return $resultado['id'] ?? null;
    }

    /**
     * Extrae los datos que el admin confirmó para el diff.
     * El admin confirma vía el form de pago; el primer renglón corresponde
     * al comprobante escaneado (los demás son abonos adicionales).
     */
    public static function extraerConfirmadosDesdeDetalles(array $detalle, array $post, string $origenTipo = 'pago'): array
    {
        if ($origenTipo === 'gasto') {
            return [
                'numero_referencia' => $detalle['referencia']    ?? null,
                'monto'             => isset($detalle['monto'])  ? (float) $detalle['monto'] : null,
                'fecha_operacion'   => $detalle['fecha_detalle'] ?? null,
                'banco_id'          => null, // gastos no tiene banco emisor directo
                'banco_codigo'      => null,
                'cuenta_id'         => isset($detalle['cuenta_id']) ? (int) $detalle['cuenta_id'] : null,
                'apartamento_id'    => null,
                'mensualidad_id'    => null,
                'telefono_origen'   => null,
                'cedula_origen'     => null,
            ];
        }

        // pago (default) — versión actual
        $bancoId = isset($detalle['banco_id']) ? (int) $detalle['banco_id'] : null;
        return [
            'numero_referencia' => $detalle['referencia']  ?? null,
            'monto'             => isset($detalle['monto']) ? (float) $detalle['monto'] : null,
            'fecha_operacion'   => $detalle['fecha_pago']  ?? null,
            'banco_id'          => $bancoId,
            'banco_codigo'      => self::resolverCodigoBanco($bancoId),
            'cuenta_id'         => isset($detalle['cuenta_id']) ? (int) $detalle['cuenta_id'] : null,
            'apartamento_id'    => isset($post['apartamento_id']) ? (int) $post['apartamento_id'] : null,
            'mensualidad_id'    => isset($post['mensualidad_id']) ? (int) $post['mensualidad_id'] : null,
            'telefono_origen'   => null,
            'cedula_origen'     => null,
        ];
    }

    // LIMPIEZA (cron)

    /**
     * Limpieza detallada de staging. Devuelve métricas + listado.
     */
    public static function limpiarStagingDetallado(int $horasMax = 24, bool $dryRun = false): array
    {
        $dir = dirname(GestorImagenes::getRutaCompleta('x.json', self::STAGING_CARPETA));

        $resultado = [
            'archivos'        => [],
            'borrados'        => 0,
            'bytes_liberados' => 0,
            'errores'         => [],
            'dry_run'         => $dryRun,
        ];

        if (!is_dir($dir)) {
            return $resultado;
        }

        $limite = time() - ($horasMax * 3600);
        $ahora  = time();

        foreach (glob($dir . DIRECTORY_SEPARATOR . '*.json') ?: [] as $json) {
            $mtime = @filemtime($json);
            if ($mtime === false || $mtime >= $limite) continue;

            $base     = substr($json, 0, -5); // sin .json
            $hermanos = glob($base . '.*') ?: [];
            if (!in_array($json, $hermanos, true)) $hermanos[] = $json;

            foreach ($hermanos as $f) {
                $bytes = @filesize($f) ?: 0;
                $resultado['archivos'][] = [
                    'path'       => $f,
                    'bytes'      => $bytes,
                    'edad_horas' => round(($ahora - $mtime) / 3600, 1),
                ];
                $resultado['bytes_liberados'] += $bytes;

                if (!$dryRun) {
                    if (@unlink($f)) {
                        $resultado['borrados']++;
                    } else {
                        $resultado['errores'][] = "No se pudo borrar: {$f}";
                    }
                }
            }
        }

        return $resultado;
    }

    /**
     * Compatibilidad con llamadas antiguas. Preferir limpiarStagingDetallado().
     */
    public static function limpiarStagingAntiguo(int $horasMax = 24): int
    {
        return self::limpiarStagingDetallado($horasMax, false)['borrados'];
    }

    /**
     * imágenes en comprobantes/YYYY/MM/ sin fila en comprobantes_ocr.
     * Solo LECTURA. Filtrar por edad mínima (default 7d) para dar margen
     * a confirmaciones tardías (usuario con form abierto >24h).
     */
    public static function detectarOrphanFiles(int $diasMinimos = 7): array
    {
        $base = dirname(GestorImagenes::getRutaCompleta('x.jpg', self::FINAL_CARPETA));
        if (!is_dir($base)) return [];

        // 1. Cargar paths registrados
        $modelo = new ComprobanteOCR();
        $pathsRegistrados = array_flip($modelo->listarPathsRegistrados());

        // 2. Recorrer FS y comparar
        $limite   = time() - ($diasMinimos * 86400);
        $huerfanos = [];

        $it = new \RecursiveIteratorIterator(
            new \RecursiveDirectoryIterator($base, \FilesystemIterator::SKIP_DOTS)
        );

        foreach ($it as $fileInfo) {
            if (!$fileInfo->isFile()) continue;
            if (!in_array(strtolower($fileInfo->getExtension()), self::EXT_VALIDAS, true)) continue;
            if ($fileInfo->getMTime() >= $limite) continue;

            $rel = self::pathRelativoComprobantes($fileInfo->getPathname());
            if ($rel === null || isset($pathsRegistrados[$rel])) continue;

            $huerfanos[] = [
                'path'  => $fileInfo->getPathname(),
                'rel'   => $rel,
                'bytes' => $fileInfo->getSize(),
                'mtime' => $fileInfo->getMTime(),
            ];
        }

        return $huerfanos;
    }

    /**
     * FASE 3: filas de comprobantes_ocr cuyo archivo físico no existe.
     * Solo LECTURA. Nunca se borran filas — el corpus se preserva.
     */
    public static function detectarOrphanRecords(): array
    {
        $modelo = new ComprobanteOCR();
        $filas  = $modelo->listarTodosConPath();

        $huerfanos = [];
        foreach ($filas as $f) {
            $abs = GestorImagenes::getRutaCompleta(
                basename($f['imagen_path']),
                dirname($f['imagen_path'])
            );
            if (!is_file($abs)) {
                $huerfanos[] = [
                    'id'           => (int) $f['id'],
                    'imagen_hash'  => $f['imagen_hash'],
                    'imagen_path'  => $f['imagen_path'],
                ];
            }
        }

        return $huerfanos;
    }

    /**
     * Convierte path absoluto → path relativo a recursos/img/
     * Ej: /var/www/haydee/recursos/img/comprobantes/2026/11/abc.jpg
     *     → comprobantes/2026/11/abc.jpg
     */
    private static function pathRelativoComprobantes(string $absoluto): ?string
    {
        $baseComprobantes = dirname(GestorImagenes::getRutaCompleta('x.jpg', self::FINAL_CARPETA));
        $padreImg         = dirname($baseComprobantes);

        $norm = fn($p) => str_replace('\\', '/', $p);
        $absN   = $norm($absoluto);
        $padreN = $norm($padreImg);

        if (strpos($absN, $padreN . '/') !== 0) {
            return null;
        }

        return substr($absN, strlen($padreN) + 1);
    }

    // EXPORT (endpoint)

    /**
     * Genera ZIP en temp y devuelve su path absoluto.
     */
    public static function exportarZip(string $desde, string $hasta): string
    {
        // Validación de negocio (delegada al modelo)
        $rango = ComprobanteOCR::validarRangoFechas($desde, $hasta);

        // Consulta (delegada al modelo)
        $modelo = new ComprobanteOCR();
        $registros = $modelo->consultarParaExport($rango['desde_dt'], $rango['hasta_dt']);

        // ZIP
        $zipPath = tempnam(sys_get_temp_dir(), 'haydee_reentrenamiento_') . '.zip';
        $zip = new ZipArchive();
        if ($zip->open($zipPath, ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) {
            throw new \RuntimeException("No se pudo crear ZIP en $zipPath");
        }

        $groundTruth = [];
        $incluidas = $faltantes = $conDiff = 0;

        foreach ($registros as $r) {
            $abs = GestorImagenes::getRutaCompleta(
                basename($r['imagen_path']),
                dirname($r['imagen_path'])
            );

            $ext = pathinfo($r['imagen_path'], PATHINFO_EXTENSION);
            $imgEntry = 'imagenes/' . $r['imagen_hash'] . '.' . $ext;

            if (is_file($abs)) {
                $zip->addFile($abs, $imgEntry);
                $incluidas++;
            } else {
                $faltantes++;
                $imgEntry = null;
            }

            $ocr    = json_decode($r['datos_ocr'], true) ?: [];
            $confRaw = json_decode($r['datos_confirmados_por_admin'] ?? '', true) ?: [];
            $conf   = $confRaw['datos'] ?? [];
            $diff   = $confRaw['diff']  ?? [];
            if (!empty($diff)) $conDiff++;

            $groundTruth[] = [
                'id'                => (int) $r['id'],
                'imagen'            => $imgEntry,
                'origen_tipo'       => $r['origen_tipo'],
                'id_pago'           => $r['id_pago']  !== null ? (int) $r['id_pago']  : null,
                'id_gasto'          => $r['id_gasto'] !== null ? (int) $r['id_gasto'] : null,
                'datos_ocr'         => $ocr,
                'datos_confirmados' => $conf,
                'diff'              => $diff,
                'analisis_fraude'   => json_decode($r['analisis_fraude'] ?? '', true),
                'metadatos'         => json_decode($r['metadatos'] ?? '', true),
                'admin_id'          => (int) $r['admin_id'],
                'timestamp'         => $r['timestamp'],
            ];
        }

        $zip->addFromString('ground_truth.json', json_encode($groundTruth, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE));

        $manifest = [
            'version'            => '1.0',
            'generado'           => date('c'),
            'rango'              => ['desde' => $desde, 'hasta' => $hasta],
            'total_registros'    => count($registros),
            'registros_con_diff' => $conDiff,
            'imagenes_incluidas' => $incluidas,
            'imagenes_faltantes' => $faltantes,
        ];
        $zip->addFromString('manifest.json', json_encode($manifest, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE));
        $zip->addFromString('README.txt', self::readmeExport());
        $zip->close();

        return $zipPath;
    }

    private static function readmeExport(): string
    {
        return "Export de reentrenamiento — Condonomio Haydee\n"
             . "================================================\n\n"
             . "Contenido:\n"
             . "  - ground_truth.json : registros con datos_ocr, datos_confirmados, diff, origen_tipo, analisis_fraude\n"
             . "  - imagenes/<hash>.<ext> : comprobantes confirmados\n"
             . "  - manifest.json : totales y metadatos\n\n"
             . "Uso:\n"
             . "  - diff no vacío → dataset de correcciones (mayor señal de reentrenamiento)\n"
             . "  - diff vacío → dataset de aciertos (mantener distribución)\n"
             . "  - origen_tipo permite filtrar por módulo (pagos vs gastos)\n";
    }

    private function now(): string { return date('Y-m-d H:i:s'); }

    // ─────────────────────────────────────────────────────────
    // HELPERS
    // ─────────────────────────────────────────────────────────

    private static function resolverCodigoBanco(?int $bancoId): ?string
    {
        if (!$bancoId) return null;
        try {
            $modelo = new Banco();
            $modelo->set_id_banco($bancoId);
            $r = $modelo->realizar_consulta('consultar_banco');
            return $r['datos']['codigo'] ?? null;
        } catch (\Throwable $e) {
            return null;
        }
    }
}