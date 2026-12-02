import { useState, useEffect, useCallback } from 'react';
import { useSelector, useDispatch } from 'react-redux';
import { fetchGastos, eliminarGasto } from '../store/slices/gastosSlice';
import clienteApi from '../utils/clienteApi';
import { procesarErrorApi } from '../utils/gestorErroresUI';
import { confirmarEliminacion, formatearMonto } from '../utils/confirmaciones';
import { useResumenFinanciero } from './useResumenFinanciero';

const URL_BASE = process.env.EXPO_PUBLIC_URL_BASE;

export const useGastos = () => {
  const dispatch = useDispatch();

  const { listaGastos, totalGastadoMes, loading, error } = useSelector(state => state.gastos);

  const { tasa, obtenerDatos: obtenerResumen } = useResumenFinanciero();

  const fechaActual = new Date();
  const [mesFiltro, setMesFiltro] = useState(fechaActual.getMonth() + 1);
  const [anioFiltro, setAnioFiltro] = useState(fechaActual.getFullYear());
  const [periodosDisponibles, setPeriodosDisponibles] = useState([]);

  const [modalDetalleVisible, setModalDetalleVisible] = useState(false);
  const [modalGastoVisible, setModalGastoVisible] = useState(false);
  const [modalEdicionVisible, setModalEdicionVisible] = useState(false);

  const [gastoSeleccionado, setGastoSeleccionado] = useState(null);
  const [gastoAEditar, setGastoAEditar] = useState(null);

  const [cargandoDetalle, setCargandoDetalle] = useState(false);
  const [eliminando, setEliminando] = useState(false);
  const [inicializando, setInicializando] = useState(true);

  const obtenerGastos = (forzar = false, mes = mesFiltro, anio = anioFiltro) => {
    if (forzar || listaGastos.length === 0) {
      dispatch(fetchGastos({ mes, anio }));
    }
  };

  const cargarPeriodos = useCallback(async () => {
    try {
      const respuesta = await clienteApi.get('', {
        params: { endpoint: 'gastos', operacion: 'obtener_periodos' }
      });

      if (respuesta.data.estatus) {
        const periodosBD = respuesta.data.datos;
        setPeriodosDisponibles(periodosBD);

        if (periodosBD.length > 0) {
          const existeMesActual = periodosBD.some(
            p => Number(p.mes) === mesFiltro && Number(p.anio) === anioFiltro
          );

          if (!existeMesActual) {
            const ultimoPeriodo = periodosBD[0];
            setMesFiltro(Number(ultimoPeriodo.mes));
            setAnioFiltro(Number(ultimoPeriodo.anio));
            obtenerGastos(true, Number(ultimoPeriodo.mes), Number(ultimoPeriodo.anio));
            setInicializando(false);
            return;
          }
        }
      }
    } catch (err) {
      const esErrorDeRed =
        err.message === 'Network Error' ||
        err.code === 'ERR_NETWORK' ||
        (!err.response && err.request);
      if (!esErrorDeRed) procesarErrorApi(err);
    }

    setInicializando(false);
    obtenerGastos();
  }, [mesFiltro, anioFiltro]);

  const cambiarFiltroFecha = (nuevoMes, nuevoAnio) => {
    setMesFiltro(nuevoMes);
    setAnioFiltro(nuevoAnio);
    obtenerGastos(true, nuevoMes, nuevoAnio);
  };

  const abrirDetalles = async (gastoCabecera) => {
    if (cargandoDetalle) return;
    setCargandoDetalle(true);

    try {
      const respuesta = await clienteApi.get('', {
        params: {
          endpoint: 'gastos',
          operacion: 'consultar_gasto',
          id_gasto: gastoCabecera.id
        }
      });

      if (respuesta.data.estatus) {
        const dataBackend = respuesta.data.datos;
        const cabecera = dataBackend.gasto || {};

        const detallesProcesados = (dataBackend.detalles || []).map(det => {
        let urlImagen = null;
        let nombreImagen = null;
        if (det.imagen && det.imagen !== 'default.png') {
          urlImagen = `${URL_BASE}/recursos/img/gastos/${det.imagen}`;
          nombreImagen = det.imagen;
        }
        const montoBs = parseFloat(det.monto) || 0;
        const tasaDet = det.tasa_dolar != null ? parseFloat(det.tasa_dolar) : null;
        const montoUsd = tasaDet > 0 ? montoBs / tasaDet : null;

        return {
          id_detalle: det.id_detalle_gasto || det.id_detalle,
          fecha: det.fecha ? det.fecha.split(' ')[0] : null,
          monto: `${montoBs.toFixed(2)} Bs.`,
          monto_crudo: montoBs.toFixed(2),
          monto_usd: montoUsd,
          tasa_dolar: tasaDet,
          metodo_pago: det.metodo_pago,
          banco: det.nombre_cuenta || 'No aplica',
          cuenta_id: det.cuenta_id ?? '',
          referencia: det.referencia || 'No aplica',
          referencia_cruda: det.referencia || '',
          imagen: urlImagen,
          imagen_nombre: nombreImagen,
        };
      });

      // Suma de Bs. de todos los detalles
      const montoTotalBs = detallesProcesados.reduce((s, d) => s + parseFloat(d.monto_crudo || 0), 0);

      setGastoSeleccionado({
        ...gastoCabecera,
        presupuesto_id: cabecera.presupuesto_id ?? '',
        concepto_id:    cabecera.concepto_id ?? '',
        proveedor_id:   cabecera.proveedor_id ?? '',

        // modal de campos:
        tipo_gasto:    cabecera.nombre_concepto || gastoCabecera.concepto || 'Sin categoría',
        clasificacion: cabecera.clasificacion ?? gastoCabecera.clasificacion ?? 'VARIABLE',
        descripcion:   cabecera.descripcion_gasto ?? gastoCabecera.descripcion ?? '',
        observacion:   cabecera.descripcion_gasto ?? '',
        monto:         montoTotalBs.toFixed(2),
        fecha:         detallesProcesados[0]?.fecha || null,
        proveedor:     cabecera.nombre_proveedor || gastoCabecera.proveedor || '',
        tasa_dolar:    cabecera.tasa_dolar != null ? parseFloat(cabecera.tasa_dolar) : null,

        detalles:      detallesProcesados,
        alertaFraude:  formatearAlertaFraude(
          dataBackend.analisis_fraude ?? cabecera.analisis_fraude,
          dataBackend.metadatos_ocr ?? cabecera.metadatos_ocr
        ),
      });

        setModalDetalleVisible(true);
      } else {
        procesarErrorApi({ tipo: 'SERVIDOR', status: 400, mensaje: respuesta.data.mensaje });
      }
    } catch (err) {
      procesarErrorApi(err);
    } finally {
      setCargandoDetalle(false);
    }
  };

  const cerrarDetalles = () => {
    setModalDetalleVisible(false);
    setGastoSeleccionado(null);
  };

  const abrirEdicion = (gastoCompleto) => {
    setGastoAEditar(gastoCompleto);
    setGastoSeleccionado(null);
    setModalDetalleVisible(false);
    setModalEdicionVisible(true);
  };

  const cerrarEdicion = (refrescar = false) => {
    setModalEdicionVisible(false);
    setGastoAEditar(null);
    if (refrescar) obtenerGastos(true);
  };

  const handleEliminar = (gasto) => {
    const monto = formatearMonto(gasto.monto);
    const descripcion = gasto.descripcion ? `"${gasto.descripcion}"` : 'seleccionado';
    const proveedor = gasto.proveedor ? ` al proveedor ${gasto.proveedor}` : '';
    const nComprobantes = gasto.detalles?.length || 0;

    const lineas = [
      `Se eliminará el gasto ${descripcion}${proveedor}${monto ? ` por ${monto}` : ''}.`,
    ];
    if (nComprobantes > 0) {
      lineas.push(
        `Se eliminarán también ${nComprobantes} detalle${nComprobantes !== 1 ? 's' : ''} adjunto${nComprobantes !== 1 ? 's' : ''}.`
      );
    }
    lineas.push('Esta acción no se puede deshacer.');

    confirmarEliminacion({
      titulo: 'Eliminar gasto',
      mensaje: lineas.join('\n\n'),
      labelBoton: 'Sí, eliminar',
      onConfirm: async () => {
        setEliminando(true);
        try {
          await dispatch(eliminarGasto({ id_gasto: gasto.id })).unwrap();
          cerrarDetalles();
          obtenerGastos(true);
        } catch (err) {
          procesarErrorApi(err);
        } finally {
          setEliminando(false);
        }
      },
    });
  };

  const abrirNuevoGasto = () => setModalGastoVisible(true);
  const cerrarNuevoGasto = () => setModalGastoVisible(false);

  useEffect(() => {
    cargarPeriodos();
    obtenerResumen();
  }, []);

  return {
    listaGastos,
    totalGastadoMes,
    loading, error,
    cargandoDetalle, eliminando,
    modalDetalleVisible, modalGastoVisible, modalEdicionVisible,
    gastoSeleccionado, gastoAEditar,
    mesFiltro, anioFiltro,
    cambiarFiltroFecha,
    obtenerGastos, abrirDetalles, cerrarDetalles,
    abrirEdicion, cerrarEdicion, handleEliminar,
    abrirNuevoGasto, cerrarNuevoGasto,
    periodosDisponibles, inicializando,
    tasa,
  };
};

const formatearAlertaFraude = (analisisFraude, metadatosOcr) => {
  if (!analisisFraude) return null;

  const alertas = Array.isArray(analisisFraude.alertas) ? analisisFraude.alertas : [];
  const sospechoso = Boolean(analisisFraude.es_sospechoso) || alertas.length > 0;
  const nivel = String(analisisFraude.nivel_riesgo || 'BAJO').toUpperCase();

  const estilosPorNivel = {
    ALTO:  { color: '#e74c3c', icono: 'alert-circle-outline' },
    MEDIO: { color: '#e67e22', icono: 'warning-outline' },
    BAJO:  { color: '#f39c12', icono: 'information-circle-outline' },
  };

  const visual = sospechoso
    ? (estilosPorNivel[nivel] || estilosPorNivel.MEDIO)
    : { color: '#27ae60', icono: 'shield-checkmark-outline' };

  return {
    sospechoso,
    nivel,
    score: analisisFraude.score_riesgo ?? 0,
    alertas,
    color: visual.color,
    icono: visual.icono,
    confianzaOcr: metadatosOcr?.confianza != null
      ? Number(metadatosOcr.confianza).toFixed(1)
      : null,
  };
};