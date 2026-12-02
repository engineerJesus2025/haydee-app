<?php
/**
 * SISTEMA CONDOMINIOS HAYDEE - RESPALDO AUTOMATIZADO HÍBRIDO BCP
 * alwaysdata (privilegios ALL solo por-DB).
 */

require_once __DIR__ . '/../vendor/autoload.php';
if (!defined('DB_HOST')) {
    require_once __DIR__ . '/../config/config.php';
}

// ---------- Utilidades ----------

function getMysqldumpPath() {
    if (defined('MYSQLDUMP_PATH') && MYSQLDUMP_PATH !== '') return MYSQLDUMP_PATH;
    return (ENTORNO === 'local') ? '"C:\xampp\mysql\bin\mysqldump.exe"' : 'mysqldump';
}

function getBackupDir() {
    return ROOT_PATH . DIRECTORY_SEPARATOR . 'Backups' . DIRECTORY_SEPARATOR;
}

function passwordArg(string $pass): string {
    return $pass !== '' ? '--password=' . escapeshellarg($pass) : '';
}

function comprimirSql(string $origen, string $destino): bool {
    $fpOut = @gzopen($destino, 'wb9');
    $fpIn  = @fopen($origen, 'rb');
    if (!$fpOut || !$fpIn) {
        if ($fpOut) gzclose($fpOut);
        if ($fpIn)  fclose($fpIn);
        return false;
    }
    while (!feof($fpIn)) gzwrite($fpOut, fread($fpIn, 1024 * 512));
    fclose($fpIn);
    gzclose($fpOut);
    @unlink($origen);
    return true;
}

function ejecutarGarbageCollector(string $dir, int $diasMaximos = 7): void {
    $limite = time() - ($diasMaximos * 86400);
    foreach (glob($dir . '*.sql.gz') as $f) {
        if (filemtime($f) < $limite) { @unlink($f); echo "[LIMPIEZA] SQL obsoleto: " . basename($f) . "\n"; }
    }
    foreach (glob($dir . 'mysql-bin.0*') as $f) {
        if (filemtime($f) < $limite) { @unlink($f); echo "[LIMPIEZA] Binlog obsoleto: " . basename($f) . "\n"; }
    }
}

// ---------- Lockfile ----------

$backup_dir = getBackupDir();
if (!is_dir($backup_dir)) mkdir($backup_dir, 0777, true);

$lockHandle = @fopen($backup_dir . '.backup.lock', 'c');
if (!$lockHandle || !flock($lockHandle, LOCK_EX | LOCK_NB)) {
    fwrite(STDERR, "[ABORT] Ya hay un respaldo en ejecución.\n");
    exit(1);
}

// ---------- Configuración ----------

$db_host = DB_HOST;
$db_user = DB_BACKUP_USER !== '' ? DB_BACKUP_USER : DB_USER;   // fallback (tu caso)
$db_pass = DB_BACKUP_PASS !== '' ? DB_BACKUP_PASS : DB_PASS;
$databases = array_values(array_filter([DB_NAME, DB_SECURITY]));
$mysqldump_path = getMysqldumpPath();
$passArg = passwordArg($db_pass);

if ($db_user === '') {
    fwrite(STDERR, "[ERROR FATAL] DB_BACKUP_USER y DB_USER vacíos. Revisa el .env.\n");
    exit(1);
}

// ---------- Monitoreo ----------

ob_start();
$exito_total = true;

echo "=== INICIANDO PLAN DE CONTINUIDAD DE NEGOCIO (BCP) ===\n";
echo "Entorno: " . strtoupper(ENTORNO) . "\n";
echo "Host MySQL: {$db_host}\n";
echo "Usuario backup: {$db_user}" . (DB_BACKUP_USER === '' ? " (fallback DB_USER)" : "") . "\n";

$dia_semana = (int) date('N');
$fecha_hoy  = date('Y-m-d');
$timestamp  = date('Y-m-d_H-i-s');
$esViernes  = ($dia_semana === 5);

// ---------- Conexión + detección de privilegios ----------

$pdo = null;
$globalAll = $globalReload = $globalProcess = false;

