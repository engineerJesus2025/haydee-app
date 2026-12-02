// VARIABLES GLOBALES DEL MÓDULO
let tabla_gastos;
let id_modificar = null;
const permisoModificar = window.PermisosModulo?.modificar || false;
const permisoEliminar = window.PermisosModulo?.eliminar || false;

// Elementos del DOM
const modalGasto = new bootstrap.Modal(document.getElementById("modal_gastos"), { focus: false });
const modalVistaPrevia = new bootstrap.Modal(document.getElementById("modal_vista_previa"));
const modalVistaPreviaDetalles = new bootstrap.Modal(document.getElementById("modal_vista_previa_detalles"));

const formulario = document.getElementById("form_gastos");
const botonFormulario = document.getElementById("boton_formulario");
const contenedorDetalles = document.getElementById("detalles-container");
const plantillaDetalle = document.getElementById("plantilla-detalle-gasto");

let tasa_dolar_activa = parseFloat(localStorage.getItem("tasa_dolar") || 1).toFixed(2);

let ocrDataActualGasto = null;
let comprobanteHashGasto = null;

// INICIALIZACIÓN
document.addEventListener('DOMContentLoaded', () => {
    consultar();

    // Evento para agregar nuevo detalle
    document.getElementById("agregar_detalle")?.addEventListener("click", agregarDetalle);

    // Reset del modal al cerrarse
    document.getElementById("modal_gastos")?.addEventListener("hide.bs.modal", resetModalGasto);

    document.getElementById("modal_vista_previa_detalles")?.addEventListener("hide.bs.modal", () => {
        const imgEl = document.getElementById('vista_imagen_detalles');
        if (imgEl) {
            imgEl.removeAttribute('src');
            imgEl.classList.add('d-none');
        }
        document.getElementById('mensaje_error_imagen_detalles')?.classList.add('d-none');
        document.getElementById('sin_imagen_detalles')?.classList.add('d-none');
        document.getElementById('btn_abrir_imagen_detalles')?.classList.add('d-none');
    });

    document.getElementById('ocr_confirmar_alertas')?.addEventListener('change', function () {
        sincronizarEstadoBotonGasto();
    });
    document.getElementById('ocr_confirmar_alertas')?.addEventListener('input', function () {
        sincronizarEstadoBotonGasto();
    });

    contenedorDetalles.addEventListener("change", (e) => {
        if (e.target.classList.contains('metodo_pago')) {
            // Reemplazamos manejarVisibilidadBancaria por la función correcta
            actualizarVisibilidadCampos(e.target);
        }
        if (e.target.classList.contains("imagen") && e.target.files.length > 0) {
            if (e.target.files[0].size <= 5 * 1024 * 1024) { 
                ejecutarLecturaOCR(e.target);
            } else {
                Notificaciones.mostrarToast('error', 'Archivo muy pesado', 'La imagen debe pesar menos de 5MB.');
            }
        }
    });
});

// FUNCIONES PRINCIPALES
async function consultar() {
    // FORMATOS VISUALES
    const formatoFecha = (cell) => FormatoFechas.formatoUsuario(cell.getValue());
    const formatoMonto = (cell) => formatearMontoConMoneda(cell.getValue(), cell.getData());

    const formatoClasificacion = (cell) => {
        const config = obtenerConfigClasificacionGasto(cell.getValue());
        
        return ComponentesUI.crearSoftBadge(config.color, config.icono, config.texto);
    };

    const formatoBotones = (cell) => {
        const data = cell.getData();
        const esReposicion = data.es_reposicion == 1 || data.es_reposicion === true;

        let html = `<div class="d-flex justify-content-center flex-wrap gap-2">
            <button type="button" class="btn btn-primary btn-sm vista-previa" data-tooltip="true" title="Ver Mas">
                <i class="bi bi-eye"></i>
                <span class="d-none d-lg-inline ms-2">Ver</span>
            </button>`;

        if (!esReposicion) {
            if (permisoModificar) {
                html += `<button class="btn btn-success btn-sm modificar" data-tooltip="true" title="Modificar los detalles de este registro">
                            <i class="bi bi-pencil"></i>
                            <span class="d-none d-lg-inline ms-2">Editar</span>
                        </button>`;
            }
            if (permisoEliminar) {
                html += `<button class="btn btn-danger btn-sm eliminar" data-tooltip="true" title="Quitar este elemento del sistema">
                            <i class="bi bi-trash"></i>
                            <span class="d-none d-lg-inline ms-2">Borrar</span>
                        </button>`;
            }
        }

        html += `</div>`;
        return html;
    };

    // COLUMNAS
    const columnas = [
        { formatter: "responsiveCollapse", width: 40, minWidth: 40, hozAlign: "center", resizable: false, headerSort: false, headerHozAlign: "center", },
        { title: "Tipo", field: "clasificacion", formatter: formatoClasificacion, minWidth: 140, responsive: 0 },
        { title: "Fecha", field: "ultima_fecha", formatter: formatoFecha, minWidth: 130 },
        { title: "Monto", field: "monto_total", formatter: formatoMonto, minWidth: 130 },
        { 
            title: "Acciones", formatter: formatoBotones, headerSort: false, 
            hozAlign: "center", vertAlign: "middle", minWidth: 140, responsive: 0, 
            widthGrow: 2,
            download: false, headerHozAlign: "center",
            cellClick: function(e, cell) {
                const btn = e.target.closest('button');
                if (!btn) return;
                const id = cell.getData().id_gasto;

                if (btn.classList.contains('vista-previa')) mostrarVistaPrevia(id);
                if (btn.classList.contains('modificar')) prepararFormulario(id);
                if (btn.classList.contains('eliminar')) confirmarEliminar(id);
            }
        }       
    ];

    tabla_gastos = Tablas.cargarTabulador("tabla_gastos", "", columnas);

    // BUSCADOR
    Tablas.inicializarBuscadorGlobal(tabla_gastos, "busqueda_global", columnas);
}

