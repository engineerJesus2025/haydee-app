<?php
namespace haydee\servicios;

use haydee\modelo\Banco;
use haydee\modelo\Apartamento;
use haydee\modelo\Pagos;
use haydee\modelo\Gastos;
use haydee\modelo\CuentasCondominio;
use haydee\servicios\GestorTasa;
use haydee\servicios\GestorComprobantesOCR;
use CURLFile;

class EscanerComprobantes
{
    private const MAX_ANTIGUEDAD_DIAS   = 45;
    private const MESES_REFERENCIAS     = 24;
    private const TOLERANCIA_MONTO_PCT  = 0.05;

    public static function procesarPeticion(
        $archivo,
        ?int $apartamentoId = null,
        ?int $mensualidadId = null,
        $tasaOverride       = null,
        string $origenTipo  = 'pago'
    ) {
        if (!$archivo || $archivo['error'] !== UPLOAD_ERR_OK) {
            return ['estatus' => false, 'mensaje' => 'No se recibió ninguna imagen válida.'];
        }

        $tasaBcvActual = $tasaOverride !== null
            ? (float) $tasaOverride
            : (float) GestorTasa::obtener();

        $contexto = self::construirContexto($apartamentoId, $mensualidadId, $origenTipo);

        $resultadoOCR = self::enviarPeticionApi(
            $archivo['tmp_name'],
            $archivo['name'],
            $contexto
        );

        if (!$resultadoOCR['estatus']) {
            return $resultadoOCR;
        }

        $datosMotor     = $resultadoOCR['datos_ocr'];
        $metadatos      = $datosMotor['metadatos']      ?? [];
        $analisisFraude = $datosMotor['analisis_fraude'] ?? null;
        $datosRaw       = $datosMotor['datos']          ?? [];

        $imagenHash = GestorComprobantesOCR::guardarEnStaging(
            $archivo['tmp_name'],
            $archivo['name'],
            $datosMotor,
            $contexto
        );

        $confianza      = $metadatos['confianza'] ?? 0;
        $requiereRevOCR = filter_var(
            $metadatos['requiere_revision_manual'] ?? false,
            FILTER_VALIDATE_BOOLEAN
        );

        $monto       = $datosRaw['monto_detectado']   ?? null;
        $referencia  = $datosRaw['numero_referencia'] ?? null;
        $bancoTexto  = $datosRaw['banco_origen']      ?? null;
        $fecha       = $datosRaw['fecha_operacion']   ?? null;
        $cedulaRaw   = $datosRaw['cedula_origen']     ?? null;
        $telefonoRaw = $datosRaw['telefono_origen']   ?? null;

        if ($origenTipo === 'gasto') {
            // Gastos no tiene apartamento/mensualidad. Solo resolvemos banco + cuenta.
            $modeloBanco   = new Banco();
            $modeloCuentas = new CuentasCondominio();

            $cuentaId = $modeloCuentas->obtenerCuentaActivaUnica();
            $bancoId  = null;
            if (!empty($bancoTexto)) {
                $limpio  = trim($bancoTexto);
                $codigo  = self::soloDigitos($limpio) ?? '';
                $bancoId = $modeloBanco->buscarIdPorNombreOCodigo($limpio, $codigo);
            }

            $inferidos = [
                'banco_id'                => $bancoId,
                'cuenta_id'               => $cuentaId,
                'apartamento_sugerido'    => null,
                'apartamentos_candidatos' => [],
                'mensualidad_sugerida'    => null,
                'candidatos_mensualidad'  => [],
                'advertencias'            => [],
            ];
        } else {
            $inferidos = self::deducirEntidadesRelacionales(
                $bancoTexto,
                $cedulaRaw,
                $telefonoRaw,
                $monto !== null ? (float) $monto : null,
                $tasaBcvActual,
                $fecha,
                $apartamentoId
            );
        }

        $tieneApt = ($inferidos['apartamento_sugerido']['id_apartamento'] ?? null) !== null;
        $tieneMen = $inferidos['mensualidad_sugerida'] !== null;

        if ($origenTipo === 'gasto') {
            $autocompletadoCompleto = !empty($monto) && !empty($referencia);
        } else {
            $autocompletadoCompleto = $tieneApt && $tieneMen;
        }

        // Advertencias consolidadas 
        $advertencias = $inferidos['advertencias'];

        if ($requiereRevOCR) {
            $advertencias[] = "OCR con baja confianza ({$confianza}%) — verifique los datos extraídos.";
        }

        // Advertencias de apartamento/mensualidad solo aplican a pagos
        if ($origenTipo !== 'gasto') {
            if ($tieneApt && !$tieneMen) {
                $advertencias[] = 'Seleccione la mensualidad manualmente: no hay cuotas pendientes compatibles.';
            }
            if (!$tieneApt) {
                $advertencias[] = 'Seleccione el apartamento manualmente.';
            }
        }

        // Mensaje diferenciado por caso
        if ($requiereRevOCR) {
            $mensaje = "OCR con baja confianza ({$confianza}%) — revise los datos extraídos antes de registrar.";
        } elseif ($origenTipo === 'gasto') {
            $mensaje = $autocompletadoCompleto
                ? 'Comprobante leído y datos autocompletados.'
                : 'Comprobante leído. Complete los datos faltantes.';
        } elseif ($autocompletadoCompleto) {
            $mensaje = 'Comprobante leído y vinculado automáticamente.';
        } elseif ($tieneApt) {
            $mensaje = 'Comprobante leído. Apartamento vinculado; seleccione la mensualidad manualmente.';
        } else {
            $mensaje = 'Comprobante leído. Seleccione apartamento y mensualidad manualmente.';
        }

        return [
            'estatus'                  => true,
            'mensaje'                  => $mensaje,
            'autocompletado_completo'  => $autocompletadoCompleto,
            'requiere_revision_manual' => $requiereRevOCR,

            // Campos planos
            'monto'          => $monto,
            'referencia'     => $referencia,
            'banco'          => $bancoTexto,
            'fecha'          => $fecha,
            'banco_id'       => $inferidos['banco_id'],
            'cuenta_id'      => $inferidos['cuenta_id'],
            'apartamento_id' => $inferidos['apartamento_sugerido']['id_apartamento'] ?? null,
            'mensualidad_id' => $inferidos['mensualidad_sugerida']['id_mensualidad'] ?? null,
            'datos'                    => $datosRaw,
            'metadatos'                => $metadatos,
            'analisis_fraude'          => $analisisFraude,
            'apartamento_sugerido'     => $inferidos['apartamento_sugerido'],
            'apartamentos_candidatos'  => $inferidos['apartamentos_candidatos'],
            'mensualidad_sugerida'     => $inferidos['mensualidad_sugerida'],
            'candidatos_mensualidad'   => $inferidos['candidatos_mensualidad'],
            'advertencias'             => $advertencias,
            'imagen_hash' => $imagenHash,
        ];
    }

