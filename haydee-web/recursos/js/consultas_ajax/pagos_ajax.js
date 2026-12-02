// VARIABLES GLOBALES
let tabla_pagos;
let modal = new bootstrap.Modal(document.getElementById("modal_pagos"), { focus: false });
let modalVistaPrevia = new bootstrap.Modal(document.getElementById("modal_vista_previa"));
let formulario_usar = document.getElementById("form_pagos");
let boton_formulario = document.getElementById("boton_formulario");

let tasa_dolar = parseFloat(localStorage.getItem("tasa_dolar") || 1).toFixed(2);
const permisoModificar = window.PermisosModulo?.modificar || false;
const permisoEliminar = window.PermisosModulo?.eliminar || false;

// ESTADO OCR
let ocrDataActual = null;
let comprobanteHashActual = null;

// INICIALIZACIÓN
document.addEventListener("DOMContentLoaded", () => {
    consultar();

    // Resetear modal al cerrar
    document.getElementById("modal_pagos").addEventListener("hide.bs.modal", resetModalPagos);

    // Evento para agregar nuevos bloques de detalles
    document.getElementById("agregar_detalle")?.addEventListener("click", agregarDetallePago);

    // Cambio de Apartamento (Busca mensualidades)
    document.getElementById("apartamento_id")?.addEventListener("change", cargarMensualidades);

    // Cambio de Mensualidad (Setea el monto)
    document.getElementById("mensualidad_id")?.addEventListener("change", function () {
        let seleccion = this.selectedOptions[0];
        let montoTotal = seleccion.getAttribute("data-monto") || 0;
        let saldoPendiente = seleccion.getAttribute("data-pendiente") || 0;

        document.getElementById("monto_mensualidad").value = montoTotal;

        document.querySelectorAll("#detalles_container .monto").forEach(inputMonto => {
            inputMonto.max = saldoPendiente;
            inputMonto.min = 0;
        });
    });

    document.getElementById('btn_recibo_vp')?.addEventListener('click', function() {
        const idPago = this.getAttribute('data-id');
        if (idPago) ejecutarDescargaRecibo(idPago);
    });

    document.querySelectorAll(".tasa_dolar").forEach(input => input.value = tasa_dolar);

    formulario_usar.addEventListener("input", (e) => {
        if (e.target.matches(".tasa_dolar")) {
            document.querySelectorAll(".tasa_dolar").forEach(input => input.value = e.target.value);
        }
    });

    // Delegación de eventos para calcular Dólares dinámicamente
    formulario_usar.addEventListener("input", calcularDolares);

    // Delegación de eventos para mostrar/ocultar campos según Método de Pago
    formulario_usar.addEventListener("change", mostrarCamposMetodoPago);

    // Delegación de eventos para capturar cuando se sube una imagen
    document.getElementById("detalles_container").addEventListener("change", (e) => {
        if (e.target.classList.contains("imagen") && e.target.files.length > 0) {
            // Solo iniciamos si pesa menos de 5MB para no ahogar el servidor (validación previa)
            if (e.target.files[0].size <= 5 * 1024 * 1024) { 
                ejecutarLecturaOCR(e.target);
            }
        }
    });
});

// FUNCIONES AUXILIARES DE UI
function resetModalPagos() {
    formulario_usar.reset();
    boton_formulario.removeAttribute("modificar");
    boton_formulario.removeAttribute("id_modificar");
    // boton_formulario.textContent = "Registrar";
    document.getElementById('texto_boton_formulario').textContent = 'Guardar Pago';
    document.getElementById("titulo_modal").textContent = "Registrar Pago";
    document.getElementById("icono_titulo_modal").setAttribute("class","bi bi-cash-stack");
    document.getElementById("mensualidad_id").setAttribute("disabled", "true");
    document.getElementById("mensualidad_id").innerHTML = "<option selected hidden value=''>Escoja primero un Apartamento</option>";

    document.querySelectorAll('.is-valid, .is-invalid').forEach(input => input.classList.remove('is-valid', 'is-invalid'));

    // Dejar solo el primer bloque de detalle
    const detallesContainer = document.getElementById("detalles_container");
    const bloques = detallesContainer.querySelectorAll(".detalle-pago");
    bloques.forEach((bloque, index) => {
        if (index > 0) bloque.remove();
    });

    // Limpiar el primer bloque
    const primerBloque = detallesContainer.querySelector(".detalle-pago");
    primerBloque.querySelectorAll(".campos-bancarios").forEach(c => c.classList.add("d-none"));
    primerBloque.querySelector(".nombre_imagen_cargada").textContent = "";
    const inputExistente = primerBloque.querySelector("input[name='imagen_existente[]']");
    if (inputExistente) inputExistente.remove();

    // Restablecer tasa
    document.querySelectorAll(".tasa_dolar").forEach(input => input.value = tasa_dolar);
    
    let alertaExistente = document.getElementById("alerta_sin_deuda");
    if (alertaExistente) alertaExistente.remove();
    document.getElementById("detalles_container").classList.remove("d-none");
    document.getElementById("boton_formulario").classList.remove("d-none");
    document.getElementById("agregar_detalle").classList.remove("d-none");

    limpiarAnalisisOCR();
}

function agregarDetallePago() {
    const container = document.getElementById('detalles_container');
    const plantilla = document.getElementById('template_detalle_pago');
    const nuevoDetalle = plantilla.content.firstElementChild.cloneNode(true);

    nuevoDetalle.querySelectorAll('.tasa_dolar').forEach(input => input.value = tasa_dolar);

    // Botón de eliminar detalle
    const eliminarBtn = document.createElement('button');
    eliminarBtn.className = 'btn btn-sm btn-soft-danger mb-3';
    eliminarBtn.type = 'button';
    eliminarBtn.innerHTML = '<i class="bi bi-x-circle"></i> Eliminar este Detalle';
    eliminarBtn.onclick = () => {
        nuevoDetalle.remove();
        renumerarDetalles();
    };
    nuevoDetalle.querySelector('.card-body').prepend(eliminarBtn);

    container.appendChild(nuevoDetalle);
    renumerarDetalles();
}

function renumerarDetalles() {
    const bloques = document.querySelectorAll('#detalles_container .detalle-pago');
    bloques.forEach((bloque, index) => {
        const header = bloque.querySelector('.card-header');
        header.innerHTML = `<i class="bi bi-receipt-cutoff me-2"></i> ${index + 1}) Detalles del Pago`;
    });
}

