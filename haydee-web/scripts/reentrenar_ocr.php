#!/usr/bin/env php
<?php
declare(strict_types=1);

/**
 * SISTEMA CONDOMINIOS HAYDEE - REENTRENAMIENTO TRIMESTRAL DEL MODELO OCR
 *
 * Exporta los comprobantes confirmados del trimestre vencido (imágenes +
 * ground_truth.json), los envía al microservicio FastAPI (/v1/reentrenar)
 * y monitorea el gate champion/challenger hasta finalizar.
 *
 * Uso:
 *   php reentrenar_ocr.php                     # trimestre anterior completo
 *   php reentrenar_ocr.php --dry-run           # genera y valida el ZIP sin enviar
 *   php reentrenar_ocr.php --desde=2026-01-01 --hasta=2026-12-01
 *   php reentrenar_ocr.php --version=v2026Q4   # etiqueta custom del modelo
 *   php reentrenar_ocr.php --force             # fuerza promoción (bootstrap inicial)
 *   php reentrenar_ocr.php --no-wait           # envía el ZIP y sale sin esperar polling
 *   php reentrenar_ocr.php --quiet             # sin output a consola
 *   php reentrenar_ocr.php --help
 *
 * Cron sugerido (día 1 de cada trimestre a las 3:00 AM):
 *   0 3 1 1,4,7,10 * php /ruta/proyecto/scripts/reentrenar_ocr.php --quiet > /dev/null 2>&1
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit("Acceso denegado: este script solo puede ejecutarse desde CLI/crontab.\n");
}

require_once __DIR__ . '/../vendor/autoload.php';
if (!defined('ROOT_PATH')) {
    require_once __DIR__ . '/../config/config.php';
}

use haydee\modelo\ComprobanteOCR;
use haydee\servicios\ComprobantesOCR;

// ---------- Parseo de argumentos ----------

$opciones = getopt('', [
    'desde:',
    'hasta:',
    'version:',
    'force',
    'dry-run',
    'no-wait',
    'quiet',
    'help',
]);

if (isset($opciones['help'])) {
    $help = <<<TXT
    Uso: php reentrenar_ocr.php [opciones]
      --desde=YYYY-MM-DD    Fecha inicial (default: inicio del trimestre anterior)
      --hasta=YYYY-MM-DD    Fecha final   (default: fin del trimestre anterior)
      --version=ETIQUETA    Etiqueta de versión (default: vYYYYQN del trimestre)
      --force               Fuerza promoción del challenger (solo bootstrap inicial)
      --dry-run             Genera y valida el ZIP localmente sin enviarlo a la API
      --no-wait             Envía el paquete (HTTP 202) y termina sin hacer polling
      --quiet               Sin output a consola
      --help                Esta ayuda

    TXT;
    echo $help;
    exit(0);
}

$dryRun       = isset($opciones['dry-run']);
$forcePromote = isset($opciones['force']);
$noWait       = isset($opciones['no-wait']);
$quiet        = isset($opciones['quiet']);

// ---------- Constantes de red ----------

const INTERVALO_POLLING_SEG = 10;
const TIMEOUT_POLLING_SEG   = 900; // 15 min máximo esperando entrenamiento
const MAX_INTENTOS_WAKEUP   = 4;   // Reintentos para despertar contenedor dormido

// ---------- Paths (misma convención que limpieza_ocr.php) ----------

$logDir = ROOT_PATH . DIRECTORY_SEPARATOR . 'Backups' . DIRECTORY_SEPARATOR;
if (!is_dir($logDir)) {
    mkdir($logDir, 0777, true);
}

$logFile     = $logDir . 'estado_reentrenamiento_ocr.txt';
$lockFile    = $logDir . '.reentrenamiento_ocr.lock';
$successFile = $logDir . '.reentrenamiento_ocr.ultimo_exito';

// ---------- Lockfile ----------

$lockHandle = @fopen($lockFile, 'c');
if (!$lockHandle || !flock($lockHandle, LOCK_EX | LOCK_NB)) {
    fwrite(STDERR, "[ABORT] Ya hay un reentrenamiento en ejecución.\n");
    exit(1);
}

// ---------- Output ----------

if (!$quiet) {
    ob_start();
}

function log_line(string $msg): void
{
    if (empty($GLOBALS['quiet'])) {
        echo $msg . "\n";
    }
}

$exito_total = true;
$t_inicio    = microtime(true);
$zipPath     = null;

$trimestrePrevio = calcularTrimestreAnterior();
$desde   = $opciones['desde']   ?? $trimestrePrevio['desde'];
$hasta   = $opciones['hasta']   ?? $trimestrePrevio['hasta'];
$version = $opciones['version'] ?? $trimestrePrevio['version'];

log_line("=== REENTRENAMIENTO OCR — " . date('Y-m-d H:i:s') . " ===");
log_line("Modo: " . ($dryRun ? 'DRY-RUN (sin enviar)' : 'REAL'));
log_line("Versión objetivo: {$version}");
log_line("Rango analizado: {$desde} → {$hasta}");
if ($forcePromote) {
    log_line("Gate champion/challenger: FORZADO (--force)");
}

try {
    // ---------- FASE 1: Validación y generación del paquete ZIP ----------

    log_line("");
    log_line("--- FASE 1: Exportación de dataset y comprobantes ---");

    ComprobanteOCR::validarRangoFechas($desde, $hasta);

    $zipPath = ComprobantesOCR::exportarZip($desde, $hasta);
    if (!is_file($zipPath)) {
        throw new RuntimeException("exportarZip() no generó el archivo esperado en: {$zipPath}");
    }

    $manifest          = leerManifestDesdeZip($zipPath);
    $totalRegistros    = (int) ($manifest['total_registros'] ?? 0);
    $imagenesIncluidas = (int) ($manifest['imagenes_incluidas'] ?? 0);
    $imagenesFaltantes = (int) ($manifest['imagenes_faltantes'] ?? 0);
    $conDiff           = (int) ($manifest['registros_con_diff'] ?? 0);
    $pesoKb            = round(filesize($zipPath) / 1024, 1);

    log_line(sprintf(
        "[OK] ZIP generado: %s (%.1f KB)",
        basename($zipPath),
        $pesoKb
    ));
    log_line(sprintf(
        "[RESUMEN] %d registros | %d imágenes incluidas | %d faltantes | %d con correcciones (diff)",
        $totalRegistros,
        $imagenesIncluidas,
        $imagenesFaltantes,
        $conDiff
    ));

    if ($imagenesIncluidas === 0) {
        log_line("[INFO] Sin comprobantes físicos en el rango indicado. Se omite el envío.");
    } elseif ($dryRun) {
        log_line("[INFO] Modo --dry-run activo. Paquete validado correctamente; no se envió a la API.");
    } else {
        // ---------- FASE 2: Envío al microservicio ----------

        log_line("");
        log_line("--- FASE 2: Envío al microservicio inteligente ---");

        if (!defined('HAYDEE_API_KEY') || HAYDEE_API_KEY === '') {
            throw new RuntimeException('Constante HAYDEE_API_KEY no está configurada.');
        }

        $endpoints = resolverEndpointsMicroservicio();
        log_line("[INFO] Endpoint destino: {$endpoints['reentrenar']}");

        despertarMicroservicio($endpoints['health']);
        log_line("[OK] Microservicio activo (/health -> 200).");

        $respuestaInicio = enviarZipReentrenamiento(
            $endpoints['reentrenar'],
            HAYDEE_API_KEY,
            $zipPath,
            $version,
            $forcePromote
        );

        log_line("[OK] Paquete aceptado (HTTP 202): " . ($respuestaInicio['mensaje'] ?? 'Iniciado'));

        // ---------- FASE 3: Monitoreo y resultados del gate ----------

        log_line("");
        log_line("--- FASE 3: Evaluación y promoción champion/challenger ---");

        if ($noWait) {
            log_line("[INFO] Modo --no-wait activo. Consultar progreso en: {$endpoints['estado']}");
        } else {
            $estadoFinal = esperarFinalizacion($endpoints['estado'], HAYDEE_API_KEY);

            if (($estadoFinal['estado'] ?? '') !== 'completado') {
                $detalle = $estadoFinal['detalle_error'] ?? json_encode($estadoFinal, JSON_UNESCAPED_UNICODE);
                throw new RuntimeException("El reentrenamiento falló en el microservicio: {$detalle}");
            }

            $stats = $estadoFinal['dataset'] ?? [];
            log_line(sprintf(
                "[DATASET] Histórico total: %d imágenes | Nuevas OCR: %d | Actualizadas GT: %d | Candidatos: %d",
                (int) ($stats['total_historico'] ?? 0),
                (int) ($stats['nuevas_procesadas_ocr'] ?? 0),
                (int) ($stats['actualizadas_gt'] ?? 0),
                (int) ($estadoFinal['total_candidatos'] ?? 0)
            ));

            registrarResultadosGate($estadoFinal);
        }
    }
} catch (Throwable $t) {
    log_line("[ERROR FATAL] " . $t->getMessage());
    $exito_total = false;
} finally {
    if ($zipPath !== null && is_file($zipPath)) {
        @unlink($zipPath);
    }
}

// ---------- Fin ----------

$duracion = round(microtime(true) - $t_inicio, 2);
log_line("");
log_line("=== FIN — {$duracion}s — " . ($exito_total ? 'OK' : 'CON ERRORES') . " ===");

$salida = $quiet ? '' : ob_get_clean();

// ---------- Log persistente ----------

$fechaUltimo = file_exists($successFile) ? file_get_contents($successFile) : 'Nunca';
if ($exito_total) {
    $fechaUltimo = date('Y-m-d H:i:s');
    file_put_contents($successFile, $fechaUltimo);
}

$reporte  = "========================================================\n";
$reporte .= "REPORTE DE REENTRENAMIENTO OCR - CONDOMINIOS HAYDEE\n";
$reporte .= "========================================================\n";
$reporte .= "ÚLTIMO REENTRENAMIENTO EXITOSO: {$fechaUltimo}\n";
$reporte .= "--------------------------------------------------------\n";
$reporte .= "BITÁCORA (" . date('Y-m-d H:i:s') . "):\n";
$reporte .= str_replace(["\r\n", "\r"], "\n", $salida ?: '(modo quiet)');

@file_put_contents($logFile, $reporte);

if (!$quiet) {
    echo $reporte;
}

flock($lockHandle, LOCK_UN);
fclose($lockHandle);

exit($exito_total ? 0 : 1);

// ===========================================================================
// FUNCIONES AUXILIARES
// ===========================================================================

function calcularTrimestreAnterior(?DateTimeImmutable $referencia = null): array
{
    $hoy  = $referencia ?? new DateTimeImmutable('now');
    $anio = (int) $hoy->format('Y');
    $mes  = (int) $hoy->format('n');

    $trimestreActual = (int) ceil($mes / 3);
    $trimestrePrevio = $trimestreActual - 1;
    $anioPrevio      = $anio;

    if ($trimestrePrevio === 0) {
        $trimestrePrevio = 4;
        $anioPrevio--;
    }

    $mesInicio = ($trimestrePrevio - 1) * 3 + 1;
    $mesFin    = $trimestrePrevio * 3;

    $fechaDesde = sprintf('%04d-%02d-01', $anioPrevio, $mesInicio);
    $ultimoDia  = (new DateTimeImmutable(sprintf('%04d-%02d-01', $anioPrevio, $mesFin)))->format('t');
    $fechaHasta = sprintf('%04d-%02d-%s', $anioPrevio, $mesFin, $ultimoDia);

    return [
        'desde'   => $fechaDesde,
        'hasta'   => $fechaHasta,
        'version' => sprintf('v%04dQ%d', $anioPrevio, $trimestrePrevio),
    ];
}

function leerManifestDesdeZip(string $zipPath): array
{
    $zip = new ZipArchive();
    if ($zip->open($zipPath) !== true) {
        throw new RuntimeException("No se pudo abrir el ZIP para leer manifest.json: {$zipPath}");
    }

    $contenido = $zip->getFromName('manifest.json');
    $zip->close();

    if ($contenido === false) {
        throw new RuntimeException('El ZIP generado no contiene manifest.json.');
    }

    $datos = json_decode($contenido, true);
    if (!is_array($datos)) {
        throw new RuntimeException('manifest.json inválido dentro del ZIP.');
    }

    return $datos;
}

function resolverEndpointsMicroservicio(): array
{
    if (defined('HAYDEE_REENTRENAR_URL') && HAYDEE_REENTRENAR_URL !== '') {
        $baseReentrenar = rtrim(HAYDEE_REENTRENAR_URL, '/');
        $baseRaiz = preg_replace('#/v1/reentrenar$#', '', $baseReentrenar);
        return [
            'reentrenar' => $baseReentrenar,
            'estado'     => $baseReentrenar . '/estado',
            'health'     => $baseRaiz . '/health',
        ];
    }

    if (!defined('HAYDEE_OCR_URL') || HAYDEE_OCR_URL === '') {
        throw new RuntimeException('Ni HAYDEE_REENTRENAR_URL ni HAYDEE_OCR_URL están configuradas.');
    }

    $baseRaiz = preg_replace('#/v1/ocr/?$#', '', rtrim(HAYDEE_OCR_URL, '/'));

    return [
        'reentrenar' => $baseRaiz . '/v1/reentrenar',
        'estado'     => $baseRaiz . '/v1/reentrenar/estado',
        'health'     => $baseRaiz . '/health',
    ];
}

function despertarMicroservicio(string $urlHealth): void
{
    for ($intento = 1; $intento <= MAX_INTENTOS_WAKEUP; $intento++) {
        $ch = curl_init($urlHealth);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_TIMEOUT        => 25,
        ]);
        curl_exec($ch);
        $codigoHttp = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        if ($codigoHttp === 200) {
            return;
        }

        log_line("[WARN] Contenedor no responde en /health (HTTP {$codigoHttp}, intento {$intento}/" . MAX_INTENTOS_WAKEUP . '). Esperando 15s...');
        sleep(15);
    }

    throw new RuntimeException("El microservicio no respondió en {$urlHealth} tras " . MAX_INTENTOS_WAKEUP . ' intentos.');
}

function enviarZipReentrenamiento(
    string $url,
    string $apiKey,
    string $zipPath,
    string $version,
    bool $forcePromote
): array {
    $postFields = [
        'file'          => new CURLFile($zipPath, 'application/zip', "reentrenamiento_{$version}.zip"),
        'version'       => $version,
        'force_promote' => $forcePromote ? 'true' : 'false',
    ];

    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_POST           => true,
        CURLOPT_POSTFIELDS     => $postFields,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 15,
        CURLOPT_TIMEOUT        => 120,
        CURLOPT_HTTPHEADER     => ['X-API-Key: ' . $apiKey],
    ]);

    $respuesta  = curl_exec($ch);
    $codigoHttp = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $errorCurl  = curl_error($ch);
    curl_close($ch);

    if ($errorCurl !== '') {
        throw new RuntimeException("Error cURL enviando paquete: {$errorCurl}");
    }

    $datos = json_decode((string) $respuesta, true);

    if ($codigoHttp === 409) {
        throw new RuntimeException('409 Conflict: ya existe un reentrenamiento en curso en el microservicio.');
    }

    if ($codigoHttp !== 202 || !is_array($datos)) {
        throw new RuntimeException("Respuesta inesperada de /v1/reentrenar (HTTP {$codigoHttp}): {$respuesta}");
    }

    return $datos;
}

function esperarFinalizacion(string $urlEstado, string $apiKey): array
{
    $inicio = time();

    while ((time() - $inicio) < TIMEOUT_POLLING_SEG) {
        sleep(INTERVALO_POLLING_SEG);

        $ch = curl_init($urlEstado);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_TIMEOUT        => 20,
            CURLOPT_HTTPHEADER     => ['X-API-Key: ' . $apiKey],
        ]);

        $respuesta  = curl_exec($ch);
        $codigoHttp = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $errorCurl  = curl_error($ch);
        curl_close($ch);

        if ($errorCurl !== '' || $codigoHttp !== 200) {
            log_line("[WARN] Fallo temporal consultando estado (HTTP {$codigoHttp}). Reintentando...");
            continue;
        }

        $datos = json_decode((string) $respuesta, true);
        if (!is_array($datos)) {
            continue;
        }

        $estado      = $datos['estado'] ?? 'desconocido';
        $enEjecucion = (bool) ($datos['en_ejecucion'] ?? false);

        if (!$enEjecucion && in_array($estado, ['completado', 'error'], true)) {
            return $datos;
        }

        $transcurrido = time() - $inicio;
        log_line("[INFO] Entrenamiento en curso ({$estado}, {$transcurrido}s)...");
    }

    throw new RuntimeException('Timeout esperando finalización del reentrenamiento (' . TIMEOUT_POLLING_SEG . 's).');
}

function registrarResultadosGate(array $estadoFinal): void
{
    $resultados = $estadoFinal['resultados'] ?? [];
    foreach ($resultados as $campo => $info) {
        $accion = $info['gate']['accion'] ?? ($info['accion'] ?? 'N/A');
        $modelo = $info['mejor_cv_modelo'] ?? '-';
        $cvAcc  = isset($info['mejor_cv_acc']) ? round($info['mejor_cv_acc'] * 100, 2) . '%' : '-';
        $delta  = isset($info['gate']['delta_accuracy'])
            ? sprintf('%+.2f%%', $info['gate']['delta_accuracy'] * 100)
            : 'N/A';

        log_line(sprintf(
            "  [%s] accion=%s | mejor_cv=%s (%s) | delta_holdout=%s",
            $campo,
            $accion,
            $modelo,
            $cvAcc,
            $delta
        ));

        if (isset($info['gate_mlp'])) {
            $accionMlp = $info['gate_mlp']['accion'] ?? 'N/A';
            $deltaMlp  = isset($info['gate_mlp']['delta_accuracy'])
                ? sprintf('%+.2f%%', $info['gate_mlp']['delta_accuracy'] * 100)
                : 'N/A';
            log_line(sprintf(
                "  [%s_mlp] accion=%s | delta_holdout=%s",
                $campo,
                $accionMlp,
                $deltaMlp
            ));
        }
    }
}