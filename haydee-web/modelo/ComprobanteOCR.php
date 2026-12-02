<?php
namespace haydee\modelo;

use PDO;
use haydee\enums\TipoBaseDatos;
use haydee\enums\HttpCodigo;
use haydee\excepciones\NegocioException;

class ComprobanteOCR extends Conexion
{
    private $id;
    private $imagen_hash;
    private $imagen_path;
    private $origen_tipo;
    private $id_pago;
    private $id_gasto;
    private $datos_ocr;
    private $datos_confirmados_por_admin;
    private $analisis_fraude;
    private $metadatos;
    private $admin_id;

    private const ORIGENES_VALIDOS = ['pago', 'gasto'];
    private const REGEX_HASH = '/^[a-f0-9]{64}$/';

    // ─── setters / getters ───────────────────────────────────
    public function set_id($v) { $this->id = $v; }
    public function get_id() { return $this->id; }
    public function set_imagen_hash($v) { $this->imagen_hash = $v; }
    public function get_imagen_hash() { return $this->imagen_hash; }
    public function set_imagen_path($v) { $this->imagen_path = $v; }
    public function get_imagen_path() { return $this->imagen_path; }
    public function set_origen_tipo($v) { $this->origen_tipo = $v; }
    public function get_origen_tipo() { return $this->origen_tipo; }
    public function set_id_pago($v) { $this->id_pago = $v; }
    public function get_id_pago() { return $this->id_pago; }
    public function set_id_gasto($v) { $this->id_gasto = $v; }
    public function get_id_gasto() { return $this->id_gasto; }
    public function set_datos_ocr($v) { $this->datos_ocr = $v; }
    public function get_datos_ocr() { return $this->datos_ocr; }
    public function set_datos_confirmados_por_admin($v) { $this->datos_confirmados_por_admin = $v; }
    public function get_datos_confirmados_por_admin() { return $this->datos_confirmados_por_admin; }
    public function set_analisis_fraude($v) { $this->analisis_fraude = $v; }
    public function get_analisis_fraude() { return $this->analisis_fraude; }
    public function set_metadatos($v) { $this->metadatos = $v; }
    public function get_metadatos() { return $this->metadatos; }
    public function set_admin_id($v) { $this->admin_id = $v; }
    public function get_admin_id() { return $this->admin_id; }

    public function realizar_consulta($accion, $param = null)
    {
        $metodo = '_' . $accion;
        if (!method_exists($this, $metodo)) {
            throw new NegocioException(
                "La acción '$accion' no está implementada.",
                HttpCodigo::BAD_REQUEST->value
            );
        }
        return $param !== null ? $this->$metodo($param) : $this->$metodo();
    }

    // PERSISTENCIA

    private function _persistir()
    {
        // Reglas de negocio
        $this->validarOrigenYDestino();
        $this->validarHash();

        $diff = self::calcularDiff(
            $this->datos_ocr ?? [],
            $this->datos_confirmados_por_admin ?? []
        );

        $payloadConfirmado = json_encode([
            'datos' => $this->datos_confirmados_por_admin,
            'diff'  => $diff,
        ], JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION);

        $sql = "INSERT INTO comprobantes_ocr
                  (imagen_hash, imagen_path, origen_tipo,
                   id_pago, id_gasto,
                   datos_ocr, datos_confirmados_por_admin,
                   analisis_fraude, metadatos, config_reranker_snapshot,
                   admin_id)
                VALUES
                  (:hash, :path, :origen,
                   :id_pago, :id_gasto,
                   :ocr, :confirmado,
                   :fraude, :meta, NULL,
                   :admin)";

        $pdo = $this->get_conex(TipoBaseDatos::NEGOCIO);

        try {
            $stmt = $pdo->prepare($sql);
            $stmt->execute([
                ':hash'       => $this->imagen_hash,
                ':path'       => $this->imagen_path,
                ':origen'     => $this->origen_tipo,
                ':id_pago'    => $this->id_pago ?: null,
                ':id_gasto'   => $this->id_gasto ?: null,
                ':ocr'        => json_encode($this->datos_ocr, JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION),
                ':confirmado' => $payloadConfirmado,
                ':fraude'     => json_encode($this->analisis_fraude, JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION),
                ':meta'       => json_encode($this->metadatos, JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION),
                ':admin'      => (int) $this->admin_id,
            ]);
            $id = (int) $pdo->lastInsertId();
            return ['estatus' => true, 'id' => $id];
        } catch (\PDOException $e) {
            // UNIQUE(imagen_hash) violado = mismo archivo ya persistido → idempotente
            if ($e->getCode() === '23000') {
                error_log("ComprobanteOCR: hash ya persistido, se omite ({$this->imagen_hash})");
                return ['estatus' => true, 'id' => null, 'mensaje' => 'ya persistido'];
            }
            throw $e;
        }
    }

