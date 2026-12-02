<?php
namespace haydee\modelo;

use PDO;
use haydee\enums\EstadoPago; 
use haydee\enums\MetodoPago;
use haydee\enums\TipoBaseDatos;
use haydee\enums\HttpCodigo;
use haydee\excepciones\NegocioException;
use haydee\servicios\GestorTasa;
use haydee\servicios\Sesiones;
use haydee\servicios\Reportes;
use haydee\ayuda\GestorPDF;

class Pagos extends Conexion
{
    private $id_pago;
    private $estado;
    private $observacion;
    private $activo;

    private $id_detalle_pago;
    private $fecha;
    private $monto;
    private $tasa_dolar;
    private $tipo_pago;

    private $referencia;
    private $imagen;
    private $banco_id;
    private $cuenta_id;

    private $mensualidad_id;
    private $apartamento_id;
    private $correo;

    private $detalles = [];
    private $monto_mensualidad;

    public static function obtenerReglas($operacion) {
        $estadosValidos = implode('|', array_column(EstadoPago::cases(), 'value'));

        $reglasGenerales = [
            'id_pago' => [
                'regex' => '/^\d+$/',
                'exists' => ['tabla' => 'pagos', 'campo' => 'id_pago']
            ],
            'apartamento_id' => [
                'regex' => '/^\d+$/',
                'exists' => ['tabla' => 'apartamentos', 'campo' => 'id_apartamento']
            ],
            'observacion' => [
                'regex' => '/^[a-zA-Z0-9áéíóúÁÉÍÓÚñÑ\s.,:\/-]{0,255}$/',
                'opcional' => true
            ],
            'estado' => [
                'regex' => "/^($estadosValidos)$/",
            ],
            'tasa_dolar' => [
                'regex' => '/^\d+(\.\d{1,2})?$/'
            ],
            'mensualidad_id' => [
                'regex' => '/^\d+$/',
                'exists' => ['tabla' => 'mensualidad', 'campo' => 'id_mensualidad']
            ],
        ];

        $configPorOperacion = [
            'consulta'                => ['metodo_http' => ['GET'],  'campos' => []],
            'obtener_catalogos_base'  => ['metodo_http' => ['GET'],  'campos' => []],
            'consultar_mensualidades' => ['metodo_http' => ['GET'],  'campos' => ['apartamento_id']],
            'consultar_pago'          => ['metodo_http' => ['GET'],  'campos' => ['id_pago']],
            'listar_pagos_mes'        => ['metodo_http' => ['GET'],  'campos' => []],
            'obtener_periodos'        => ['metodo_http' => ['GET'],  'campos' => []],
            'consultar_estado_cuenta' => ['metodo_http' => ['GET'],  'campos' => []],
            'registrar_pago'          => ['metodo_http' => ['POST'], 'campos' => ['apartamento_id', 'observacion', 'mensualidad_id', 'estado', 'tasa_dolar']],
            'cambiar_estado_pago'     => ['metodo_http' => ['PUT'],  'campos' => ['id_pago', 'estado', 'observacion']],
            'eliminar_pago'           => ['metodo_http' => ['DELETE'], 'campos' => ['id_pago']],
            'modificar_pago'          => ['metodo_http' => ['POST'], 'campos' => ['id_pago', 'apartamento_id', 'observacion', 'mensualidad_id', 'estado', 'tasa_dolar']],
            'escanear_comprobante'    => ['metodo_http' => ['POST'], 'campos' => []],
            'generar_recibo' => ['metodo_http' => ['GET'], 'campos' => ['id_pago']],
        ];

        if (isset($configPorOperacion[$operacion])) {
            $config = $configPorOperacion[$operacion];
            $reglasFiltradas = array_intersect_key($reglasGenerales, array_flip($config['campos']));
            
            if (isset($config['metodo_http'])) {
                $reglasFiltradas['__metodo_http_permitido__'] = $config['metodo_http'];
            }
            return $reglasFiltradas;
        }
        return [];
    }

    public static function obtenerReglasDetalles() {
        $metodosValidos = implode('|', array_column(MetodoPago::cases(), 'value'));

        return [
            'fecha_pago' => [ 
                'regex' => '/^\d{4}-\d{2}-\d{2}$/'
            ],
            'monto' => [
                'regex' => '/^\d+(\.\d{1,2})?$/',
                'min' => 0.01
            ],
            'tipo_pago' => [
                'regex' => "/^($metodosValidos)$/"
            ],
            'referencia' => [
                'regex' => '/^[a-zA-Z0-9-]{4,20}$/',
                'opcional' => true,
                'requerido_si' => ['tipo_pago' => [MetodoPago::TRANSFERENCIA->value, MetodoPago::PAGO_MOVIL->value]]
            ],
            'imagen' => [
                'regex' => '/^[a-zA-Z0-9_.-]+\.(jpg|jpeg|png|gif)$/i',
                'opcional' => true,
                'requerido_si' => ['tipo_pago' => [MetodoPago::TRANSFERENCIA->value, MetodoPago::PAGO_MOVIL->value]]
            ],
            'banco_id' => [
                'regex' => '/^\d+$/',
                'exists' => ['tabla' => 'bancos', 'campo' => 'id_banco'],
                'opcional' => true,
                'requerido_si' => ['tipo_pago' => [MetodoPago::TRANSFERENCIA->value, MetodoPago::PAGO_MOVIL->value]]
            ],
            'cuenta_id' => [
                'regex' => '/^\d+$/',
                'exists' => ['tabla' => 'cuentas_condominio', 'campo' => 'id_cuenta'],
                'opcional' => true,
                'requerido_si' => ['tipo_pago' => [MetodoPago::TRANSFERENCIA->value, MetodoPago::PAGO_MOVIL->value]]
            ]
        ];
    }