    // CONTEXTO
        private static function construirContexto(
        ?int $apartamentoId,
        ?int $mensualidadId,
        string $origenTipo = 'pago'
    ): array {
        // referencias desde la tabla correcta según el origen
        $referencias = [];
        if ($origenTipo === 'gasto') {
            $modeloGastos = new Gastos();
            $referencias  = $modeloGastos->obtenerReferenciasRecientes(self::MESES_REFERENCIAS);
        } else {
            $modeloPagos = new Pagos();
            $referencias = $modeloPagos->obtenerReferenciasRecientes(self::MESES_REFERENCIAS);
        }

        $contexto = [
            'referencias_existentes' => $referencias,
            'max_antiguedad_dias'    => self::MAX_ANTIGUEDAD_DIAS,
        ];

        // Gastos no tiene apartamento/mensualidad: se acabó el contexto aquí.
        if ($origenTipo === 'gasto' || $apartamentoId === null) {
            return $contexto;
        }

        $modeloPagos = $modeloPagos ?? new Pagos();

        $mesCobro = date('Y-m');
        if ($mensualidadId !== null) {
            $info = $modeloPagos->obtenerInfoMensualidad($mensualidadId);
            if ($info && !empty($info['anio']) && !empty($info['mes'])) {
                $mesCobro = sprintf('%04d-%02d', (int)$info['anio'], (int)$info['mes']);
            }
        }
        $contexto['mes_cobro'] = $mesCobro;

        $cuota = $modeloPagos->obtenerCuotaEsperadaPorApartamento($apartamentoId, $mesCobro);
        if ($cuota !== null) {
            $contexto['cuota_esperada'] = $cuota;
        }

        $modeloApartamento = new Apartamento();
        $autorizados = $modeloApartamento->obtenerAutorizadosPorApartamento($apartamentoId);
        if (!empty($autorizados['cedulas']))   $contexto['cedulas_autorizadas']   = $autorizados['cedulas'];
        if (!empty($autorizados['telefonos'])) $contexto['telefonos_autorizados'] = $autorizados['telefonos'];

        return $contexto;
    }

