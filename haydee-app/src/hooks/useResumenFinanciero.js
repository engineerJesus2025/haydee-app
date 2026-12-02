import { useCallback } from 'react';
import { useDispatch, useSelector, useStore } from 'react-redux';
import { fetchResumenFinanciero } from '../store/slices/mensualidadesSlice';

export const useResumenFinanciero = () => {
  const dispatch = useDispatch();
  const store = useStore();

  const { resumen, loading, error } = useSelector(state => state.mensualidades);
  const {
    deudaTotal, deudaTotalUsd,
    gastado, gastadoUsd,
    recaudado, recaudadoUsd,
    presupuestoTotal, presupuestoTotalUsd,
    tasa,
  } = resumen;

  // Patrón Cache-First. Lee del store en tiempo real (evita stale closure).
  const obtenerDatos = useCallback(async (forzar = false) => {
    const { deudaTotal, gastado } = store.getState().mensualidades.resumen;
    if (forzar || (deudaTotal === 0 && gastado === 0)) {
      return dispatch(fetchResumenFinanciero());
    }
  }, [dispatch, store]);

  const refrescarResumen = useCallback(() => obtenerDatos(true), [obtenerDatos]);

  return {
    deudaTotal, deudaTotalUsd,
    gastado, gastadoUsd,
    recaudado, recaudadoUsd,
    presupuestoTotal, presupuestoTotalUsd,
    tasa,
    loading, error,
    obtenerDatos,
    refrescarResumen,
  };
};