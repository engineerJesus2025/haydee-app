<?php
/**
 * SISTEMA CONDOMINIOS HAYDEE - LIMPIEZA PERIÓDICA DE STAGING OCR
 *
 * Limpia archivos temporales del pipeline OCR (staging/) y reporta
 * huérfanos entre filesystem y BD. El corpus confirmado
 * (recursos/img/comprobantes/YYYY/MM/) NUNCA se borra sin --purgar-huerfanos.
 *
 * Uso:
 *   php limpieza_ocr.php                     # staging > 24h + reporte
 *   php limpieza_ocr.php --dry-run           # solo reporte (NO borra nada)
 *   php limpieza_ocr.php --horas=12          # retención custom
 *   php limpieza_ocr.php --purgar-huerfanos  # borra huérfanos > 7d en comprobantes/
 *   php limpieza_ocr.php --quiet             # sin output a consola
 *   php limpieza_ocr.php --help
 *
 * Cron sugerido (cada hora):
 *   0 * * * * php /ruta/proyecto/cron/limpieza_ocr.php --quiet > /dev/null 2>&1
 */

require_once __DIR__ . '/../vendor/autoload.php';
if (!defined('ROOT_PATH')) {
    require_once __DIR__ . '/../config/config.php';
}

use haydee\servicios\ComprobantesOCR;

// ---------- Parseo de argumentos ----------

$opciones = getopt('', ['dry-run', 'horas::', 'purgar-huerfanos', 'quiet', 'help']);

if (isset($opciones['help'])) {
    $help = <<<TXT
    Uso: php limpieza_ocr.php [opciones]
      --dry-run             No borra nada, solo reporta
      --horas=N             Retención en horas (default: 24)
      --purgar-huerfanos    Borra huérfanos > 7 días en comprobantes/YYYY/MM/
      --quiet               Sin output a consola
      --help                Esta ayuda

    TXT;
    echo $help;
    exit(0);
}

$dryRun   = isset($opciones['dry-run']);
$purgar   = isset($opciones['purgar-huerfanos']);
$quiet    = isset($opciones['quiet']);
$horasMax = isset($opciones['horas']) ? max(1, (int) $opciones['horas']) : 24;

// ---------- Paths ----------

$logDir = ROOT_PATH . DIRECTORY_SEPARATOR . 'Backups' . DIRECTORY_SEPARATOR;
if (!is_dir($logDir)) mkdir($logDir, 0777, true);

$logFile     = $logDir . 'estado_limpieza_ocr.txt';
$lockFile    = $logDir . '.limpieza_ocr.lock';
$successFile = $logDir . '.limpieza_ocr.ultimo_exito';

// ---------- Lockfile ----------

$lockHandle = @fopen($lockFile, 'c');
if (!$lockHandle || !flock($lockHandle, LOCK_EX | LOCK_NB)) {
    fwrite(STDERR, "[ABORT] Ya hay una limpieza en ejecución.\n");
    exit(1);
}

// ---------- Output ----------

if (!$quiet) ob_start();

function log_line(string $msg): void {
    if (empty($GLOBALS['quiet'])) echo $msg . "\n";
}

$exito_total = true;
$t_inicio    = microtime(true);

log_line("=== LIMPIEZA OCR — " . date('Y-m-d H:i:s') . " ===");
log_line("Modo: " . ($dryRun ? 'DRY-RUN (sin borrar)' : 'REAL'));
log_line("Retención staging: {$horasMax}h");
log_line("Purgar huérfanos: " . ($purgar ? 'SÍ' : 'NO (solo reporte)'));

// ---------- FASE 1: Staging ----------

log_line("");
log_line("--- FASE 1: Limpieza de staging ---");

