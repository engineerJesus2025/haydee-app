import { useState, useEffect, useMemo, useRef } from 'react';
import { useForm } from 'react-hook-form';
import { useDispatch } from 'react-redux';
import { Alert, Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import {
  registrarPagoServidor,
  modificarPagoServidor,
} from '../store/slices/pagosSlice';
import clienteApi from '../utils/clienteApi';
import { usePermisos } from './usePermisos';
import { procesarErrorApi } from '../utils/gestorErroresUI';
import AsyncStorage from '@react-native-async-storage/async-storage';

//    true = mostrar
export const OCR_HABILITADO = true;

export const useFormularioPago = (onClose, { modo = 'crear', pagoAEditar = null, visible  } = {}) => {
  const dispatch = useDispatch();
  const esEdicion = modo === 'editar';

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [tasaDolar, setTasaDolar] = useState('1.00');
  const [bancosDisponibles, setBancosDisponibles] = useState([]);
  const [cuentasDisponibles, setCuentasDisponibles] = useState([]);
  const [apartamentosDisponibles, setApartamentosDisponibles] = useState([]);
  const [mesesPendientes, setMesesPendientes] = useState([]);
  const [cargandoMensualidades, setCargandoMensualidades] = useState(false);
  const [escanerCargando, setEscanerCargando] = useState(false);
  const [escaneado, setEscaneado] = useState(false);
  const pendingMensualidadIdRef = useRef(null);
  const [analisisFraude, setAnalisisFraude] = useState(null);
  const [metadatosOcr, setMetadatosOcr] = useState(null);
  const [imagenHash, setImagenHash] = useState(null);
  const [apartamentosCandidatos, setApartamentosCandidatos] = useState([]);
  const [candidatosMensualidad, setCandidatosMensualidad] = useState([]);
  const [mostrarDatePicker, setMostrarDatePicker] = useState(false);

  const { esAdmin, usuario } = usePermisos();

  const {
    control, handleSubmit, formState: { errors, isValid },
    reset, setValue, watch, setError, clearErrors, trigger
  } = useForm({
    mode: 'onChange',
    defaultValues: {
      apartamento_id: '',
      monto: '',
      referencia: '',
      banco_id: '',
      cuenta_id: '',
      tipo_pago: 'TRANSFERENCIA',
      mensualidad_id: '',
      fecha_pago: new Date().toISOString().split('T')[0],
      imagen: null,
      estado: 'PENDIENTE',
      observacion: '',
    }
  });

  const comprobanteUri = watch('imagen');
  const apartamentoSeleccionado = watch('apartamento_id');
  const tipoPagoSeleccionado = watch('tipo_pago');
  const montoIngresado = watch('monto');
  const mensualidadSeleccionada = watch('mensualidad_id');

  const fechaPagoActual = watch('fecha_pago');

  const fechaDatePicker = useMemo(() => {
    if (fechaPagoActual && /^\d{4}-\d{2}-\d{2}$/.test(fechaPagoActual)) {
      const [y, m, d] = fechaPagoActual.split('-').map(Number);
      return new Date(y, m - 1, d);
    }
    return new Date();
  }, [fechaPagoActual]);

  const displayDatePicker = Platform.OS === 'ios' ? 'spinner' : 'default';
  const abrirDatePicker = () => setMostrarDatePicker(true);

  const onChangeFechaPicker = (event, selectedDate) => {
    if (Platform.OS === 'android') {
      setMostrarDatePicker(false);
    }
    if (event.type === 'set' && selectedDate) {
      const yyyy = selectedDate.getFullYear();
      const mm = String(selectedDate.getMonth() + 1).padStart(2, '0');
      const dd = String(selectedDate.getDate()).padStart(2, '0');
      setValue('fecha_pago', `${yyyy}-${mm}-${dd}`, { shouldValidate: true });
    }
  };

  const pendienteMensualidadSeleccionada = useMemo(() => {
    if (!mensualidadSeleccionada) return null;
    const mes = mesesPendientes.find(m => String(m.id) === String(mensualidadSeleccionada));
    return mes ? (mes.pendiente ?? null) : null;
  }, [mensualidadSeleccionada, mesesPendientes]);

  const detalleMensualidadSeleccionada = useMemo(() => {
    if (!mensualidadSeleccionada) return null;
    return mesesPendientes.find(m => String(m.id) === String(mensualidadSeleccionada)) || null;
  }, [mensualidadSeleccionada, mesesPendientes]);

  const montoRetenidoPorPendientes = detalleMensualidadSeleccionada?.pendiente_bs_actual ?? 0;

  const requiereBanco = ['TRANSFERENCIA', 'PAGO MOVIL'].includes(tipoPagoSeleccionado);
  const requiereCuenta = requiereBanco;

  const equivalenteDolares = useMemo(() => {
    const montoBase = parseFloat(montoIngresado);
    const tasa = parseFloat(tasaDolar);
    if (!isNaN(montoBase) && !isNaN(tasa) && tasa > 0) return (montoBase / tasa).toFixed(2);
    return '0.00';
  }, [montoIngresado, tasaDolar]);

  const validarMontoContraDeuda = (valor) => {
    if (esEdicion) return true;
    if (pendienteMensualidadSeleccionada === null) return true;
    const montoNum = parseFloat(valor);
    if (isNaN(montoNum) || montoNum <= 0) return true;

    if (Math.round(montoNum * 100) > Math.round(pendienteMensualidadSeleccionada * 100)) {
      let msg = `El monto no puede superar la deuda comprometida (${pendienteMensualidadSeleccionada.toFixed(2)} Bs).`;
      if (montoRetenidoPorPendientes > 0.01) {
        msg += ` Ya tienes ${montoRetenidoPorPendientes.toFixed(2)} Bs en pagos pendientes de aprobación.`;
      }
      return msg;
    }
    return true;
  };

  const validarFechaPago = (valor) => {
    if (!valor || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) {
      return 'Formato inválido (AAAA-MM-DD)';
    }

    const [anio, mes, dia] = valor.split('-').map(Number);
    const fechaObj = new Date(anio, mes - 1, dia);

    const esFechaReal =
      fechaObj.getFullYear() === anio &&
      fechaObj.getMonth() === mes - 1 &&
      fechaObj.getDate() === dia;

    if (!esFechaReal) {
      return 'La fecha indicada no existe en el calendario';
    }

    const hoy = new Date();
    hoy.setHours(23, 59, 59, 999);
    if (fechaObj > hoy) {
      return 'La fecha del comprobante no puede ser futura';
    }

    return true;
  };

  const limpiarEstadoOcr = () => {
    setEscaneado(false);
    setAnalisisFraude(null);
    setMetadatosOcr(null);
    setImagenHash(null);
    setApartamentosCandidatos([]);
    setCandidatosMensualidad([]);
  };

  const infoOcr = useMemo(() => {
    if (!OCR_HABILITADO || !comprobanteUri || !escaneado || escanerCargando) return null;

    const confianza = metadatosOcr?.confianza != null
      ? Number(metadatosOcr.confianza).toFixed(1)
      : null;

    const alertas = Array.isArray(analisisFraude?.alertas) ? analisisFraude.alertas : [];
    const score = Math.max(0, Math.min(100, parseInt(analisisFraude?.score_riesgo, 10) || 0));
    const nivel = String(analisisFraude?.nivel_riesgo || 'BAJO').toUpperCase();
    const tieneAlerta =
      Boolean(analisisFraude?.es_sospechoso) ||
      alertas.length > 0 ||
      nivel !== 'BAJO' ||
      score >= 20;

    const colorRiesgo = nivel === 'ALTO'
      ? '#e74c3c'
      : nivel === 'MEDIO'
        ? '#e67e22'
        : '#f39c12';

    return {
      confianza,
      tieneAlerta,
      nivel,
      score,
      alertas,
      colorRiesgo,
    };
  }, [comprobanteUri, escaneado, escanerCargando, metadatosOcr, analisisFraude]);

  //  CARGA DE CATÁLOGOS 
  useEffect(() => {
    const cargarCatalogosIniciales = async () => {
      try {
        const respuesta = await clienteApi.get('', {
          params: {
            endpoint: 'pagos',
            operacion: 'obtener_catalogos_base',
            es_propietario: esAdmin ? 0 : 1,
            correo: usuario?.correo || ''
          }
        });

        if (respuesta.data.estatus) {
          const { bancos, apartamentos, cuentas } = respuesta.data.datos;
          setBancosDisponibles(bancos || []);
          setApartamentosDisponibles(apartamentos || []);
          setCuentasDisponibles(cuentas || []);

          if (!esEdicion && apartamentos?.length === 1) {
            setValue('apartamento_id', apartamentos[0].id_apartamento, { shouldValidate: true });
          }
        }
      } catch (error) {
        const esErrorDeRed =
          error.message === 'Network Error' ||
          error.code === 'ERR_NETWORK' ||
          (!error.response && error.request);
        if (!esErrorDeRed) procesarErrorApi(error);
      }
    };

    const leerTasaDeCacheLocal = async () => {
      try {
        const tasaGuardada = await AsyncStorage.getItem('tasa_dolar');
        setTasaDolar(tasaGuardada || '1.00');
      } catch (e) {
        setTasaDolar('1.00');
      }
    };

    leerTasaDeCacheLocal();
    cargarCatalogosIniciales();
  }, []);

  // CARGA DE MENSUALIDADES
  useEffect(() => {
    if (!apartamentoSeleccionado) {
      setMesesPendientes([]);
      return;
    }

    // Limpiar mensualidad al cambiar de apartamento (excepto en edición)
    if (!esEdicion) setValue('mensualidad_id', null);

    const cargarDeudas = async () => {
      setCargandoMensualidades(true);
      try {
        const resDeudas = await clienteApi.get('', {
          params: {
            endpoint: 'pagos',
            operacion: 'consultar_mensualidades',
            apartamento_id: apartamentoSeleccionado,
          },
        });

        if (resDeudas.data.estatus) {
          const deudasFormateadas = resDeudas.data.datos.map(d => {
          const tasaHoy      = parseFloat(d.tasa_actual) || 1;
          const deudaBsHoy   = parseFloat(d.deuda_con_mora_bs) || 0;

          // Nuevo cálculo: usar deuda comprometida (ya resta pagos pendientes)
          const deudaComprometidaUsd = d.deuda_comprometida_usd != null
            ? parseFloat(d.deuda_comprometida_usd)
            : (deudaBsHoy / (parseFloat(d.tasa_historica) || 1));

          const pendienteUsd  = parseFloat(d.pendiente_usd || 0);
          const deudaBsHoyMax = deudaComprometidaUsd * tasaHoy;

          return {
            id:        d.id_mensualidad,
            mes:       `${d.mes} ${d.anio}`,
            monto:     deudaBsHoyMax.toFixed(2),
            pendiente: deudaBsHoyMax,
            pendiente_usd:        pendienteUsd,
            pendiente_bs_actual:  pendienteUsd * tasaHoy,
            deuda_original_bs:    deudaBsHoy,
          };
        });

          if (esEdicion && pagoAEditar?.mensualidad_id) {
            const yaEsta = deudasFormateadas.some(m => String(m.id) === String(pagoAEditar.mensualidad_id));
            if (!yaEsta) {
              const det = pagoAEditar.detalles?.[0] ?? {};
              deudasFormateadas.unshift({
                id: pagoAEditar.mensualidad_id,
                mes: pagoAEditar.mensualidad || 'Mensualidad actual',
                monto: det.monto_crudo,
                pendiente: parseFloat(det.monto_crudo) || 0,
              });
            }
          }

          setMesesPendientes(deudasFormateadas);

          // Aplicar sugerencia del escaneo una vez cargada la lista
          if (pendingMensualidadIdRef.current) {
            const matchMensualidad = deudasFormateadas.find(
              m => String(m.id) === String(pendingMensualidadIdRef.current)
            );
            if (matchMensualidad) {
              setValue('mensualidad_id', matchMensualidad.id, { shouldValidate: true });
            }
            pendingMensualidadIdRef.current = null;
          }
        } else {
          setMesesPendientes([]);
        }
      } catch (error) {
        const esErrorDeRed =
          error.message === 'Network Error' ||
          error.code === 'ERR_NETWORK' ||
          (!error.response && error.request);
        if (!esErrorDeRed) procesarErrorApi(error);
        setMesesPendientes([]);
      } finally {
        setCargandoMensualidades(false);
      }
    };

    cargarDeudas();
  }, [apartamentoSeleccionado]);

  useEffect(() => {
    if (!requiereBanco) {
      clearErrors('imagen');
      clearErrors('banco_id');
      clearErrors('cuenta_id');
      clearErrors('referencia');
    }
  }, [requiereBanco, clearErrors]);

  useEffect(() => {
    if (watch('monto')) trigger('monto');
  }, [mensualidadSeleccionada, trigger]);

  // reset al abrir y al cerrar
  useEffect(() => {
    limpiarEstadoOcr();
    setMostrarDatePicker(false);
    pendingMensualidadIdRef.current = null;

    if (!visible) {
      reset({
        apartamento_id: '',
        monto: '',
        referencia: '',
        banco_id: '',
        cuenta_id: '',
        tipo_pago: 'TRANSFERENCIA',
        mensualidad_id: '',
        fecha_pago: new Date().toISOString().split('T')[0],
        imagen: null,
        estado: 'PENDIENTE',
        observacion: '',
      });
      return;
    }

    if (esEdicion && pagoAEditar) {
      const det = pagoAEditar.detalles?.[0] ?? {};
      reset({
        apartamento_id: String(pagoAEditar.apartamento_id ?? ''),
        mensualidad_id: String(pagoAEditar.mensualidad_id ?? ''),
        monto: String(det.monto_crudo ?? ''),
        tipo_pago: det.tipo_pago ?? 'TRANSFERENCIA',
        banco_id: det.banco_id ?? '',
        cuenta_id: det.cuenta_id ?? '',
        referencia: det.referencia_cruda ?? '',
        fecha_pago: det.fecha ?? new Date().toISOString().split('T')[0],
        imagen: det.imagen ?? null,
        estado: pagoAEditar.estado ?? 'PENDIENTE',
        observacion: pagoAEditar.observacion ?? '',
      });
    } else {
      reset({
        apartamento_id: '',
        monto: '',
        referencia: '',
        banco_id: '',
        cuenta_id: '',
        tipo_pago: 'TRANSFERENCIA',
        mensualidad_id: '',
        fecha_pago: new Date().toISOString().split('T')[0],
        imagen: null,
        estado: 'PENDIENTE',
        observacion: '',
      });
    }
  }, [visible, pagoAEditar?.id, esEdicion]);

  const handleImagePick = async () => {
    let result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [4, 5],
      quality: 0.4,
      base64: true
    });

    if (!result.canceled) {
      setValue('imagen', result.assets[0].uri, { shouldValidate: true });
      clearErrors('imagen');
      limpiarEstadoOcr()
    }
  };

  const removeImage = () => {
    setValue('imagen', null, { shouldValidate: true });
    limpiarEstadoOcr()
  };

  // OCR (preparado, feature flag)
  const escanearComprobante = async (uri) => {
    if (!OCR_HABILITADO) return;
    if (!uri || !uri.startsWith('file://')) {
      Alert.alert(
        'Solo imágenes nuevas',
        'El escaneo automático solo está disponible para imágenes recién subidas en este formulario.'
      );
      return;
    }
    if (escanerCargando) return;

    setEscanerCargando(true);
    try {
      const filename = uri.split('/').pop() || 'comprobante.jpg';
      const match = /\.(\w+)$/.exec(filename);
      const type = match ? `image/${match[1]}` : 'image/jpeg';

      const formData = new FormData();
      formData.append('operacion', 'escanear_comprobante');
      formData.append('comprobante', { uri, name: filename, type });

      if (apartamentoSeleccionado) {
        formData.append('apartamento_id', String(apartamentoSeleccionado));
      }
      if (mensualidadSeleccionada) {
        formData.append('mensualidad_id', String(mensualidadSeleccionada));
      }

      const respuesta = await clienteApi.post('', formData, {
        params: { endpoint: 'pagos' },
        timeout: 45000,
      });

      let camposRellenados = 0;
      const json = respuesta.data;

      // Si el OCR no extrajo cédula del ordenante, ignorar alertas de comparación de cédula
      if (!json.datos?.cedula_origen && Array.isArray(json.analisis_fraude?.alertas)) {
        const alertasFiltradas = json.analisis_fraude.alertas.filter((a) => {
          const texto = `${a.codigo || ''} ${a.mensaje || ''}`.toLowerCase();
          return !texto.includes('cedula') && !texto.includes('cédula');
        });

        json.analisis_fraude = {
          ...json.analisis_fraude,
          alertas: alertasFiltradas,
          total_alertas: alertasFiltradas.length,
          ...(alertasFiltradas.length === 0
            ? { es_sospechoso: false, nivel_riesgo: 'BAJO', score_riesgo: 0 }
            : {}),
        };
      }

      // Guardar diagnóstico completo de IA / Fraude / Candidatos
      setImagenHash(json.imagen_hash || json.metadatos?.hash_imagen || null);
      setAnalisisFraude(json.analisis_fraude || null);
      setMetadatosOcr(json.metadatos || null);
      setApartamentosCandidatos(json.apartamentos_candidatos || []);
      setCandidatosMensualidad(json.candidatos_mensualidad || []);

      // Método de pago (si trae teléfono origen es Pago Móvil)
      if (json.datos?.telefono_origen) {
        setValue('tipo_pago', 'PAGO MOVIL', { shouldValidate: true });
        camposRellenados++;
      } else if (tipoPagoSeleccionado === 'EFECTIVO') {
        setValue('tipo_pago', 'TRANSFERENCIA', { shouldValidate: true });
      }

      // Fecha real del comprobante (YYYY-MM-DD)
      const fechaDetectada = json.fecha || json.datos?.fecha_operacion;
      if (fechaDetectada && /^\d{4}-\d{2}-\d{2}/.test(fechaDetectada)) {
        setValue('fecha_pago', fechaDetectada.slice(0, 10), { shouldValidate: true });
        camposRellenados++;
      }

      // Monto y referencia
      if (json.monto != null) {
        setValue('monto', String(json.monto), { shouldValidate: true });
        camposRellenados++;
      }
      if (json.referencia) {
        setValue('referencia', String(json.referencia), { shouldValidate: true });
        camposRellenados++;
      }

      // Banco
      if (json.banco_id) {
        const bancoMatch = bancosDisponibles.find(b => String(b.id_banco) === String(json.banco_id));
        if (bancoMatch) {
          setValue('banco_id', bancoMatch.id_banco, { shouldValidate: true });
          camposRellenados++;
        }
      }

      // Cuenta del condominio
      if (json.cuenta_id) {
        const cuentaMatch = cuentasDisponibles.find(c => String(c.id_cuenta) === String(json.cuenta_id));
        if (cuentaMatch) {
          setValue('cuenta_id', cuentaMatch.id_cuenta, { shouldValidate: true });
          camposRellenados++;
        }
      }

      // Apartamento + Mensualidad sugerida
      const idMensSugerida =
        json.mensualidad_sugerida?.id_mensualidad ??
        json.mensualidad_id ??
        (json.candidatos_mensualidad?.length === 1
          ? json.candidatos_mensualidad[0].id_mensualidad
          : null);

      if (json.apartamento_id && !apartamentoSeleccionado) {
        const aptoMatch = apartamentosDisponibles.find(
          a => String(a.id_apartamento) === String(json.apartamento_id)
        );
        if (aptoMatch) {
          if (idMensSugerida && !mensualidadSeleccionada) {
            pendingMensualidadIdRef.current = idMensSugerida;
          }
          setValue('apartamento_id', aptoMatch.id_apartamento, { shouldValidate: true });
          camposRellenados++;
        }
      } else if (idMensSugerida && !mensualidadSeleccionada) {
        const mensMatch = mesesPendientes.find(m => String(m.id) === String(idMensSugerida));
        if (mensMatch) {
          setValue('mensualidad_id', mensMatch.id, { shouldValidate: true });
          camposRellenados++;
        } else {
          pendingMensualidadIdRef.current = idMensSugerida;
        }
      }

      // Marcar error en referencia si viene duplicada (igual que en web)
      const alertaRefDuplicada = (json.analisis_fraude?.alertas || []).find(
        a => a.codigo === 'REFERENCIA_DUPLICADA'
      );
      if (alertaRefDuplicada) {
        setError('referencia', {
          type: 'ocr',
          message: alertaRefDuplicada.mensaje || 'Esta referencia ya existe en otro pago.',
        });
      }

      // Consolidar alertas de fraude + advertencias sin duplicados
      const alertasFraude = (json.analisis_fraude?.alertas || []).map(
        a => `🚨 [${a.severidad}] ${a.mensaje}`
      );
      const advertenciasUnicas = Array.from(new Set(json.advertencias || []));
      const mensajesAviso = [...alertasFraude, ...advertenciasUnicas];

      if (json.requiere_revision_manual) {
        mensajesAviso.unshift('⚠️ Baja confianza en la lectura OCR. Verifica todos los datos.');
      }

      if (camposRellenados > 0 || json.estatus) {
        setEscaneado(true);
        if (mensajesAviso.length > 0) {
          const tituloAlerta = json.analisis_fraude?.es_sospechoso
            ? `⚠️ Riesgo ${json.analisis_fraude.nivel_riesgo} detectado`
            : 'Comprobante leído con observaciones';
          Alert.alert(tituloAlerta, mensajesAviso.join('\n\n'));
        }
      } else {
        Alert.alert(
          'No se pudo leer',
          json.mensaje || 'Intenta con otra foto o completa los campos manualmente.'
        );
      }
    } catch (error) {
      if (error.response?.data?.cold_start) {
        Alert.alert(
          'Servicio iniciándose',
          'El servicio de lectura está iniciándose. Espera 30 segundos y vuelve a intentar.'
        );
      } else {
        procesarErrorApi(error);
      }
    } finally {
      setEscanerCargando(false);
    }
  };

  const onSubmit = async (data) => {
    clearErrors();
    if (isSubmitting) return;
    setIsSubmitting(true);

    await new Promise(resolve => setTimeout(resolve, 50));

    try {
      const formData = new FormData();
      formData.append('operacion', esEdicion ? 'modificar_pago' : 'registrar_pago');
      formData.append('es_propietario', esAdmin ? '0' : '1');

      formData.append('apartamento_id', data.apartamento_id);
      formData.append('mensualidad_id', data.mensualidad_id);

      const observacionFinal = (data.observacion || '').trim();

      if (esEdicion) {
        formData.append('id_pago', pagoAEditar.id);
        formData.append('observacion', observacionFinal || 'Pago editado desde la App');
      } else {
        formData.append('observacion', observacionFinal || 'Pago registrado desde la App');
      }

      formData.append('estado', data.estado);
      formData.append('tasa_dolar', tasaDolar);

      const fechaPago = data.fecha_pago
        || (esEdicion ? pagoAEditar?.detalles?.[0]?.fecha : null)
        || new Date().toISOString().split('T')[0];
      formData.append('fecha_pago[0]', fechaPago);

      if (imagenHash) {
        formData.append('imagen_hash[0]', imagenHash);
      }

      formData.append('monto[0]', data.monto);
      formData.append('tipo_pago[0]', data.tipo_pago);

      if (requiereBanco) {
        formData.append('referencia[0]', data.referencia);
        formData.append('banco_id[0]', data.banco_id);
        formData.append('cuenta_id[0]', data.cuenta_id);

        if (data.imagen) {
          if (data.imagen.startsWith('file://')) {
            const filename = data.imagen.split('/').pop() || 'comprobante.jpg';
            const match = /\.(\w+)$/.exec(filename);
            const type = match ? `image/${match[1]}` : 'image';
            formData.append('imagen_0', { uri: data.imagen, name: filename, type });
          } else if (esEdicion) {
            const nombreArchivo = pagoAEditar.detalles?.[0]?.imagen_nombre;
            if (nombreArchivo) {
              formData.append('imagen_existente[0]', nombreArchivo);
            }
          }
        }
      }

      const aptoObj = apartamentosDisponibles.find(a => String(a.id_apartamento) === String(data.apartamento_id));
      const mesObj = mesesPendientes.find(m => String(m.id) === String(data.mensualidad_id));
      const cuentaObj = cuentasDisponibles.find(c => String(c.id_cuenta) === String(data.cuenta_id));
      const nombreApartamento = aptoObj ? aptoObj.nro_apartamento : (pagoAEditar?.apartamento ?? 'No asignado');
      const mesMensualidad = mesObj ? mesObj.mes.split(' ').join('/') : (pagoAEditar?.mensualidad ?? '');

      const datosVisuales = {
        monto: `${parseFloat(data.monto).toFixed(2)} Bs.`,
        montoCrudo: data.monto,
        estado: data.estado,
        fecha: fechaPago,
        mensualidad: mesMensualidad,
        apartamento: nombreApartamento,
        tipo_pago: data.tipo_pago,
        banco: 'N/A',
        cuenta: cuentaObj?.numero_cuenta || 'N/A',
        referencia: data.referencia || 'N/A',
        imagen: data.imagen,
        observacion: observacionFinal
      };

      if (esEdicion) {
        await dispatch(modificarPagoServidor({
          id_pago: pagoAEditar.id,
          formData,
          datosVisuales,
        })).unwrap();
      } else {
        await dispatch(registrarPagoServidor({ datosVisuales, formData })).unwrap();
      }

      onClose(true);
      reset();
    } catch (error) {
      procesarErrorApi(error, (status, mensaje, erroresFormulario) => {
        // 400 = detalles · 422 = cabecera. Ambos pueden traer `errores` por campo.
        const esValidacionConCampos =
          (status === 400 || status === 422) &&
          erroresFormulario &&
          typeof erroresFormulario === 'object';

        if (!esValidacionConCampos) return false;

        // Campos reales del formulario. Cualquier otro se ignora silenciosamente.
        const CAMPOS_VALIDOS = new Set([
          'apartamento_id', 'mensualidad_id', 'monto', 'referencia',
          'banco_id', 'cuenta_id', 'tipo_pago', 'imagen',
          'estado', 'observacion', 'fecha_pago'
        ]);

        let algunCampoMarcado = false;

        Object.entries(erroresFormulario).forEach(([campoServer, valor]) => {
          // "detalle_0_monto" / "detalle_1_banco_id" → "monto" / "banco_id"
          let campoFrontend = campoServer.replace(/^detalle_\d+_/, '');

          if (!CAMPOS_VALIDOS.has(campoFrontend)) return;

          const mensajeCampo = Array.isArray(valor) ? valor[0] : valor;
          if (!mensajeCampo) return;

          setError(campoFrontend, { type: 'server', message: mensajeCampo });
          algunCampoMarcado = true;
        });

        // Alert: si hay campos marcados, texto compacto; si no, el mensaje general
        const textoAlerta = algunCampoMarcado
          ? 'Revise los campos marcados en rojo.'
          : (mensaje || 'Revise los datos enviados.');

        Alert.alert('Datos Inválidos', textoAlerta);

        // Return true = el gestor global NO hace Alert extra
        return true;
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const canSubmit =
    isValid &&
    !isSubmitting &&
    (!requiereBanco || (watch('banco_id') && watch('cuenta_id') && watch('referencia')));

  const onError = (errors) => {
    const primerCampoConError = Object.keys(errors)[0];
    const mensajeError = errors[primerCampoConError]?.message || 'Por favor, completa este campo correctamente.';
    const nombresCampos = {
      apartamento_id: 'Apartamento',
      monto: 'Monto',
      referencia: 'Referencia',
      banco_id: 'Banco',
      cuenta_id: 'Cuenta del condominio',
      tipo_pago: 'Tipo de pago',
      mensualidad_id: 'Mensualidad',
      estado: 'Estado del pago',
      imagen: 'Comprobante',
      observacion: "Observacion",
      fecha_pago: 'Fecha del comprobante'
    };
    const nombreLegible = nombresCampos[primerCampoConError] || primerCampoConError;
    Alert.alert('Información incompleta', `Error en ${nombreLegible}: ${mensajeError}`);
  };

  return {
    control, errors, comprobanteUri, isSubmitting, isValid: canSubmit,
    handleSubmit, handleImagePick, removeImage, onSubmit,
    bancosDisponibles, cuentasDisponibles,
    apartamentosDisponibles, mesesPendientes,
    requiereBanco, requiereCuenta,
    esAdmin, tasaDolar, equivalenteDolares, apartamentoSeleccionado, cargandoMensualidades, onError,
    pendienteMensualidadSeleccionada, validarMontoContraDeuda, validarFechaPago,
    escanearComprobante, escanerCargando,
    OCR_HABILITADO, escaneado, montoRetenidoPorPendientes, detalleMensualidadSeleccionada,
    setValue, infoOcr, imagenHash, apartamentosCandidatos, candidatosMensualidad,
    mostrarDatePicker, abrirDatePicker, fechaDatePicker, displayDatePicker, onChangeFechaPicker,
  };
};