    // RESOLUCIÓN DE ENTIDADES
    private static function deducirEntidadesRelacionales(
        ?string $bancoTexto,
        ?string $cedulaRaw,
        ?string $telefonoRaw,
        ?float  $montoBs,
        float   $tasaBcvActual,
        ?string $fechaOperacion,
        ?int    $apartamentoPreseleccionado
    ): array {
        $modeloBanco       = new Banco();
        $modeloApartamento = new Apartamento();
        $modeloPagos       = new Pagos();
        $modeloCuentas     = new CuentasCondominio();

        // Banco + cuenta
        $cuentaId = $modeloCuentas->obtenerCuentaActivaUnica();
        $bancoId  = null;
        if (!empty($bancoTexto)) {
            $limpio  = trim($bancoTexto);
            $codigo  = self::soloDigitos($limpio) ?? '';
            $bancoId = $modeloBanco->buscarIdPorNombreOCodigo($limpio, $codigo);
        }

        $apartamentoId = $apartamentoPreseleccionado;
        $coincidencia  = $apartamentoPreseleccionado !== null ? 'preseleccion_admin' : null;
        $candidatos    = [];
        $advertencias  = [];

        if ($apartamentoId === null) {
            $lookup = self::resolverApartamento($modeloApartamento, $cedulaRaw, $telefonoRaw);
            $candidatos   = $lookup['candidatos'];
            $coincidencia = $lookup['coincidencia'];
            $advertencias = $lookup['advertencias'];

            if (count($candidatos) === 1) {
                $apartamentoId = $candidatos[0]['id_apartamento'];
            }
        } else {
            $candidatos = [[
                'id_apartamento'  => $apartamentoPreseleccionado,
                'nro_apartamento' => null,
                'coincidencia'    => 'preseleccion_admin',
            ]];
        }

        $mensualidadSugerida    = null;
        $candidatosMensualidad  = [];
        if ($apartamentoId !== null) {
            $pred = self::predecirMensualidad(
                $modeloPagos, $apartamentoId, $montoBs, $tasaBcvActual, $fechaOperacion
            );
            $mensualidadSugerida   = $pred['mensualidad_sugerida'];
            $candidatosMensualidad = $pred['candidatos_mensualidad'];
        }

        return [
            'banco_id'                => $bancoId,
            'cuenta_id'               => $cuentaId,
            'apartamento_sugerido'    => $apartamentoId !== null
                ? ['id_apartamento' => $apartamentoId, 'coincidencia' => $coincidencia]
                : null,
            'apartamentos_candidatos' => $candidatos,
            'mensualidad_sugerida'    => $mensualidadSugerida,
            'candidatos_mensualidad'  => $candidatosMensualidad,
            'advertencias'            => $advertencias,
        ];
    }

