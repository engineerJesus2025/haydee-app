const Tablas = {
    /**
     * Extrae texto plano limpio a partir de un string HTML o un Nodo DOM
     */
    extraerTextoVisible(contenido) {
        if (contenido === null || contenido === undefined) return "";
        if (contenido instanceof Node) {
            return (contenido.textContent || "").trim();
        }
        const str = String(contenido);
        if (!str.includes("<")) return str.trim();

        const temp = document.createElement("div");
        temp.innerHTML = str;
        return (temp.textContent || temp.innerText || "").trim();
    },

    /**
     * Genera el tooltip leyendo el contenido visual ya formateado en la celda
     */
    tooltipCelda(e, cell) {
        const celda = typeof e?.getElement === "function" ? e : cell;
        if (!celda) return undefined;

        const elemento = celda.getElement();
        const tieneTooltipPropio =
            !celda.getField() ||
            Boolean(elemento.querySelector('[data-tooltip="true"]')) ||
            Boolean(e?.target?.closest?.('[data-tooltip="true"]'));

        if (tieneTooltipPropio) {
            elemento.removeAttribute("title");
            queueMicrotask(() => elemento.removeAttribute("title"));
            return undefined;
        }

        const texto = (elemento.innerText || elemento.textContent || "")
            .replace(/\s+/g, " ")
            .trim();

        if (!texto) {
            elemento.removeAttribute("title");
            queueMicrotask(() => elemento.removeAttribute("title"));
            return undefined;
        }

        return texto;
    },

    /**
     * Obtiene tanto el valor original como el texto resultante del formatter de la columna
     */
    obtenerTextoFormateadoColumna(col, data) {
        const valorCrudo = col.field.split(".").reduce((acc, parte) => acc?.[parte], data);
        const textoCrudo = valorCrudo !== null && valorCrudo !== undefined ? String(valorCrudo) : "";

        if (typeof col.formatter === "function") {
            try {
                // Simulamos el objeto cell para evaluar el formatter incluso en filas no renderizadas por paginación
                const celdaVirtual = {
                    getValue: () => valorCrudo,
                    getData: () => data,
                    getField: () => col.field,
                    getRow: () => ({ getData: () => data }),
                    getColumn: () => ({ getField: () => col.field, getDefinition: () => col }),
                    getElement: () => document.createElement("div")
                };

                const salidaFormateada = col.formatter(celdaVirtual, col.formatterParams || {}, () => {});
                const textoFormateado = Tablas.extraerTextoVisible(salidaFormateada);

                return `${textoCrudo} ${textoFormateado}`.trim();
            } catch (error) {
                return textoCrudo;
            }
        }

        return textoCrudo;
    },

    cargarTabulador(idContenedor, url, columnas, opciones = {}, mostrarCarga = true) {
        const config = {
            movableColumns: true,
            pagination: "local",
            paginationSize: opciones.paginaSize || 10,
            paginationSizeSelector: [5, 10, 20, 50],
            columns: columnas,
            layout: "fitColumns",
            responsiveLayout: "collapse",
            
            // Formateador responsivo
            responsiveLayoutCollapseFormatter: function(data) {
                if (!data || data.length === 0) return ""; 
                let lista = document.createElement("ul");
                lista.className = "list-group list-group-flush w-100 shadow-sm rounded border my-2";
                data.forEach(function(col) {
                    let item = document.createElement("li");
                    item.className = "list-group-item d-flex justify-content-between align-items-center py-2 text-sm";
                    let titulo = document.createElement("strong");
                    titulo.className = "text-muted";
                    titulo.innerHTML = col.title;
                    let valorContenedor = document.createElement("div");
                    valorContenedor.className = "text-end";
                    if (col.value instanceof Node) valorContenedor.appendChild(col.value);
                    else valorContenedor.innerHTML = col.value || '<span class="text-muted fst-italic">Vacío</span>';
                    item.appendChild(titulo);
                    item.appendChild(valorContenedor);
                    lista.appendChild(item);
                });
                return lista;
            },
            
            rowFormatter: function(row){ row.getElement().style.padding = "5px 0"; },
            
            paginationCounter: function(pageSize, currentRow, currentPage, totalRows, totalPages) {
                if (totalRows === 0) return "Mostrando registros del 0 al 0 de un total de 0 registros";
                let startRow = currentRow;
                let endRow = currentRow + pageSize - 1;
                if (endRow > totalRows) endRow = totalRows;
                return `Mostrando registros del ${startRow} al ${endRow} de un total de ${totalRows} registros`;
            },

            ajaxURL: url || window.location.href, 
            ajaxParams: { operacion: "consulta", ...opciones.parametrosExtra },

            ajaxRequestFunc: async function(urlAjax, configAjax, params) {
                let datos = new FormData();
                for (let key in params) {
                    datos.append(key, params[key]);
                }
                
                const respuesta = await Peticiones.enviar(datos, "", mostrarCarga);

                let registros = [];

                Validador.procesarRespuesta(respuesta, (res) => {
                    registros = res.datos || res.data || [];
                });

                return registros;
            },

            locale: "es",
            langs: {
                "es": {
                    "pagination": { "first": "Primero", "last": "Último", "prev": "<i class='bi bi-caret-left-fill'></i>", "next": "<i class='bi bi-caret-right-fill'></i>", "all": "Todos", "page_size": "Mostrar" },
                    "data": { "loading": "Cargando registros...", "error": "Error de carga" }
                }
            },
            placeholder: `
                <div class="text-center p-5 text-muted d-flex flex-column align-items-center justify-content-center">
                    <i class="bi bi-search fs-1 mb-3 opacity-50"></i>
                    <h5 class="fw-bold mb-1">No se encontraron resultados</h5>
                    <p class="mb-0 small">No hay registros que coincidan con tu búsqueda o la tabla está vacía.</p>
                </div>
            `,
            columnDefaults: {
                tooltip: (e, cell) => Tablas.tooltipCelda(e, cell),
                headerTooltip: true
            },
            ...opciones,
            columns: Tablas.prepararColumnas(opciones.columns || columnas)
        };

        let contenedorHtml = typeof idContenedor === "string" ? document.getElementById(idContenedor) : idContenedor;
        if (contenedorHtml && opciones.cssClass) contenedorHtml.classList.add(opciones.cssClass);

        let tabla = new Tabulator(contenedorHtml, config);

        if (typeof AtajosTeclado !== 'undefined') {
            AtajosTeclado.setTablaActual(tabla);
        }

        tabla.on("renderComplete", function() {
            if (typeof Tooltips !== 'undefined') {
                Tooltips.inicializarTodos(contenedorHtml); 
            }
        });

        if (typeof Notificaciones !== 'undefined') {
            Notificaciones.resaltarEnTabulator(tabla, opciones.columnaBusqueda);
        }

        return tabla;
    },

    /**
     * Inicializa un Tabulator para datos locales/estáticos (como vistas previas o detalles)
     */
    cargarTabuladorEstatico(idContenedor, data, columnas, opciones = {}) {
        const config = {
            data: data,
            layout: "fitColumns",
            pagination: true,
            paginationSize: opciones.paginaSize || 5,
            paginationSizeSelector: [5, 10, 20],
            columns: columnas,
            
            locale: "es",
            langs: {
                "es": {
                    "pagination": {
                        "page_size": "Mostrar",
                        "first": "Primero", "first_title": "Primera página",
                        "last": "Último", "last_title": "Última página",
                        "prev": "Anterior", "prev_title": "Página anterior",
                        "next": "Siguiente", "next_title": "Página siguiente",
                        "all": "Todos",
                    },
                    "data": {
                        "loading": "Cargando registros...",
                        "error": "Error de carga",
                    }
                }
            },
            
            paginationCounter: function(pageSize, currentRow, currentPage, totalRows, totalPages) {
                if (totalRows === 0) return "Mostrando registros del 0 al 0 de un total de 0 registros";
                let startRow = currentRow;
                let endRow = currentRow + pageSize - 1;
                if (endRow > totalRows) endRow = totalRows;
                return `Mostrando registros del ${startRow} al ${endRow} de un total de ${totalRows} registros`;
            },
            
            placeholder: `
                <div class="text-center p-4 text-muted d-flex flex-column align-items-center justify-content-center">
                    <i class="bi bi-clipboard-x fs-2 mb-2 opacity-50"></i>
                    <h6 class="fw-bold mb-1">Sin detalles para mostrar</h6>
                    <p class="mb-0 small">No se encontró información asociada a este registro.</p>
                </div>
            `,
            
            responsiveLayout: "collapse",
            responsiveLayoutCollapseFormatter: function(data) {
                if (!data || data.length === 0) return ""; 
                let lista = document.createElement("ul");
                lista.className = "list-group list-group-flush w-100 shadow-sm rounded border my-2";
                data.forEach(function(col) {
                    let item = document.createElement("li");
                    item.className = "list-group-item d-flex justify-content-between align-items-center py-2 text-sm";
                    let titulo = document.createElement("strong");
                    titulo.className = "text-muted";
                    titulo.innerHTML = col.title;
                    let valorContenedor = document.createElement("div");
                    valorContenedor.className = "text-end";
                    if (col.value instanceof Node) valorContenedor.appendChild(col.value);
                    else valorContenedor.innerHTML = col.value || '<span class="text-muted fst-italic">Vacío</span>';
                    item.appendChild(titulo);
                    item.appendChild(valorContenedor);
                    lista.appendChild(item);
                });
                return lista;
            },
            
            rowFormatter: function(row){
                row.getElement().style.padding = "5px 0";
            },
            columnDefaults: {
                tooltip: (e, cell) => Tablas.tooltipCelda(e, cell),
                headerTooltip: true
            },
            ...opciones,
            columns: Tablas.prepararColumnas(opciones.columns || columnas)
        };

        let contenedorHtml = typeof idContenedor === "string" ? document.getElementById(idContenedor) : idContenedor;
        if (contenedorHtml && opciones.cssClass) {
            contenedorHtml.classList.add(opciones.cssClass);
        }

        let tabla = new Tabulator(contenedorHtml, config);

        tabla.on("renderComplete", function() {
            if (typeof Tooltips !== 'undefined') {
                Tooltips.inicializarTodos(contenedorHtml);
            }
        });

        return tabla;
    },

    inicializarBuscadorGlobal(tablaInstancia, idInput, columnasFiltro, filtroPersonalizado = null) {
        const inputBusqueda = document.getElementById(idInput);
        const btnLimpiar = document.getElementById("btn_limpiar_busqueda");
        const iconoBusqueda = document.getElementById("icono_busqueda");

        if (!inputBusqueda) return; 

        const normalizarTexto = (texto) => String(texto)
            .toLowerCase()
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "");

        let timeoutBusqueda;

        inputBusqueda.addEventListener("input", function(e) {
            clearTimeout(timeoutBusqueda);
            let valor = e.target.value.trim().toLowerCase();

            // Lógica visual
            if (valor.length > 0) {
                btnLimpiar?.classList.remove("d-none");
                iconoBusqueda?.classList.add("text-primary");
                inputBusqueda.classList.replace("rounded-end", "border-end-0");
            } else {
                btnLimpiar?.classList.add("d-none");
                iconoBusqueda?.classList.remove("text-primary");
                inputBusqueda.classList.replace("border-end-0", "rounded-end");
            }

            // Lógica de búsqueda (Debounce)
            timeoutBusqueda = setTimeout(() => {
                if (valor === "") {
                    tablaInstancia.clearFilter();
                } else {
                    if (filtroPersonalizado && typeof filtroPersonalizado === 'function') {
                        tablaInstancia.setFilter(function(data) {
                            return filtroPersonalizado(data, valor);
                        });
                    } else {
                        const terminoNormalizado = normalizarTexto(valor);
                        const columnasBuscables = columnasFiltro.filter(col => col.field);

                        tablaInstancia.setFilter(function(data) {
                            return columnasBuscables.some(col => {
                                const textoCompleto = Tablas.obtenerTextoFormateadoColumna(col, data);
                                return normalizarTexto(textoCompleto).includes(terminoNormalizado);
                            });
                        });
                    }
                }
            }, 300); 
        });

        if (btnLimpiar) {
            btnLimpiar.addEventListener("click", () => {
                inputBusqueda.value = "";
                inputBusqueda.dispatchEvent(new Event("input"));
                inputBusqueda.focus();
            });
        }
    },
    prepararColumnas(columnas = []) {
        return columnas.map(col => {
            if (!col.field && col.tooltip === undefined) {
                return { ...col, tooltip: false };
            }
            return col;
        });
    },
};