<?php
namespace haydee\servicios;

use haydee\enums\HttpCodigo;
use haydee\excepciones\ValidacionException;
use haydee\excepciones\SeguridadException;
use haydee\excepciones\NegocioException;
use haydee\excepciones\BaseDatosException;
use haydee\excepciones\HaydeeException;
use haydee\servicios\GestorTrafico;
use Throwable;
use PDOException;

class Excepciones
{
    public static function procesar(Throwable $e, bool $esApi = false)
    {
        $codigoHttp = $e->getCode() ?: HttpCodigo::ERROR_INTERNO->value;
        $mensajeOriginal = $e->getMessage();
        
        // Formato base enriquecido
        $datosError = [
            'estatus'     => false,
            'mensaje'     => $mensajeOriginal,
            'tipo'        => 'sistema',
            'titulo'      => 'Error del Sistema',
            'color'       => '#6b7280', // Gris 
            'icono'       => 'server-crash', 
        ];
        $incidenteId = strtoupper(substr(uniqid('ERR-'), -8));

        // Clasificación del Error Enriquecida
        if ($e instanceof ValidacionException) {
            $datosError['tipo']   = 'validacion';
            $datosError['titulo'] = 'Datos Invalidos';
            $datosError['color']  = '#f59e0b'; // Amarillo/Warning
            $datosError['icono']  = 'alert-triangle';
            $datosError['errores'] = $e->getErrores();
            
        } elseif ($e instanceof NegocioException) {
            $datosError['tipo']   = 'negocio';
            $datosError['titulo'] = 'Operacion No Permitida';
            $datosError['color']  = '#3b82f6'; // Azul/Info
            $datosError['icono']  = 'info-circle';

            error_log(sprintf("[REF: %s] [%s] Error de negocio: %s", 
                $incidenteId, $codigoHttp, $mensajeOriginal));
            
        } elseif ($e instanceof SeguridadException) {
            $datosError['tipo']   = 'seguridad';
            $datosError['titulo'] = 'Acceso Denegado';
            $datosError['color']  = '#dc2626'; 
            $datosError['icono']  = 'shield-off';
            $datosError['ref']    = $incidenteId;
            
            $ipToken = $_SERVER['REMOTE_ADDR'] ?? '0.0.0.0';
            $metodo  = $_SERVER['REQUEST_METHOD'] ?? 'N/A';
            $uri     = $_SERVER['REQUEST_URI'] ?? 'N/A';
            
            error_log(sprintf("[REF: %s] [%s] Bloqueo de Seguridad: %s | IP: %s | %s %s", 
                $incidenteId, $codigoHttp, $mensajeOriginal, $ipToken, $metodo, $uri));

            // La app móvil necesita saber cuánto falta para reintentar;
            $expiracion = $_SESSION['rate_limit_expiracion'] ?? null;
            if ($codigoHttp === 429 || ($codigoHttp === 403 && $expiracion !== null)) {
                $datosError['tipo']   = 'rate_limit';
                $datosError['titulo'] = 'Demasiadas Peticiones';
                $datosError['color']  = '#f59e0b';
                $datosError['icono']  = 'clock-alert';

                if ($expiracion === 'permanente') {
                    $datosError['permanente']  = true;
                    $datosError['retry_after'] = null;
                } else {
                    $datosError['permanente']  = false;
                    $datosError['retry_after'] = is_numeric($expiracion)
                        ? max(1, (int)$expiracion - time())
                        : 60;
                }
            }  
        } elseif ($e instanceof BaseDatosException || $e instanceof \PDOException) {
            $datosError['tipo']   = 'bd';
            $datosError['titulo'] = 'Error de Datos';
            $datosError['color']  = '#991b1b'; 
            $datosError['icono']  = 'database-fail';
            $datosError['ref']    = $incidenteId;
            $datosError['mensaje'] = "Ocurrio un problema interno al procesar los datos. Si el problema persiste, contacte a soporte indicando el codigo de referencia.";
            
            $causa = $e->getPrevious() ? $e->getPrevious()->getMessage() : $e->getMessage();
            $codigoHttp = 503; // OJO
            error_log("[REF: {$incidenteId}] [BD CRITICO] {$mensajeOriginal} | Causa interna: {$causa} en {$e->getFile()}:{$e->getLine()}");
            
        } elseif (!$e instanceof HaydeeException) {
            $codigoHttp = HttpCodigo::ERROR_INTERNO->value;
            $datosError['tipo']   = 'critico';
            $datosError['titulo'] = 'Fallo Critico';
            $datosError['color']  = '#000000'; 
            $datosError['icono']  = 'alert-octagon';
            $datosError['ref']    = $incidenteId;
            
            $datosError['mensaje'] = "Ocurrio un error inesperado en el servidor.";
            
            // Captura la clase del error y un fragmento del Stack Trace
            $claseError = get_class($e);
            $trazaCorta = substr(str_replace("\n", " ", $e->getTraceAsString()), 0, 150);
            
            error_log(sprintf("[REF: %s] [CRITICO] %s: %s en %s:%d | Traza: %s...", 
                $incidenteId, $claseError, $e->getMessage(), $e->getFile(), $e->getLine(), $trazaCorta));
        }

        // Salida
        if ($esApi) {
            // para la App Móvil (cifrada)
            GestorTrafico::abortarConCifrado($datosError, $codigoHttp);
        } else {
            http_response_code((int)$codigoHttp);
            
            $esAjax = (!empty($_SERVER['HTTP_X_REQUESTED_WITH']) && strtolower($_SERVER['HTTP_X_REQUESTED_WITH']) == 'xmlhttprequest') || 
                      (isset($_SERVER['HTTP_ACCEPT']) && strpos($_SERVER['HTTP_ACCEPT'], 'application/json') !== false);

            if ($esAjax) {
                header('Content-Type: application/json; charset=UTF-8');
                echo json_encode($datosError);
                exit;
            }

            if ($codigoHttp == 401) {
                $_SESSION['error_flash'] = $mensajeOriginal;
                header("Location: index.php?pagina=login");
                exit;
            }
            
            if ($codigoHttp == 403 && isset($_SESSION['rate_limit_expiracion'])) {
                if ($_SESSION['rate_limit_expiracion'] !== 'permanente' && time() > (int)$_SESSION['rate_limit_expiracion']) {
                    unset($_SESSION['rate_limit_expiracion']);
                } else {
                     if (file_exists(ROOT_PATH . "/vista/error/403_firewall_vista.php")) {
                         require_once ROOT_PATH . "/vista/error/403_firewall_vista.php";
                         exit;
                     }
                }
            }

            extract($datosError); 
            
            $vistaEspecifica = ROOT_PATH . "/vista/error/{$codigoHttp}_vista.php";
            if (file_exists($vistaEspecifica)) {
                require_once $vistaEspecifica;
            } else {
                require_once ROOT_PATH . "/vista/error/error.php";
            }
            exit;
        }
    }
}