/**
 * Recoge los datos del formulario (cabecera + detalles) y los empaqueta en FormData
 */
function recolectarDatosFormulario() {
    const formData = new FormData();

    formData.append('concepto_id', document.getElementById('concepto_id').value);
    formData.append('descripcion_gasto', document.getElementById('descripcion_gasto').value);
    formData.append('proveedor_id', document.getElementById('proveedor_id').value);
    
    const presupuesto = document.getElementById('presupuesto_id').value;
    if (presupuesto) formData.append('presupuesto_id', presupuesto);

    formData.append('tasa_dolar', tasa_dolar_activa);

    const bloques = contenedorDetalles.querySelectorAll('.detalle-gasto');
    bloques.forEach((bloque, index) => {
        formData.append('fecha_detalle[]', bloque.querySelector('.fecha_detalle').value);
        formData.append('monto[]', bloque.querySelector('.monto').value);
        formData.append('metodo_pago[]', bloque.querySelector('.metodo_pago').value.toUpperCase());
        

        const refInput = bloque.querySelector('.referencia');
        formData.append('referencia[]', refInput ? refInput.value : '');

        const bancoInput = bloque.querySelector('.cuenta');
        formData.append('cuenta_id[]', bancoInput ? bancoInput.value : '');

        const imgExistente = bloque.querySelector('input[name="imagen_existente[]"]');
        formData.append('imagen_existente[]', imgExistente ? imgExistente.value : '');

        const inputImagen = bloque.querySelector('.imagen');
        if (inputImagen && inputImagen.files.length > 0) {
            formData.append(`imagen_${index}`, inputImagen.files[0]);
        }
    });

    const idGasto = document.getElementById('boton_formulario').getAttribute('id_modificar');
    if (idGasto) formData.append('id_gasto', idGasto);
    formData.append('operacion', idGasto ? 'modificar' : 'registrar');

    if (!idGasto && comprobanteHashGasto) {
        formData.append('comprobante_hash', comprobanteHashGasto);
    }

    return formData;
}

/**
 * Registra un nuevo gasto
 */
async function registrar() {
    if (!verificarCheckboxObligatorioGasto()) return;
    const formData = recolectarDatosFormulario();
    formData.append('operacion', 'registrar_gasto');

    const respuesta = await Peticiones.enviar(formData,'', true);
    Validador.procesarRespuesta(respuesta, () => {
        modalGasto.hide();
        tabla_gastos.replaceData();
    });
}

/**
 * Prepara el formulario para edición cargando los datos del gasto
 */
async function prepararFormulario(id) {
    limpiarAnalisisOCRGastos();
    const datos = new FormData();
    datos.append('id_gasto', id);
    datos.append('operacion', 'consultar_gasto');

    const respuesta = await Peticiones.enviar(datos, '',true);
    Validador.procesarRespuesta(respuesta, (respuestaServidor) => {
        const gasto = respuestaServidor.datos.gasto;
        const detalles = respuestaServidor.datos.detalles;

        tasa_dolar_activa = parseFloat(gasto.tasa_dolar) || 1;

        // Llenar cabecera
        formulario.querySelector("#concepto_id").value = gasto.concepto_id;
        formulario.querySelector('#presupuesto_id').value = gasto.presupuesto_id || '';
        formulario.querySelector('#descripcion_gasto').value = gasto.descripcion_gasto || '';
        formulario.querySelector('#proveedor_id').value = gasto.proveedor_id || '';

        // Reflejar clasificación leyendo el data-clasificacion del concepto ya seleccionado
        reflejarClasificacion();

        // Limpiar y reconstruir detalles
        contenedorDetalles.innerHTML = '';
        if (detalles && detalles.length > 0) {
            detalles.forEach((det, idx) => {
                const nuevoBloque = plantillaDetalle.content.firstElementChild.cloneNode(true);
                
                // Llenar campos
                nuevoBloque.querySelector('.fecha_detalle').value = det.fecha || '';
                nuevoBloque.querySelector('.metodo_pago').value = det.metodo_pago || '';
                nuevoBloque.querySelector('.monto').value = det.monto || '';

                // Campos bancarios si aplica
                if (det.metodo_pago === 'TRANSFERENCIA' || det.metodo_pago === 'PAGO MOVIL') {
                    nuevoBloque.querySelector('.referencia').value = det.referencia || '';
                    nuevoBloque.querySelector('.cuenta').value = det.cuenta_id || '';
                    if (det.imagen) {
                        nuevoBloque.querySelector('.nombre_imagen_cargada').textContent = `Comprobante: ${det.imagen}`;
                    }
                }

                // Siempre crear input hidden para imagen existente (vacío si no hay)
                const hidden = document.createElement('input');
                hidden.type = 'hidden';
                hidden.name = 'imagen_existente[]';
                hidden.value = det.imagen || '';
                nuevoBloque.appendChild(hidden);

                // Actualizar visibilidad según método de pago
                actualizarVisibilidadCampos(nuevoBloque.querySelector('.metodo_pago'));

                // Agregar botón eliminar detalle si no es el único
                if (idx > 0) {
                    const btnEliminar = document.createElement('button');
                    btnEliminar.type = 'button';
                    btnEliminar.className = 'btn btn-sm btn-soft-danger mb-3';
                    btnEliminar.innerHTML = '<i class="bi bi-x-circle"></i> Eliminar este Detalle';
                    btnEliminar.onclick = () => nuevoBloque.remove();
                    nuevoBloque.querySelector('.card-body').prepend(btnEliminar);
                }

                contenedorDetalles.appendChild(nuevoBloque);
            });
        } else {
            // Si no hay detalles, agregar un detalle vacío
            agregarDetalle();
        }

        // Configurar botón para edición
        botonFormulario.setAttribute('modificar', 'true');
        botonFormulario.setAttribute('id_modificar', id);
        // botonFormulario.textContent = 'Guardar Cambios';
        document.getElementById('texto_boton_formulario').textContent = 'Guardar Cambios';
        document.getElementById('titulo_modal').textContent = 'Modificar Gasto';
        document.getElementById("icono_titulo_modal").setAttribute("class","bi bi-cart-dash");
        id_modificar = id;

        modalGasto.show();
    });
}