function calcularDolares(e) {
    if (e.target.matches(".monto") || e.target.matches(".tasa_dolar")) {
        const tarjeta = e.target.closest(".detalle-pago");
        const inputBs = tarjeta.querySelector(".monto");
        const inputTasa = tarjeta.querySelector(".tasa_dolar");
        const inputDolar = tarjeta.querySelector(".monto_usd_visual");

        let bolivares = parseFloat(inputBs.value) || 0;
        let tasa = parseFloat(inputTasa.value) || 0;

        if (tasa > 0) {
            inputDolar.value = (bolivares / tasa).toFixed(2);
        } else {
            inputDolar.value = "0.00";
        }
    }
}

function mostrarCamposMetodoPago(e) {
    if (e.target.matches(".tipo_pago")) {
        actualizarVisibilidadMetodo(e.target);
    }
}

function actualizarVisibilidadMetodo(selectElement) {
    const metodo = selectElement.value;
    const tarjeta = selectElement.closest(".detalle-pago");
    const camposBancarios = tarjeta.querySelectorAll(".campos-bancarios");
    const campoMonto = tarjeta.querySelector(".campo-monto");

    campoMonto.classList.remove("d-none");

    if (metodo === "EFECTIVO" || metodo === "DIVISA") {
        camposBancarios.forEach(c => c.classList.add("d-none"));
    } else {
        camposBancarios.forEach(c => c.classList.remove("d-none"));
    }
}

/**
 * Procesa el estado de un pago y devuelve su configuración visual
 */
function obtenerConfigEstadoPago(estado) {
    const est = (estado || "No verificado").toUpperCase();
    let color = "secondary";
    let icono = "bi-question-circle";

    if (est === "PROCESADO") {
        color = "success";
        icono = "bi-check-all";
    } else if (est === "PENDIENTE" || est === "NO VERIFICADO") {
        color = "warning";
        icono = "bi-clock-history";
    } else if (est === "ANULADO" || est === "RECHAZADO") {
        color = "danger";
        icono = "bi-x-circle-fill";
    }

    return { color, icono, texto: est };
}

function limpiarAnalisisOCR() {
    ocrDataActual = null;
    comprobanteHashActual = null;

    const ids = [
        'ocr_analisis_panel', 'ocr_banner_confianza', 'ocr_analisis_fraude',
        'ocr_alertas_container', 'ocr_checkbox_container',
        'ocr_candidatos_container', 'ocr_advertencias_container'
    ];
    ids.forEach(id => document.getElementById(id)?.classList.add('d-none'));

    const chk = document.getElementById('ocr_confirmar_alertas');
    if (chk) chk.checked = false;

    if (boton_formulario) {
        delete boton_formulario.dataset.ocrBlocked;
    }
    sincronizarEstadoBotonPago(); 
}

function renderizarAnalisisOCR(data, bloque = null) {
    const alertasArr = Array.isArray(data?.analisis_fraude?.alertas) ? data.analisis_fraude.alertas : [];
    const alertaRefDuplicada = alertasArr.find(a => a.codigo === 'REFERENCIA_DUPLICADA');

    if (alertaRefDuplicada && bloque) {
        const refInput = bloque.querySelector('.referencia');
        if (refInput) {
            EstadoInputs.marcarError(refInput,
                alertaRefDuplicada.mensaje || 'Esta referencia ya existe en otro pago.');
        }
        if (boton_formulario) {
            boton_formulario.dataset.ocrBlocked = 'true';
        }
    } else if (boton_formulario) {
        delete boton_formulario.dataset.ocrBlocked;
    }

    const panel = document.getElementById('ocr_analisis_panel');
    if (!panel) return;

    ocrDataActual = data;
    comprobanteHashActual = data.imagen_hash || null;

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

    // Análisis de fraude (solo si es RELEVANTE)
    const fraude = data.analisis_fraude;
    const bloqueFraude = document.getElementById('ocr_analisis_fraude');
    const chkCont = document.getElementById('ocr_checkbox_container');
    const chk     = document.getElementById('ocr_confirmar_alertas');

    if (fraude && typeof fraude === 'object') {
        const nivel  = (fraude.nivel_riesgo || 'BAJO').toUpperCase();
        const score  = Math.max(0, Math.min(100, parseInt(fraude.score_riesgo, 10) || 0));
        const esSosp = fraude.es_sospechoso === true;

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

            // Checkbox: solo si es_sospechoso
            if (esSosp) {
                chkCont.classList.remove('d-none');
                chk.checked = false;
            } else {
                chkCont.classList.add('d-none');
                chk.checked = false;
            }
        } else {
            bloqueFraude.classList.add('d-none');
            if (chkCont) chkCont.classList.add('d-none');
            if (chk) chk.checked = false;
        }
    } else {
        bloqueFraude.classList.add('d-none');
        if (chkCont) chkCont.classList.add('d-none');
        if (chk) chk.checked = false;
    }

    // Dropdown de candidatos
    const cands = Array.isArray(data.apartamentos_candidatos) ? data.apartamentos_candidatos : [];
    const candCont = document.getElementById('ocr_candidatos_container');
    const candSel = document.getElementById('ocr_candidatos_select');

    if (cands.length > 1) {
        candSel.innerHTML = '<option value="">Seleccione un apartamento</option>';
        cands.forEach(c => {
            const optApto = document.querySelector(`#apartamento_id option[value="${c.id_apartamento}"]`);
            const label = optApto ? optApto.textContent.trim() : `ID ${c.id_apartamento}`;
            const opt = document.createElement('option');
            opt.value = c.id_apartamento;
            opt.textContent = `${label} · ${c.coincidencia || 'coincidencia'}`;
            candSel.appendChild(opt);
        });
        candCont.classList.remove('d-none');
        visible = true;
    } else {
        candCont.classList.add('d-none');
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

    panel.classList.toggle('d-none', !visible);
    sincronizarEstadoBotonPago();
}

function verificarCheckboxObligatorio() {
    // la referencia detectada ya existe → corregir antes de continuar
    if (boton_formulario?.dataset.ocrBlocked === 'true') {
        Alertas.mostrar('error', 'Referencia duplicada',
            'La referencia detectada ya existe en otro pago. Corrija el número de referencia antes de registrar.');
        return false;
    }

    const cont = document.getElementById('ocr_checkbox_container');
    const chk  = document.getElementById('ocr_confirmar_alertas');
    if (cont && !cont.classList.contains('d-none') && chk && !chk.checked) {
        Alertas.mostrar('warning', 'Confirmación requerida',
            'Debe revisar y confirmar las alertas de seguridad antes de registrar el pago.');
        return false;
    }
    return true;
}