    public function set_id_pago($id) { $this->id_pago = $id; }
    public function get_id_pago() { return $this->id_pago; }
    public function set_id_detalle_pago($id) { $this->id_detalle_pago = $id; }
    public function get_id_detalle_pago() { return $this->id_detalle_pago; }
    public function set_estado($e) { $this->estado = $e; }
    public function get_estado() { return $this->estado; }
    public function set_observacion($o) { $this->observacion = $o; }
    public function get_observacion() { return $this->observacion; }
    public function set_fecha($f) { $this->fecha = $f; }
    public function get_fecha() { return $this->fecha; }
    public function set_monto($m) { $this->monto = $m; }
    public function get_monto() { return $this->monto; }
    public function set_tasa_dolar($md) { $this->tasa_dolar = $md; }
    public function get_tasa_dolar() { return $this->tasa_dolar; }
    public function set_tipo_pago($t) { $this->tipo_pago = $t; }
    public function get_tipo_pago() { return $this->tipo_pago; }
    public function set_referencia($r) { $this->referencia = $r; }
    public function get_referencia() { return $this->referencia; }
    public function set_imagen($imagen) { $this->imagen = $imagen; }
    public function get_imagen() { return $this->imagen; }
    public function set_banco_id($banco_id) { $this->banco_id = $banco_id; }
    public function get_banco_id() { return $this->banco_id; }
    public function set_cuenta_id($cuenta_id) { $this->cuenta_id = $cuenta_id; }
    public function get_cuenta_id() { return $this->cuenta_id; }
    public function set_mensualidad_id($m) { $this->mensualidad_id = $m; }
    public function get_mensualidad_id() { return $this->mensualidad_id; }
    public function set_apartamento_id($a) { $this->apartamento_id = $a; }
    public function get_apartamento_id() { return $this->apartamento_id; }
    public function set_correo($correo) { $this->correo = $correo; }
    public function get_correo() { return $this->correo; }
    public function set_detalles($detalles) { $this->detalles = $detalles; }
    public function get_detalles() { return $this->detalles; }
    public function set_monto_mensualidad($m) { $this->monto_mensualidad = $m; }
    public function get_monto_mensualidad() { return $this->monto_mensualidad; }

    public function resumirDetalles(?array $detalles): array
    {
        if (empty($detalles)) {
            return [
                'cantidad_renglones' => 0,
                'monto_total'        => '0.00',
                'metodos'            => 'Ninguno'
            ];
        }

        $total = 0.0;
        $metodos = [];

        foreach ($detalles as $det) {
            $total += (float) ($det['monto'] ?? 0);
            if (!empty($det['tipo_pago'])) {
                $metodos[] = strtoupper(trim($det['tipo_pago']));
            }
        }

        $metodosUnicos = array_values(array_unique($metodos));
        sort($metodosUnicos);

        return [
            'cantidad_renglones' => count($detalles),
            // Se usa number_format para que "101.00" y 101.00 se comparen como el mismo string
            'monto_total'        => number_format($total, 2, '.', ''),
            'metodos'            => empty($metodosUnicos) ? 'N/A' : implode(', ', $metodosUnicos)
        ];
    }

    public function realizar_consulta($accion, $param = null)
    {
        $metodo = '_' . $accion;
        if (!method_exists($this, $metodo)) {
            throw new NegocioException("La acción '$accion' no está implementada.", HttpCodigo::BAD_REQUEST->value);
        }
        return $param !== null ? $this->$metodo($param) : $this->$metodo();
    }

    /**
     * Solo el dueño del pago (o un admin) puede modificarlo/eliminarlo.
     */
    private function _verificar_ownership_pago(PDO $pdo): void
    {
        // Admins no tienen restricción
        if ((new Sesiones())->esAdmin()) {
            return;
        }

        $correo = $_SESSION['usuario'] ?? null;
        if (empty($correo)) {
            throw new NegocioException('Sesión inválida.', HttpCodigo::NO_AUTORIZADO->value);
        }

        $sql = "SELECT 1
                FROM pagos p
                INNER JOIN pagos_mensualidad pm ON pm.pago_id = p.id_pago
                INNER JOIN mensualidad m ON pm.mensualidad_id = m.id_mensualidad
                INNER JOIN habitantes_apartamentos ha ON ha.apartamento_id = m.apartamento_id
                INNER JOIN habitantes h ON ha.habitante_id = h.id_habitante
                WHERE p.id_pago = :id_pago
                  AND h.correo = :correo
                  AND p.activo = 1
                LIMIT 1";
        $stmt = $pdo->prepare($sql);
        $stmt->execute([':id_pago' => $this->id_pago, ':correo' => $correo]);

        if (!$stmt->fetchColumn()) {
            throw new NegocioException(
                'No tienes permiso para modificar este pago. Solo puedes gestionar los pagos de tus apartamentos.',
                HttpCodigo::PROHIBIDO->value
            );
        }
    }

    /**
     * Un propietario NO puede modificar pagos ya PROCESADOS (una vez aprobado,
     * solo la administración puede tocarlos). Admin siempre puede.
     */
    private function _verificar_estado_editable(PDO $pdo): void
    {
        if ((new Sesiones())->esAdmin()) {
            return;
        }

        $sql = "SELECT UPPER(estado) FROM pagos WHERE id_pago = :id_pago LIMIT 1";
        $stmt = $pdo->prepare($sql);
        $stmt->execute([':id_pago' => $this->id_pago]);
        $estado = $stmt->fetchColumn();

        if ($estado === 'PROCESADO') {
            throw new NegocioException(
                'Este pago ya fue aprobado por la administración. Contacta a la junta si necesitas corregirlo.',
                HttpCodigo::BAD_REQUEST->value
            );
        }
    }

    private function _validar_referencias_unicas(?PDO $pdo = null) 
    {
        $detallesConReferencia = array_filter($this->detalles, function($det) {
            return !empty($det['referencia']);
        });

        if (empty($detallesConReferencia)) {
            return true;
        }

        $pdo = $pdo ?? $this->get_conex(TipoBaseDatos::NEGOCIO);
        $refsUsadas = [];
        
        $sql = "SELECT dp.pago_id FROM ingresos_bancarios ib 
                JOIN detalles_pagos dp ON ib.detalle_pago_id = dp.id_detalle_pago 
                WHERE ib.referencia = :ref 
                LIMIT 1 
                FOR UPDATE";
        $stmt = $pdo->prepare($sql); 

        foreach ($detallesConReferencia as $idx => $det) {
            $ref = trim($det['referencia']);
            
            // Validacion en memoria contra renglones duplicados en la misma petición
            if (in_array($ref, $refsUsadas)) {
                throw new NegocioException("La referencia '$ref' está repetida en el renglón " . ($idx + 1) . ".", HttpCodigo::BAD_REQUEST->value);
            }
            $refsUsadas[] = $ref;

            $stmt->execute([':ref' => $ref]); 
            $pago_id_bd = $stmt->fetchColumn();

            if ($pago_id_bd) {
                if (empty($this->id_pago) || $pago_id_bd != $this->id_pago) {
                    throw new NegocioException("La referencia bancaria '$ref' (Renglón " . ($idx + 1) . ") ya se encuentra registrada en otro pago.", HttpCodigo::BAD_REQUEST->value);
                }
            }
        }
        return true;
    }

    public function verificarReferenciaDisponible($referencia, $id_pago_actual = null) {
        $sql = "SELECT dp.pago_id FROM ingresos_bancarios ib 
                JOIN detalles_pagos dp ON ib.detalle_pago_id = dp.id_detalle_pago 
                WHERE ib.referencia = :ref LIMIT 1";
        $stmt = $this->get_conex(TipoBaseDatos::NEGOCIO)->prepare($sql);
        $stmt->execute([':ref' => $referencia]);
        $pago_id_bd = $stmt->fetchColumn();
        
        if ($pago_id_bd) {
            if (empty($id_pago_actual) || $pago_id_bd != $id_pago_actual) {
                return true; 
            }
        }
        return false; 
    }