/**
 * Modifica un gasto existente
 */
async function modificar(id) {
    if (!verificarCheckboxObligatorioGasto()) return;
    const formData = recolectarDatosFormulario();
    formData.append('id_gasto', id);
    formData.append('operacion', 'modificar_gasto');

    const respuesta = await Peticiones.enviar(formData, '',true);
    Validador.procesarRespuesta(respuesta, () => {
        modalGasto.hide();
        tabla_gastos.replaceData();
    });
}

// VISTA PREVIA

/**
 * Muestra la vista previa de un gasto
 */
async function mostrarVistaPrevia(id) {
    const datos = new FormData();
    datos.append('id_gasto', id);
    datos.append('operacion', 'consultar_gasto');

    const respuesta = await Peticiones.enviar(datos);
    Validador.procesarRespuesta(respuesta, (respuestaServidor) => {
        const data = respuestaServidor.datos.gasto;
        // Clasificación 
        const config = obtenerConfigClasificacionGasto(data.clasificacion);
        const clasificacionEl = document.getElementById("vp_clasificacion");
        
        // Inyectamos el Soft Badge
        clasificacionEl.innerHTML = ComponentesUI.crearSoftBadge(config.color, config.icono, config.texto);

        // Tipo de Gasto / Categoría
        document.getElementById("vista_concepto").textContent = data.nombre_concepto;

        // Proveedor (Si es nulo, mostramos un texto por defecto)
        document.getElementById("vp_proveedor").textContent = data.nombre_proveedor || 'Sin proveedor (No aplica)';

        // Descripción
        document.getElementById("vp_descripcion").textContent = data.descripcion_gasto || 'Sin descripción detallada.';

        // document.getElementById('vista_fecha').textContent = FormatoFechas.formatoUsuario(gasto.ultima_fecha);

        modalVistaPrevia.show();

        setTimeout(async () => {
            await cargarDetallesEnTabla(data.id_gasto);
        }, 200);
    });
}

/**
 * Carga los detalles de un gasto en la tabla de detalles dentro del modal de vista previa
 */
async function cargarDetallesEnTabla(idGasto) {
    const datos = new FormData();
    datos.append('id_gasto', idGasto);
    datos.append('operacion', 'consultar_detalles');

    const respuesta = await Peticiones.enviar(datos);
    Validador.procesarRespuesta(respuesta, (respuestaServidor) => { 
        const detalles = respuestaServidor.datos || [];

        const columnas = [
            { formatter: "responsiveCollapse", width: 40, minWidth: 40, hozAlign: "center", resizable: false, headerSort: false, headerHozAlign: "center", },
            { title: "Fecha", field: "fecha", formatter: (cell) => FormatoFechas.formatoUsuario(cell.getValue()), minWidth: 120, responsive: 0 },
            { title: "Monto", field: "monto", formatter: (cell) => formatearMontoConMoneda(cell.getValue(), cell.getData()), minWidth: 120 },
            { title: "Método", field: "metodo_pago", minWidth: 120 },
            {
                title: "Acciones",
                headerSort: false,
                hozAlign: "center",
                minWidth: 100,
                headerHozAlign: "center",
                formatter: (cell) => `<button data-tooltip="true" class="btn btn-sm btn-primary ver-detalle" value="${cell.getData().id_detalle_gasto}">
                                        <i class="bi bi-eye"></i>
                                        <span class="d-none d-lg-inline ms-2">Ver</span>
                                      </button>`,
                cellClick: function(e, cell) {
                    const btn = e.target.closest('button');
                    if (!btn) return;
                    if (btn.classList.contains('ver-detalle')) {
                        mostrarVistaPreviaDetalle(btn.value); // Llama a la otra ventana modal
                    }
                },
                responsive: 0
            }
        ];

        Tablas.cargarTabuladorEstatico(
            "tabla_detalles_gastos", 
            detalles, 
            columnas, 
            { cssClass: "tabla-vista-previa", paginaSize: 5 }
        );
    });
}

