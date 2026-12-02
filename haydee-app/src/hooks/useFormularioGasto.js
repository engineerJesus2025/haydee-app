import { useState, useEffect, useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { useDispatch, useSelector } from 'react-redux';
import { Alert, Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { crearGasto, fetchCatalogosGastos, modificarGasto } from '../store/slices/gastosSlice';
import clienteApi from '../utils/clienteApi';
import { procesarErrorApi } from '../utils/gestorErroresUI';
import AsyncStorage from '@react-native-async-storage/async-storage';

export const OCR_HABILITADO = true;

export const useFormularioGasto = (onClose, { modo = 'crear', gastoAEditar = null, visible = false } = {}) => {
  const dispatch = useDispatch();
  const esEdicion = modo === 'editar';
  const catalogos = useSelector(state => state.gastos.catalogos);

  const [permissionStatus, requestPermission] = ImagePicker.useMediaLibraryPermissions();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [tasaDolar, setTasaDolar] = useState('1.00');
  const [escanerCargando, setEscanerCargando] = useState(false);
  const [escaneado, setEscaneado] = useState(false);
  const [analisisFraude, setAnalisisFraude] = useState(null);
  const [metadatosOcr, setMetadatosOcr] = useState(null);
  const [imagenHash, setImagenHash] = useState(null);
  const [mostrarDatePicker, setMostrarDatePicker] = useState(false);

  const {
    control, handleSubmit,
    formState: { errors, isValid },
    reset, setValue, watch, setError, clearErrors,
  } = useForm({
    mode: 'onChange',
    defaultValues: {
      clasificacion: 'VARIABLE',
      tipo_gasto_id: '',
      concepto_id: '',
      proveedor_id: '',
      descripcion_gasto: '',
      monto: '',
      metodo_pago: 'EFECTIVO',
      fecha_detalle: new Date().toISOString().split('T')[0],
      cuenta_id: '',
      referencia: '',
      imagen: null,
    },
  });

  const comprobanteUri = watch('imagen');
  const metodoPago = watch('metodo_pago');
  const montoActual = watch('monto');
  const descripcionActual = watch('descripcion_gasto');
  const tipoGastoIdSeleccionado = watch('tipo_gasto_id');
  const fechaDetalleActual = watch('fecha_detalle');

  const fechaDatePicker = useMemo(() => {
    if (fechaDetalleActual && /^\d{4}-\d{2}-\d{2}$/.test(fechaDetalleActual)) {
      const [y, m, d] = fechaDetalleActual.split('-').map(Number);
      return new Date(y, m - 1, d);
    }
    return new Date();
  }, [fechaDetalleActual]);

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
      setValue('fecha_detalle', `${yyyy}-${mm}-${dd}`, { shouldValidate: true });
    }
  };

  const requiereBanco = ['TRANSFERENCIA', 'PAGO MOVIL'].includes(metodoPago);

  const equivalenteDolares = useMemo(() => {
    const montoBase = parseFloat(montoActual);
    const tasa = parseFloat(tasaDolar);
    if (!isNaN(montoBase) && !isNaN(tasa) && tasa > 0) {
      return (montoBase / tasa).toFixed(2);
    }
    return '0.00';
  }, [montoActual, tasaDolar]);

  const validarFechaGasto = (valor) => {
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

  // Carga de tasa y catálogos
  useEffect(() => {
    const leerTasaDeCacheLocal = async () => {
      try {
        const tasaGuardada = await AsyncStorage.getItem('tasa_dolar');
        setTasaDolar(tasaGuardada || '1.00');
      } catch (e) {
        setTasaDolar('1.00');
      }
    };

    leerTasaDeCacheLocal();

    if (!visible) return;
    if (catalogos.tipos_gasto.length === 0) {
      dispatch(fetchCatalogosGastos());
    }
  }, [visible, dispatch, catalogos.tipos_gasto.length]);

  // Reset completo al abrir o cerrar
  useEffect(() => {
    setMostrarDatePicker(false);
    limpiarEstadoOcr();

    if (!visible) {
      reset({
        clasificacion: 'VARIABLE',
        tipo_gasto_id: '',
        concepto_id: '',
        proveedor_id: '',
        descripcion_gasto: '',
        monto: '',
        metodo_pago: 'EFECTIVO',
        fecha_detalle: new Date().toISOString().split('T')[0],
        cuenta_id: '',
        referencia: '',
        imagen: null,
      });
      return;
    }

    if (esEdicion && gastoAEditar) {
      const det = gastoAEditar.detalles?.[0] ?? {};
      const conceptoId = String(gastoAEditar.concepto_id ?? '');
      const conceptoObj = (catalogos.conceptos || []).find(
        c => String(c.id_concepto) === conceptoId
      );

      reset({
        clasificacion:     gastoAEditar.clasificacion || 'VARIABLE',
        tipo_gasto_id:     conceptoObj ? String(conceptoObj.id_tipo_gasto) : '',
        concepto_id:       conceptoId,
        proveedor_id:      String(gastoAEditar.proveedor_id ?? ''),
        descripcion_gasto: gastoAEditar.descripcion || '',
        monto:             String(det.monto_crudo ?? ''),
        metodo_pago:       det.metodo_pago || 'EFECTIVO',
        fecha_detalle:     det.fecha || new Date().toISOString().split('T')[0],
        cuenta_id:         String(det.cuenta_id ?? ''),
        referencia:        det.referencia_cruda || '',
        imagen:            det.imagen ?? null,
      });
    } else {
      reset({
        clasificacion: 'VARIABLE',
        tipo_gasto_id: '',
        concepto_id: '',
        proveedor_id: '',
        descripcion_gasto: '',
        monto: '',
        metodo_pago: 'EFECTIVO',
        fecha_detalle: new Date().toISOString().split('T')[0],
        cuenta_id: '',
        referencia: '',
        imagen: null,
      });
    }
  }, [visible, gastoAEditar?.id, esEdicion]);

  // Completar tipo_gasto_id en edición si los conceptos terminan de cargar después
  useEffect(() => {
    if (visible && esEdicion && gastoAEditar && catalogos.conceptos?.length > 0) {
      const conceptoId = String(gastoAEditar.concepto_id ?? '');
      const conceptoObj = catalogos.conceptos.find(
        c => String(c.id_concepto) === conceptoId
      );
      if (conceptoObj) {
        setValue('tipo_gasto_id', String(conceptoObj.id_tipo_gasto), { shouldValidate: true });
      }
    }
  }, [visible, esEdicion, gastoAEditar?.id, catalogos.conceptos, setValue]);

  useEffect(() => {
    (async () => {
      if (!permissionStatus?.granted) await requestPermission();
    })();
  }, [permissionStatus]);

  useEffect(() => {
    if (!requiereBanco) {
      clearErrors('imagen');
      clearErrors('cuenta_id');
      clearErrors('referencia');
    }
  }, [requiereBanco, clearErrors]);

  const handleImagePick = async () => {
    try {
      if (!permissionStatus?.granted) {
        const permissionResult = await requestPermission();
        if (!permissionResult.granted) return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [4, 5],
        quality: 0.4,
        base64: true,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        setValue('imagen', result.assets[0].uri, { shouldValidate: true });
        clearErrors('imagen');
        limpiarEstadoOcr();
      }
    } catch (error) {
      procesarErrorApi(error);
    }
  };

  const removeImage = () => {
    setValue('imagen', null, { shouldValidate: true });
    limpiarEstadoOcr();
  };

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

      const respuesta = await clienteApi.post('', formData, {
        params: { endpoint: 'gastos' },
        timeout: 45000,
      });

      const json = respuesta.data;
      let camposRellenados = 0;

      // Filtrar alertas de fraude irrelevantes para Gastos (apartamento/mensualidad) y cédula vacía
      if (Array.isArray(json.analisis_fraude?.alertas)) {
        const alertasLimpias = json.analisis_fraude.alertas.filter((a) => {
          const texto = `${a.codigo || ''} ${a.mensaje || ''}`.toLowerCase();
          const esCedulaSinDato = !json.datos?.cedula_origen && (texto.includes('cedula') || texto.includes('cédula'));
          const esDePagos = texto.includes('apartamento') || texto.includes('mensualidad');
          return !esCedulaSinDato && !esDePagos;
        });

        json.analisis_fraude = {
          ...json.analisis_fraude,
          alertas: alertasLimpias,
          total_alertas: alertasLimpias.length,
          ...(alertasLimpias.length === 0
            ? { es_sospechoso: false, nivel_riesgo: 'BAJO', score_riesgo: 0 }
            : {}),
        };
      }

      // Filtrar falsos positivos de cédula cuando el OCR no extrajo cédula ordenante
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

      setImagenHash(json.imagen_hash || json.metadatos?.hash_imagen || null);
      setAnalisisFraude(json.analisis_fraude || null);
      setMetadatosOcr(json.metadatos || null);

      // Método de pago
      if (json.datos?.telefono_origen) {
        setValue('metodo_pago', 'PAGO MOVIL', { shouldValidate: true });
        camposRellenados++;
      } else if (metodoPago === 'EFECTIVO') {
        setValue('metodo_pago', 'TRANSFERENCIA', { shouldValidate: true });
      }

      // Fecha real del comprobante (YYYY-MM-DD)
      const fechaDetectada = json.fecha || json.datos?.fecha_operacion;
      if (fechaDetectada && /^\d{4}-\d{2}-\d{2}/.test(fechaDetectada)) {
        setValue('fecha_detalle', fechaDetectada.slice(0, 10), { shouldValidate: true });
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

      // Cuenta del condominio
      if (json.cuenta_id) {
        const cuentaMatch = (catalogos.cuentas || []).find(
          c => String(c.id_cuenta) === String(json.cuenta_id)
        );
        if (cuentaMatch) {
          setValue('cuenta_id', String(cuentaMatch.id_cuenta), { shouldValidate: true });
          camposRellenados++;
        }
      }

      // Proveedor sugerido (si el backend lo identifica)
      if (json.proveedor_id) {
        const provMatch = (catalogos.proveedores || []).find(
          p => String(p.id_proveedor) === String(json.proveedor_id)
        );
        if (provMatch) {
          setValue('proveedor_id', String(provMatch.id_proveedor), { shouldValidate: true });
          camposRellenados++;
        }
      }

      // Marcar error en referencia si viene duplicada
      const alertaRefDuplicada = (json.analisis_fraude?.alertas || []).find(
        a => a.codigo === 'REFERENCIA_DUPLICADA'
      );
      if (alertaRefDuplicada) {
        setError('referencia', {
          type: 'ocr',
          message: alertaRefDuplicada.mensaje || 'Esta referencia ya existe en otro registro.',
        });
      }

      // Consolidar alertas de fraude + advertencias sin duplicados
      const alertasFraude = (json.analisis_fraude?.alertas || []).map(
        a => `🚨 [${a.severidad}] ${a.mensaje}`
      );
      const advertenciasFiltradas = (json.advertencias || []).filter((adv) => {
        const texto = String(adv).toLowerCase();
        return !texto.includes('apartamento') && !texto.includes('mensualidad');
      });
      const advertenciasUnicas = Array.from(new Set(advertenciasFiltradas));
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

      formData.append('operacion', esEdicion ? 'modificar_gasto' : 'registrar_gasto');
      formData.append('clasificacion', data.clasificacion);
      formData.append('descripcion_gasto', data.descripcion_gasto);
      formData.append('concepto_id', data.concepto_id);
      formData.append('proveedor_id', data.proveedor_id);
      formData.append('tasa_dolar', tasaDolar);

      if (esEdicion) {
        formData.append('id_gasto', gastoAEditar.id);
      }

      const fechaDetalle = data.fecha_detalle
        || (esEdicion ? gastoAEditar?.detalles?.[0]?.fecha : null)
        || new Date().toISOString().split('T')[0];

      formData.append('fecha_detalle[0]', fechaDetalle);
      formData.append('monto[0]', data.monto);
      formData.append('metodo_pago[0]', data.metodo_pago);

      if (imagenHash) {
        formData.append('imagen_hash[0]', imagenHash);
      }

      if (requiereBanco) {
        formData.append('cuenta_id[0]', data.cuenta_id);
        formData.append('referencia[0]', data.referencia);

        if (data.imagen) {
          if (data.imagen.startsWith('file://')) {
            const filename = data.imagen.split('/').pop() || 'comprobante.jpg';
            const match = /\.(\w+)$/.exec(filename);
            const type = match ? `image/${match[1]}` : 'image/jpeg';
            formData.append('imagen_0', { uri: data.imagen, name: filename, type });
          } else if (esEdicion) {
            const nombreArchivo = gastoAEditar.detalles?.[0]?.imagen_nombre;
            if (nombreArchivo) {
              formData.append('imagen_existente[0]', nombreArchivo);
            }
          }
        }
      }

      const proveedorObj = catalogos.proveedores.find(
        p => String(p.id_proveedor) === String(data.proveedor_id)
      );
      const conceptoObj = (catalogos.conceptos || []).find(
        c => String(c.id_concepto) === String(data.concepto_id)
      );

      const datosVisuales = {
        monto_total: parseFloat(data.monto).toFixed(2),
        ultima_fecha: fechaDetalle,
        concepto: conceptoObj?.nombre_concepto || null,
        tipo: conceptoObj?.nombre_tipo_gasto || null,
        clasificacion: data.clasificacion || 'VARIABLE',
        proveedor: proveedorObj
          ? (proveedorObj.nombre_proveedor || proveedorObj.nombre || 'No especificado')
          : 'No especificado',
        descripcion_gasto: data.descripcion_gasto,
        monto: parseFloat(data.monto).toFixed(2),
        fecha: fechaDetalle,
        descripcion: data.descripcion_gasto,
        montoCrudo: data.monto,
        imagen: data.imagen,
      };

      if (esEdicion) {
        await dispatch(modificarGasto({
          id_gasto: gastoAEditar.id,
          formData,
          datosVisuales,
        })).unwrap();

        onClose(true);
      } else {
        await dispatch(crearGasto({ datosVisuales, formData })).unwrap();

        onClose(false);
      }
      setTimeout(() => reset(), 400);
    } catch (error) {
      procesarErrorApi(error, (status, mensaje, erroresFormulario) => {
        const esValidacionConCampos =
          (status === 400 || status === 422) &&
          erroresFormulario &&
          typeof erroresFormulario === 'object';

        if (!esValidacionConCampos) return false;

        const CAMPOS_VALIDOS = new Set([
          'clasificacion', 'tipo_gasto_id', 'concepto_id', 'proveedor_id',
          'descripcion_gasto', 'monto', 'metodo_pago', 'fecha_detalle',
          'cuenta_id', 'referencia', 'imagen',
        ]);

        let algunCampoMarcado = false;

        Object.entries(erroresFormulario).forEach(([campoServer, valor]) => {
          const campoFrontend = campoServer.replace(/^detalle_\d+_/, '');

          if (!CAMPOS_VALIDOS.has(campoFrontend)) return;

          const mensajeCampo = Array.isArray(valor) ? valor[0] : valor;
          if (!mensajeCampo) return;

          setError(campoFrontend, { type: 'server', message: mensajeCampo });
          algunCampoMarcado = true;
        });

        const textoAlerta = algunCampoMarcado
          ? 'Revise los campos marcados en rojo.'
          : (mensaje || 'Revise los datos enviados.');

        Alert.alert('Datos Inválidos', textoAlerta);
        return true;
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancel = () => {
    onClose();
    setTimeout(() => reset(), 400);
  };

  const canSubmit =
    isValid &&
    !isSubmitting &&
    descripcionActual?.trim() &&
    montoActual?.trim() &&
    (!requiereBanco || (watch('cuenta_id') && watch('referencia')));

  const onError = (errors) => {
    const primerCampoConError = Object.keys(errors)[0];
    const mensajeError = errors[primerCampoConError]?.message || 'Por favor, completa este campo correctamente.';

    const nombresCampos = {
      clasificacion: 'Clasificación',
      tipo_gasto_id: 'Tipo de gasto',
      concepto_id: 'Concepto',
      proveedor_id: 'Proveedor',
      descripcion_gasto: 'Descripción del gasto',
      monto: 'Monto',
      metodo_pago: 'Método de pago',
      fecha_detalle: 'Fecha del comprobante',
      banco_id: 'Banco',
      cuenta_id: 'Cuenta del condominio',
      referencia: 'Referencia',
      imagen: 'Comprobante',
    };

    const nombreLegible = nombresCampos[primerCampoConError] || primerCampoConError;

    Alert.alert(
      'Información incompleta',
      `Error en ${nombreLegible}: ${mensajeError}`
    );
  };

  const opcionesTiposGasto = useMemo(() =>
    (catalogos.tipos_gasto || []).map(t => ({
      label: t.nombre_tipo_gasto,
      value: String(t.id_tipo_gasto),
    }))
  , [catalogos.tipos_gasto]);

  const opcionesConceptos = useMemo(() =>
    (catalogos.conceptos || [])
      .filter(c => String(c.id_tipo_gasto) === String(tipoGastoIdSeleccionado))
      .map(c => ({
        label: c.nombre_concepto,
        value: String(c.id_concepto),
      }))
  , [catalogos.conceptos, tipoGastoIdSeleccionado]);

  const opcionesProveedores = useMemo(() =>
    (catalogos.proveedores || []).map(p => ({
      label: `${p.nombre_proveedor} (${p.rif || 'Sin RIF'})`,
      value: String(p.id_proveedor),
    }))
  , [catalogos.proveedores]);

  const opcionesCuentas = useMemo(() =>
    (catalogos.cuentas || []).map(c => ({
      label: `${c.nombre_banco} · ${c.numero_cuenta}`,
      value: String(c.id_cuenta),
    }))
  , [catalogos.cuentas]);

  const handleTipoGastoChange = (nuevoTipoId) => {
    setValue('tipo_gasto_id', nuevoTipoId, { shouldValidate: true });
    setValue('concepto_id', '', { shouldValidate: true });
    clearErrors('concepto_id');
  };

  return {
    control, errors, comprobanteUri, isSubmitting, canSubmit,
    handleSubmit, handleImagePick, removeImage, onSubmit, handleCancel,
    catalogos, requiereBanco, onError,
    opcionesTiposGasto,
    opcionesConceptos,
    opcionesProveedores,
    opcionesCuentas,
    handleTipoGastoChange,
    escanearComprobante,
    escanerCargando,
    OCR_HABILITADO,
    tasaDolar,
    equivalenteDolares,
    escaneado,
    infoOcr,
    validarFechaGasto,
    mostrarDatePicker, 
    abrirDatePicker, 
    fechaDatePicker, 
    displayDatePicker, 
    onChangeFechaPicker,
  };
};