    private function _validar_monto_contra_deuda(PDO $pdo, float $total_abonado): void
    {
        // Deuda histórica + tasa histórica de la mensualidad
        $sql = "SELECT vw.deuda_con_mora, pm.tasa_dolar AS tasa_historica
                FROM vw_estado_cuentas_mensualidad vw
                INNER JOIN mensualidad m ON vw.id_mensualidad = m.id_mensualidad
                INNER JOIN periodos_mensualidad pm ON m.periodo_id = pm.id_periodo
                WHERE vw.id_mensualidad = :id_mensualidad
                LIMIT 1";
        $stmt = $pdo->prepare($sql);
        $stmt->execute([':id_mensualidad' => $this->mensualidad_id]);
        $row = $stmt->fetch(PDO::FETCH_ASSOC);

        $deuda_con_mora_bs = (float) ($row['deuda_con_mora'] ?? 0);
        $tasa_historica    = (float) ($row['tasa_historica']    ?? 1);

        if ($deuda_con_mora_bs <= 0 || $tasa_historica <= 0) {
            throw new NegocioException(
                'La mensualidad seleccionada no presenta deuda pendiente o no existe.',
                HttpCodigo::BAD_REQUEST->value
            );
        }

        $tasa_actual = (float)($this->tasa_dolar ?? GestorTasa::obtener());

        // Deuda en USD (histórico real, invariante)
        $deuda_usd = $deuda_con_mora_bs / $tasa_historica;

        // Sumar pagos PENDIENTES ya registrados sobre esta misma mensualidad.
        // Se excluye el pago que se está modificando para no contar doble.
        $excluirPago = '';
        $params = [':id_mensualidad' => $this->mensualidad_id];

        if (!empty($this->id_pago)) {
            $excluirPago = 'AND p.id_pago <> :id_pago_actual';
            $params[':id_pago_actual'] = (int) $this->id_pago;
        }

        $sqlPend = "SELECT COALESCE(SUM(pm2.monto_abonado / p2.tasa_dolar), 0) AS pendiente_usd
                    FROM pagos_mensualidad pm2
                    INNER JOIN pagos p2 ON pm2.pago_id = p2.id_pago
                    WHERE pm2.mensualidad_id = :id_mensualidad
                      AND p2.activo = 1
                      AND UPPER(p2.estado) = '" . EstadoPago::PENDIENTE->value . "'
                      {$excluirPago}
                    FOR UPDATE";
        $stmtPend = $pdo->prepare($sqlPend);
        $stmtPend->execute($params);
        $pendiente_usd = (float) $stmtPend->fetchColumn();

        // Deuda comprometida = deuda original − pendientes → en Bs actuales
        $deuda_comprometida_usd = max(0.0, $deuda_usd - $pendiente_usd);
        $deuda_comprometida_bs  = $deuda_comprometida_usd * $tasa_actual;

        // Validación con tolerancia de 10 céntimos (redondeo)
        if (round($total_abonado, 2) > (round($deuda_comprometida_bs, 2) + 0.10)) {
            $mensaje  = 'El monto total a pagar (' . number_format($total_abonado, 2, ',', '.') . ' Bs) ';
            $mensaje .= 'no puede superar la deuda comprometida de la mensualidad (';
            $mensaje .= number_format($deuda_comprometida_bs, 2, ',', '.') . ' Bs a la tasa actual).';

            if ($pendiente_usd > 0.01) {
                $pendiente_bs_actual = $pendiente_usd * $tasa_actual;
                $mensaje .= ' Ya tienes ' . number_format($pendiente_bs_actual, 2, ',', '.')
                         . ' Bs en pagos pendientes de aprobación.';
            }

            throw new NegocioException($mensaje, HttpCodigo::BAD_REQUEST->value);
        }
    }

    public function _consultarMensualidadPendiente()
    {
        $tasa_actual = GestorTasa::obtener();

        $sql = "SELECT
                    vw.id_mensualidad,
                    vw.monto_cuota      AS monto,
                    vw.mes,
                    vw.anio,
                    vw.deuda_pendiente  AS pendiente,
                    vw.deuda_con_mora   AS deuda_con_mora_bs,
                    pm.tasa_dolar       AS tasa_historica,
                    m.porcentaje_interes,
                    m.limite_mensualidad,
                    :tasa_actual        AS tasa_actual,

                    (vw.deuda_con_mora / pm.tasa_dolar) AS deuda_usd,
                    COALESCE(pendientes.total_pendiente_usd, 0) AS pendiente_usd,
                    GREATEST(
                        0,
                        (vw.deuda_con_mora / pm.tasa_dolar) - COALESCE(pendientes.total_pendiente_usd, 0)
                    ) AS deuda_comprometida_usd

                FROM vw_estado_cuentas_mensualidad vw
                INNER JOIN mensualidad m ON m.id_mensualidad = vw.id_mensualidad
                INNER JOIN periodos_mensualidad pm ON pm.id_periodo = m.periodo_id
                LEFT JOIN (
                    SELECT pm2.mensualidad_id,
                           SUM(pm2.monto_abonado / p2.tasa_dolar) AS total_pendiente_usd
                    FROM pagos_mensualidad pm2
                    INNER JOIN pagos p2 ON pm2.pago_id = p2.id_pago
                    WHERE p2.activo = 1
                      AND UPPER(p2.estado) = '" . EstadoPago::PENDIENTE->value . "'
                    GROUP BY pm2.mensualidad_id
                ) pendientes ON pendientes.mensualidad_id = vw.id_mensualidad
                WHERE vw.apartamento_id = :id_apartamento
                  AND UPPER(vw.estado_pago) = '" . EstadoPago::PENDIENTE->value . "'
                  AND m.activo = 1
                  AND pm.activo = 1
                ORDER BY vw.anio ASC, vw.mes ASC";

        $stmt = $this->get_conex(TipoBaseDatos::NEGOCIO)->prepare($sql);
        $stmt->bindParam(':id_apartamento', $this->apartamento_id, PDO::PARAM_INT);
        $stmt->bindParam(':tasa_actual', $tasa_actual);
        $stmt->execute();

        return ['estatus' => true, 'datos' => $stmt->fetchAll(PDO::FETCH_ASSOC)];
    }

    private function _consultar()
    {
        $sql = "SELECT v.*, p.tasa_dolar 
                FROM vw_historial_pagos v
                INNER JOIN pagos p ON v.id_pago = p.id_pago
                ORDER BY v.ultima_fecha DESC";
        $stmt = $this->get_conex(TipoBaseDatos::NEGOCIO)->prepare($sql);
        $stmt->execute();
        return ['estatus' => true, 'datos' => $stmt->fetchAll(PDO::FETCH_ASSOC)];
    }