/**
 * Muestra la vista previa de un detalle individual
 */
async function mostrarVistaPreviaDetalle(idDetalle) {
    const datos = new FormData();
    datos.append('id_detalle_gasto', idDetalle);
    datos.append('operacion', 'consulta_especifica_detalles');

    const respuesta = await Peticiones.enviar(datos);
    Validador.procesarRespuesta(respuesta, (respuestaServidor) => {
        const det = respuestaServidor.datos;

        document.getElementById('vista_fecha_detalles').textContent = FormatoFechas.formatoUsuario(det.fecha);
        document.getElementById('vista_monto_detalles').innerHTML = formatearMontoConMoneda(det.monto, det);

        // Badge suave para el método de pago usando tu componente existente
        const configMetodo = obtenerConfigMetodoPago(det.metodo_pago);
        document.getElementById('vista_metodo_pago_detalles').innerHTML =
            ComponentesUI.crearSoftBadge(configMetodo.color, configMetodo.icono, configMetodo.texto);

        document.getElementById('vista_nombre_cuenta_detalles').textContent = det.nombre_cuenta || 'No aplica / Sin cuenta';
        document.getElementById('vista_referencia_detalles').textContent = det.referencia || 'No aplica';

        const imgEl = document.getElementById('vista_imagen_detalles');
        const sinImgEl = document.getElementById('sin_imagen_detalles');
        const errorImgEl = document.getElementById('mensaje_error_imagen_detalles');
        const btnAmpliar = document.getElementById('btn_abrir_imagen_detalles');

        // Reiniciar estados de vista previa
        errorImgEl.classList.add('d-none');
        sinImgEl.classList.add('d-none');
        btnAmpliar.classList.add('d-none');

        if (det.imagen) {
            const rutaImg = `recursos/img/gastos/${det.imagen}`;
            imgEl.src = rutaImg;
            imgEl.classList.remove('d-none');
            btnAmpliar.href = rutaImg;
            btnAmpliar.classList.remove('d-none');
        } else {
            imgEl.removeAttribute('src');
            imgEl.classList.add('d-none');
            sinImgEl.classList.remove('d-none');
        }

        modalVistaPreviaDetalles.show();
    });
}

function obtenerConfigMetodoPago(metodo) {
    const val = (metodo || '').toUpperCase();
    if (val === 'TRANSFERENCIA') {
        return { color: 'primary', icono: 'bi-bank', texto: 'Transferencia' };
    }
    if (val === 'PAGO MOVIL' || val === 'PAGO MÓVIL') {
        return { color: 'info', icono: 'bi-phone', texto: 'Pago Móvil' };
    }
    if (val === 'EFECTIVO') {
        return { color: 'success', icono: 'bi-cash', texto: 'Efectivo' };
    }
    return { color: 'secondary', icono: 'bi-wallet2', texto: metodo || 'No especificado' };
}

// ELIMINACIÓN
function confirmarEliminar(id) {
    Alertas.confirmarAccion(
        "¿Eliminar Gasto?",
        "Esta acción no se puede deshacer.",
        "error",
        () => { eliminar(id); }
    );
}

async function eliminar(id) {
    const datos = new FormData();
    datos.append('id_gasto', id);
    datos.append('operacion', 'eliminar');

    const respuesta = await Peticiones.enviar(datos);
    Validador.procesarRespuesta(respuesta, () => {    
        tabla_gastos.replaceData();
    });
}

/**
 * Llama al motor OCR para extraer datos del comprobante cargado en Gastos
 */
