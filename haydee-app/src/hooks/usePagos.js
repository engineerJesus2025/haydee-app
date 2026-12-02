import { useState, useEffect, useCallback } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Alert } from 'react-native';
import {
  fetchPagos, actualizarEstadoPagoServidor, fetchEstadoCuenta,
  eliminarPagoServidor, generarReciboPagoServidor,
} from '../store/slices/pagosSlice';
import { usePermisos } from './usePermisos';
import { useResumenFinanciero } from './useResumenFinanciero';
import clienteApi from '../utils/clienteApi';
import { procesarErrorApi } from '../utils/gestorErroresUI';
import { formatearMesAnio } from '../utils/dateUtils';
import { confirmarEliminacion, formatearMonto } from '../utils/confirmaciones';

import { guardarYAbrirPDF } from '../utils/recibos';

const URL_BASE = process.env.EXPO_PUBLIC_URL_BASE;

export const usePagos = () => {
  const dispatch = useDispatch();

  const { listaPagos, loading, error, listaDeudas, totalDeuda, loadingDeudas } = useSelector(state => state.pagos);
  const { esAdmin, puedeModificarPagos, puedeEliminarPagos } = usePermisos();

  const { tasa, obtenerDatos: obtenerResumen } = useResumenFinanciero();

  const fechaActual = new Date();
  const [mesFiltro, setMesFiltro] = useState(fechaActual.getMonth() + 1);
  const [anioFiltro, setAnioFiltro] = useState(fechaActual.getFullYear());
  const [periodosDisponibles, setPeriodosDisponibles] = useState([]);

  const [modalVisible, setModalVisible] = useState(false);
  const [modalPagoVisible, setModalPagoVisible] = useState(false);
  const [modalEdicionVisible, setModalEdicionVisible] = useState(false);
  const [modalEstadoCuentaVisible, setModalEstadoCuentaVisible] = useState(false);

  const [pagoSeleccionado, setPagoSeleccionado] = useState(null);
  const [pagoAEditar, setPagoAEditar] = useState(null);
  const [cargandoDetalle, setCargandoDetalle] = useState(false);
  const [procesandoEstado, setProcesandoEstado] = useState(false);
  const [eliminando, setEliminando] = useState(false);
  const [inicializando, setInicializando] = useState(true);

  const [generandoRecibo, setGenerandoRecibo] = useState(false);

  const obtenerPagos = (forzar = false, mes = mesFiltro, anio = anioFiltro) => {
    if (forzar || listaPagos.length === 0) {
      dispatch(fetchPagos({ mes, anio }));
      dispatch(fetchEstadoCuenta());
    }
  };

  const cargarPeriodos = useCallback(async () => {
    try {
      const respuesta = await clienteApi.get('', {
        params: { endpoint: 'pagos', operacion: 'obtener_periodos' }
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
            obtenerPagos(true, Number(ultimoPeriodo.mes), Number(ultimoPeriodo.anio));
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

    obtenerPagos();
    setInicializando(false);
  }, [mesFiltro, anioFiltro]);

  const cambiarFiltroFecha = (nuevoMes, nuevoAnio) => {
    setMesFiltro(nuevoMes);
    setAnioFiltro(nuevoAnio);
    obtenerPagos(true, nuevoMes, nuevoAnio);
  };

  const abrirDetalles = async (pagoCabecera) => {
    if (cargandoDetalle) return;
    setCargandoDetalle(true);

    try {
      const respuesta = await clienteApi.get('', {
        params: {
          endpoint: 'pagos',
          operacion: 'consultar_pago',
          id_pago: pagoCabecera.id
        }
      });

      if (respuesta.data.estatus) {
        const dataBackend = respuesta.data.datos;

        const detallesProcesados = (dataBackend.detalles || []).map(det => {
          let urlImagen = null;
          let nombreImagen = null;
          if (det.imagen && det.imagen !== 'default.png') {
            urlImagen = `${URL_BASE}/recursos/img/pagos/${det.imagen}`;
            nombreImagen = det.imagen;
          }
          return {
            id_detalle: det.id_detalle_pago,
            fecha: det.fecha,
            monto: `${parseFloat(det.monto).toFixed(2)} Bs.`,
            monto_crudo: parseFloat(det.monto).toFixed(2),
            monto_usd: det.monto_usd != null ? parseFloat(det.monto_usd) : null,
            tipo_pago: det.tipo_pago,
            banco: det.nombre_banco || 'No aplica',
            banco_id: det.banco_id ?? '',
            cuenta_id: det.cuenta_id ?? '',
            referencia: det.referencia || 'No aplica',
            referencia_cruda: det.referencia || '',
            imagen: urlImagen,
            imagen_nombre: nombreImagen,
          };
        });

        const mensualidadCruda = dataBackend.mensualidad || pagoCabecera.mensualidad;
        const [mes, anio] = mensualidadCruda.includes('/') ? mensualidadCruda.split('/') : ['', ''];

        setPagoSeleccionado({
          ...pagoCabecera,
          apartamento: `Nº ${dataBackend.nro_apartamento}`,
          apartamento_id: dataBackend.apartamento_id ?? null,
          mensualidad_id: dataBackend.mensualidad_id ?? null,
          mensualidad: (mes && anio) ? formatearMesAnio(mes, anio) : mensualidadCruda,
          observacion: dataBackend.observacion || 'Sin observaciones',
          monto_mensualidad: `${parseFloat(dataBackend.monto_mensualidad || 0).toFixed(2)} Bs.`,
          monto_abonado: `${parseFloat(dataBackend.monto_abonado || 0).toFixed(2)} Bs.`,
          monto_usd: dataBackend.monto_usd ?? pagoCabecera.monto_usd ?? null,
          detalles: detallesProcesados,
          puede_editar:   dataBackend.puede_editar   === true && puedeModificarPagos,
          puede_eliminar: dataBackend.puede_eliminar === true && puedeEliminarPagos,
          alertaFraude: formatearAlertaFraude(
            dataBackend.analisis_fraude,
            dataBackend.metadatos_ocr,
            esAdmin
          ),
        });

        setModalVisible(true);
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
    setModalVisible(false);
    setPagoSeleccionado(null);
  };

  const abrirEdicion = (pagoCompleto) => {
    setPagoAEditar(pagoCompleto);
    setPagoSeleccionado(null);
    setModalVisible(false);
    setModalEdicionVisible(true);
  };

  const cerrarEdicion = (refrescar = false) => {
    setModalEdicionVisible(false);
    setPagoAEditar(null);
    setPagoSeleccionado(null);
    if (refrescar) obtenerPagos(true);
  };

  const handleEliminar = (pago) => {
    const quien = [
      pago.apartamento && `del apartamento ${pago.apartamento}`,
      pago.mensualidad && `correspondiente a ${pago.mensualidad}`,
    ].filter(Boolean).join(' ');

    const monto = formatearMonto(pago.monto_abonado || pago.monto);
    const nComprobantes = pago.detalles?.length || 0;

    const lineas = [
      `Se anulará el pago ${quien || 'registrado'}${monto ? ` por ${monto}` : ''}.`,
    ];
    if (nComprobantes > 0) {
      lineas.push(
        `Se eliminarán también ${nComprobantes} detalle${nComprobantes !== 1 ? 's' : ''} adjunto${nComprobantes !== 1 ? 's' : ''}.`
      );
    }
    lineas.push('Esta acción no se puede deshacer.');

    confirmarEliminacion({
      titulo: 'Anular pago',
      mensaje: lineas.join('\n\n'),
      labelBoton: 'Sí, anular',
      onConfirm: async () => {
        setEliminando(true);
        try {
          await dispatch(eliminarPagoServidor({ id_pago: pago.id })).unwrap();
          cerrarDetalles();
          obtenerPagos(true);
        } catch (err) {
          procesarErrorApi(err);
        } finally {
          setEliminando(false);
        }
      },
    });
  };

  const handleAprobar = (pago) => {
    if (!puedeModificarPagos) return;
    Alert.alert(
      'Aprobar Pago',
      `¿Confirmas que el pago por ${pago.monto} es válido y está en la cuenta?`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Sí, Aprobar',
          onPress: async () => {
            setProcesandoEstado(true);
            try {
              await dispatch(actualizarEstadoPagoServidor({ id_pago: pago.id, nuevoEstado: 'PROCESADO' })).unwrap();
              obtenerPagos(true);
            } catch (error) {
              procesarErrorApi(error);
            } finally {
              setProcesandoEstado(false);
              cerrarDetalles();
            }
          }
        }
      ]
    );
  };

  const handleRechazar = (pago) => {
    Alert.alert(
      'Rechazar Pago',
      '¿Estás seguro de rechazar este pago? El recibo será marcado como inválido.',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Sí, Rechazar',
          style: 'destructive',
          onPress: async () => {
            setProcesandoEstado(true);
            try {
              await dispatch(actualizarEstadoPagoServidor({ id_pago: pago.id, nuevoEstado: 'RECHAZADO' })).unwrap();
              obtenerPagos(true);
            } catch (error) {
              procesarErrorApi(error);
            } finally {
              setProcesandoEstado(false);
              cerrarDetalles();
            }
          }
        }
      ]
    );
  };

  const handleGenerarRecibo = async (pago) => {
    if (!pago?.id || generandoRecibo) return;
    setGenerandoRecibo(true);
    try {
      const { pdf_base64, nombre_archivo } = await dispatch(
        generarReciboPagoServidor({ id_pago: pago.id })
      ).unwrap();

      const { compartido } = await guardarYAbrirPDF(pdf_base64, nombre_archivo);

      if (!compartido) {
        Alert.alert(
          'Recibo generado',
          'El recibo se guardó pero no hay apps disponibles para compartirlo.'
        );
      }
    } catch (err) {
      procesarErrorApi(err);
    } finally {
      setGenerandoRecibo(false);
    }
  };

  useEffect(() => {
    cargarPeriodos();
    obtenerResumen();
  }, []);

  return {
    listaPagos, loading, error, listaDeudas, totalDeuda, loadingDeudas,
    esAdmin, puedeModificarPagos, puedeEliminarPagos,
    mesFiltro, setMesFiltro, anioFiltro, setAnioFiltro, periodosDisponibles,
    modalVisible, modalPagoVisible, modalEdicionVisible, modalEstadoCuentaVisible,
    pagoSeleccionado, pagoAEditar, cargandoDetalle, procesandoEstado, eliminando,
    setModalPagoVisible, setModalEstadoCuentaVisible,
    obtenerPagos, abrirDetalles, cerrarDetalles,
    abrirEdicion, cerrarEdicion,
    handleAprobar, handleRechazar, handleEliminar,
    inicializando, cambiarFiltroFecha,
    tasa, handleGenerarRecibo, generandoRecibo,
  };
};

const formatearAlertaFraude = (analisisFraude, metadatosOcr, esAdmin) => {
  if (!esAdmin || !analisisFraude) return null;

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