try {
    $pdo = new PDO(
        "mysql:host={$db_host};charset=utf8mb4",
        $db_user, $db_pass,
        [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]
    );

    try {
        $grants = $pdo->query("SHOW GRANTS FOR CURRENT_USER()")->fetchAll(PDO::FETCH_COLUMN);
        foreach ($grants as $linea) {
            if (!preg_match('/^GRANT (.+?) ON \*\.\*/i', $linea, $m)) continue;
            $privs = strtoupper($m[1]);
            if (strpos($privs, 'ALL PRIVILEGES') !== false) $globalAll = true;
            if (preg_match('/\bRELOAD\b/',  $privs)) $globalReload  = true;
            if (preg_match('/\bPROCESS\b/', $privs)) $globalProcess = true;
        }
    } catch (Throwable $t) {
        echo "[AVISO] No se pudieron leer privilegios: " . $t->getMessage() . "\n";
    }

    echo "Privilegios globales: "
        . ($globalAll     ? "ALL "     : "")
        . ($globalReload  ? "RELOAD "  : "")
        . ($globalProcess ? "PROCESS " : "")
        . (($globalAll || $globalReload || $globalProcess) ? "" : "(solo por-DB)")
        . "\n";

} catch (PDOException $e) {
    $exito_total = false;
    echo "[ERROR FATAL] No se pudo conectar al motor para backups: " . $e->getMessage() . "\n";
}

// ---------- Flags de mysqldump ----------

$dumpFlagsBase       = '--opt --single-transaction --triggers --no-tablespaces';
$dumpFlagsExtendidos = $dumpFlagsBase . ' --routines --events';

// ---------- Configuración por base ----------
$configDbs = [
    DB_NAME => [
        'tablas_incrementales' => ['detalles_pagos', 'detalles_gastos', 'movimientos_caja'],
    ],
    DB_SECURITY => [
        'tablas_incrementales' => [],
    ],
];

// ---------- Bucle principal ----------