    /**
     * R2: secuencial. Cédula → teléfono → sufijo.
     * Devuelve candidatos (pueden ser >1 si teléfono censurado colisiona).
     */
    private static function resolverApartamento(
        Apartamento $modelo,
        ?string $cedulaRaw,
        ?string $telefonoRaw
    ): array {
        // Sesión de Propietario (short-circuit legítimo)
        if (($_SESSION['rol'] ?? '') === 'Propietario' && !empty($_SESSION['usuario'])) {
            $ids = $modelo->obtenerIdsPorCorreoHabitante($_SESSION['usuario']);
            if (!empty($ids)) {
                return [
                    'candidatos'   => array_map(
                        fn($id) => ['id_apartamento' => $id, 'coincidencia' => 'sesion'],
                        $ids
                    ),
                    'coincidencia' => 'sesion',
                    'advertencias' => [],
                ];
            }
        }

        // Cedula exacta
        $cedulaNorm = self::soloDigitos($cedulaRaw);
        if ($cedulaNorm !== null) {
            $ids = $modelo->buscarIdsPorCedula($cedulaNorm);
            if (!empty($ids)) {
                return [
                    'candidatos'   => array_map(
                        fn($id) => ['id_apartamento' => $id, 'coincidencia' => 'cedula'],
                        $ids
                    ),
                    'coincidencia' => 'cedula',
                    'advertencias' => [],
                ];
            }
        }

        // Telefono exacto
        $telNorm = self::normalizarTelefono($telefonoRaw);
        if ($telNorm !== null) {
            $ids = $modelo->buscarIdsPorTelefono($telNorm);
            if (!empty($ids)) {
                return [
                    'candidatos'   => array_map(
                        fn($id) => ['id_apartamento' => $id, 'coincidencia' => 'telefono'],
                        $ids
                    ),
                    'coincidencia' => 'telefono',
                    'advertencias' => count($ids) > 1
                        ? ['Múltiples apartamentos coinciden con el teléfono. Confirme el correcto.']
                        : [],
                ];
            }
        }

        // Telefono censurado (ultimos 4 dígitos)
        $sufijo = self::extraerSufijo(4, $telefonoRaw);
        if ($sufijo !== null) {
            $ids = $modelo->buscarIdsPorTelefonoSufijo($sufijo);
            if (!empty($ids)) {
                $adv = ['El teléfono del comprobante está censurado. Se comparó por los últimos 4 dígitos — pueden existir colisiones.'];
                if (count($ids) > 1) {
                    $adv[] = 'Múltiples apartamentos terminan en el mismo sufijo. Confirme el correcto.';
                }
                return [
                    'candidatos'   => array_map(
                        fn($id) => ['id_apartamento' => $id, 'coincidencia' => 'telefono_sufijo'],
                        $ids
                    ),
                    'coincidencia' => 'telefono_sufijo',
                    'advertencias' => $adv,
                ];
            }
        }

        return [
            'candidatos'   => [],
            'coincidencia' => null,
            'advertencias' => ['No se pudo identificar el apartamento a partir del comprobante. Selecciónelo manualmente.'],
        ];
    }

