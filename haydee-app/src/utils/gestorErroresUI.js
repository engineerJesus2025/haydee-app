import { store } from '../store/store';
import { Alert } from 'react-native';
import { HTTP_CODIGO } from './HttpCodigos';

export const procesarErrorApi = (errorObj, manejadorEspecificoFormulario = null) => {
  // Si llega vacío ignora en silencio
  if (!errorObj) return; 

  if (errorObj?.esRateLimit) return true;
  try {
    const rl = store?.getState?.()?.rateLimit;
    if (rl?.activo && (errorObj?.status === 429 || errorObj?.status === 403)) {
      return true;
    }
  } catch {}

  if (errorObj.esSesionExpirada) return;
  if (errorObj.response?.data?.codigo_interno === 'JWT_INVALIDO') return;

  if (errorObj.response || errorObj.request || errorObj.isAxiosError) {
    const esRed = !errorObj.response && errorObj.request;
    errorObj = {
      tipo:     esRed ? 'RED' : 'API_ERROR',
      mensaje:  errorObj.response?.data?.mensaje
             || errorObj.message
             || 'Error de conexión con el servidor.',
      status:   errorObj.response?.status || 500,
      errores:  errorObj.response?.data?.errores || null,
    };
  }

  // errores de red crudos de Axios 
  const esErrorDeRedCrudo = 
    errorObj.message === 'Network Error' || 
    errorObj.code === 'ERR_NETWORK' ||
    (!errorObj.response && errorObj.request);

  if (errorObj.tipo === 'API_ERROR' || errorObj.tipo === 'SERVIDOR') {
    
    if (manejadorEspecificoFormulario) {
      const errorManejado = manejadorEspecificoFormulario(
        errorObj.status, 
        errorObj.mensaje, 
        errorObj.errores
      );
      if (errorManejado) return; 
    }
    switch (errorObj.status) {
      case HTTP_CODIGO.NO_AUTORIZADO: // 401
        Alert.alert('Acceso Denegado', errorObj.mensaje || 'Por favor, inicie sesión nuevamente.');
        break;

      case HTTP_CODIGO.PROHIBIDO: // 403
        Alert.alert(
          'Acceso Restringido',
          errorObj.mensaje || 'No tiene los permisos requeridos (Rol) para realizar esta acción.'
        );
        break;

      case HTTP_CODIGO.BAD_REQUEST:   // 400
      case HTTP_CODIGO.NO_PROCESABLE: // Unprocessable Entity 422
        Alert.alert(
          'Datos Inválidos',
          construirMensajeValidacion(errorObj)
        );
        break;

      case HTTP_CODIGO.NO_ENCONTRADO: // 404
        Alert.alert(
          'Registro no encontrado',
          errorObj.mensaje || 'El elemento que intenta consultar o modificar ya no existe.'
        );
        break;

      default:
        Alert.alert('Error del Servidor', errorObj.mensaje || 'Operación fallida.');
    }
    
  } else if (errorObj.tipo === 'RED' || esErrorDeRedCrudo) {
    Alert.alert(
      'Problema de conexión', 
      'No hay conexión a internet o el servidor no responde. Verifica tu señal.'
    );
  } else {
    const mensajeFinal = errorObj?.message || errorObj?.mensaje || 'Ocurrió un error desconocido.';
    Alert.alert('Error inesperado', mensajeFinal);
  }
};

/**
 * Construye un mensaje legible cuando el backend envía `errores` por campo.
 * Si el backend solo manda `mensaje`, se usa tal cual.
 */
const construirMensajeValidacion = (errorObj) => {
  const base = errorObj.mensaje || 'Revise los datos enviados.';
  const errores = errorObj.errores;

  if (!errores || typeof errores !== 'object') return base;

  // Lista de mensajes (aplanamos arrays)
  const mensajes = [];
  Object.entries(errores).forEach(([, valor]) => {
    if (Array.isArray(valor)) {
      valor.forEach(m => m && mensajes.push(`• ${m}`));
    } else if (valor) {
      mensajes.push(`• ${valor}`);
    }
  });

  if (mensajes.length === 0) return base;

  // Cap de 4 para no explotar el Alert
  const recortado = mensajes.slice(0, 4).join('\n');
  const extra = mensajes.length > 4 ? `\n… y ${mensajes.length - 4} más.` : '';

  return `${base}\n\n${recortado}${extra}`;
};