    private function validarOrigenYDestino(): void
    {
        if (!in_array($this->origen_tipo, self::ORIGENES_VALIDOS, true)) {
            throw new NegocioException(
                "origen_tipo inválido: '{$this->origen_tipo}'. Válidos: " . implode(', ', self::ORIGENES_VALIDOS),
                HttpCodigo::BAD_REQUEST->value
            );
        }
        // Regla: exactamente uno de id_pago/id_gasto, y coincide con origen_tipo.
        $hayPago  = !empty($this->id_pago);
        $hayGasto = !empty($this->id_gasto);

        if ($this->origen_tipo === 'pago' && (!$hayPago || $hayGasto)) {
            throw new NegocioException('origen_tipo=pago requiere id_pago no nulo e id_gasto nulo.', HttpCodigo::BAD_REQUEST->value);
        }
        if ($this->origen_tipo === 'gasto' && (!$hayGasto || $hayPago)) {
            throw new NegocioException('origen_tipo=gasto requiere id_gasto no nulo e id_pago nulo.', HttpCodigo::BAD_REQUEST->value);
        }
        if ((int) $this->admin_id <= 0) {
            throw new NegocioException('admin_id es obligatorio.', HttpCodigo::BAD_REQUEST->value);
        }
    }

    private function validarHash(): void
    {
        if (!preg_match(self::REGEX_HASH, (string) $this->imagen_hash)) {
            throw new NegocioException('imagen_hash debe ser SHA256 hexadecimal (64 chars).', HttpCodigo::BAD_REQUEST->value);
        }
    }

    // EXPORT

    /**
     * Consulta registros en un rango. Devuelve filas crudas (JSONs como string).
     * El servicio deserializa y arma el ZIP.
     */
    public function consultarParaExport(string $desdeDt, string $hastaDt): array
    {
        $sql = "SELECT id, imagen_hash, imagen_path, origen_tipo,
                       id_pago, id_gasto,
                       datos_ocr, datos_confirmados_por_admin,
                       analisis_fraude, metadatos, admin_id, timestamp
                FROM comprobantes_ocr
                WHERE timestamp BETWEEN :desde AND :hasta
                ORDER BY timestamp ASC";
        $stmt = $this->get_conex(TipoBaseDatos::NEGOCIO)->prepare($sql);
        $stmt->execute([':desde' => $desdeDt, ':hasta' => $hastaDt]);
        return $stmt->fetchAll(PDO::FETCH_ASSOC);
    }

    // HELPERS ESTÁTICOS 
    public static function calcularDiff(array $datosOCR, array $datosConfirmados): array
    {
        $map = [
            'numero_referencia' => ['ocr' => 'numero_referencia', 'admin' => 'numero_referencia'],
            'monto_detectado'   => ['ocr' => 'monto_detectado',   'admin' => 'monto'],
            'fecha_operacion'   => ['ocr' => 'fecha_operacion',   'admin' => 'fecha_operacion'],
            'banco_origen'      => ['ocr' => 'banco_origen',      'admin' => 'banco_codigo'],
        ];

        $diff = [];
        foreach ($map as $nombre => $cfg) {
            $ocr = $datosOCR[$cfg['ocr']]           ?? null;
            $adm = $datosConfirmados[$cfg['admin']] ?? null;

            if (is_numeric($ocr) && is_numeric($adm)) {
                if ((float) $ocr === (float) $adm) {
                    continue;
                }
            }

            if ($ocr !== $adm) {
                $diff[$nombre] = ['ocr' => $ocr, 'admin' => $adm];
            }
        }
        return $diff;
    }

    // CONSULTAS AUXILIARES (cron, auditoría) 

    /**
     * Lista todos los imagen_path registrados (para detección de huérfanos FS).
     */
    public function listarPathsRegistrados(): array
    {
        $sql = "SELECT imagen_path FROM comprobantes_ocr";
        $stmt = $this->get_conex(TipoBaseDatos::NEGOCIO)->query($sql);
        return $stmt->fetchAll(PDO::FETCH_COLUMN);
    }

    /**
     * Lista todos los registros con id + hash + path (para detección de huérfanos BD).
     */
    public function listarTodosConPath(): array
    {
        $sql = "SELECT id, imagen_hash, imagen_path FROM comprobantes_ocr ORDER BY id";
        $stmt = $this->get_conex(TipoBaseDatos::NEGOCIO)->query($sql);
        return $stmt->fetchAll(PDO::FETCH_ASSOC);
    }

    public static function validarRangoFechas(string $desde, string $hasta): array
    {
        $desdeTs = strtotime($desde);
        $hastaTs = strtotime($hasta);

        if ($desdeTs === false || $hastaTs === false) {
            throw new NegocioException('Fechas inválidas. Formato: YYYY-MM-DD.', HttpCodigo::NO_PROCESABLE->value);
        }
        if ($desdeTs > $hastaTs) {
            throw new NegocioException('desde no puede ser posterior a hasta.', HttpCodigo::NO_PROCESABLE->value);
        }
        if (($hastaTs - $desdeTs) > 366 * 86400) {
            throw new NegocioException('El rango máximo es de 1 año.', HttpCodigo::NO_PROCESABLE->value);
        }
        return [
            'desde_dt' => date('Y-m-d 00:00:00', $desdeTs),
            'hasta_dt' => date('Y-m-d 23:59:59', $hastaTs),
        ];
    }
}