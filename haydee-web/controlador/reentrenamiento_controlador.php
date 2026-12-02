<?php
use haydee\servicios\ComprobantesOCR;
use haydee\servicios\Sesiones;
use haydee\enums\HttpCodigo;
use haydee\excepciones\SeguridadException;
use haydee\excepciones\ValidacionException;
use haydee\modelo\ComprobanteOCR;

if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    http_response_code(HttpCodigo::METODO_NO_PERMITIDO->value);
    exit;
}

if (!Sesiones::esAdmin()) {
    throw new SeguridadException(
        'Acceso denegado: solo administradores pueden exportar datos de reentrenamiento.',
        HttpCodigo::PROHIBIDO->value
    );
}

$desde = $_GET['desde'] ?? '';
$hasta = $_GET['hasta'] ?? '';

try {
    // Validación de negocio en el modelo; servicio la delega
    ComprobanteOCR::validarRangoFechas($desde, $hasta);
} catch (\haydee\excepciones\NegocioException $e) {
    throw new ValidacionException($e->getMessage(), [], HttpCodigo::NO_PROCESABLE->value);
}

$zipPath = ComprobantesOCR::exportarZip($desde, $hasta);

$nombreZip = sprintf(
    'reentrenamiento_%s_%s.zip',
    date('Ymd', strtotime($desde)),
    date('Ymd', strtotime($hasta))
);

header('Content-Type: application/zip');
header('Content-Disposition: attachment; filename="' . $nombreZip . '"');
header('Content-Length: ' . filesize($zipPath));
header('Cache-Control: no-store');
readfile($zipPath);
@unlink($zipPath);
exit;