    /**
     *  predicción con tolerancia ±5% y desempate FIFO (más antigua primero).
     *
     * Reglas:
     *   - 0 pendientes                        → null.
     *   - 1 match por monto                   → confianza 'alta'.
     *   - >1 match por monto                  → confianza 'media', FIFO + advertencia.
     *   - 0 match, hay pendientes             → fallback al más cercano, confianza 'baja'.
     *
     * descarta candidatos con mes > mes de operación (si se conoce la fecha).
     * Si el filtro deja la lista vacía, se conserva la original (pago de mes futuro
     * legítimo).
     */
    private static function predecirMensualidad(
        Pagos $modeloPagos,
        int $apartamentoId,
        ?float $montoBs,
        float $tasaBcvActual,
        ?string $fechaOperacion
    ): array {
        $pendientes = $modeloPagos->obtenerMensualidadesPendientesPorApartamento($apartamentoId);

        if (empty($pendientes)) {
            return ['mensualidad_sugerida' => null, 'candidatos_mensualidad' => []];
        }

        $refMes = self::parseMesOperacion($fechaOperacion);

        // Filtro de fecha para evitar imputar pagos de noviembre a cuotas de diciembre.
        $candidatos = [];
        if ($montoBs !== null && $montoBs > 0 && $tasaBcvActual > 0) {
            foreach ($pendientes as $m) {
                $mesMens = ((int)($m['anio'] ?? 0)) * 100 + ((int)($m['mes'] ?? 0));
                if ($refMes !== null && $mesMens > $refMes) continue;

                $tasaHist      = (float) ($m['tasa_historica'] ?: $tasaBcvActual);
                $saldoBsActual = ((float) $m['deuda_con_mora'] / $tasaHist) * $tasaBcvActual;
                $tolerancia    = $saldoBsActual * self::TOLERANCIA_MONTO_PCT;

                if (abs($saldoBsActual - $montoBs) <= $tolerancia) {
                    $candidatos[] = [
                        'id_mensualidad'  => (int) $m['id_mensualidad'],
                        'deuda_con_mora'  => (float) $m['deuda_con_mora'],
                        'anio'            => (int) ($m['anio'] ?? 0),
                        'mes'             => (int) ($m['mes']  ?? 0),
                        'saldo_bs_actual' => round($saldoBsActual, 2),
                    ];
                }
            }
        }

        $confianza   = 'alta';
        $advertencia = null;

        if (empty($candidatos)) {
            // el mas cercano por monto (respetando filtro de fecha).
            $mejor    = null;
            $menorDif = PHP_FLOAT_MAX;
            foreach ($pendientes as $m) {
                $mesMens = ((int)($m['anio'] ?? 0)) * 100 + ((int)($m['mes'] ?? 0));
                if ($refMes !== null && $mesMens > $refMes) continue;

                $tasaHist      = (float) ($m['tasa_historica'] ?: $tasaBcvActual);
                $saldoBsActual = ((float) $m['deuda_con_mora'] / $tasaHist) * $tasaBcvActual;
                $dif = $montoBs !== null ? abs($saldoBsActual - $montoBs) : 0;
                if ($dif < $menorDif) {
                    $menorDif = $dif;
                    $mejor = [
                        'id_mensualidad'  => (int) $m['id_mensualidad'],
                        'deuda_con_mora'  => (float) $m['deuda_con_mora'],
                        'anio'            => (int) ($m['anio'] ?? 0),
                        'mes'             => (int) ($m['mes']  ?? 0),
                        'saldo_bs_actual' => round($saldoBsActual, 2),
                    ];
                }
            }

            // Si el filtro de fecha dejó todo fuera, reintentar sin filtro.
            if ($mejor === null) {
                foreach ($pendientes as $m) {
                    $tasaHist      = (float) ($m['tasa_historica'] ?: $tasaBcvActual);
                    $saldoBsActual = ((float) $m['deuda_con_mora'] / $tasaHist) * $tasaBcvActual;
                    $dif = $montoBs !== null ? abs($saldoBsActual - $montoBs) : 0;
                    if ($dif < $menorDif) {
                        $menorDif = $dif;
                        $mejor = [
                            'id_mensualidad'  => (int) $m['id_mensualidad'],
                            'deuda_con_mora'  => (float) $m['deuda_con_mora'],
                            'anio'            => (int) ($m['anio'] ?? 0),
                            'mes'             => (int) ($m['mes']  ?? 0),
                            'saldo_bs_actual' => round($saldoBsActual, 2),
                        ];
                    }
                }
            }

            $candidatos[] = $mejor;
            $confianza    = 'baja';
            $advertencia  = 'El monto no coincide con ninguna cuota pendiente. Confirme la mensualidad manualmente.';
        } elseif (count($candidatos) > 1) {
            $confianza   = 'media';
            $advertencia = 'Varias cuotas pendientes coinciden con el monto. Se sugiere la más antigua (FIFO); confirme.';
        }

        // FIFO (más antigua primero)
        usort($candidatos, fn($a, $b) =>
            ($a['anio'] * 100 + $a['mes']) <=> ($b['anio'] * 100 + $b['mes'])
        );
        $elegido = $candidatos[0];

        $candidatosDto = array_map(fn($c) => [
            'id_mensualidad'  => $c['id_mensualidad'],
            'anio'            => $c['anio'],
            'mes'             => $c['mes'],
            'monto'           => $c['deuda_con_mora'],
            'saldo_bs_actual' => $c['saldo_bs_actual'],
        ], $candidatos);

        return [
            'mensualidad_sugerida' => [
                'id_mensualidad' => $elegido['id_mensualidad'],
                'anio'           => $elegido['anio'],
                'mes'            => $elegido['mes'],
                'monto'          => $elegido['deuda_con_mora'],
                'confianza'      => $confianza,
                'advertencia'    => $advertencia,
            ],
            'candidatos_mensualidad' => $candidatosDto,
        ];
    }

    // UTILIDADES
    private static function soloDigitos(?string $valor): ?string
    {
        if (empty($valor)) return null;
        $d = preg_replace('/\D/', '', $valor);
        return $d !== '' ? $d : null;
    }

    private static function normalizarTelefono(?string $telefono): ?string
    {
        $d = self::soloDigitos($telefono);
        if (!$d) return null;
        if (str_starts_with($d, '58') && strlen($d) === 12) return '0' . substr($d, 2);
        return $d;
    }

    private static function extraerSufijo(int $n, ?string $valor): ?string
    {
        if (empty($valor) || !preg_match('/[*xX#]/', $valor)) return null;
        $d = self::soloDigitos($valor);
        if ($d === null || strlen($d) < $n) return null;
        return substr($d, -$n);
    }