async function ejecutarLecturaOCR(inputImagen) {
    const bloque = inputImagen.closest('.detalle-gasto');
    if (!bloque) return;

    const inputMonto   = bloque.querySelector('.monto');
    const inputRef     = bloque.querySelector('.referencia');
    const selectCuenta = bloque.querySelector('.cuenta');
    const inputFecha   = bloque.querySelector('.fecha_detalle');

    inputMonto.disabled = true;
    inputRef.disabled = true;
    if (selectCuenta) selectCuenta.disabled = true;
    if (inputFecha) inputFecha.disabled = true;

    // Limpiar estado OCR previo (por si el nuevo scan falla)
    limpiarAnalisisOCRGastos();

    Notificaciones.mostrarToast('info', 'Analizando comprobante', 'Extrayendo datos con Inteligencia Artificial...');

    const formData = new FormData();
    formData.append('validar', 'escanear_comprobante');
    formData.append('comprobante', inputImagen.files[0]);

    try {
        const data = await Peticiones.enviar(formData, '', false);
        if (data.silencioso) return;

        if (data.estatus) {
            Notificaciones.mostrarToast('success', '¡Comprobante leído!',
                data.mensaje || 'Campos autocompletados con alta precisión.');

            if (data.monto) {
                inputMonto.value = data.monto;
                inputMonto.dispatchEvent(new Event('input', { bubbles: true }));
            }
            if (data.referencia) {
                inputRef.value = data.referencia;
                inputRef.dispatchEvent(new Event('keyup',  { bubbles: true }));
                inputRef.dispatchEvent(new Event('change', { bubbles: true }));
            }
            if (data.fecha && inputFecha) {
                inputFecha.value = data.fecha;
                inputFecha.dispatchEvent(new Event('change', { bubbles: true }));
            }

            // Cuenta: preferir cuenta_id directa (OCR resuelve la única activa),
            // fallback por código de banco
            if (selectCuenta) {
                if (data.cuenta_id) {
                    const existe = selectCuenta.querySelector(`option[value="${data.cuenta_id}"]`);
                    if (existe) {
                        selectCuenta.value = data.cuenta_id;
                        selectCuenta.dispatchEvent(new Event('change', { bubbles: true }));
                    }
                } else if (data.banco) {
                    Array.from(selectCuenta.options).forEach(opt => {
                        if (opt.dataset.codigo === data.banco) selectCuenta.value = opt.value;
                    });
                    selectCuenta.dispatchEvent(new Event('change', { bubbles: true }));
                }
            }

            renderizarAnalisisOCRGastos(data, bloque);

            // Desbloqueo al corregir la referencia
            if (!bloque.dataset.ocrRefWatch) {
                bloque.dataset.ocrRefWatch = '1';
                inputRef.addEventListener('input', function () {
                    if (botonFormulario?.dataset.ocrBlocked === 'true') {
                        const refOcr = String(ocrDataActualGasto?.datos?.numero_referencia ?? '').trim();
                        if (this.value.trim() !== refOcr) {
                            delete botonFormulario.dataset.ocrBlocked;
                            EstadoInputs.limpiar(this);
                            sincronizarEstadoBotonGasto();
                        }
                    }
                });
            }

        } else {
            Notificaciones.mostrarToast('warning', 'Revisión manual sugerida', data.mensaje);
            if (data.monto) inputMonto.value = data.monto;
            if (data.referencia) inputRef.value = data.referencia;
            if (data.fecha && inputFecha) inputFecha.value = data.fecha;
        }
    } catch (error) {
        console.error('Fallo al procesar el OCR en gastos:', error);
        Notificaciones.mostrarToast('error', 'Error del Sistema', 'No se pudo contactar con el servicio OCR.');
    } finally {
        inputMonto.disabled = false;
        inputRef.disabled = false;
        if (selectCuenta) selectCuenta.disabled = false;
        if (inputFecha) inputFecha.disabled = false;
    }
}

/**
 * Recalcula el estado del botón desde el DOM
 */
function sincronizarEstadoBotonGasto() {
    if (!botonFormulario) return;

    // Hard-block por referencia duplicada
    if (botonFormulario.dataset.ocrBlocked === 'true') {
        botonFormulario.disabled = true;
        return;
    }

    const chkCont = document.getElementById('ocr_checkbox_container');
    const chk     = document.getElementById('ocr_confirmar_alertas');

    const checkboxVisible = chkCont
        && !chkCont.classList.contains('d-none')
        && !chkCont.closest('.d-none');

    if (checkboxVisible && chk && !chk.checked) {
        botonFormulario.disabled = true;
    } else {
        botonFormulario.disabled = false;
    }
}

/**
 * Agrega un nuevo bloque de detalle al formulario
 */
function agregarDetalle() {
    const nuevoDetalle = plantillaDetalle.content.firstElementChild.cloneNode(true);

    // Limpiar valores
    nuevoDetalle.querySelectorAll('input, select, textarea').forEach(el => {
        if (el.type !== 'hidden') el.value = '';
    });
    nuevoDetalle.querySelector('.nombre_imagen_cargada').textContent = '';

    // Agregar botón eliminar
    const btnEliminar = document.createElement('button');
    btnEliminar.type = 'button';
    btnEliminar.className = 'btn btn-sm btn-soft-danger mb-3';
    btnEliminar.innerHTML = '<i class="bi bi-x-circle"></i> Eliminar este Detalle';
    btnEliminar.onclick = () => nuevoDetalle.remove();
    nuevoDetalle.querySelector('.card-body').prepend(btnEliminar);

    // Inicializar eventos de método de pago
    const selectMetodo = nuevoDetalle.querySelector('.metodo_pago');
    selectMetodo.addEventListener('change', function() {
        actualizarVisibilidadCampos(this);
    });
    actualizarVisibilidadCampos(selectMetodo);

    contenedorDetalles.appendChild(nuevoDetalle);
}

// Nueva función para manejar la visibilidad
function manejarVisibilidadBancaria(selectMetodo) {
    // Buscar el contenedor padre de esta fila/bloque específico
    const bloque = selectMetodo.closest('.row'); 
    const valorSelect = selectMetodo.value.toUpperCase();

    // Obtener los contenedores a ocultar/mostrar
    const camposBancarios = bloque.querySelectorAll('.grupo_bancario');
    const campoImagen = bloque.querySelector('.grupo_imagen');
    // Si es transferencia o pago móvil, mostramos. Si no, ocultamos.
    const requiereBanco = (valorSelect === 'TRANSFERENCIA' || valorSelect === 'PAGO MOVIL');

    if (requiereBanco) {
        camposBancarios.forEach(campo => {
            campo.classList.remove('d-none');
            campo.querySelector('[name]').disabled = false;
        });
        if(campoImagen) {
            campoImagen.classList.remove('d-none');
            campoImagen.querySelector('[name]').disabled = false;
        }
    } else {
        camposBancarios.forEach(campo => campo.classList.add('d-none'));
        if(campoImagen) campoImagen.classList.add('d-none');
        
        // Limpiar los valores ocultos para evitar enviar basura al servidor
        const inputRef = bloque.querySelector('.referencia');
        const selectCuenta = bloque.querySelector('.cuenta');
        const inputImg = bloque.querySelector('.imagen');
        
        if(inputRef) inputRef.value = '';
        if(selectCuenta) selectCuenta.value = '';
        if(inputImg) inputImg.value = '';
    }
}

