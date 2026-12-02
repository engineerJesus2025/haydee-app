import { useEffect, useState, useCallback } from 'react';
import { useSelector, useDispatch } from 'react-redux';
import { fetchPublicaciones } from '../store/slices/publicacionesSlice';
import { fetchEstadoCuenta } from '../store/slices/pagosSlice';

import { useResumenFinanciero } from './useResumenFinanciero';
import { useEventos } from './useEventos';
import { usePermisos } from './usePermisos';

import { registrarSuscripcionPush } from '../servicios/notificacionesPush';
import { marcarPushRegistrado } from '../store/slices/usuarioSlice';

export const useInicio = () => {
  const dispatch = useDispatch();
  const {
    deudaTotal, gastadoUsd, deudaTotalUsd, gastado, presupuestoTotal,
    loading: loadingFinanzas, error: errorFinanzas,
    obtenerDatos: obtenerFinanzas,
    recaudado, recaudadoUsd, presupuestoTotalUsd, tasa,
  } = useResumenFinanciero();
  const { eventos } = useEventos();
  const { puedeVerGastos, puedeVerMensualidad, puedeVerCartelera, esAdmin } = usePermisos();
  
  const {
      listaPublicaciones, loading: loadingCartelera, hayMas, error: errorCartelera,
    } = useSelector(state => state.publicaciones);

    const {
      totalDeuda: deudaPropietario, loading: loadingDeudaPersonal, error: errorDeuda,
    } = useSelector(state => state.pagos);

  const { user, pushRegistrado } = useSelector(state => state.usuario);

  const [refreshing, setRefreshing] = useState(false);

  const [modalDetalleVisible, setModalDetalleVisible] = useState(false);
  const [publicacionSeleccionada, setPublicacionSeleccionada] = useState(null);
  const verGlobal = esAdmin || puedeVerMensualidad;

  const cargarDatosInicio = useCallback(async (forzar = false) => {
    if (forzar) setRefreshing(true);

    const tareas = [];

    if (puedeVerCartelera) {
      tareas.push(
        dispatch(fetchPublicaciones({ pagina: 1, recargar: true }))
      );
    }

    if (esAdmin || puedeVerMensualidad) {
      tareas.push(obtenerFinanzas(forzar));
    } else {
      tareas.push(dispatch(fetchEstadoCuenta()));
    }

    await Promise.allSettled(tareas);

    if (forzar) setRefreshing(false);
  }, [dispatch, obtenerFinanzas, esAdmin, puedeVerCartelera, puedeVerMensualidad]);

  useEffect(() => {
    if (!user) return;
    cargarDatosInicio();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id_usuario, esAdmin, puedeVerCartelera, puedeVerMensualidad]);

  useEffect(() => {
    if (user && user.id_usuario && !pushRegistrado) {
      const registrar = async () => {
        try {
          await registrarSuscripcionPush(); 
          dispatch(marcarPushRegistrado());
        } catch (error) {
          console.warn("Fallo al registrar Push en useInicio:", error);
        }
      };
      
      registrar();
    }
  }, [user, pushRegistrado, dispatch]);

  const abrirModalDetalle = useCallback((publicacion) => {
    setPublicacionSeleccionada(publicacion);
    setModalDetalleVisible(true);
  }, []);

  const cerrarModalDetalle = useCallback(() => {
    setPublicacionSeleccionada(null);
    setModalDetalleVisible(false);
  }, []);

  // Para optimizar el scroll
  // Lo meti aqui porque las dimensiones dependen de un estado administrado por el hook
  // Sino estuviera en la screen
  const obtenerItemLayout = useCallback((dimensiones) => {
    // El hook solo opera la lógica de negocio y condicionales
    return (data, index) => {
      const alturaHeaderEventos = (eventos && eventos.length > 0) ? dimensiones.alturaEventos : 0;
      const alturaTotalHeader = dimensiones.alturaHeaderBase + alturaHeaderEventos;

      return {
        length: dimensiones.alturaItem,
        offset: (dimensiones.alturaItem * index) + alturaTotalHeader,
        index,
      };
    };
  }, [eventos]);

  // Estado de errores por fuente
  const usaFinanzasGlobales = esAdmin || puedeVerMensualidad;
  const usaDeudaPersonal    = !usaFinanzasGlobales;

  const fuentes = [
    { key: 'finanzas',  activa: usaFinanzasGlobales, tieneError: !!errorFinanzas  },
    { key: 'deuda',     activa: usaDeudaPersonal,    tieneError: !!errorDeuda     },
    { key: 'cartelera', activa: puedeVerCartelera,   tieneError: !!errorCartelera },
  ].filter(f => f.activa);

  const fuentesConError = fuentes.filter(f => f.tieneError);
  const hayErrorTotal   = fuentes.length > 0 && fuentesConError.length === fuentes.length;
  const hayErrorParcial = fuentesConError.length > 0 && !hayErrorTotal;

  // Mensaje más útil: prioriza el error de la fuente que el usuario está viendo primero
  const mensajeErrorCrudo =
    errorFinanzas || errorDeuda || errorCartelera || null;

  const mensajeErrorTotal = hayErrorTotal
    ? (mensajeErrorCrudo || 'No se pudieron cargar los datos. Verifica tu conexión.')
    : null;

  const mensajeErrorParcial = hayErrorParcial
    ? (mensajeErrorCrudo || 'Algunas tarjetas no cargaron.')
    : null;

  const reintentar = useCallback(() => cargarDatosInicio(true), [cargarDatosInicio]);

  return {
    deudaTotal: verGlobal ? deudaTotal : deudaPropietario,
    deudaTotalUsd: verGlobal ? deudaTotalUsd : null,
    gastado,
    gastadoUsd,
    recaudado,
    recaudadoUsd,
    presupuestoTotal,
    presupuestoTotalUsd,
    tasa,
    loadingFinanzas: loadingFinanzas || loadingDeudaPersonal,
    error: mensajeErrorTotal,
    errorParcial: hayErrorParcial,
    mensajeErrorParcial,
    reintentar,
    eventos,
    listaPublicaciones,
    loadingCartelera,
    refreshing,
    cargarDatosInicio,
    obtenerItemLayout,
    modalDetalleVisible,
    publicacionSeleccionada,
    abrirModalDetalle,
    cerrarModalDetalle,
    puedeVerGastos,
    puedeVerMensualidad,
    esAdmin,
  };
};