    private function _consultar_por_correo()
    {
        $correoFiltro = $this->correo ?? ($_SESSION['usuario'] ?? null);

        if (!$correoFiltro) {
            throw new NegocioException('Correo no disponible en sesión o parámetros.', HttpCodigo::BAD_REQUEST->value);
        }

        $sql = "SELECT DISTINCT v.*, p.tasa_dolar 
                FROM vw_historial_pagos v
                INNER JOIN pagos p ON v.id_pago = p.id_pago
                INNER JOIN pagos_mensualidad pm2 ON v.id_pago = pm2.pago_id
                INNER JOIN mensualidad m2 ON pm2.mensualidad_id = m2.id_mensualidad
                INNER JOIN habitantes_apartamentos ha2 ON m2.apartamento_id = ha2.apartamento_id
                INNER JOIN habitantes h2 ON ha2.habitante_id = h2.id_habitante
                WHERE h2.correo = :correo
                ORDER BY v.ultima_fecha DESC";

        $stmt = $this->get_conex(TipoBaseDatos::NEGOCIO)->prepare($sql);
        $stmt->execute([':correo' => $correoFiltro]);
        return ['estatus' => true, 'datos' => $stmt->fetchAll(PDO::FETCH_ASSOC)];
    }

    private function _consultar_pago()
    {
        $sqlHead = "SELECT
            p.*,
            pm.mensualidad_id,
            pm.monto_abonado,
            m.apartamento_id,
            m.monto AS monto_mensualidad,
            m.activo AS mensualidad_activa,
            per.id_periodo,
            per.mes,
            per.anio,
            a.nro_apartamento
        FROM pagos p
        LEFT JOIN pagos_mensualidad pm ON p.id_pago = pm.pago_id
        LEFT JOIN mensualidad m ON pm.mensualidad_id = m.id_mensualidad
        LEFT JOIN periodos_mensualidad per ON m.periodo_id = per.id_periodo
        LEFT JOIN apartamentos a ON a.id_apartamento = m.apartamento_id
        WHERE p.id_pago = :id AND p.activo = 1 LIMIT 1";
        
        $stmtH = $this->get_conex(TipoBaseDatos::NEGOCIO)->prepare($sqlHead);
        $stmtH->execute([':id' => $this->id_pago]);
        $cabecera = $stmtH->fetch(PDO::FETCH_ASSOC);

        if (!$cabecera) {
            throw new NegocioException('Pago no encontrado.', HttpCodigo::NO_ENCONTRADO->value);
        }

        if (empty($cabecera['mensualidad_id']) || (isset($cabecera['mensualidad_activa']) && $cabecera['mensualidad_activa'] == 0)) {
            throw new NegocioException('No se pueden preparar los datos de edición. La mensualidad asociada fue eliminada del historial del condominio.', HttpCodigo::BAD_REQUEST->value);
        }

        $sqlDet = "SELECT 
               dp.*, 
               p.tasa_dolar, 
               ib.referencia, 
               ib.banco_id, 
               ib.cuenta_id, 
               ib.imagen, 
               b_emisor.nombre_banco AS banco_emisor,
               CONCAT(b_receptor.nombre_banco, ' - ', cc.numero_cuenta) AS cuenta_receptora
           FROM detalles_pagos dp
           JOIN pagos p ON dp.pago_id = p.id_pago
           LEFT JOIN ingresos_bancarios ib ON dp.id_detalle_pago = ib.detalle_pago_id
           LEFT JOIN bancos b_emisor ON ib.banco_id = b_emisor.id_banco
           LEFT JOIN cuentas_condominio cc ON ib.cuenta_id = cc.id_cuenta
           LEFT JOIN bancos b_receptor ON cc.banco_id = b_receptor.id_banco
           WHERE dp.pago_id = :id";
        $stmtD = $this->get_conex(TipoBaseDatos::NEGOCIO)->prepare($sqlDet);
        $stmtD->execute([':id' => $this->id_pago]);
        $detalles = $stmtD->fetchAll(PDO::FETCH_ASSOC);

        $cabecera['detalles'] = $detalles;

        $sqlMax = "SELECT 
                vw.deuda_pendiente 
                  + COALESCE(pm.monto_abonado, 0) AS maximo_editable
                FROM vw_estado_cuentas_mensualidad vw
                LEFT JOIN pagos_mensualidad pm 
                      ON pm.mensualidad_id = vw.id_mensualidad 
                     AND pm.pago_id = :id_pago
                WHERE vw.id_mensualidad = :mensualidad_id
                LIMIT 1";
                
        $stmtMax = $this->get_conex(TipoBaseDatos::NEGOCIO)->prepare($sqlMax);
        $stmtMax->execute([
            ':id_pago'        => $this->id_pago,
            ':mensualidad_id' => $cabecera['mensualidad_id']
        ]);
        $cabecera['maximo_editable'] = (float) ($stmtMax->fetchColumn() ?: 0);

        // Flags de ownership para el frontend        
        $cabecera['puede_editar']   = false;
        $cabecera['puede_eliminar'] = false;

        $esAdmin = (new Sesiones())->esAdmin();
        $correo  = $_SESSION['usuario'] ?? null;
        $estadoUpper = strtoupper($cabecera['estado'] ?? '');

        // Solo PENDIENTE editables por propietario
        $estadosEditables = [EstadoPago::PENDIENTE->value];
        $estadoEditable   = in_array($estadoUpper, $estadosEditables, true);

        if ($esAdmin) {
            $cabecera['puede_editar']   = true;
            $cabecera['puede_eliminar'] = true;
        } elseif ($estadoEditable && !empty($correo)) {
            $sqlOwn = "SELECT 1
                       FROM pagos p
                       INNER JOIN pagos_mensualidad pm ON pm.pago_id = p.id_pago
                       INNER JOIN mensualidad m ON pm.mensualidad_id = m.id_mensualidad
                       INNER JOIN habitantes_apartamentos ha ON ha.apartamento_id = m.apartamento_id
                       INNER JOIN habitantes h ON ha.habitante_id = h.id_habitante
                       WHERE p.id_pago = :id_pago
                         AND h.correo = :correo
                         AND p.activo = 1
                       LIMIT 1";
            $stmtOwn = $this->get_conex(TipoBaseDatos::NEGOCIO)->prepare($sqlOwn);
            $stmtOwn->execute([':id_pago' => $this->id_pago, ':correo' => $correo]);

            if ($stmtOwn->fetchColumn()) {
                $cabecera['puede_editar']   = true;
                $cabecera['puede_eliminar'] = true;
            }
        }

        $cabecera['analisis_fraude'] = null;
        $cabecera['metadatos_ocr']   = null;

        if ($esAdmin) {
            $sqlOcr = "SELECT analisis_fraude, metadatos
                       FROM comprobantes_ocr
                       WHERE id_pago = :id_pago
                         AND origen_tipo = 'pago'
                       ORDER BY id DESC
                       LIMIT 1";
            $stmtOcr = $this->get_conex(TipoBaseDatos::NEGOCIO)->prepare($sqlOcr);
            $stmtOcr->execute([':id_pago' => $this->id_pago]);
            $rowOcr = $stmtOcr->fetch(PDO::FETCH_ASSOC);

            if ($rowOcr) {
                $cabecera['analisis_fraude'] = !empty($rowOcr['analisis_fraude'])
                    ? json_decode($rowOcr['analisis_fraude'], true)
                    : null;
                $cabecera['metadatos_ocr'] = !empty($rowOcr['metadatos'])
                    ? json_decode($rowOcr['metadatos'], true)
                    : null;
            }
        }

        return ['estatus' => true, 'datos' => $cabecera];
    }