/**
 * Actualiza la visibilidad de los campos bancarios según el método de pago
 */
function actualizarVisibilidadCampos(selectMetodo) {
    const bloque = selectMetodo.closest('.detalle-gasto');
    const grupoImg = bloque.querySelector('.grupo_imagen');
    const grupoBanco = bloque.querySelectorAll('.grupo_bancario');
    const valor = selectMetodo.value.toLowerCase();

    const mostrar = (valor === 'transferencia' || valor === 'pago movil');

    grupoBanco.forEach(input=>{
        input.classList.toggle('d-none', !mostrar);
    });

    grupoImg.classList.toggle('d-none', !mostrar);

    // Habilitar/deshabilitar campos para que no se envíen si están ocultos
    bloque.querySelector('.referencia').disabled = !mostrar;
    bloque.querySelector('.cuenta').disabled = !mostrar;
    bloque.querySelector('.imagen').disabled = !mostrar;

    if (!mostrar) {
        bloque.querySelector('.referencia').value = '';
        bloque.querySelector('.cuenta').value = '';
        bloque.querySelector('.imagen').value = null;
    }
}

/**
 * Resetea el modal de gastos a su estado inicial
 */
function resetModalGasto() {
    formulario.reset();
    
    formulario.querySelector('#concepto_id').disabled = false;
    formulario.querySelector('#proveedor_id').disabled = false;
    formulario.querySelector('#presupuesto_id').disabled = false;

    botonFormulario.removeAttribute('modificar');
    botonFormulario.removeAttribute('id_modificar');
    // botonFormulario.textContent = 'Registrar';
    document.getElementById('texto_boton_formulario').textContent = 'Guardar Gasto';
    document.getElementById('titulo_modal').textContent = 'Registrar Gasto';
    document.getElementById("icono_titulo_modal").setAttribute("class","bi bi-cart-check");

    document.querySelectorAll('.is-valid, .is-invalid').forEach(input => input.classList.remove('is-valid', 'is-invalid'));

    // Eliminar bloques de detalle extras, dejando solo uno
    const bloques = contenedorDetalles.querySelectorAll('.detalle-gasto');
    bloques.forEach((bloque, index) => {
        if (index > 0) bloque.remove();
    });

    // Limpiar el primer bloque
    const primerBloque = contenedorDetalles.querySelector('.detalle-gasto');
    if (primerBloque) {
        primerBloque.querySelectorAll('input, select, textarea').forEach(el => {
            if (el.type !== 'hidden') el.value = '';
        });
        nombreImagen = primerBloque.querySelector('.nombre_imagen_cargada');
        if (nombreImagen) nombreImagen.textContent = '';

        const btnEliminar = primerBloque.querySelector('.btn-outline-danger');
        if (btnEliminar) btnEliminar.remove();

        formulario.querySelectorAll('.is-valid').forEach(input => input.classList.remove('is-valid'));
        formulario.querySelectorAll('.is-invalid').forEach(input => input.classList.remove('is-invalid'));

        // Restablecer visibilidad según método por defecto
        const selectMetodo = primerBloque.querySelector('.metodo_pago');
        actualizarVisibilidadCampos(selectMetodo);
    }

    tasa_dolar_activa = parseFloat(localStorage.getItem("tasa_dolar") || 1).toFixed(2);
    document.getElementById("clasificacion").value = '';

    id_modificar = null;
    limpiarAnalisisOCRGastos();
}

function formatearMontoConMoneda(monto, row) {
    const num = parseFloat(monto);
    if (isNaN(num) || num === 0) {
        return `<span class="text-muted">0,00 Bs</span>`;
    }

    const tasa = parseFloat(row?.tasa_dolar)
              || parseFloat(localStorage.getItem("tasa_dolar"))
              || 1;
    const montoUsd = num / tasa;

    return `<div class="d-flex flex-column">
                <span class="fw-bold">$${montoUsd.toFixed(2)}</span>
                <span class="text-muted" style="font-size: 0.8rem;">Bs. ${num.toFixed(2)}</span>
            </div>`;
}


/**
 * Procesa la clasificación de un gasto y devuelve su configuración visual
 */
function obtenerConfigClasificacionGasto(valor) {
    let val = (valor || "").toLowerCase();
    
    let color = "secondary";
    let icono = "bi-tag-fill";

    if (val === "fijo") {
        color = "primary";
        icono = "bi-calendar-event";
    } else if (val === "variable") {
        color = "warning";
        icono = "bi-lightning-charge-fill";
    } else if (val === "reposicion" || val === "reposición") {
        color = "success";
        icono = "bi-wallet2";
    }

    return {
        color: color,
        icono: icono,
        texto: val.charAt(0).toUpperCase() + val.slice(1)
    };
}

