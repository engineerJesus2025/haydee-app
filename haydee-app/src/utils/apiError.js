export const wrapApiError = (error) => {
  const esErrorDeRed = !error?.response && error?.request;

  return {
    tipo: esErrorDeRed ? 'RED' : 'API_ERROR',
    mensaje:
      error?.response?.data?.mensaje ||
      error?.message ||
      'Error de conexión con el servidor.',
    status: error?.status || error?.response?.status || 500,
    errores: error?.response?.data?.errores || null,

    esRateLimit:      error?.esRateLimit === true,
    retryAfter:       error?.retryAfter  ?? null,
    permanente:       error?.permanente  === true,
    esSesionExpirada: error?.esSesionExpirada === true,
  };
};