try {
    $st = ComprobantesOCR::limpiarStagingDetallado($horasMax, $dryRun);

    if (empty($st['archivos'])) {
        log_line("[OK] Sin archivos en staging con edad > {$horasMax}h.");
    } else {
        foreach ($st['archivos'] as $a) {
            log_line(sprintf(
                "[%s] %s (%.1fh, %.1f KB)",
                $dryRun ? 'WOULD-DELETE' : 'DELETE',
                basename($a['path']),
                $a['edad_horas'],
                $a['bytes'] / 1024
            ));
        }
        log_line(sprintf(
            "[RESUMEN] %s %d archivos (%.2f MB %s)",
            $dryRun ? 'Se borrarían' : 'Borrados',
            $dryRun ? count($st['archivos']) : $st['borrados'],
            $st['bytes_liberados'] / 1048576,
            $dryRun ? 'liberables' : 'liberados'
        ));

        foreach ($st['errores'] as $err) {
            log_line("[ERROR] {$err}");
            $exito_total = false;
        }
    }
} catch (Throwable $t) {
    log_line("[ERROR FATAL] Staging: " . $t->getMessage());
    $exito_total = false;
}

// ---------- FASE 2: Huérfanos FS (archivos sin fila BD) ----------

log_line("");
log_line("--- FASE 2: Huérfanos en comprobantes/YYYY/MM/ (archivo sin fila BD) ---");

try {
    $orphanFiles = ComprobantesOCR::detectarOrphanFiles(7);

    if (empty($orphanFiles)) {
        log_line("[OK] Sin imágenes huérfanas > 7d.");
    } else {
        $bytesTotal = 0;
        foreach ($orphanFiles as $of) {
            $bytesTotal += $of['bytes'];
            $edadDias = round((time() - $of['mtime']) / 86400, 1);
            log_line(sprintf(
                "[ORPHAN] %s (%.1f KB, %.1fd)",
                $of['rel'],
                $of['bytes'] / 1024,
                $edadDias
            ));

            if ($purgar && !$dryRun) {
                if (@unlink($of['path'])) {
                    log_line("  → [DELETE] borrado");
                } else {
                    log_line("  → [ERROR] no se pudo borrar");
                    $exito_total = false;
                }
            }
        }
        log_line(sprintf(
            "[RESUMEN] %d archivos huérfanos (%.2f MB)",
            count($orphanFiles),
            $bytesTotal / 1048576
        ));
        if (!$purgar && !$dryRun) {
            log_line("[INFO] Re-ejecutar con --purgar-huerfanos para borrarlos.");
        }
    }
} catch (Throwable $t) {
    log_line("[ERROR] Detección huérfanos FS: " . $t->getMessage());
    $exito_total = false;
}

// ---------- FASE 3: Huérfanos BD (fila sin archivo) ----------

log_line("");
log_line("--- FASE 3: Huérfanos en BD (fila sin archivo) ---");

try {
    $orphanRecords = ComprobantesOCR::detectarOrphanRecords();

    if (empty($orphanRecords)) {
        log_line("[OK] Todas las filas tienen su imagen.");
    } else {
        foreach ($orphanRecords as $or) {
            log_line(sprintf(
                "[ORPHAN] id=%d hash=%s… path=%s",
                $or['id'],
                substr($or['imagen_hash'], 0, 12),
                $or['imagen_path']
            ));
        }
        log_line("[RESUMEN] " . count($orphanRecords) . " filas sin archivo.");
        log_line("[INFO] NO se borran (corpus de entrenamiento). Revisar backup/restore.");
    }
} catch (Throwable $t) {
    log_line("[ERROR] Detección huérfanos BD: " . $t->getMessage());
    $exito_total = false;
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
$reporte .= "REPORTE DE LIMPIEZA OCR - CONDOMINIOS HAYDEE\n";
$reporte .= "========================================================\n";
$reporte .= "ÚLTIMA LIMPIEZA EXITOSA: {$fechaUltimo}\n";
$reporte .= "--------------------------------------------------------\n";
$reporte .= "BITÁCORA (" . date('Y-m-d H:i:s') . "):\n";
$reporte .= str_replace(["\r\n", "\r"], "\n", $salida ?: '(modo quiet)');

@file_put_contents($logFile, $reporte);

if (!$quiet) echo $reporte;

flock($lockHandle, LOCK_UN);
fclose($lockHandle);

exit($exito_total ? 0 : 1);