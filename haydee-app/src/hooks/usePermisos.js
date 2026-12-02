import { useSelector } from 'react-redux';

export const usePermisos = () => {
  const { user, isAuthenticated } = useSelector(state => state.usuario);
  const permisosDelUsuario = user?.permisos || [];

  const tienePermiso = (moduloRequerido, accionRequerida) => {
    if (!permisosDelUsuario.length) return false;
    return permisosDelUsuario.some(
      p => p.modulo === moduloRequerido && p.permiso === accionRequerida
    );
  };

  return {
    isLogueado: isAuthenticated,
    usuario: user,

    puedeVerGastos:       tienePermiso('GESTIONAR_GASTOS', 'CONSULTAR'),
    puedeVerMensualidad:  tienePermiso('GESTIONAR_MENSUALIDAD', 'CONSULTAR'),
    puedeVerCartelera:    tienePermiso('GESTIONAR_CARTELERA_VIRTUAL', 'CONSULTAR'),

    puedeRegistrarGasto:  tienePermiso('GESTIONAR_GASTOS', 'REGISTRAR'),
    puedeRegistrarPago:   tienePermiso('GESTIONAR_PAGOS', 'REGISTRAR'),
    puedeModificarPagos:  tienePermiso('GESTIONAR_PAGOS', 'MODIFICAR'),
    puedeEliminarPagos:  tienePermiso('GESTIONAR_PAGOS', 'ELIMINAR'),
    puedePublicarCartelera: tienePermiso('GESTIONAR_CARTELERA_VIRTUAL', 'REGISTRAR'),

    tienePermiso,
    esAdmin: user?.es_admin === true,
  };
};