async function cargarMensualidades(id_fuerza = null) {
    let id_apartamento = (this && typeof this.value !== 'undefined') ? this.value : id_fuerza;
    if (!id_apartamento) return;

    let formData = new FormData();
    formData.append("operacion", "consultar_mensualidades");
    formData.append("apartamento_id", id_apartamento);

    let respuesta = await Peticiones.enviar(formData, "", true);
    Validador.procesarRespuesta(respuesta, (respuestaServidor) => {
        let select_mensualidades = document.getElementById("mensualidad_id");
        select_mensualidades.innerHTML = "<option value=''>Seleccione una mensualidad</option>";

        const meses = ["", "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
        let fragment = document.createDocumentFragment();
        let hayPendientes = false;

        (respuestaServidor.datos || []).forEach(m => {
            // Calculamos igual que en Mensualidades: sin redondear el dólar a mitad de camino
            let deudaHistoricaBs = parseFloat(m.deuda_con_mora_bs) || 0;
            let tasaHistorica = parseFloat(m.tasa_historica) || 1;
            let tasaHoy = parseFloat(m.tasa_actual) || 1;
            
            let deudaUsd = deudaHistoricaBs / tasaHistorica;
            let deudaBsHoy = deudaUsd * tasaHoy;

            if (deudaUsd > 0.01) {
                hayPendientes = true;
                let opcion = document.createElement("option");
                opcion.value = m.id_mensualidad;
                
                // Mostramos el monto en Bs a tasa de hoy y entre paréntesis el monto en USD
                opcion.textContent = `${meses[parseInt(m.mes)]}/${m.anio} - Restante: ${deudaBsHoy.toFixed(2)} Bs ($${deudaUsd.toFixed(2)})`;
                
                // Seteamos el total a pagar en Bolívares para que el usuario sepa cuánto transferir
                opcion.setAttribute("data-monto", deudaBsHoy.toFixed(2));
                opcion.setAttribute("data-pendiente", deudaBsHoy.toFixed(2));
                fragment.appendChild(opcion);
            }
        });

        select_mensualidades.appendChild(fragment);

        // Ocultar o mostrar formulario
        let formDetalles = document.getElementById("detalles_container");
        let btnGuardar = document.getElementById("boton_formulario");
        let btnAgregarDetalle = document.getElementById("agregar_detalle");
        let alertaExistente = document.getElementById("alerta_sin_deuda");
        if (alertaExistente) alertaExistente.remove();

        if (!hayPendientes) {
            formDetalles.classList.add("d-none");
            btnGuardar.classList.add("d-none");
            if (btnAgregarDetalle) btnAgregarDetalle.classList.add("d-none");
            select_mensualidades.setAttribute("disabled", "true");

            let alerta = document.createElement("div");
            alerta.id = "alerta_sin_deuda";
            alerta.className = "alert alert-success mx-3 mt-3 fw-bold shadow-sm";
            alerta.innerHTML = "<i class='bi bi-check-circle-fill me-2'></i>Este apartamento no presenta mensualidades pendientes.";
            formDetalles.parentNode.insertBefore(alerta, formDetalles);
        } else {
            formDetalles.classList.remove("d-none");
            btnGuardar.classList.remove("d-none");
            if (btnAgregarDetalle) btnAgregarDetalle.classList.remove("d-none");
            select_mensualidades.removeAttribute('disabled');
        }
    });
}

// CONSULTAS PRINCIPALES
async function consultar() {
    const formatoMonto = (cell) => {
        const row = cell.getData();
        const montoBs = parseFloat(row.monto_total) || 0;
        const tasa = parseFloat(row.tasa_dolar) || 1;
        const montoUsd = montoBs / tasa;
        const estado = row.estado;
        
        let colorClass = ""; 

        if (estado === "PROCESADO") {
            colorClass = "text-success fw-bold"; // Verde y negrita para pagos confirmados
        } else if (estado === "ANULADO" || estado === "RECHAZADO") {
            colorClass = "text-danger"; // Rojo para problemas
        } else if (estado === "PENDIENTE" || estado === "No verificado") {
            colorClass = "text-muted"; // Gris o cursiva para lo que aún no es "dinero real"
        }

        return `<div class="d-flex flex-column justify-content-center">
                    <span class="${colorClass}">$${montoUsd.toFixed(2)}</span>
                    <span class="text-muted" style="font-size: 0.8rem;">Bs. ${montoBs.toFixed(2)}</span>
                </div>`;
    };
    const formatoPeriodo = (cell) => {
        let data = cell.getValue();
        if (!data) return "N/A";
        let [mes, anio] = data.split('/');
        return `${FormatoFechas.nombreMes(parseInt(mes))} del ${anio}`;
    };

    const formatoEstado = (cell) => {
        const config = obtenerConfigEstadoPago(cell.getValue());
        return ComponentesUI.crearSoftBadge(config.color, config.icono, config.texto);
    };

    const formatoBotones = (cell) => {
        // w-100 justify-content-evenly
        let html = `<div class="d-flex justify-content-center flex-wrap gap-2">
            <button type="button" class="btn btn-primary btn-sm vista-previa" data-tooltip="true" title="Ver Mas">
                <i class="bi bi-eye"></i>
                <span class="d-none d-lg-inline ms-2">Ver</span>
            </button>
            `;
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
        html += `</div>`;

        return html;
    };

    const columnas = [
        { formatter: "responsiveCollapse", width: 40, minWidth: 40, hozAlign: "center", resizable: false, headerSort: false, headerHozAlign: "center", },
        { title: "Estado", field: "estado", formatter: formatoEstado, minWidth: 160, responsive: 0 },
        { title: "Período", field: "periodos", formatter: formatoPeriodo, minWidth: 150 },
        { title: "Monto", field: "monto_total", formatter: formatoMonto, minWidth: 120 },
        {
            title: "Acciones", formatter: formatoBotones, headerSort: false, 
            hozAlign: "center", vertAlign: "middle", minWidth: 130, responsive: 0, 
            download: false, headerHozAlign: "center", widthGrow: 2,
            cellClick: function(e, cell) {
                const btn = e.target.closest('button');
                if (!btn) return;
                const id = cell.getData().id_pago;

                if (btn.classList.contains('vista-previa')) mostrarVistaPrevia(id);
                if (btn.classList.contains('modificar')) prepararFormulario(id);
                if (btn.classList.contains('eliminar')) confirmarEliminar(id);
            }
        }
    ];

    const opcionesExtra = {
        parametrosExtra: { operacion: 'consulta' },
        columnaBusqueda: 'id_pago'
    };

    tabla_pagos = Tablas.cargarTabulador("tabla_pagos", "", columnas, opcionesExtra);

    Tablas.inicializarBuscadorGlobal(tabla_pagos, "busqueda_global", columnas);
}

// RECOLECTOR DTO (Prepara el FormData unificado)
function recolectarDatosFormData(operacion, id_pago = null) {
    let formData = new FormData();
    formData.append("operacion", operacion);
    if (id_pago) formData.append("id_pago", id_pago);

    // Cabecera (Maestro)
    let estado = document.getElementById("estado")?.value;
    if (estado) formData.append("estado", estado);
    formData.append("apartamento_id", document.getElementById("apartamento_id").value);
    formData.append("mensualidad_id", document.getElementById("mensualidad_id").value);
    formData.append("observacion", document.getElementById("observacion").value);
    
    // Capturamos la tasa maestro del primer input disponible
    let tasaMaestro = document.querySelector(".tasa_dolar").value;
    formData.append("tasa_dolar", tasaMaestro);

    // Detalles
    const bloques = document.querySelectorAll("#detalles_container .detalle-pago");
    
    bloques.forEach((bloque, index) => {
        formData.append("fecha_pago[]", bloque.querySelector(".fecha_pago").value);
        formData.append("monto[]", bloque.querySelector(".monto").value);
        
        let tipo = bloque.querySelector(".tipo_pago").value.toUpperCase();
        formData.append("tipo_pago[]", tipo);

        if (tipo === "TRANSFERENCIA" || tipo === "PAGO MOVIL") {
            formData.append("referencia[]", bloque.querySelector(".referencia").value);
            formData.append("banco_id[]", bloque.querySelector(".banco_id").value);
            formData.append("cuenta_id[]", bloque.querySelector(".cuenta_id").value);
            
            let inputImagen = bloque.querySelector(".imagen");
            if (inputImagen && inputImagen.files.length > 0) {
                formData.append(`imagen_${index}`, inputImagen.files[0]);
            }
            
            let inputExistente = bloque.querySelector("input[name='imagen_existente[]']");
            formData.append("imagen_existente[]", inputExistente ? inputExistente.value : "");
        } else {
            formData.append("referencia[]", "");
            formData.append("banco_id[]", "");
            formData.append("cuenta_id[]", "");
            formData.append("imagen_existente[]", "");
        }
    });

    // adjuntar hash de comprobante escaneado (solo en registro nuevo)
    if (operacion === 'registrar_pago' && comprobanteHashActual) {
        formData.append('comprobante_hash', comprobanteHashActual);
    }

    return formData;
}

async function registrar() {
    if (!verificarCheckboxObligatorio()) return;
    const estadoSeleccionado = document.getElementById("estado")?.value || "PENDIENTE";
    const htmlVistaPrevia = generarHtmlVistaPrevia("Desglose de Pagos");

    if (!validarMontoTotal()) return;

    Alertas.confirmarConVistaPrevia(
        "Confirmar Datos de Pago",
        htmlVistaPrevia,
        async () => {
            let formData = recolectarDatosFormData("registrar_pago");
            let respuesta = await Peticiones.enviar(formData, "", true);
            
            Validador.procesarRespuesta(respuesta, (resServidor) => {
                modal.hide();
                tabla_pagos.replaceData();

                if (estadoSeleccionado === "PROCESADO") {
                    const obj = resServidor || respuesta;
                    const idRecibo = obj?.lastId || obj?.last_id || obj?.id_pago || obj?.id || 
                                     obj?.datos?.id_pago || obj?.datos?.lastId || obj?.datos?.id;
                    
                    if (idRecibo) {
                        Alertas.mostrarExitoConReciboOpcional(
                            "¡Pago Procesado!",
                            "El pago se guardó exitosamente en el sistema de administración.",
                            () => { ejecutarDescargaRecibo(idRecibo); }
                        );
                    } else {
                        Alertas.mostrar("warning", "¡Pago Registrado!", "El pago se procesó con éxito, pero el servidor no devolvió el ID para el PDF inmediato.");
                    }
                } else {
                    Alertas.mostrar("success", "Éxito", (resServidor || respuesta).mensaje || "Pago registrado para verificación.");
                }
            });
        }
    );
}

async function modificar(id) {
    if (!verificarCheckboxObligatorio()) return;
    if (!validarMontoTotal()) return;

    const estadoSeleccionado = document.getElementById("estado")?.value || "PENDIENTE";

    let colorInsignia = "bg-secondary";
    if (estadoSeleccionado === "PROCESADO") colorInsignia = "bg-success";
    else if (estadoSeleccionado === "RECHAZADO" || estadoSeleccionado === "ANULADO") colorInsignia = "bg-danger";
    else if (estadoSeleccionado === "PENDIENTE") colorInsignia = "bg-warning text-dark";

    const htmlBadge = `
        <div class="text-end border-start ps-3">
            <div class="text-body-secondary small mb-1"><i class="bi bi-flag me-1"></i> Estatus final</div>
            <span class="badge ${colorInsignia} fs-6">${estadoSeleccionado}</span>
        </div>`;

    const htmlVistaPrevia = generarHtmlVistaPrevia("Nuevos Detalles de Pago", htmlBadge);

    Alertas.confirmarConVistaPrevia(
        "¿Guardar Cambios?",
        htmlVistaPrevia,
        async () => {
            let formData = recolectarDatosFormData("modificar_pago", id);
            let respuesta = await Peticiones.enviar(formData, "", true);

            Validador.procesarRespuesta(respuesta, () => {
                modal.hide();
                tabla_pagos.replaceData();

                if (estadoSeleccionado === "PROCESADO") {
                    // Flujo opcional para la edición
                    Alertas.mostrarExitoConReciboOpcional(
                        "¡Registro Actualizado!",
                        "La transacción se ha modificado correctamente en la base de datos.",
                        () => { ejecutarDescargaRecibo(id); }
                    );
                } else {
                    Alertas.mostrar("success", "Éxito", "Los cambios en el pago fueron guardados.");
                }
            });
        }
    );
}

function validarMontoTotal() {
    const saldoPendiente = parseFloat(document.getElementById("mensualidad_id").selectedOptions[0]?.getAttribute("data-pendiente") || 0);
    let totalIngresado = 0;
    document.querySelectorAll("#detalles_container .monto").forEach(input => {
        totalIngresado += parseFloat(input.value) || 0;
    });

    if (totalIngresado > saldoPendiente) {
        Alertas.mostrar("warning", "Monto Excedido", `El total ingresado (${totalIngresado.toFixed(2)} Bs) supera la deuda pendiente (${saldoPendiente.toFixed(2)} Bs). Por favor, ajuste los montos.`);
        return false; // Detiene el envío
    }
    return true;
}

/**
 * Helper que replica de forma exacta la acción del botón de reportes de la tabla
 */
function ejecutarDescargaRecibo(idPago) {
    let form = document.createElement('form');
    form.action = "?pagina=reportes&accion=recibo_pago";
    form.method = "POST";
    form.target = "_blank";
    
    let input = document.createElement('input');
    input.type = "hidden";
    input.name = "select_reporte";
    input.value = idPago;
    
    form.appendChild(input);
    document.body.appendChild(form);
    form.submit();
    document.body.removeChild(form);
}

/**
 * Helper privado para unificar y reutilizar la construcción del HTML 
 * de la vista previa bancaria (soporta modo claro y oscuro).
 */
function generarHtmlVistaPrevia(tituloCard, BadgeEstatusHtml = "") {
    const aptoTexto = document.getElementById("apartamento_id").selectedOptions[0]?.text || "";
    const periodoTexto = document.getElementById("mensualidad_id").selectedOptions[0]?.text || "";
    const bloques = document.querySelectorAll("#detalles_container .detalle-pago");
    
    let totalBs = 0;
    let periodoLimpio = periodoTexto.split('-')[0]?.trim() || "";

    // Construcción del contenedor principal y cabecera adaptable
    let html = `
        <div class="text-start" style="font-size: 0.95rem;">
            <div class="d-flex justify-content-between align-items-center bg-body-tertiary p-3 rounded-3 mb-3 border shadow-sm">
                <div>
                    <div class="text-body-secondary small mb-1"><i class="bi bi-building me-1"></i> Apartamento</div>
                    <div class="fw-bold fs-6 text-body-emphasis">${aptoTexto}</div>
                </div>
                <div class="text-center border-start border-end px-3 flex-grow-1 mx-3">
                    <div class="text-body-secondary small mb-1"><i class="bi bi-calendar3 me-1"></i> Período</div>
                    <div class="fw-bold fs-6 text-body-emphasis">${periodoLimpio}</div>
                </div>
                ${BadgeEstatusHtml} 
            </div>
            
            <h6 class="text-body-secondary fw-bold mb-2 ps-1"><i class="bi bi-list-check me-2"></i>${tituloCard}</h6>
            <div class="list-group mb-3 shadow-sm">`;

    // Iteración de detalles unificada
    bloques.forEach((bloque) => {
        let metodo = bloque.querySelector(".tipo_pago").value;
        let monto = parseFloat(bloque.querySelector(".monto").value) || 0;
        totalBs += monto;

        let iconoMetodo = "bi-credit-card text-secondary";
        if (metodo === "Efectivo") iconoMetodo = "bi-cash-stack text-success";
        else if (metodo === "Divisa") iconoMetodo = "bi-currency-dollar text-success";
        else if (metodo === "Transferencia") iconoMetodo = "bi-bank text-primary";
        else if (metodo === "Pago Móvil") iconoMetodo = "bi-phone-vibrate text-info";

        html += `
                <div class="list-group-item list-group-item-action d-flex justify-content-between align-items-center p-3">
                    <div class="d-flex align-items-center">
                        <div class="fs-3 me-3"><i class="bi ${iconoMetodo}"></i></div>
                        <div>
                            <div class="fw-bold text-body-emphasis">${metodo}</div>`;
        
        if (metodo !== "Efectivo" && metodo !== "Divisa") {
            let ref = bloque.querySelector(".referencia").value;
            html += `<div class="text-body-secondary small" style="font-size: 0.8rem;">Ref: <strong>${ref || 'No indicada'}</strong></div>`;
        }
        
        html += `
                        </div>
                    </div>
                    <div class="fw-bold fs-6 text-body-emphasis">${monto.toFixed(2)} Bs.</div>
                </div>`;
    });

    // Cierre con el totalizador dinámico (usa verde para registros y azul para modificaciones)
    const esModificacion = BadgeEstatusHtml !== "";
    const colorClase = esModificacion ? "primary" : "success";
    const textoTotal = esModificacion ? "Total Actualizado" : "Total a Ingresar";
    const iconoTotal = esModificacion ? "bi-calculator" : "bi-wallet2";

    html += `
            </div>
            <div class="d-flex justify-content-between align-items-center p-3 rounded-3 bg-${colorClase} bg-opacity-10 border border-${colorClase} border-opacity-25">
                <span class="fw-bold text-${colorClase}"><i class="bi ${iconoTotal} me-2"></i>${textoTotal}</span>
                <span class="fw-bold text-${colorClase} fs-5">${totalBs.toFixed(2)} Bs.</span>
            </div>
        </div>`;

    return html;
}

async function prepararFormulario(id) {
    limpiarAnalisisOCR();

    let datos = new FormData();
    datos.append('id_pago', id);
    datos.append('operacion', 'consultar_pago');

    let respuesta = await Peticiones.enviar(datos, "", true);
    Validador.procesarRespuesta(respuesta, async (respuestaServidor) => { 
        let cabecera = respuestaServidor.datos;
        
        // Llenar Cabecera
        if (document.getElementById("estado")?.value) document.getElementById("estado").value = cabecera.estado;
        document.getElementById("observacion").value = cabecera.observacion;
        document.getElementById("apartamento_id").value = cabecera.apartamento_id;
        
        await cargarMensualidades(cabecera.apartamento_id);
        
        let mensualidadSelect = document.getElementById("mensualidad_id");
        mensualidadSelect.value = cabecera.mensualidad_id;

        // Si la mensualidad ya está saldada y no vino de la BD, la reinyectamos manualmente
        if (!mensualidadSelect.value) {
            let opcionVinculada = document.createElement("option");
            opcionVinculada.value = cabecera.mensualidad_id;
            opcionVinculada.textContent = `Mensualidad Vinculada (ID: ${cabecera.mensualidad_id})`;
            opcionVinculada.setAttribute("data-monto", cabecera.monto_mensualidad);
            opcionVinculada.setAttribute("data-pendiente", cabecera.maximo_editable);
            mensualidadSelect.appendChild(opcionVinculada);
            mensualidadSelect.value = cabecera.mensualidad_id;

            document.getElementById("detalles_container").classList.remove("d-none");
            document.getElementById("boton_formulario").classList.remove("d-none");
            document.getElementById("agregar_detalle").classList.remove("d-none");

            mensualidadSelect.removeAttribute("disabled");
            let alertaExistente = document.getElementById("alerta_sin_deuda");
            if (alertaExistente) alertaExistente.remove();
        }

        const opcionActual = mensualidadSelect.selectedOptions[0];
        if (opcionActual && opcionActual.getAttribute("data-monto")) {
            document.getElementById("monto_mensualidad").value = opcionActual.getAttribute("data-monto");
        } else {
            document.getElementById("monto_mensualidad").value = cabecera.monto_mensualidad;
        }

        // Llenar Detalles
        const container = document.getElementById("detalles_container");
        container.innerHTML = ""; 
        const plantilla = document.getElementById("template_detalle_pago");

        cabecera.detalles.forEach((det, index) => {
            let nuevoBloque = plantilla.content.firstElementChild.cloneNode(true);

            if (index > 0) {
                let btnEliminar = document.createElement("button");
                btnEliminar.className = "btn btn-sm btn-outline-danger mb-3";
                btnEliminar.innerHTML = '<i class="bi bi-x-circle"></i> Eliminar';
                btnEliminar.onclick = () => { nuevoBloque.remove(); renumerarDetalles(); };
                nuevoBloque.querySelector('.card-body').prepend(btnEliminar);
            }

            nuevoBloque.querySelector(".fecha_pago").value = det.fecha;
            nuevoBloque.querySelector(".monto").value = det.monto;
            nuevoBloque.querySelector(".tasa_dolar").value = det.tasa_dolar || tasa_dolar;
            
            let inputDolar = nuevoBloque.querySelector(".monto_usd_visual");
            if (inputDolar) {
                inputDolar.value = (det.monto / (det.tasa_dolar || tasa_dolar)).toFixed(2);
            }
            
            let selectTipo = nuevoBloque.querySelector(".tipo_pago");
            selectTipo.value = det.tipo_pago;

            actualizarVisibilidadMetodo(selectTipo);

            let tipoPagoNormalizado = det.tipo_pago.toUpperCase();
            
            if (tipoPagoNormalizado === "TRANSFERENCIA" || tipoPagoNormalizado === "PAGO MOVIL") {
                nuevoBloque.querySelector(".referencia").value = det.referencia;
                nuevoBloque.querySelector(".banco_id").value = det.banco_id || "";
                nuevoBloque.querySelector(".cuenta_id").value = det.cuenta_id || "";
    
                if (det.imagen && det.imagen !== "default.png") {
                    nuevoBloque.querySelector(".nombre_imagen_cargada").textContent = `Comprobante: ${det.imagen}`;
                    let inputOculto = document.createElement("input");
                    inputOculto.type = "hidden";
                    inputOculto.name = "imagen_existente[]";
                    inputOculto.value = det.imagen;
                    nuevoBloque.appendChild(inputOculto);
                }
            }

            container.appendChild(nuevoBloque);
        });

        renumerarDetalles();

        const topeEditable = parseFloat(cabecera.maximo_editable) || 0;
        document.querySelectorAll("#detalles_container .monto").forEach(inputMonto => {
            inputMonto.max = topeEditable;
            inputMonto.min = 0;
        });
        if (opcionActual) {
            opcionActual.setAttribute("data-pendiente", topeEditable);
        }

        boton_formulario.setAttribute("modificar", "true");
        boton_formulario.setAttribute("id_modificar", id);
        document.getElementById('texto_boton_formulario').textContent = 'Guardar Cambios';
        document.getElementById("titulo_modal").textContent = "Modificar Pago";
        document.getElementById("icono_titulo_modal").setAttribute("class","bi bi-currency-exchange");
        
        modal.show();
    });
}


function confirmarEliminar(id) {
    Alertas.confirmarAccion(
        "¿Anular Pago?",
        "Este pago será anulado/eliminado permanentemente del sistema de administración.",
        "error",
        () => { eliminar(id); }
    );
}

async function eliminar(id) {
    let formData = new FormData();
    formData.append("operacion", "eliminar_pago");
    formData.append("id_pago", id);

    let respuesta = await Peticiones.enviar(formData);
    Validador.procesarRespuesta(respuesta, (respuestaServidor) => {
        tabla_pagos.replaceData();
    });
}

// VISTA PREVIA
async function mostrarVistaPrevia(id) {
    let formData = new FormData();
    formData.append("operacion", "consultar_pago");
    formData.append("id_pago", id);

    let respuesta = await Peticiones.enviar(formData, "", true);
    Validador.procesarRespuesta(respuesta, (respuestaServidor) => {
        let data = respuestaServidor.datos;
            
        document.getElementById("vp_apartamento").textContent = data.nro_apartamento || 'N/A';

        // Fecha 
        document.getElementById("vp_fecha").textContent = FormatoFechas.formatoUsuario(data.detalles[0]?.fecha);

        // Monto
        let totalPagado = 0;
        (data.detalles || []).forEach(det => totalPagado += parseFloat(det.monto) || 0);
        document.getElementById("vp_monto").textContent = `${totalPagado.toFixed(2)} Bs.`;

        // Estado con Colores Dinámicos
        const config = obtenerConfigEstadoPago(data.estado);
        const estadoEl = document.getElementById("vp_estado");

        // Inyectamos el Soft Badge simplificado
        estadoEl.className = ""; 
        estadoEl.innerHTML = ComponentesUI.crearSoftBadge(config.color, config.icono, config.texto);

        // Observación
        document.getElementById("vp_observacion").textContent = data.observacion || 'Sin observaciones adicionales.';

        function formadoMontoDolar(cell) {
            const data = cell.getData();
            const montoBs = parseFloat(data.monto) || 0;
            const tasa = parseFloat(data.tasa_dolar) || 1;
            return `${(montoBs / tasa).toFixed(2)} $`;
        }

        function formadoMetodoPago(cell) {
            const tipo_pago = cell.getData().tipo_pago;
            return `${tipo_pago.charAt(0) + tipo_pago.toLowerCase().slice(1)}`;
        }

        // Definir columnas de Tabulator
        const columnas = [
            { formatter: "responsiveCollapse", width: 40, minWidth: 40, hozAlign: "center", resizable: false, headerSort: false, headerHozAlign: "center", },
            { title: "Fecha", field: "fecha", formatter: (cell) => FormatoFechas.formatoUsuario(cell.getValue()), minWidth: 100, responsive: 0 },
            { title: "Monto BS", field: "monto", formatter: (cell) => `${cell.getValue()} Bs`, minWidth: 100 },
            { title: "Monto $", field: "tasa_dolar", formatter: formadoMontoDolar, minWidth: 100 },
            { title: "Método", field: "tipo_pago",  formatter: formadoMetodoPago,minWidth: 120 },
            { title: "Banco Origen", field: "banco_emisor", formatter: (cell) => cell.getValue() || '<span class="text-muted">N/A</span>', minWidth: 120 },
            { title: "Cuenta Destino", field: "cuenta_receptora", formatter: (cell) => cell.getValue() || '<span class="text-muted">N/A</span>', minWidth: 150 },
            { title: "Referencia", field: "referencia", formatter: (cell) => cell.getValue() || '<span class="text-muted">N/A</span>', minWidth: 120 },
            { 
                title: "Comprobante", 
                headerSort: false, 
                hozAlign: "center",
                headerHozAlign: "center",
                formatter: (cell) => {
                    const img = cell.getData().imagen;
                    if (img && img !== 'default.png') {
                        return `<a data-tooltip="true" href="recursos/img/pagos/${img}" target="_blank" class="btn btn-sm btn-info" title="Ver comprobante"><i class="bi bi-image"></i></a>`;
                    }
                    return '<span class="text-muted">N/A</span>';
                },
                minWidth: 120,
                responsive: 0 
            }
        ];
        // document.getElementById('btn_recibo_vp').setAttribute('data-id', id);

        const btnReciboVp = document.getElementById('btn_recibo_vp');
        if (btnReciboVp) {
            if (data.estado !== "PROCESADO") {
                btnReciboVp.classList.add("d-none");
            } else {
                btnReciboVp.classList.remove("d-none");
                btnReciboVp.setAttribute('data-id', id);
            }
        }

        modalVistaPrevia.show();

        setTimeout(() => {
            Tablas.cargarTabuladorEstatico(
                "tabla_detalles_pagos", 
                data.detalles, 
                columnas, 
                { cssClass: "tabla-vista-previa", paginaSize: 5 }
            );
        }, 200);
    });
}

async function ejecutarLecturaOCR(inputImagen) {
    const bloque = inputImagen.closest('.detalle-pago');
    const inputMonto = bloque.querySelector('.monto');
    const inputRef = bloque.querySelector('.referencia');
    const selectBanco = bloque.querySelector('.banco_id');
    const selectCuenta = bloque.querySelector('.cuenta_id');
    const inputFecha = bloque.querySelector('.fecha_pago');

    const selectApartamento = document.getElementById('apartamento_id');
    const selectMensualidad = document.getElementById('mensualidad_id');
    const esModificacion = boton_formulario.hasAttribute('modificar');

    // Bloqueo de UI en detalle y cabecera durante el análisis
    inputMonto.disabled = true;
    inputRef.disabled = true;
    selectBanco.disabled = true;
    if (selectCuenta) selectCuenta.disabled = true;
    if (inputFecha) inputFecha.disabled = true;
    if (!esModificacion && selectApartamento) selectApartamento.disabled = true;
    if (!esModificacion && selectMensualidad) selectMensualidad.disabled = true;

    limpiarAnalisisOCR();

    Notificaciones.mostrarToast('info', 'Analizando comprobante', 'Extrayendo datos con Inteligencia Artificial...');

    let formData = new FormData();
    formData.append("validar", "escanear_comprobante");
    formData.append("comprobante", inputImagen.files[0]);
    formData.append('apartamento_id', document.getElementById('apartamento_id').value || '');
    formData.append('mensualidad_id',    document.getElementById('mensualidad_id').value || '');
    
    try {
        let data = await Peticiones.enviar(formData, "", false);

        if (data.silencioso) {
            return;
        }

        // Notificacion segun nivel de confianza
        if (data.estatus) {
            Notificaciones.mostrarToast('success', '¡Comprobante leído!', data.mensaje || 'Campos autocompletados con alta precisión.');
            renderizarAnalisisOCR(data, bloque);
        } else {
            Notificaciones.mostrarToast('warning', 'Revisión manual sugerida', data.mensaje);
        }

        // Autocompletar campos bancarios del renglón (tanto en éxito como en recuperación parcial)
        if (data.monto) {
            inputMonto.value = data.monto;
            inputMonto.dispatchEvent(new Event('input', { bubbles: true }));
        }

        if (data.referencia) {
            inputRef.value = data.referencia;
            inputRef.dispatchEvent(new Event('keyup', { bubbles: true }));
            inputRef.dispatchEvent(new Event('change', { bubbles: true }));
        }

        if (data.fecha && inputFecha) {
            inputFecha.value = data.fecha;
            inputFecha.dispatchEvent(new Event('change', { bubbles: true }));
        }

        // Banco origen: priorizamos el ID resuelto por BD y mantenemos fallback por código
        if (data.banco_id) {
            selectBanco.value = data.banco_id;
            selectBanco.dispatchEvent(new Event('change', { bubbles: true }));
        } else if (data.banco) {
            Array.from(selectBanco.options).forEach(opt => {
                if (opt.dataset.codigo === data.banco) {
                    selectBanco.value = opt.value;
                }
            });
            selectBanco.dispatchEvent(new Event('change', { bubbles: true }));
        }

        // Cuenta receptora única del condominio
        if (data.cuenta_id && selectCuenta && !selectCuenta.value) {
            selectCuenta.value = data.cuenta_id;
            selectCuenta.dispatchEvent(new Event('change', { bubbles: true }));
        }

        // Autocompletar Cabecera (Apartamento y Mensualidad) solo en registros nuevos
        if (!esModificacion && selectApartamento && data.apartamento_id) {
            // Solo sobreescribimos si el usuario aún no había elegido un apartamento manualmente
            if (!selectApartamento.value) {
                const existeApto = selectApartamento.querySelector(`option[value="${data.apartamento_id}"]`);
                if (existeApto) {
                    selectApartamento.value = data.apartamento_id;
                    // Esperamos a que se carguen y rendericen las mensualidades pendientes en el DOM
                    await cargarMensualidades(data.apartamento_id);
                }
            }

            // Si el apartamento activo coincide con el detectado, seleccionamos la mensualidad deducida
            if (
                String(selectApartamento.value) === String(data.apartamento_id) &&
                data.mensualidad_id &&
                selectMensualidad &&
                !selectMensualidad.disabled
            ) {
                const existeMensualidad = selectMensualidad.querySelector(`option[value="${data.mensualidad_id}"]`);
                if (existeMensualidad) {
                    selectMensualidad.value = data.mensualidad_id;
                    selectMensualidad.dispatchEvent(new Event('change', { bubbles: true }));
                }
            }
        }
        // Desbloqueo al corregir la referencia detectada como duplicada
        if (bloque && !bloque.dataset.ocrRefWatch) {
            bloque.dataset.ocrRefWatch = '1';
            const refInputWatch = bloque.querySelector('.referencia');
            if (refInputWatch) {
                refInputWatch.addEventListener('input', function () {
                    if (boton_formulario?.dataset.ocrBlocked === 'true') {
                        const refOcr = String(ocrDataActual?.datos?.numero_referencia ?? '').trim();
                        if (this.value.trim() !== refOcr) {
                            delete boton_formulario.dataset.ocrBlocked;
                            EstadoInputs.limpiar(this);
                            const chkCont = document.getElementById('ocr_checkbox_container');
                            const chk = document.getElementById('ocr_confirmar_alertas');
                            const requiereCheck = chkCont && !chkCont.classList.contains('d-none') && chk && !chk.checked;
                            boton_formulario.disabled = !!requiereCheck;
                        }
                    }
                });
            }
        }
    } catch (error) {
        console.error("Fallo al procesar el OCR en la vista:", error);
    } finally {
        // Desbloqueo de UI
        inputMonto.disabled = false;
        inputRef.disabled = false;
        selectBanco.disabled = false;
        if (selectCuenta) selectCuenta.disabled = false;
        if (inputFecha) inputFecha.disabled = false;
        if (!esModificacion && selectApartamento) selectApartamento.disabled = false;

        // Solo habilitamos mensualidad_id si ya tiene opciones válidas cargadas
        if (!esModificacion && selectMensualidad && selectMensualidad.options.length > 1) {
            selectMensualidad.disabled = false;
        }
    }
}

function sincronizarEstadoBotonPago() {
    if (!boton_formulario) return;

    if (boton_formulario.dataset.ocrBlocked === 'true') {
        boton_formulario.disabled = true;
        return;
    }

    const chkCont = document.getElementById('ocr_checkbox_container');
    const chk     = document.getElementById('ocr_confirmar_alertas');

    const checkboxVisible = chkCont
        && !chkCont.classList.contains('d-none')
        && !chkCont.closest('.d-none');

    if (checkboxVisible && chk && !chk.checked) {
        boton_formulario.disabled = true;
    } else {
        boton_formulario.disabled = false;
    }
}


// AYUDA INTERACTIVA
document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('ocr_confirmar_alertas')?.addEventListener('change', function () {
        sincronizarEstadoBotonPago();
    });
    document.getElementById('ocr_confirmar_alertas')?.addEventListener('input', function () {
        sincronizarEstadoBotonPago();
    });

    document.getElementById('ocr_candidatos_select')?.addEventListener('change', async function () {
        const id = this.value;
        if (!id) return;

        const selApto = document.getElementById('apartamento_id');
        const selMen  = document.getElementById('mensualidad_id');

        if (selApto) {
            selApto.value = id;
            await cargarMensualidades(id);
        }

        if (ocrDataActual?.mensualidad_sugerida?.id_mensualidad
            && selMen && !selMen.disabled) {
            const opt = selMen.querySelector(`option[value="${ocrDataActual.mensualidad_sugerida.id_mensualidad}"]`);
            if (opt) {
                selMen.value = opt.value;
                selMen.dispatchEvent(new Event('change', { bubbles: true }));
            }
        }
    });


    const stepsPrincipal = [
            { element: '.page-header', popover: { title: 'Módulo de Pagos', description: 'Bienvenido. Desde aquí puedes registrar, verificar y gestionar los pagos de las mensualidades del condominio.', side: "bottom", align: 'start' } },
            { element: '[data-bs-target="#modal_pagos"]', popover: { title: 'Nuevo Pago', description: 'Haz clic aquí para abrir el formulario y reportar un nuevo pago de un apartamento.', side: "right", align: 'start' } },
            { element: '#tabla_pagos', popover: { title: 'Tabla de Registros', description: 'Aquí verás el historial de pagos. Usa los botones de acción para Ver detalles, Generar Recibo (PDF), Editar o Anular un pago.', side: "top", align: 'center' } }
        ];

    const stepsModal = [
            { element: '#apartamento_id', popover: { title: 'Apartamento', description: 'Primero, selecciona el apartamento que está realizando el pago.', side: 'bottom', align: 'start' } },
            { element: '#mensualidad_id', popover: { title: 'Mensualidad a Pagar', description: 'Al elegir el apartamento, el sistema buscará sus meses pendientes. Selecciona cuál se está pagando.', side: 'bottom', align: 'start' } },
            { element: '#monto_mensualidad', popover: { title: 'Deuda Total', description: 'Aquí aparecerá reflejada automáticamente la deuda total (con recargos si aplica) de esa mensualidad.', side: 'bottom', align: 'start' } },
            { element: '.detalle-pago', popover: { title: 'Detalles de la Transacción', description: 'En este bloque cargarás la información exacta de cómo y cuándo se hizo el pago.', side: 'top', align: 'start' } },
            { element: '.tipo_pago', popover: { title: 'Método Dinámico', description: 'Si escoges "Transferencia" o "Pago Móvil", se desplegarán abajo los campos para registrar el Banco, Referencia y Capture.', side: 'top', align: 'start' } },
            { element: '.tasa_dolar', popover: { title: 'Tasa BCV y Conversión', description: 'El sistema usa la Tasa BCV guardada. Al colocar el Monto en Bs, se calcularán los dólares automáticamente.', side: 'top', align: 'start' } },
            { element: '#agregar_detalle', popover: { title: 'Pagos Mixtos', description: '¿Pagó una parte en divisas y otra en pago móvil? Usa este botón para añadir varios métodos de pago a una misma mensualidad.', side: 'top', align: 'center' } },
            { element: '#observacion', popover: { title: 'Observación', description: 'Puedes añadir una nota aclaratoria sobre este pago si lo consideras necesario.', side: 'top', align: 'start' } },
            { element: '#boton_formulario', popover: { title: 'Procesar Pago', description: 'Verifica que todo esté correcto y haz clic aquí para registrar el pago en el sistema.', side: 'top', align: 'center' } }
        ];

    AyudaInteractiva.inicializar({
        idModal: 'modal_pagos',
        pasosPrincipal: stepsPrincipal,
        pasosModal: stepsModal
    });
});