    private static function parseMesOperacion(?string $fecha): ?int
    {
        if (!$fecha) return null;
        if (preg_match('/^(\d{4})-(\d{2})/', $fecha, $m)) {
            return ((int)$m[1]) * 100 + (int)$m[2];
        }
        return null;
    }

    // HTTP
    private static function enviarPeticionApi($rutaTemporal, $nombreArchivo, array $contexto)
    {
        // Archivo temporal inexistente
        if (!file_exists($rutaTemporal)) {
            error_log("EscanerComprobantes: tmp_name inexistente ($rutaTemporal).");
            return ['estatus' => false, 'modo' => 'manual',
                    'mensaje' => 'No se pudo procesar el archivo. Intente de nuevo.'];
        }

        // Variables Env faltantes
        if (!defined('HAYDEE_OCR_URL') || HAYDEE_OCR_URL === '') {
            error_log('EscanerComprobantes: HAYDEE_OCR_URL no configurada.');
            return ['estatus' => false, 'modo' => 'manual',
                    'mensaje' => 'La lectura automática de comprobantes no está disponible. Complete los datos manualmente.'];
        }
        if (!defined('HAYDEE_API_KEY') || HAYDEE_API_KEY === '') {
            error_log('EscanerComprobantes: HAYDEE_API_KEY no configurada.');
            return ['estatus' => false, 'modo' => 'manual',
                    'mensaje' => 'La lectura automática de comprobantes no está disponible. Complete los datos manualmente.'];
        }

        $url    = HAYDEE_OCR_URL;
        $apiKey = HAYDEE_API_KEY;

        $mime        = mime_content_type($rutaTemporal) ?: 'application/octet-stream';
        $archivoCurl = new CURLFile($rutaTemporal, $mime, $nombreArchivo);

        $datosPost = [
            'file'     => $archivoCurl,
            'contexto' => json_encode($contexto, JSON_UNESCAPED_UNICODE),
        ];

        $ch = curl_init();
        curl_setopt_array($ch, [
            CURLOPT_URL            => $url,
            CURLOPT_POST           => true,
            CURLOPT_POSTFIELDS     => $datosPost,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_TIMEOUT        => 30,
            CURLOPT_HTTPHEADER     => ['X-API-Key: ' . $apiKey],
        ]);

        $respuestaJson = curl_exec($ch);
        $codigoHttp    = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $errno         = curl_errno($ch);
        $errorCurl     = curl_error($ch);
        curl_close($ch);

        // manejo de errores
        // Cold start
        if ($errno === CURLE_OPERATION_TIMEDOUT || $errno === CURLE_COULDNT_CONNECT) {
            return ['estatus' => false, 'modo' => 'manual', 'cold_start' => true,
                    'mensaje' => 'La lectura automática está tardando. Intente de nuevo en unos segundos o complete los datos manualmente.'];
        }

        if ($codigoHttp === 401) {
            error_log('EscanerComprobantes: 401 Unauthorized. Revisar HAYDEE_API_KEY.');
            return [
                'estatus' => false,
                'modo'    => 'manual',
                'mensaje' => 'El servicio OCR no está disponible. Complete los datos manualmente.',
            ];
        }

        if ($codigoHttp === 422 || $codigoHttp === 500 || $errorCurl) {
            error_log("EscanerComprobantes: HTTP $codigoHttp / curl: $errorCurl");
            return [
                'estatus' => false,
                'modo'    => 'manual',
                'mensaje' => 'No se pudo leer el comprobante. Complete los datos manualmente.',
            ];
        }

        if ($codigoHttp !== 200) {
            return [
                'estatus' => false,
                'modo'    => 'manual',
                'mensaje' => 'Respuesta inesperada del servicio OCR. Complete los datos manualmente.',
            ];
        }

        $datos = json_decode($respuestaJson, true);
        if (!is_array($datos)) {
            error_log('EscanerComprobantes: JSON inválido del microservicio.');
            return ['estatus' => false, 'modo' => 'manual',
                    'mensaje' => 'No se pudo leer el comprobante. Complete los datos manualmente.'];
        }

        return ['estatus' => true, 'datos_ocr' => $datos];
    }
}