    private function _consultar_cabecera_pago()
    {
        $sql = "SELECT 
                    p.estado, 
                    p.observacion,
                    pm.mensualidad_id,
                    m.apartamento_id
                FROM pagos p
                LEFT JOIN pagos_mensualidad pm ON p.id_pago = pm.pago_id
                LEFT JOIN mensualidad m ON pm.mensualidad_id = m.id_mensualidad
                WHERE p.id_pago = :id_pago AND p.activo = 1
                LIMIT 1";
        
        $stmt = $this->get_conex(TipoBaseDatos::NEGOCIO)->prepare($sql);
        $stmt->execute([':id_pago' => $this->id_pago]);
        $datos = $stmt->fetch(PDO::FETCH_ASSOC);
        
        if (!$datos) {
            throw new NegocioException('Pago no encontrado.', HttpCodigo::NO_ENCONTRADO->value);
        }
        
        return ['estatus' => true, 'datos' => $datos];
    }

    private function _registrar_pago()
    {
        if (empty($this->detalles) || !is_array($this->detalles)) {
            throw new NegocioException('No se recibieron detalles para el pago.', HttpCodigo::BAD_REQUEST->value);
        }

        $pdo = $this->get_conex(TipoBaseDatos::NEGOCIO);
        try {
            $pdo->exec("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
            $pdo->beginTransaction();

            $this->_validar_referencias_unicas($pdo);

            $tasa_transaccion = $this->tasa_dolar ?? 1;
            $sqlHead = "INSERT INTO pagos (estado, observacion, tasa_dolar, activo) VALUES (:est, :obs, :tasa, 1)";
            $stmtHead = $pdo->prepare($sqlHead);
            $estado = $this->estado ?? EstadoPago::PENDIENTE->value;
            $obs = $this->observacion ?? 'Pago registrado por sistema';
            $stmtHead->execute([':est' => $estado, ':obs' => $obs, ':tasa' => $tasa_transaccion]);
            $id_pago = $pdo->lastInsertId();

            $sqlDet = "INSERT INTO detalles_pagos (fecha, monto, tipo_pago, pago_id) 
                       VALUES (:fecha, :monto, :tipo, :pago_id)";
            $stmtDet = $pdo->prepare($sqlDet);

            $sqlBanco = "INSERT INTO ingresos_bancarios (referencia, imagen, detalle_pago_id, banco_id, cuenta_id) 
             VALUES (:ref, :img, :det_id, :banco, :cuenta)";
            $stmtBanco = $pdo->prepare($sqlBanco);

            $total_abonado = 0;

            foreach ($this->detalles as $det) {
                $stmtDet->execute([
                    ':fecha' => $det['fecha_pago'],
                    ':monto' => $det['monto'],
                    ':tipo'  => $det['tipo_pago'],
                    ':pago_id' => $id_pago
                ]);
                $id_detalle = $pdo->lastInsertId();

                $total_abonado += (float)$det['monto'];

                $tipo = strtoupper(trim($det['tipo_pago']));
                $metodosBancarios = [MetodoPago::TRANSFERENCIA->value, MetodoPago::PAGO_MOVIL->value];

                if (in_array($tipo, $metodosBancarios)) {
                    $stmtBanco->execute([
                        ':ref'    => $det['referencia'] ?? '',
                        ':img'    => $det['imagen'] ?? 'default.png',
                        ':det_id' => $id_detalle,
                        ':banco'  => $det['banco_id'] ?? null,
                        ':cuenta' => $det['cuenta_id'] ?? null
                    ]);
                }
            }

            $this->_validar_monto_contra_deuda($pdo, $total_abonado);

            $this->_distribuir_abono_cascada($pdo, $id_pago, $total_abonado);

            $pdo->commit();
            return ['estatus' => true, 'mensaje' => 'Pago registrado con éxito', 'id' => $id_pago];
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    private function _modificar_pago()
    {
        if (empty($this->detalles) || !is_array($this->detalles)) {
            throw new NegocioException('No se recibieron detalles para el pago.', HttpCodigo::BAD_REQUEST->value);
        }

        try {
            $pdo = $this->get_conex(TipoBaseDatos::NEGOCIO);
            $pdo->exec("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
            $pdo->beginTransaction();

            $this->_verificar_ownership_pago($pdo);
            $this->_verificar_estado_editable($pdo);

            $sqlCheck = "SELECT estado FROM pagos WHERE id_pago = :id LIMIT 1 FOR UPDATE";
            $stmtCheck = $pdo->prepare($sqlCheck);
            $stmtCheck->execute([':id' => $this->id_pago]);
            $estadoActual = $stmtCheck->fetchColumn();

            if (!$estadoActual) {
                throw new NegocioException('El pago que intenta modificar no existe.', HttpCodigo::NO_ENCONTRADO->value);
            }

            $this->_validar_referencias_unicas($pdo);

            if (strtoupper($estadoActual) === 'PROCESADO') {
                $sqlIntegridad = "SELECT COUNT(*) 
                                  FROM pagos_mensualidad pm
                                  JOIN mensualidad m ON pm.mensualidad_id = m.id_mensualidad
                                  WHERE pm.pago_id = :id_pago AND m.activo = 1";
                
                $stmtInt = $pdo->prepare($sqlIntegridad);
                $stmtInt->execute([':id_pago' => $this->id_pago]);
                if ($stmtInt->fetchColumn() == 0) {
                    throw new NegocioException('La mensualidad vinculada a este pago procesado ya no se encuentra activa en el historial.', HttpCodigo::BAD_REQUEST->value);
                }
            }

            $tasa_transaccion = $this->tasa_dolar ?? 1;
            $sqlHead = "UPDATE pagos SET estado = :estado, observacion = :obs WHERE id_pago = :id";
            $stmtHead = $pdo->prepare($sqlHead);
            $stmtHead->execute([
                ':estado' => $this->estado,
                ':obs'    => $this->observacion,
                ':id'     => $this->id_pago
            ]);

            $imagenesAConservar = array_column($this->detalles, 'imagen');
            $sqlGetDet = "SELECT id_detalle_pago FROM detalles_pagos WHERE pago_id = :id";
            $stmtGet = $pdo->prepare($sqlGetDet);
            $stmtGet->execute([':id' => $this->id_pago]);
            $detallesViejos = $stmtGet->fetchAll(PDO::FETCH_COLUMN);

            foreach ($detallesViejos as $id_det) {
                $imgAnterior = $this->obtenerNombreImagenPorDetalle($id_det);
                if ($imgAnterior && $imgAnterior !== 'default.png') {
                    if (!in_array($imgAnterior, $imagenesAConservar)) {
                        \haydee\ayuda\GestorImagenes::eliminar($imgAnterior, 'pagos');
                    }
                }
            }

            $pdo->prepare("DELETE FROM ingresos_bancarios WHERE detalle_pago_id IN (SELECT id_detalle_pago FROM detalles_pagos WHERE pago_id = ?)")->execute([$this->id_pago]);
            $pdo->prepare("DELETE FROM pagos_mensualidad WHERE pago_id = ?")->execute([$this->id_pago]);
            $pdo->prepare("DELETE FROM detalles_pagos WHERE pago_id = ?")->execute([$this->id_pago]);

            $sqlDet = "INSERT INTO detalles_pagos (fecha, monto, tipo_pago, pago_id) VALUES (:fecha, :monto, :tipo, :pago_id)";
            $stmtDet = $pdo->prepare($sqlDet);

            $sqlBanco = "INSERT INTO ingresos_bancarios (referencia, imagen, detalle_pago_id, banco_id, cuenta_id) 
             VALUES (:ref, :img, :det_id, :banco, :cuenta)";
            $stmtBanco = $pdo->prepare($sqlBanco);

            $total_abonado = 0;

            foreach ($this->detalles as $det) {
                $stmtDet->execute([
                    ':fecha' => $det['fecha_pago'],
                    ':monto' => $det['monto'],
                    ':tipo'  => $det['tipo_pago'],
                    ':pago_id' => $this->id_pago
                ]);
                $id_detalle = $pdo->lastInsertId();

                $total_abonado += (float)$det['monto'];

                $tipo = strtoupper(trim($det['tipo_pago']));
                $metodosBancarios = [MetodoPago::TRANSFERENCIA->value, MetodoPago::PAGO_MOVIL->value];

                if (in_array($tipo, $metodosBancarios)) {
                    $stmtBanco->execute([
                        ':ref'    => $det['referencia'] ?? '',
                        ':img'    => $det['imagen'] ?? 'default.png',
                        ':det_id' => $id_detalle,
                        ':banco'  => $det['banco_id'] ?? null,
                        ':cuenta' => $det['cuenta_id'] ?? null 
                    ]);
                }
            }

            $this->_validar_monto_contra_deuda($pdo, $total_abonado);

            $this->_distribuir_abono_cascada($pdo, $this->id_pago, $total_abonado);

            $pdo->commit();
            return ['estatus' => true, 'mensaje' => 'Pago actualizado con éxito'];
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

        private function _distribuir_abono_cascada($pdo, $id_pago, $total_abonado)
    {
        $tasa_transaccion = (float)($this->tasa_dolar ?? 1);
        // Convertimos el monto total pagado (Bs actuales) a Dólares
        $remanente_usd = $total_abonado / $tasa_transaccion;
        
        $sqlDeudas = "SELECT 
                        vw.id_mensualidad, 
                        vw.deuda_usd, 
                        pm.tasa_dolar as tasa_historica
                    FROM vw_estado_cuentas_mensualidad vw
                    INNER JOIN mensualidad m ON vw.id_mensualidad = m.id_mensualidad
                    INNER JOIN periodos_mensualidad pm ON m.periodo_id = pm.id_periodo
                    WHERE vw.apartamento_id = :apt_id 
                      AND CONCAT(vw.anio, LPAD(vw.mes, 2, '0')) >= (
                          SELECT CONCAT(per.anio, LPAD(per.mes, 2, '0')) 
                          FROM mensualidad m2 
                          JOIN periodos_mensualidad per ON m2.periodo_id = per.id_periodo
                          WHERE m2.id_mensualidad = :mens_id_inicio
                      )
                    ORDER BY vw.anio ASC, vw.mes ASC
                    FOR UPDATE;";
        
        $stmtDeudas = $pdo->prepare($sqlDeudas);
        $stmtDeudas->execute([
            ':apt_id' => $this->apartamento_id,
            ':mens_id_inicio' => $this->mensualidad_id
        ]);
        
        $meses_pendientes = $stmtDeudas->fetchAll(PDO::FETCH_ASSOC);

        $stmtRel = $pdo->prepare("INSERT INTO pagos_mensualidad (pago_id, mensualidad_id, monto_abonado) VALUES (:pago_id, :mens_id, :monto_abonado)");

        foreach ($meses_pendientes as $mes) {
            if ($remanente_usd <= 0.001) break; 

            $deuda_usd = (float)$mes['deuda_usd'];
            $tasa_hist = (float)$mes['tasa_historica'];
            
            if ($deuda_usd <= 0) continue;

            $abono_usd = ($remanente_usd >= $deuda_usd) ? $deuda_usd : $remanente_usd;
            
            $abono_bs_historico = $abono_usd * $tasa_hist;

            $stmtRel->execute([
                ':pago_id' => $id_pago, 
                ':mens_id' => $mes['id_mensualidad'],
                ':monto_abonado' => $abono_bs_historico
            ]);

            $remanente_usd -= $abono_usd;
        }

        if ($remanente_usd > 0.001) {
            $sqlTasaOriginal = "SELECT pm.tasa_dolar 
                                FROM mensualidad m 
                                JOIN periodos_mensualidad pm ON m.periodo_id = pm.id_periodo 
                                WHERE m.id_mensualidad = :mens_id";
            $stmtTasaOrig = $pdo->prepare($sqlTasaOriginal);
            $stmtTasaOrig->execute([':mens_id' => $this->mensualidad_id]);
            $tasa_original = (float)$stmtTasaOrig->fetchColumn() ?: $tasa_transaccion;
            
            $abono_bs_remanente = $remanente_usd * $tasa_original;

            $stmtRemanente = $pdo->prepare("
                INSERT INTO pagos_mensualidad (pago_id, mensualidad_id, monto_abonado) 
                VALUES (:pago_id, :mens_id, :monto)
                ON DUPLICATE KEY UPDATE monto_abonado = monto_abonado + VALUES(monto_abonado)
            ");
            $stmtRemanente->execute([
                ':pago_id' => $id_pago, 
                ':mens_id' => $this->mensualidad_id,
                ':monto' => $abono_bs_remanente
            ]);
        }
    }

    private function _eliminar_pago()
    {
        $pdo = $this->get_conex(TipoBaseDatos::NEGOCIO);
        $pdo->beginTransaction();
        try {
            $this->_verificar_ownership_pago($pdo);
            $this->_verificar_estado_editable($pdo);
            
            $sql = "UPDATE pagos SET activo = 0 WHERE id_pago = :id";
            $stmt = $this->get_conex(TipoBaseDatos::NEGOCIO)->prepare($sql);

            $stmt->execute([':id' => $this->id_pago]);
            $pdo->commit();
            return ['estatus' => true, 'mensaje' => 'Pago anulado correctamente'];
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    private function _consultar_por_mes_anio($params)
    {
        $mesFiltro = (int)$params['mes'];
        $anioFiltro = (int)$params['anio'];
        $correoFiltro = $params['correo'] ?? null;

        $ejecucion = [
            ':mes' => $mesFiltro, 
            ':anio' => $anioFiltro
        ];

        if (!empty($correoFiltro)) {
            $sql = "SELECT DISTINCT v.* FROM vw_historial_pagos v 
                    INNER JOIN pagos_mensualidad pm2 ON v.id_pago = pm2.pago_id
                    INNER JOIN mensualidad m2 ON pm2.mensualidad_id = m2.id_mensualidad
                    INNER JOIN habitantes_apartamentos ha2 ON m2.apartamento_id = ha2.apartamento_id
                    INNER JOIN habitantes h2 ON ha2.habitante_id = h2.id_habitante
                    WHERE MONTH(v.ultima_fecha) = :mes 
                      AND YEAR(v.ultima_fecha) = :anio 
                      AND h2.correo = :correo
                    ORDER BY v.ultima_fecha DESC, v.id_pago DESC";
            $ejecucion[':correo'] = $correoFiltro;
        } else {
            $sql = "SELECT v.* FROM vw_historial_pagos v 
                    WHERE MONTH(v.ultima_fecha) = :mes AND YEAR(v.ultima_fecha) = :anio 
                    ORDER BY v.ultima_fecha DESC, v.id_pago DESC";
        }

        $stmt = $this->get_conex(TipoBaseDatos::NEGOCIO)->prepare($sql);
        $stmt->execute($ejecucion);
        return ['estatus' => true, 'datos' => $stmt->fetchAll(PDO::FETCH_ASSOC)];
    }

    private function _obtener_periodos_activos()
    {
        $sql = "SELECT DISTINCT MONTH(dp.fecha) AS mes, YEAR(dp.fecha) AS anio
                FROM detalles_pagos dp
                INNER JOIN pagos p ON dp.pago_id = p.id_pago
                WHERE p.activo = 1
                ORDER BY anio DESC, mes DESC";

        $stmt = $this->get_conex(TipoBaseDatos::NEGOCIO)->prepare($sql);
        $stmt->execute();
        return ['estatus' => true, 'datos' => $stmt->fetchAll(PDO::FETCH_ASSOC)];
    }

    private function _consultar_estado_cuenta()
    {
        $params = [];
        
        if (!empty($this->correo)) {
            $sql = "SELECT 
                        vw.id_mensualidad,
                        vw.monto_cuota AS monto_original,
                        vw.mes,
                        vw.anio,
                        vw.deuda_pendiente AS pendiente,
                        vw.nro_apartamento
                    FROM vw_estado_cuentas_mensualidad vw
                    INNER JOIN habitantes_apartamentos ha ON vw.apartamento_id = ha.apartamento_id
                    INNER JOIN habitantes h ON ha.habitante_id = h.id_habitante
                    WHERE vw.estado_pago = '" . EstadoPago::PENDIENTE->value . "'
                      AND h.correo = :correo
                    ORDER BY vw.anio ASC, vw.mes ASC";
            $params[':correo'] = $this->correo;
        } else {
            $sql = "SELECT 
                        vw.id_mensualidad,
                        vw.monto_cuota AS monto_original,
                        vw.mes,
                        vw.anio,
                        vw.nro_apartamento,
                        vw.deuda_pendiente AS pendiente
                    FROM vw_estado_cuentas_mensualidad vw
                    WHERE vw.estado_pago = '" . EstadoPago::PENDIENTE->value . "'
                    ORDER BY vw.anio ASC, vw.mes ASC";
        }
                
        $stmt = $this->get_conex(TipoBaseDatos::NEGOCIO)->prepare($sql);
        $stmt->execute($params);
        return ['estatus' => true, 'datos' => $stmt->fetchAll(PDO::FETCH_ASSOC)];
    }

    private function _cambiar_estado_pago()
    {
        $pdo = $this->get_conex(TipoBaseDatos::NEGOCIO);
        
        try {
            $pdo->beginTransaction();

            $sqlCheck = "SELECT estado FROM pagos WHERE id_pago = :id LIMIT 1 FOR UPDATE";
            $stmtCheck = $pdo->prepare($sqlCheck);
            $stmtCheck->execute([':id' => $this->id_pago]);
            $estadoActual = $stmtCheck->fetchColumn();

            if (!$estadoActual) {
                throw new NegocioException('El pago especificado no existe.', HttpCodigo::NO_ENCONTRADO->value);
            }

            if (strtoupper($this->estado) === 'PROCESADO') {
                $sqlIntegridad = "SELECT COUNT(*) 
                                  FROM pagos_mensualidad pm
                                  JOIN mensualidad m ON pm.mensualidad_id = m.id_mensualidad
                                  WHERE pm.pago_id = :id_pago AND m.activo = 1";
                
                $stmtInt = $pdo->prepare($sqlIntegridad);
                $stmtInt->execute([':id_pago' => $this->id_pago]);
                $mensualidadesValidas = $stmtInt->fetchColumn();

                if ($mensualidadesValidas == 0) {
                    throw new NegocioException('No se puede procesar el pago porque la mensualidad a la que estaba vinculado fue removida o desactivada.', HttpCodigo::BAD_REQUEST->value);
                }
            }

            $sql = "UPDATE pagos SET estado = :estado, observacion = :observacion WHERE id_pago = :id_pago";
            $stmt = $pdo->prepare($sql);
            $stmt->execute([
                ':estado'      => $this->estado,
                ':observacion' => $this->observacion ?? 'Estado actualizado desde la administración',
                ':id_pago'     => $this->id_pago
            ]);

            $pdo->commit();
            
            return [
                'estatus' => true, 
                'mensaje' => "El estado de la transacción ha sido actualizado a " . strtolower($this->estado) . " con éxito."
            ];
            
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    private function obtenerNombreImagenPorDetalle($idDetalle)
    {
        $sql = "SELECT imagen FROM ingresos_bancarios WHERE detalle_pago_id = :id";
        $stmt = $this->get_conex(TipoBaseDatos::NEGOCIO)->prepare($sql);
        $stmt->execute([':id' => $idDetalle]);
        return $stmt->fetchColumn();
    }

    /**
     * Devuelve las mensualidades pendientes de un apartamento ordenadas
     * Se usa en el OCR
     */
    public function obtenerMensualidadesPendientesPorApartamento(int $apartamentoId): array
    {
        $sql = "SELECT
                    vw.id_mensualidad,
                    vw.monto_cuota,
                    vw.deuda_con_mora,
                    vw.deuda_pendiente,
                    vw.mes,
                    vw.anio,
                    pm.tasa_dolar AS tasa_historica
                FROM vw_estado_cuentas_mensualidad vw
                INNER JOIN mensualidad m           ON m.id_mensualidad = vw.id_mensualidad
                INNER JOIN periodos_mensualidad pm ON pm.id_periodo    = m.periodo_id
                WHERE vw.apartamento_id = :apt_id
                  AND vw.estado_pago = '" . EstadoPago::PENDIENTE->value . "'
                  AND m.activo = 1
                  AND pm.activo = 1
                ORDER BY vw.anio ASC, vw.mes ASC";
        $stmt = $this->get_conex(TipoBaseDatos::NEGOCIO)->prepare($sql);
        $stmt->execute([':apt_id' => $apartamentoId]);
        return $stmt->fetchAll(PDO::FETCH_ASSOC);
    }

    /**
     * Referencias registradas en los últimos N meses (para contexto R1).
     */
    public function obtenerReferenciasRecientes(int $meses = 24): array
    {
        $sql = "SELECT DISTINCT ib.referencia
                FROM ingresos_bancarios ib
                INNER JOIN detalles_pagos dp ON ib.detalle_pago_id = dp.id_detalle_pago
                INNER JOIN pagos p           ON dp.pago_id = p.id_pago
                WHERE p.activo = 1
                  AND ib.referencia IS NOT NULL
                  AND ib.referencia <> ''
                  AND dp.fecha >= DATE_SUB(CURDATE(), INTERVAL :meses MONTH)";
        $stmt = $this->get_conex(TipoBaseDatos::NEGOCIO)->prepare($sql);
        $stmt->bindValue(':meses', $meses, PDO::PARAM_INT);
        $stmt->execute();
        return array_values(array_filter($stmt->fetchAll(PDO::FETCH_COLUMN)));
    }

    /**
     * Info de una mensualidad concreta (para derivar mes_cobro desde el select).
     */
    public function obtenerInfoMensualidad(int $idMensualidad): ?array
    {
        $sql = "SELECT id_mensualidad, monto_cuota, mes, anio, deuda_pendiente, deuda_con_mora
                FROM vw_estado_cuentas_mensualidad
                WHERE id_mensualidad = :id
                LIMIT 1";
        $stmt = $this->get_conex(TipoBaseDatos::NEGOCIO)->prepare($sql);
        $stmt->execute([':id' => $idMensualidad]);
        $row = $stmt->fetch(PDO::FETCH_ASSOC);
        return $row ?: null;
    }

    /**
     * Cuota esperada del apartamento. Prioriza el mes indicado; si no existe
     * la cuota pendiente de ese mes, cae a la más antigua pendiente.
     */
    public function obtenerCuotaEsperadaPorApartamento(int $apartamentoId, ?string $mesCobro = null): ?float
    {
        if ($mesCobro !== null) {
            $sql = "SELECT deuda_con_mora
                    FROM vw_estado_cuentas_mensualidad
                    WHERE apartamento_id = :apt
                      AND estado_pago = '" . EstadoPago::PENDIENTE->value . "'
                      AND CONCAT(anio, '-', LPAD(mes, 2, '0')) = :mes
                    LIMIT 1";
            $stmt = $this->get_conex(TipoBaseDatos::NEGOCIO)->prepare($sql);
            $stmt->execute([':apt' => $apartamentoId, ':mes' => $mesCobro]);
            $v = $stmt->fetchColumn();
            if ($v !== false && $v !== null) return (float) $v;
        }

        $sql = "SELECT deuda_con_mora
                FROM vw_estado_cuentas_mensualidad
                WHERE apartamento_id = :apt AND estado_pago = '" . EstadoPago::PENDIENTE->value . "'
                ORDER BY anio ASC, mes ASC LIMIT 1";
        $stmt = $this->get_conex(TipoBaseDatos::NEGOCIO)->prepare($sql);
        $stmt->execute([':apt' => $apartamentoId]);
        $v = $stmt->fetchColumn();
        return ($v !== false && $v !== null) ? (float) $v : null;
    }
    
    /**
     * Genera el recibo PDF de un pago.
     * Solo propietario (de sus apartamentos) o admin.
     * Solo PROCESADO — no se emite recibo de pagos pendientes/rechazados.
     * Se usa en la app
     */
    private function _generar_recibo_pago()
    {
        $pdo = $this->get_conex(TipoBaseDatos::NEGOCIO);

        // 1) Existe y está activo
        $stmt = $pdo->prepare("SELECT estado FROM pagos WHERE id_pago = :id AND activo = 1 LIMIT 1");
        $stmt->execute([':id' => $this->id_pago]);
        $estado = $stmt->fetchColumn();

        if (!$estado) {
            throw new NegocioException('Pago no encontrado.', HttpCodigo::NO_ENCONTRADO->value);
        }

        if (strtoupper($estado) !== 'PROCESADO') {
            throw new NegocioException(
                'Solo se puede generar recibo de pagos aprobados por la administración.',
                HttpCodigo::BAD_REQUEST->value
            );
        }

        // Ownership
        $this->_verificar_ownership_pago($pdo);

        // Reusar la query del web vía Reportes
        $reportes = new Reportes();
        $reportes->set_id_pago((int) $this->id_pago);
        $res = $reportes->realizar_consulta('consultar_recibo_pago');

        if (!$res['estatus']) {
            throw new NegocioException(
                $res['mensaje'] ?? 'No se pudo ensamblar el recibo.',
                HttpCodigo::BAD_REQUEST->value
            );
        }

        // Generar PDF (base64)
        $rutaVista = ROOT_PATH . '/vista/reportes/reportes_pdf/pdf/recibo_pago_pdf.php';
        if (!is_file($rutaVista)) {
            throw new NegocioException('Template del recibo no disponible.', HttpCodigo::ERROR_INTERNO->value);
        }

        $pdf = GestorPDF::generarBase64($rutaVista, [
            'detalles_recibo' => $res['datos'],
            'meses_nombres'   => ['Enero','Febrero','Marzo','Abril','Mayo','Junio',
                                  'Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'],
        ]);

        return [
            'estatus' => true,
            'datos'   => [
                'pdf_base64'     => $pdf['pdf_base64'],
                'nombre_archivo' => 'recibo_pago_' . $res['datos']['id_pago'] . '_' . date('Ymd_His') . '.pdf',
                'mime'           => 'application/pdf',
                'tamano_bytes'   => $pdf['tamano_bytes'],
            ],
        ];
    }

}