if ($exito_total) {
    foreach ($databases as $db) {
        echo "\nProcesando Base de Datos: {$db}\n";

        $filename = $backup_dir . "backup_{$db}_{$timestamp}_AUTOMATICO.sql";
        $output = [];
        $ret = -1;

        if (ENTORNO === 'local') {

            if ($esViernes) {
                echo "[LOCAL - VIERNES] Respaldo TOTAL...\n";
                $cmd = sprintf(
                    '%s --host=%s --user=%s %s %s --databases %s > %s 2>&1',
                    $mysqldump_path, escapeshellarg($db_host), escapeshellarg($db_user),
                    $passArg, $dumpFlagsExtendidos, escapeshellarg($db), escapeshellarg($filename)
                );
                exec($cmd, $output, $ret);

                if ($ret === 0) {
                    echo "[LOCAL] Purgando binlogs antiguos...\n";
                    try { $pdo->exec("PURGE BINARY LOGS BEFORE DATE_SUB(NOW(), INTERVAL 7 DAY)"); }
                    catch (Throwable $t) { echo "[AVISO] PURGE BINARY LOGS falló: " . $t->getMessage() . "\n"; }
                }
            } else {
                echo "[LOCAL - DIARIO] FLUSH LOGS + copia de binlogs...\n";
                try {
                    $pdo->exec("FLUSH LOGS");
                    $dataDir = 'C:\\xampp\\mysql\\data\\';
                    exec('copy ' . escapeshellarg($dataDir . 'mysql-bin.0*') . ' '
                        . escapeshellarg($backup_dir) . ' >NUL 2>&1', $c, $r);
                    echo ($r === 0) ? "[LOCAL] Binlogs copiados.\n"
                                    : "[AVISO] No se pudieron copiar binlogs.\n";
                } catch (Throwable $t) {
                    echo "[AVISO] FLUSH LOGS falló: " . $t->getMessage() . "\n";
                }
                continue;
            }

        } else { // HOST

            if ($esViernes) {
                echo "[HOST - VIERNES] Respaldo TOTAL...\n";
                $cmd = sprintf(
                    '%s --host=%s --user=%s %s %s --databases %s > %s 2>&1',
                    $mysqldump_path, escapeshellarg($db_host), escapeshellarg($db_user),
                    $passArg, $dumpFlagsExtendidos, escapeshellarg($db), escapeshellarg($filename)
                );
                exec($cmd, $output, $ret);

                if ($ret !== 0) {
                    echo "[RETRY] Reintentando sin --routines --events...\n";
                    @unlink($filename);
                    $cmd = sprintf(
                        '%s --host=%s --user=%s %s %s --databases %s > %s 2>&1',
                        $mysqldump_path, escapeshellarg($db_host), escapeshellarg($db_user),
                        $passArg, $dumpFlagsBase, escapeshellarg($db), escapeshellarg($filename)
                    );
                    exec($cmd, $output, $ret);
                }
            } else {
                $tablas = $configDbs[$db]['tablas_incrementales'] ?? [];

                if (empty($tablas)) {
                    // Sin tablas incrementales → full dump diario (DB pequeña)
                    echo "[HOST - DIARIO] Sin tablas incrementales, full dump diario...\n";
                    $cmd = sprintf(
                        '%s --host=%s --user=%s %s %s --databases %s > %s 2>&1',
                        $mysqldump_path, escapeshellarg($db_host), escapeshellarg($db_user),
                        $passArg, $dumpFlagsExtendidos, escapeshellarg($db), escapeshellarg($filename)
                    );
                    exec($cmd, $output, $ret);

                    if ($ret !== 0) {
                        echo "[RETRY] Reintentando sin --routines --events...\n";
                        @unlink($filename);
                        $cmd = sprintf(
                            '%s --host=%s --user=%s %s %s --databases %s > %s 2>&1',
                            $mysqldump_path, escapeshellarg($db_host), escapeshellarg($db_user),
                            $passArg, $dumpFlagsBase, escapeshellarg($db), escapeshellarg($filename)
                        );
                        exec($cmd, $output, $ret);
                    }
                } else {
                    echo "[HOST - DIARIO] Dump parcial de tablas transaccionales...\n";

                    file_put_contents($filename,
                        "/* CONDOMINIOS HAYDEE - RESPALDO PARCIAL {$fecha_hoy} */\n\n");

                    // funciona tanto con DATE como con DATETIME
                    $fechaDesde = $fecha_hoy;
                    $fechaHasta = date('Y-m-d', strtotime($fecha_hoy . ' +1 day'));

                    $ret = 0;
                    foreach ($tablas as $tabla) {
                        echo "[PARCIAL] {$tabla}...\n";
                        // OJO orden de redirecciones: 2>&1 1>>archivo
                        $cmd = sprintf(
                            '%s --host=%s --user=%s %s --no-create-info --skip-add-drop-table --replace --no-tablespaces %s %s --where=%s 2>&1 1>> %s',
                            $mysqldump_path, escapeshellarg($db_host), escapeshellarg($db_user),
                            $passArg, escapeshellarg($db), escapeshellarg($tabla),
                            escapeshellarg("fecha >= '{$fechaDesde}' AND fecha < '{$fechaHasta}'"),
                            escapeshellarg($filename)
                        );
                        exec($cmd, $outTabla, $retTabla);
                        if ($retTabla !== 0) {
                            $ret = $retTabla;
                            $detalle = trim(implode(' | ', $outTabla));
                            // exit 6 = tabla inexistente: distinguirlo de otros errores
                            $significado = ($retTabla === 6)
                                ? "tabla no existe en {$db}"
                                : "ver detalle";
                            echo "[ERROR] {$tabla} (código {$retTabla}, {$significado}): {$detalle}\n";
                        }
                    }
                }
            }
        }

        // ---------- Compresión ----------
        if ($ret === 0 && file_exists($filename) && filesize($filename) > 0) {
            echo "[SISTEMA] Comprimiendo " . basename($filename) . "...\n";
            $gz = $filename . '.gz';
            if (comprimirSql($filename, $gz)) {
                $kb = round(filesize($gz) / 1024, 1);
                echo "[OK] " . basename($gz) . " ({$kb} KB)\n";
            } else {
                $exito_total = false;
                echo "[ERROR] No se pudo comprimir.\n";
            }
        } else {
            $exito_total = false;
            echo "[ERROR] Falló la generación del SQL (código {$ret}).\n";
            if (!empty($output)) echo "Detalle: " . implode("\n", $output) . "\n";
            @unlink($filename);
        }
    }
}

ejecutarGarbageCollector($backup_dir, 7);
echo "\n=== PROCESO FINALIZADO ===\n";

$salida = ob_get_clean();

// ---------- Log ----------

$log_file     = $backup_dir . 'estado_respaldos.txt';
$success_file = $backup_dir . '.ultimo_exito';
$fecha_ultimo = file_exists($success_file) ? file_get_contents($success_file) : 'Nunca';

if ($exito_total) {
    $fecha_ultimo = date('Y-m-d H:i:s');
    file_put_contents($success_file, $fecha_ultimo);
}

$contenido  = "========================================================\n";
$contenido .= "REPORTE DE RESPALDOS - CONDOMINIOS HAYDEE\n";
$contenido .= "========================================================\n";
$contenido .= "ÚLTIMO RESPALDO EXITOSO: {$fecha_ultimo}\n";
$contenido .= "--------------------------------------------------------\n";
$contenido .= "BITÁCORA (" . date('Y-m-d H:i:s') . "):\n";
$contenido .= str_replace(["\r\n", "\r"], "\n", $salida);

file_put_contents($log_file, $contenido);
echo $contenido;

flock($lockHandle, LOCK_UN);
fclose($lockHandle);

exit($exito_total ? 0 : 1);