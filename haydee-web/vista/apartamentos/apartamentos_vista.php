<!DOCTYPE html>
<html>
<head>
    <title>Apartamentos | Inicio</title>
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <?php
    require_once ROOT_PATH . "/vista/componentes/estilos.php";
    ?>
</head>
<body id="body-pd" class="body-pd">
    <div class="container-fluid">
        <div class="row flex-nowrap ">

            <?php
            require_once ROOT_PATH . "/vista/componentes/navbar.php";
            ?>

            <div class="col d-flex flex-column  min-vh-100 gris">

                <?php
                require_once ROOT_PATH . "/vista/componentes/header.php";
                ?>
                <main class="col ps-md-2 pt-2 mb-5">
                    <div class="page-header pt-3">
                        <h2 id="titulo_pagina">GESTIONAR APARTAMENTOS Y HABITANTES</h2>
                    </div>
                    <p class="lead"></p>
                    <hr>

                    <div class="row mb-3">
                        <div class="col-12">
                            <div class="card p-4 shadow-lg">
                                <div class="row">
                                    <div class="col-12 col-sm-6 mb-4">
                                    <?php if ($permisosVista['apartamentos']['registrar']) : ?>
                                        <button id="boton_nuevo_registro" type="button" class="btn btn-primary" data-bs-toggle="modal" data-tooltip="true" title="Registrar Nuevo Apartamento" data-bs-target="#modal_apartamentos">
                                            <i class="bi bi-plus-lg me-1"></i>
                                            Nuevo Apartamento
                                        </button>
                                    <?php endif; ?>
                                    </div>
                                    <div class="col-12 col-sm-6 mb-4">
                                        <?php require_once ROOT_PATH . "/vista/componentes/buscador_global.php"; ?>
                                    </div>
                                </div>
                                <div id="tabla_apartamentos" class="tabla-sistema-haydee"></div>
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
        require_once ROOT_PATH . "/vista/apartamentos/apartamentos_modal.php";
        require_once ROOT_PATH . "/vista/apartamentos/habitantes_modal.php";
    ?>
    
    <!-- Modales -->
    <div class="modal fade" id="modal_vista_previa" tabindex="-1" aria-labelledby="modal_vista_previa_label" aria-hidden="true">
        <div class="modal-dialog modal-dialog-scrollable modal-xl">
            <div class="modal-content card shadow-lg">
                <div class="modal-header bg-primary text-white">
                    <h5 class="modal-title">Habitantes en el Apartamento</h5>
                    <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal"
                        aria-label="Cerrar"></button>
                </div>
                <div class="modal-body rounded-bottom ">
                    <!-- INFO DEL APARTAMENTO ACTUAL -->
                    <div id="info_apartamento_actual" class="card mb-4 shadow border-0 overflow-hidden">
                        <div class="row g-0">
                            <div class="col-md-5 text-white p-3 d-flex flex-column justify-content-center align-items-center" style="background-color: rgba(13, 110, 253, 0.83) !important">
                                <i class="bi bi-building fs-1 mb-2"></i>
                                <h3 class="mb-0 text-center">Apt. <span id="apt_nro"></span></h3>
                                <span class="mt-2 badge bg-light text-primary fs-6 shadow-sm">
                                    Participación: <span id="apt_porcentaje"></span>%
                                </span>
                            </div>
                            
                            <div class="col-md-7 p-4 card-item d-flex justify-content-around align-items-center flex-wrap gap-3">
                                <div class="text-center">
                                    <i class="bi bi-fuel-pump fs-2 text-muted mb-1"></i>
                                    <span class="d-block text-muted small fw-bold mb-2">GAS</span>
                                    <div id="apt_gas"></div>
                                </div>
                                
                                <div class="text-center">
                                    <i class="bi bi-droplet fs-2 text-muted mb-1"></i>
                                    <span class="d-block text-muted small fw-bold mb-2">AGUA</span>
                                    <div id="apt_agua"></div>
                                </div>
                                
                                <div class="text-center">
                                    <i class="bi bi-house fs-2 text-muted mb-1"></i>
                                    <span class="d-block text-muted small fw-bold mb-2">ESTADO</span>
                                    <div id="apt_alquilado"></div>
                                </div>
                            </div>
                        </div>
                    </div>
                    <?php if ($permisosVista['habitantes']['registrar']): ?>
                        <div class="button mb-4">
                            <button type="button" id="boton_registrar" class="btn btn-primary"
                                data-bs-toggle="modal" data-bs-target="#modal_habitantes" data-tooltip="true" title="Registrar Nuevo Habitante">
                                <i class="bi bi-plus-lg me-1"></i>
                                Nuevo Habitante
                            </button>
                        </div><br>
                    <?php endif; ?>

                    <!-- <div id="tabla_habitantes" class="tabla-vista-previa"></div> -->
                    <div class="card border-0 shadow-sm">
                        <div class="card-header border-bottom py-3">
                            <h6 class="mb-0 fw-bold"><i class="bi bi-list-check me-2"></i>Datos de los habitantes</h6>
                        </div>
                        <div class="card-body p-0">
                            <div id="tabla_habitantes" class="tabla-sistema-haydee m-0 border-0 rounded-bottom"></div>
                        </div>
                    </div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn btn-soft-secondary me-3" data-bs-dismiss="modal">
                        <i class="bi bi-x-circle me-2"></i> Cerrar
                    </button>
                </div>
            </div>
        </div>
    </div>
    <div class="modal fade" id="modal_vista_previa_habitantes" tabindex="-1" aria-labelledby="modal_vista_previa_habitantes_label" aria-hidden="true">
        <div class="modal-dialog modal-dialog-scrollable modal-lg modal-dialog-centered">
            <div class="modal-content card shadow-lg">
                
                <div class="modal-header bg-primary text-white border-bottom-0">
                    <h5 class="modal-title fw-bold" id="modal_vista_previa_habitantes_label">
                        <i class="bi bi-person-vcard me-2"></i>Detalles del Habitante y su Apartamento
                    </h5>
                    <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Cerrar"></button>
                </div>

                <div class="modal-body rounded-bottom p-4">

                    <!-- Encabezado de Perfil del Habitante -->
                    <div class="p-3 mb-3 rounded border shadow-sm card-item d-flex flex-column flex-sm-row align-items-sm-center justify-content-between gap-3">
                        <div class="d-flex align-items-center gap-3">
                            <div class="badge-soft-primary rounded-circle d-flex align-items-center justify-content-center flex-shrink-0" style="width: 54px; height: 54px;">
                                <i class="bi bi-person-fill fs-2"></i>
                            </div>
                            <div>
                                <h5 class="mb-1 fw-bold">
                                    <span id="vista_nombre">---</span> <span id="vista_apellido"></span>
                                </h5>
                                <span class="text-muted small d-inline-flex align-items-center">
                                    <i class="bi bi-person-badge text-primary me-1"></i>
                                    Cédula: <strong id="vista_cedula" class="ms-1 font-monospace text-body">---</strong>
                                </span>
                            </div>
                        </div>
                        <div class="align-self-start align-self-sm-center" id="vista_vinculo"></div>
                    </div>

                    <!-- Grid de Datos Personales y de Contacto -->
                    <div class="row g-3 mb-4">
                        <div class="col-12 col-sm-6">
                            <div class="p-3 rounded border shadow-sm card-item h-100">
                                <span class="text-muted text-uppercase fw-bold d-block mb-1" style="font-size: 0.7rem; letter-spacing: 0.5px;">
                                    <i class="bi bi-telephone text-primary me-1"></i>Teléfono
                                </span>
                                <span id="vista_telefono" class="fw-semibold d-block">---</span>
                            </div>
                        </div>

                        <div class="col-12 col-sm-6">
                            <div class="p-3 rounded border shadow-sm card-item h-100">
                                <span class="text-muted text-uppercase fw-bold d-block mb-1" style="font-size: 0.7rem; letter-spacing: 0.5px;">
                                    <i class="bi bi-envelope text-primary me-1"></i>Correo Electrónico
                                </span>
                                <span id="vista_correo" class="fw-semibold d-block text-break">---</span>
                            </div>
                        </div>

                        <div class="col-12 col-sm-6">
                            <div class="p-3 rounded border shadow-sm card-item h-100">
                                <span class="text-muted text-uppercase fw-bold d-block mb-1" style="font-size: 0.7rem; letter-spacing: 0.5px;">
                                    <i class="bi bi-calendar-event text-primary me-1"></i>Fecha de Nacimiento
                                </span>
                                <span id="vista_fecha_nacimiento" class="fw-semibold d-block">---</span>
                            </div>
                        </div>

                        <div class="col-12 col-sm-6">
                            <div class="p-3 rounded border shadow-sm card-item h-100">
                                <span class="text-muted text-uppercase fw-bold d-block mb-2" style="font-size: 0.7rem; letter-spacing: 0.5px;">
                                    <i class="bi bi-gender-ambiguous text-primary me-1"></i>Sexo
                                </span>
                                <div id="vista_sexo">---</div>
                            </div>
                        </div>
                    </div>

                    <!-- Sección Apartamento Asociado -->
                    <span class="text-muted text-uppercase fw-bold d-block mb-2" style="font-size: 0.72rem; letter-spacing: 0.5px;">
                        <i class="bi bi-building me-1"></i>Inmueble Asociado
                    </span>
                    <div class="card border shadow-sm overflow-hidden mb-0">
                        <div class="row g-0">
                            <div class="col-md-5 text-white p-3 d-flex flex-column justify-content-center align-items-center" style="background-color: rgba(13, 110, 253, 0.83) !important;">
                                <i class="bi bi-building fs-1 mb-2"></i>
                                <h3 class="mb-0 text-center">Apt. <span id="vista_apartamento_nro">---</span></h3>
                                <span class="mt-2 badge bg-light text-primary fs-6 shadow-sm">
                                    Participación: <span id="vista_apartamento_porcentaje">0</span>%
                                </span>
                            </div>
                            
                            <div class="col-md-7 p-4 card-item d-flex justify-content-around align-items-center flex-wrap gap-3">
                                <div class="text-center">
                                    <i class="bi bi-fuel-pump fs-2 text-muted mb-1"></i>
                                    <span class="d-block text-muted small fw-bold mb-2">GAS</span>
                                    <div id="vista_apartamento_gas"></div>
                                </div>
                                
                                <div class="text-center">
                                    <i class="bi bi-droplet fs-2 text-muted mb-1"></i>
                                    <span class="d-block text-muted small fw-bold mb-2">AGUA</span>
                                    <div id="vista_apartamento_agua"></div>
                                </div>
                                
                                <div class="text-center">
                                    <i class="bi bi-house fs-2 text-muted mb-1"></i>
                                    <span class="d-block text-muted small fw-bold mb-2">ESTADO</span>
                                    <div id="vista_apartamento_alquilado"></div>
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
    <script type="text/javascript" src="<?php echo URL_BASE; ?>recursos/js/validaciones/apartamentos_validar.js"></script>
    <script type="text/javascript" src="<?php echo URL_BASE; ?>recursos/js/consultas_ajax/apartamentos_ajax.js"></script>
</body>
</html>