function limpiarAnalisisOCRGastos() {
    ocrDataActualGasto = null;
    comprobanteHashGasto = null;

    ['ocr_analisis_panel','ocr_banner_confianza','ocr_analisis_fraude',
     'ocr_alertas_container','ocr_checkbox_container','ocr_advertencias_container']
        .forEach(id => document.getElementById(id)?.classList.add('d-none'));

    const chk = document.getElementById('ocr_confirmar_alertas');
    if (chk) chk.checked = false;

    if (botonFormulario) {
        delete botonFormulario.dataset.ocrBlocked;
    }
    sincronizarEstadoBotonGasto();
}

function renderizarAnalisisOCRGastos(data, bloque = null) {
    const panel = document.getElementById('ocr_analisis_panel');
    if (!panel) return;

    ocrDataActualGasto = data;
    comprobanteHashGasto = data.imagen_hash || null;

    let visible = false;

    // Banner baja confianza
    const banner = document.getElementById('ocr_banner_confianza');
    if (data.requiere_revision_manual === true && data.metadatos?.confianza != null) {
        document.getElementById('ocr_banner_confianza_texto').textContent =
            `OCR con baja confianza (${data.metadatos.confianza}%) — revisar manualmente los datos extraídos.`;
        banner.classList.remove('d-none');
        visible = true;
    } else {
        banner.classList.add('d-none');
    }

    // Hard-block por referencia duplicada
    const alertasArr = Array.isArray(data?.analisis_fraude?.alertas) ? data.analisis_fraude.alertas : [];
    const alertaRefDuplicada = alertasArr.find(a => a.codigo === 'REFERENCIA_DUPLICADA');

    if (alertaRefDuplicada && bloque) {
        const refInput = bloque.querySelector('.referencia');
        if (refInput) {
            EstadoInputs.marcarError(refInput,
                alertaRefDuplicada.mensaje || 'Esta referencia ya existe en otro gasto.');
        }
        if (botonFormulario) {
            botonFormulario.dataset.ocrBlocked = 'true';
        }
    } else if (botonFormulario) {
        delete botonFormulario.dataset.ocrBlocked;
    }

    // Bloque de fraude (solo si es RELEVANTE)
    const fraude = data.analisis_fraude;
    const bloqueFraude = document.getElementById('ocr_analisis_fraude');

    if (fraude && typeof fraude === 'object') {
        const nivel     = (fraude.nivel_riesgo || 'BAJO').toUpperCase();
        const score     = Math.max(0, Math.min(100, parseInt(fraude.score_riesgo, 10) || 0));
        const esSosp    = fraude.es_sospechoso === true;

        // ¿Vale la pena mostrar el card de fraude?
        const fraudeRelevante = esSosp
            || alertasArr.length > 0
            || nivel !== 'BAJO'
            || score >= 20;

        if (fraudeRelevante) {
            bloqueFraude.classList.remove('d-none');
            visible = true;

            const colorMap = { BAJO: 'success', MEDIO: 'warning', ALTO: 'danger' };
            const iconMap  = {
                BAJO:  'bi-shield-check',
                MEDIO: 'bi-exclamation-triangle-fill',
                ALTO:  'bi-exclamation-octagon-fill'
            };
            const color = colorMap[nivel] || 'secondary';
            const icono = iconMap[nivel]  || 'bi-shield';

            document.getElementById('ocr_riesgo_badge').innerHTML =
                ComponentesUI.crearSoftBadge(color, `bi ${icono}`, `Riesgo ${nivel}`);

            const bar = document.getElementById('ocr_riesgo_progress');
            document.getElementById('ocr_riesgo_score').textContent = `${score}%`;
            bar.style.width = `${score}%`;
            bar.className = `progress-bar bg-${color}`;

            // Alertas
            const alertas = [...alertasArr];
            const ord = { ALTA: 0, MEDIA: 1, BAJA: 2 };
            alertas.sort((a, b) => (ord[a.severidad] ?? 3) - (ord[b.severidad] ?? 3));

            const alertasCont = document.getElementById('ocr_alertas_container');
            const lista = document.getElementById('ocr_alertas_list');
            lista.innerHTML = '';

            if (alertas.length > 0) {
                const sevCfg = {
                    ALTA:  { color: 'danger',  icon: 'bi-exclamation-octagon-fill' },
                    MEDIA: { color: 'warning', icon: 'bi-exclamation-triangle-fill' },
                    BAJA:  { color: 'info',    icon: 'bi-info-circle-fill' }
                };
                alertas.forEach(a => {
                    const sev = (a.severidad || 'BAJA').toUpperCase();
                    const cfg = sevCfg[sev] || sevCfg.BAJA;
                    const li = document.createElement('li');
                    li.className = 'mb-2 d-flex align-items-start';
                    li.innerHTML = `
                        <i class="bi ${cfg.icon} text-${cfg.color} me-2 mt-1"></i>
                        <div>
                            <span class="badge badge-soft-${cfg.color} me-1" style="font-size:.7rem;">${sev}</span>
                            <span class="text-body-emphasis small">${a.mensaje || a.codigo || ''}</span>
                        </div>`;
                    lista.appendChild(li);
                });
                alertasCont.classList.remove('d-none');
            } else {
                alertasCont.classList.add('d-none');
            }

            // Checkbox
            const chkCont = document.getElementById('ocr_checkbox_container');
            const chk     = document.getElementById('ocr_confirmar_alertas');
            if (esSosp) {
                chkCont.classList.remove('d-none');
                chk.checked = false;
            } else {
                chkCont.classList.add('d-none');
                chk.checked = false;
            }
        } else {
            // Fraude BAJO sin alertas → ocultar card, no cuenta como "visible"
            bloqueFraude.classList.add('d-none');
            const chkCont = document.getElementById('ocr_checkbox_container');
            if (chkCont) chkCont.classList.add('d-none');
            const chk = document.getElementById('ocr_confirmar_alertas');
            if (chk) chk.checked = false;
        }
    } else {
        bloqueFraude.classList.add('d-none');
        const chkCont = document.getElementById('ocr_checkbox_container');
        if (chkCont) chkCont.classList.add('d-none');
        const chk = document.getElementById('ocr_confirmar_alertas');
        if (chk) chk.checked = false;
    }

    // Advertencias
    const advs = Array.isArray(data.advertencias) ? data.advertencias : [];
    const advCont = document.getElementById('ocr_advertencias_container');
    const advList = document.getElementById('ocr_advertencias_list');
    advList.innerHTML = '';

    if (advs.length > 0) {
        advs.forEach(a => {
            const li = document.createElement('li');
            li.className = 'mb-1 d-flex align-items-start';
            li.innerHTML = `<i class="bi bi-info-circle text-body-secondary me-2 mt-1"></i><span>${a}</span>`;
            advList.appendChild(li);
        });
        advCont.classList.remove('d-none');
        visible = true;
    } else {
        advCont.classList.add('d-none');
    }

    // Visibilidad del panel + estado del botón
    panel.classList.toggle('d-none', !visible);
    sincronizarEstadoBotonGasto();
}

