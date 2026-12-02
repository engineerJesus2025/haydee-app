<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Gastos | Inicio</title>
    <?php
    require_once ROOT_PATH . "/vista/componentes/estilos.php";
    ?>
</head>

<body id="body-pd" class="body-pd">
    <div class="container-fluid">
        <div class="row flex-nowrap">

            <?php
            require_once ROOT_PATH . "/vista/componentes/navbar.php";
            ?>

            <div class="col d-flex flex-column  min-vh-100 gris">

                <?php
                require_once ROOT_PATH . "/vista/componentes/header.php";
                ?>

                <main class="col ps-md-2 pt-2 mb-5">

                    <div class="page-header pt-3">
                        <h2 id="titulo_pagina">GESTIONAR GASTOS</h2>
                    </div>
                    <p class="lead"></p>
                    <hr>

                    <div class="row mb-3">
                        <div class="col-12">
                            <div class="card p-4 shadow-lg">
                                <div class="row">
                                    <div class="col-12 col-sm-6 mb-4">
                                        <?php require ROOT_PATH . "/vista/componentes/boton_nuevo.php"; ?>
                                    </div>
                                    <div class="col-12 col-sm-6 mb-4">
                                        <?php require_once ROOT_PATH . "/vista/componentes/buscador_global.php"; ?>
                                    </div>
                                </div>

                                <div id="tabla_gastos" class="tabla-sistema-haydee"></div>
                            </div>
                            
                        </div>
                    </div>
                </main>
            </div>
        </div>
    </div>

    <!-- Componentes -->
    <?php
        require_once ROOT_PATH . "/vista/componentes/footer.php";
        require_once ROOT_PATH . "/vista/componentes/script.php";
        require_once ROOT_PATH . "/vista/componentes/modal_carga.php";
        require_once ROOT_PATH . "/vista/componentes/boton_ayuda.php";
        // Modales
        require_once ROOT_PATH . "/vista/gastos/gastos_modal.php";
    ?>
    
    <!-- Modales -->
    <div class="modal fade" id="modal_vista_previa" tabindex="-1" aria-hidden="true">
        <div class="modal-dialog modal-dialog-scrollable modal-xl modal-dialog modal-dialog-scrollable-scrollable">
            <div class="modal-content card shadow-lg">
                
                <div class="modal-header bg-primary text-white border-bottom-0">
                    <h5 class="modal-title fw-bold">
                        <i class="bi bi-cart-check me-2"></i>Detalles del Gasto
                    </h5>
                    <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Cerrar"></button>
                </div>
                
                <div class="modal-body rounded-bottom p-4">
                    
                    <div class="p-3 mb-4 rounded border shadow-sm card-item">
                        <div class="row text-center g-3 align-items-center">
                            
                            <div class="col-md-4 border-end">
                                <span class="text-muted text-uppercase fw-bold d-block mb-2" style="font-size: 0.7rem; letter-spacing: 0.5px;">
                                    Clasificación
                                </span>
                                <span id="vp_clasificacion" class="badge fs-6 px-3 py-2 shadow-sm">---</span>
                            </div>

                            <div class="col-md-4 border-end">
                                <span class="text-muted text-uppercase fw-bold d-block mb-1" style="font-size: 0.7rem; letter-spacing: 0.5px;">Concepto:</span>
                                <h6 id="vista_concepto" class="mb-0 fw-bold">---</h6>
                            </div>
                            <div class="col-md-4">
                                <span class="text-muted text-uppercase fw-bold d-block mb-1" style="font-size: 0.7rem; letter-spacing: 0.5px;">Proveedor Asociado</span>
                                <h6 id="vp_proveedor" class="text-primary mb-0 fw-bold">---</h6>
                            </div>

                        </div>
                    </div>

                    <div class="px-4 py-3 border rounded shadow-sm mb-4 card-item">
                        <span class="text-muted text-uppercase fw-bold d-block mb-1" style="font-size: 0.75rem;"><i class="bi bi-card-text me-1"></i> Descripción General</span>
                        <p id="vp_descripcion" class="mb-0 fst-italic" style="font-size: 0.9rem;">---</p>
                    </div>

                    <div class="card border-0 shadow-sm">
                        <div class="card-header border-bottom py-3">
                            <h6 class="mb-0 fw-bold"><i class="bi bi-list-check me-2"></i>Desglose de Transferencias / Depósitos</h6>
                        </div>
                        <div class="card-body p-0">
                            <div id="tabla_detalles_gastos" class="tabla-sistema-haydee m-0 border-0 rounded-bottom"></div>
                        </div>
                    </div>

                </div>
                
                <div class="modal-footer justify-content-end">
                    <button type="button" class="btn btn-soft-secondary px-4" data-bs-dismiss="modal">
                        <i class="bi bi-x-circle me-2"></i> Cerrar
                    </button>
                </div>
            </div>
        </div>
    </div>

    <div class="modal fade" id="modal_vista_previa_detalles" tabindex="-1" aria-labelledby="modal_vista_previa_detalles_label" aria-hidden="true">
        <div class="modal-dialog modal-dialog-scrollable modal-lg modal-dialog-centered">
            <div class="modal-content card shadow-lg">
                
                <div class="modal-header bg-primary text-white border-bottom-0">
                    <h5 class="modal-title fw-bold" id="modal_vista_previa_detalles_label">
                        <i class="bi bi-receipt-cutoff me-2"></i>Información del Detalle de Gasto
                    </h5>
                    <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Cerrar"></button>
                </div>

                <div class="modal-body rounded-bottom p-4">
                    <div class="row g-4">
                        
                        <!-- Columna Izquierda: Información Financiera y Bancaria -->
                        <div class="col-12 col-lg-7 d-flex flex-column gap-3">
                            
                            <!-- Tarjeta Destacada: Monto -->
                            <div class="p-3 rounded border shadow-sm card-item d-flex align-items-center justify-content-between">
                                <div>
                                    <span class="text-muted text-uppercase fw-bold d-block mb-1" style="font-size: 0.7rem; letter-spacing: 0.5px;">
                                        <i class="bi bi-cash-coin me-1"></i>Monto Pagado
                                    </span>
                                    <div id="vista_monto_detalles" class="fs-5">---</div>
                                </div>
                                <div class="badge-soft-success rounded-circle d-flex align-items-center justify-content-center" style="width: 46px; height: 46px;">
                                    <i class="bi bi-currency-dollar fs-4"></i>
                                </div>
                            </div>

                            <!-- Fila: Fecha y Método de Pago -->
                            <div class="row g-3">
                                <div class="col-12 col-sm-6">
                                    <div class="p-3 rounded border shadow-sm card-item h-100">
                                        <span class="text-muted text-uppercase fw-bold d-block mb-1" style="font-size: 0.7rem; letter-spacing: 0.5px;">
                                            <i class="bi bi-calendar-event me-1"></i>Fecha del Pago
                                        </span>
                                        <span id="vista_fecha_detalles" class="fw-bold d-block">---</span>
                                    </div>
                                </div>
                                <div class="col-12 col-sm-6">
                                    <div class="p-3 rounded border shadow-sm card-item h-100">
                                        <span class="text-muted text-uppercase fw-bold d-block mb-2" style="font-size: 0.7rem; letter-spacing: 0.5px;">
                                            <i class="bi bi-credit-card me-1"></i>Método de Pago
                                        </span>
                                        <div id="vista_metodo_pago_detalles">---</div>
                                    </div>
                                </div>
                            </div>

                            <!-- Tarjeta: Datos Bancarios -->
                            <div class="p-3 rounded border shadow-sm card-item">
                                <span class="text-muted text-uppercase fw-bold d-block mb-3 border-bottom vp-border-color pb-2" style="font-size: 0.7rem; letter-spacing: 0.5px;">
                                    <i class="bi bi-bank me-1"></i>Datos Bancarios
                                </span>
                                
                                <div class="mb-3">
                                    <small class="text-muted d-block">Cuenta / Banco</small>
                                    <span id="vista_nombre_cuenta_detalles" class="fw-semibold">---</span>
                                </div>

                                <div>
                                    <small class="text-muted d-block">Número de Referencia</small>
                                    <span id="vista_referencia_detalles" class="fw-bold font-monospace">---</span>
                                </div>
                            </div>

                        </div>

                        <!-- Columna Derecha: Comprobante -->
                        <div class="col-12 col-lg-5">
                            <div class="p-3 rounded border shadow-sm card-item h-100 d-flex flex-column">
                                <div class="d-flex justify-content-between align-items-center mb-2 border-bottom vp-border-color pb-2">
                                    <span class="text-muted text-uppercase fw-bold" style="font-size: 0.7rem; letter-spacing: 0.5px;">
                                        <i class="bi bi-image me-1"></i>Comprobante
                                    </span>
                                    <a id="btn_abrir_imagen_detalles" href="#" target="_blank" class="btn btn-sm btn-soft-info py-0 px-2 d-none" title="Ver en tamaño completo">
                                        <i class="bi bi-arrows-fullscreen me-1"></i>Ampliar
                                    </a>
                                </div>

                                <div class="flex-grow-1 d-flex flex-column justify-content-center align-items-center text-center my-auto py-2">
                                    <img id="vista_imagen_detalles" src="" class="img-fluid border rounded shadow-sm d-none"
                                        style="max-height: 290px; object-fit: contain;" alt="Vista previa del comprobante"
                                        onerror="this.classList.add('d-none'); document.getElementById('btn_abrir_imagen_detalles')?.classList.add('d-none'); document.getElementById('mensaje_error_imagen_detalles').classList.remove('d-none');">

                                    <!-- Estado: Sin comprobante (ej. pagos en efectivo) -->
                                    <div id="sin_imagen_detalles" class="text-muted py-4 d-none">
                                        <i class="bi bi-file-earmark-text fs-1 d-block mb-2 opacity-50"></i>
                                        <span class="small d-block">Este pago no posee comprobante adjunto.</span>
                                    </div>

                                    <!-- Estado: Error al cargar archivo -->
                                    <div id="mensaje_error_imagen_detalles" class="text-danger py-4 d-none">
                                        <i class="bi bi-exclamation-triangle-fill fs-1 d-block mb-2"></i>
                                        <span class="small fw-semibold d-block">No se pudo cargar la imagen del comprobante.</span>
                                    </div>
                                </div>
                            </div>
                        </div>

                    </div>
                </div>

                <div class="modal-footer justify-content-end">
                    <button type="button" class="btn btn-soft-secondary px-4" data-bs-dismiss="modal">
                        <i class="bi bi-x-circle me-2"></i>Cerrar
                    </button>
                </div>
            </div>
        </div>
    </div>
    <!-- Scripts personalizado -->
    <script type="text/javascript" src="<?php echo URL_BASE; ?>recursos/js/validaciones/gastos_validar.js"></script>
    <script type="text/javascript" src="<?php echo URL_BASE; ?>recursos/js/consultas_ajax/gastos_ajax.js"></script>
</body>
</html>