function verificarCheckboxObligatorioGasto() {
    if (botonFormulario?.dataset.ocrBlocked === 'true') {
        Alertas.mostrar('error', 'Referencia duplicada',
            'La referencia detectada ya existe en otro gasto. Corrija el número de referencia antes de registrar.');
        return false;
    }
    const cont = document.getElementById('ocr_checkbox_container');
    const chk  = document.getElementById('ocr_confirmar_alertas');
    if (cont && !cont.classList.contains('d-none') && chk && !chk.checked) {
        Alertas.mostrar('warning', 'Confirmación requerida',
            'Debe revisar y confirmar las alertas de seguridad antes de registrar el gasto.');
        return false;
    }
    return true;
}

// MÓDULO DE AYUDA INTERACTIVA
document.addEventListener('DOMContentLoaded', () => {
    const stepsPrincipal = [
            { element: '.page-header', popover: { title: 'Módulo de Gastos', description: 'Bienvenido. Desde aquí puedes gestionar y controlar todas las salidas de dinero.', side: "bottom", align: 'start' } },
            { element: '[data-bs-target="#modal_gastos"]', popover: { title: 'Nuevo Gasto', description: 'Haz clic en este botón para abrir el formulario y registrar un nuevo gasto.', side: "right", align: 'start' } },
            { element: '#tabla_gastos', popover: { title: 'Tabla de Registros', description: 'Aquí se listan tus gastos. Usa el buscador interno y los botones de acción para Ver, Editar o Eliminar.', side: "top", align: 'center' } }
        ];

    const stepsModal = [
            { element: '#clasificacion', popover: { title: 'Clasificación', description: 'Indica si este gasto es Fijo (mensual/recurrente) o Variable (esporádico).', side: 'bottom', align: 'start' } },
            { element: '#tipo_gasto_id', popover: { title: 'Tipo de Gasto', description: 'Selecciona la categoría exacta a la que pertenece este gasto.', side: 'bottom', align: 'start' } },
            { element: '#descripcion_gasto', popover: { title: 'Descripción', description: 'Redacta el motivo general del gasto con claridad. (Debe tener al menos 10 caracteres).', side: 'top', align: 'start' } },
            { element: '#proveedor_id', popover: { title: 'Proveedor y Presupuesto', description: 'Selecciona la empresa o persona a la que se le pagó, y vincula el Presupuesto Base de donde sale el dinero.', side: 'top', align: 'start' } },
            { element: '.detalle-gasto', popover: { title: 'Detalles del Pago', description: 'En este bloque registrarás cómo y cuándo pagaste este gasto.', side: 'top', align: 'center' } },
            { element: '.metodo_pago', popover: { title: 'Método Dinámico', description: '¡Importante! Si eliges "Transferencia" o "Pago Móvil", aparecerán automáticamente los campos para que ingreses la Referencia, el Banco y la imagen del Comprobante.', side: 'top', align: 'start' } },
            { element: '#agregar_detalle', popover: { title: 'Pagos Fraccionados', description: '¿Pagaste una parte en efectivo y otra por transferencia? Usa este botón para añadir tantos métodos de pago como necesites.', side: 'top', align: 'start' } },
            { element: '#boton_formulario', popover: { title: 'Guardar', description: 'Una vez valides que todo está correcto, haz clic aquí para registrar el gasto en el sistema.', side: 'top', align: 'center' } }
        ];

    AyudaInteractiva.inicializar({
        idModal: 'modal_gastos',
        pasosPrincipal: stepsPrincipal,
        pasosModal: stepsModal
    });
});
