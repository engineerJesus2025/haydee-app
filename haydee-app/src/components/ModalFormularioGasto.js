import React, { useRef, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, StyleSheet, Platform } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import Icon from 'react-native-vector-icons/Ionicons';
import { useTema } from '../hooks/useTema';
import { useFormularioGasto } from '../hooks/useFormularioGasto';
import useValidaciones from '../hooks/useValidaciones';
import { Controller } from 'react-hook-form';

import ModalGeneral from './ModalGeneral';
import CampoFormulario from './CampoFormulario';
import CustomBoton from './CustomBoton';
import MostrarVistaPrevia from './MostrarVistaPrevia';
import LabelInput from './LabelInput';
import ErrorFormulario from './ErrorFormulario';
import SelectorDesplegable from './SelectorDesplegable';
import TasaDolarCard from './TasaDolarCard';

export default function ModalFormularioGasto({ visible, onClose, modo = 'crear', gastoAEditar = null }) {
  const { colores } = useTema();
  const esEdicion = modo === 'editar';
  const [mostrarDatePicker, setMostrarDatePicker] = useState(false);

  const montoRef = useRef(null);
  const descripcionRef = useRef(null);
  const referenciaRef = useRef(null);

  const {
    control, errors, comprobanteUri, isSubmitting,
    handleSubmit, handleImagePick, removeImage, onSubmit, handleCancel,
    catalogos, requiereBanco, onError,
    opcionesTiposGasto,
    opcionesConceptos,
    opcionesProveedores,
    handleTipoGastoChange,
    escanearComprobante,
    escanerCargando,
    OCR_HABILITADO,
    tasaDolar,
    equivalenteDolares,
    escaneado,
    infoOcr,
    validarFechaGasto,
  } = useFormularioGasto(onClose, { modo, gastoAEditar, visible });

  const validaciones = useValidaciones();

  const BotonesFooter = (
    <>
      <CustomBoton
        titulo="Cancelar"
        evento={handleCancel}
        icono={{ nombre: 'close-circle-outline', color: '#fff' }}
        estilos={{ backgroundColor: '#95a5a6', flex: 1 }}
        fuente={16}
      />
      <CustomBoton
        titulo={esEdicion ? 'Guardar Cambios' : 'Registrar'}
        evento={handleSubmit(onSubmit, onError)}
        icono={{ nombre: esEdicion ? 'save-outline' : 'add-circle-outline', color: '#fff' }}
        disabled={isSubmitting}
        estilos={{ backgroundColor: esEdicion ? '#f39c12' : '#27ae60', opacity: !isSubmitting ? 1 : 0.6 }}
        fuente={16}
        loading={isSubmitting}
      />
    </>
  );

  return (
    <ModalGeneral
      visible={visible}
      onClose={handleCancel}
      titulo={esEdicion ? 'Editar Gasto' : 'Registrar Gasto'}
      iconoHeader={{ name: 'cart-outline', color: '#E1E1F7' }}
      footer={BotonesFooter}
      esFormulario={true}
    >
      {/* CLASIFICACIÓN FIJO / VARIABLE */}
      <LabelInput titulo="Clasificación" icono={{ nombre: 'pricetag-outline', color: '#3498db' }} />
      <Controller
        control={control}
        name="clasificacion"
        rules={validaciones.requeridoSimple('Selecciona un tipo de gasto')}
        render={({ field: { onChange, value } }) => (
          <View style={styles.clasificacionRow}>
            {['FIJO', 'VARIABLE'].map((opcion) => {
              const isSelected = value === opcion;
              return (
                <TouchableOpacity
                  key={opcion}
                  activeOpacity={0.7}
                  onPress={() => onChange(opcion)}
                  style={[
                    styles.clasificacionBtn,
                    {
                      borderColor: isSelected ? (colores.primario || '#3498db') : colores.border,
                      backgroundColor: isSelected ? (colores.primario + '15' || '#eaf4fc') : colores.card,
                    },
                  ]}
                >
                  <Text
                    style={{
                      color: isSelected ? (colores.primario || '#3498db') : colores.textPlaceholder,
                      fontWeight: isSelected ? 'bold' : '500',
                    }}
                  >
                    {opcion.charAt(0).toUpperCase() + opcion.toLowerCase().slice(1)}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      />
      <ErrorFormulario error={errors.clasificacion} />

      {/* TIPO DE GASTO */}
      <LabelInput titulo="Tipo de Gasto" icono={{ nombre: 'pricetag-outline', color: '#3498db' }} />
      <Controller
        control={control}
        name="tipo_gasto_id"
        rules={{ required: 'Seleccione un tipo' }}
        render={({ field }) => (
          <SelectorDesplegable
            opciones={opcionesTiposGasto}
            valorSeleccionado={field.value}
            onSelect={handleTipoGastoChange}
            placeholder="Seleccione el tipo..."
            icono="pricetag-outline"
          />
        )}
      />
      <ErrorFormulario error={errors.tipo_gasto_id} />

      {/* CONCEPTO */}
      <LabelInput titulo="Concepto" icono={{ nombre: 'list-outline', color: '#3498db' }} />
      <Controller
        control={control}
        name="concepto_id"
        rules={{ required: 'Seleccione un concepto' }}
        render={({ field }) => (
          <SelectorDesplegable
            opciones={opcionesConceptos}
            valorSeleccionado={field.value}
            onSelect={field.onChange}
            placeholder={
              opcionesConceptos.length === 0
                ? 'Sin conceptos para este tipo'
                : 'Seleccione el concepto...'
            }
            icono="list-outline"
            deshabilitado={opcionesConceptos.length === 0}
          />
        )}
      />
      <ErrorFormulario error={errors.concepto_id} />

      {/* PROVEEDOR */}
      <LabelInput titulo="Proveedor / Beneficiario" icono={{ nombre: 'business-outline', color: '#3498db' }} />
      <Controller
        control={control}
        name="proveedor_id"
        rules={{ required: 'Seleccione un proveedor' }}
        render={({ field }) => (
          <SelectorDesplegable
            opciones={opcionesProveedores}
            valorSeleccionado={field.value}
            onSelect={field.onChange}
            placeholder="Seleccione el proveedor..."
            icono="person-outline"
          />
        )}
      />
      <ErrorFormulario error={errors.proveedor_id} />

      {/* MÉTODO DE PAGO */}
      <LabelInput titulo="Método de Pago" icono={{ nombre: 'wallet-outline', color: '#3498db' }} />
      <Controller
        control={control}
        name="metodo_pago"
        rules={validaciones.requeridoSimple('Selecciona un metodo de pago')}
        render={({ field: { onChange, value } }) => (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.horizontalScroll}>
            {['EFECTIVO', 'PAGO MOVIL', 'TRANSFERENCIA'].map((opcion) => {
              const isSelected = value === opcion;
              return (
                <TouchableOpacity
                  key={opcion}
                  activeOpacity={0.7}
                  onPress={() => onChange(opcion)}
                  style={[
                    styles.pillOpcion,
                    {
                      borderColor: isSelected ? (colores.primario || '#3498db') : colores.border,
                      backgroundColor: isSelected ? (colores.primario + '15' || '#eaf4fc') : colores.card,
                    },
                  ]}
                >
                  <Text style={{ color: isSelected ? colores.primario : colores.textPlaceholder, fontWeight: isSelected ? 'bold' : '500' }}>
                    {opcion.charAt(0).toUpperCase() + opcion.toLowerCase().slice(1)}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        )}
      />

      {/* COMPROBANTE + ESCANEAR */}
      {requiereBanco && (
        <>
          <LabelInput titulo="Comprobante Bancario" icono={{ nombre: 'image-outline', color: '#3498db' }} />
          <ErrorFormulario error={errors.imagen} />

          {comprobanteUri ? (
            <>
              <MostrarVistaPrevia
                imageUri={comprobanteUri}
                onRemove={escanerCargando ? null : removeImage}
                escaneando={escanerCargando}
              />

              <View style={styles.accionesImagenRow}>
                <CustomBoton
                  titulo="Cambiar"
                  evento={handleImagePick}
                  icono={{ nombre: 'camera-outline', color: '#fff' }}
                  estilos={{ backgroundColor: '#3498db', alignSelf: 'stretch' }}
                  wrapperStyle={{ flex: 1 }}
                  disabled={isSubmitting || escanerCargando}
                  fuente={14}
                />
                {OCR_HABILITADO && (
                  <CustomBoton
                    titulo={
                      escanerCargando ? 'Leyendo…' : escaneado ? 'Re-escanear' : 'Escanear'
                    }
                    evento={() => escanearComprobante(comprobanteUri)}
                    icono={{ nombre: 'scan-outline', color: '#fff' }}
                    estilos={{ backgroundColor: '#8e44ad', alignSelf: 'stretch' }}
                    wrapperStyle={{ flex: 2 }}
                    loading={escanerCargando}
                    disabled={escanerCargando || isSubmitting}
                    fuente={14}
                  />
                )}
              </View>
            </>
          ) : (
            <CustomBoton
              titulo="Subir Captura"
              evento={handleImagePick}
              icono={{ nombre: 'camera-outline', color: '#fff' }}
              estilos={{ backgroundColor: '#3498db', alignSelf: 'stretch' }}
              wrapperStyle={{ width: '100%', marginBottom: 15 }}
              disabled={isSubmitting}
            />
          )}

          {/* Hint inicial mientras NO se ha escaneado */}
          {OCR_HABILITADO && comprobanteUri && !escaneado && !escanerCargando && (
            <View style={styles.ocrHintRow}>
              <Icon name="bulb-outline" size={16} color="#8e44ad" />
              <Text style={styles.ocrHintText}>
                Toca "Escanear" para autocompletar monto, cuenta, fecha y referencia.
              </Text>
            </View>
          )}

          {/* Resultado de confianza OCR + banner de fraude */}
          {infoOcr && (
            <View style={styles.ocrResultadoWrapper}>
              <View style={styles.ocrHintRow}>
                <Icon name="checkmark-circle-outline" size={16} color="#27ae60" />
                <Text style={styles.ocrExitoText}>
                  {infoOcr.confianza
                    ? `Datos extraídos (Confianza OCR: ${infoOcr.confianza}%). Revísalos antes de enviar.`
                    : 'Campos rellenados desde el comprobante. Revísalos antes de enviar.'}
                </Text>
              </View>

              {infoOcr.tieneAlerta && (
                <View
                  style={[
                    styles.alertaFraudeBox,
                    { backgroundColor: infoOcr.colorRiesgo + '15', borderColor: infoOcr.colorRiesgo },
                  ]}
                >
                  <View style={styles.alertaFraudeHeader}>
                    <Icon name="warning-outline" size={17} color={infoOcr.colorRiesgo} />
                    <Text style={[styles.alertaFraudeTitulo, { color: infoOcr.colorRiesgo }]}>
                      Alerta de Validación · Riesgo {infoOcr.nivel} ({infoOcr.score}/100)
                    </Text>
                  </View>
                  {infoOcr.alertas.map((alerta, idx) => (
                    <Text key={idx} style={[styles.alertaFraudeItem, { color: colores.text }]}>
                      • {alerta.mensaje}
                    </Text>
                  ))}
                </View>
              )}
            </View>
          )}
        </>
      )}

      {/* TASA */}
      <TasaDolarCard
        tasa={tasaDolar}
        equivalente={equivalenteDolares}
        moneda="Bs."
      />

      {/* MONTO */}
      <CampoFormulario
        tituloLabel="Monto Total (Bs)"
        iconoLabel={{ nombre: 'cash-outline', color: '#3498db' }}
        control={control}
        name="monto"
        rules={validaciones.monto}
        iconoInput={{ nombre: 'cash', color: '#95a5a6' }}
        error={errors.monto}
        placeholder="Ejm: 250.00"
        keyboardType="decimal-pad"
        inputRef={montoRef}
      />

      {/* FECHA DEL COMPROBANTE / GASTO */}
      <LabelInput titulo="Fecha del Gasto / Comprobante" icono={{ nombre: 'calendar-outline', color: '#3498db' }} />
      <Controller
        control={control}
        name="fecha_detalle"
        rules={{
          required: 'La fecha es obligatoria',
          validate: validarFechaGasto,
        }}
        render={({ field: { onChange, value } }) => {
          const fechaActualDate = (() => {
            if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
              const [y, m, d] = value.split('-').map(Number);
              return new Date(y, m - 1, d);
            }
            return new Date();
          })();

          const handleCambioFecha = (event, selectedDate) => {
            if (Platform.OS === 'android') {
              setMostrarDatePicker(false);
            }
            if (event.type === 'set' && selectedDate) {
              const yyyy = selectedDate.getFullYear();
              const mm = String(selectedDate.getMonth() + 1).padStart(2, '0');
              const dd = String(selectedDate.getDate()).padStart(2, '0');
              onChange(`${yyyy}-${mm}-${dd}`);
            }
          };

          return (
            <>
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={() => setMostrarDatePicker(true)}
                style={[
                  styles.datePickerBoton,
                  {
                    backgroundColor: colores.inputBackground || colores.card,
                    borderColor: errors.fecha_detalle ? '#e74c3c' : colores.border,
                  },
                ]}
              >
                <Icon name="calendar" size={18} color="#95a5a6" />
                <Text style={[styles.datePickerTexto, { color: value ? colores.text : colores.textPlaceholder }]}>
                  {value || 'Seleccionar fecha'}
                </Text>
                <Icon name="chevron-down-outline" size={18} color={colores.textPlaceholder} />
              </TouchableOpacity>

              {mostrarDatePicker && (
                <DateTimePicker
                  value={fechaActualDate}
                  mode="date"
                  display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                  maximumDate={new Date()}
                  onChange={handleCambioFecha}
                />
              )}
            </>
          );
        }}
      />
      <ErrorFormulario error={errors.fecha_detalle} />

      {/* CUENTA y REFERENCIA */}
      {requiereBanco && (
        <>
          <LabelInput titulo="Cuenta del Condominio" icono={{ nombre: 'wallet-outline', color: '#3498db' }} />
          <Controller
            control={control}
            name="cuenta_id"
            rules={validaciones.requeridoSimple('Selecciona una cuenta')}
            render={({ field }) => (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.horizontalScroll}>
                {(catalogos.cuentas || []).map((cta) => {
                  const isSelected = String(field.value) === String(cta.id_cuenta);
                  return (
                    <TouchableOpacity
                      key={cta.id_cuenta}
                      activeOpacity={0.7}
                      onPress={() => field.onChange(String(cta.id_cuenta))}
                      style={[
                        styles.pillOpcion,
                        {
                          borderColor: isSelected ? (colores.primario || '#3498db') : colores.border,
                          backgroundColor: isSelected ? (colores.primario + '15' || '#eaf4fc') : colores.card,
                        },
                      ]}
                    >
                      <Text style={{ color: isSelected ? colores.primario : colores.textPlaceholder, fontWeight: isSelected ? 'bold' : '500' }}>
                        {cta.nombre_banco} · {cta.numero_cuenta}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            )}
          />
          <ErrorFormulario error={errors.cuenta_id} />

          <CampoFormulario
            tituloLabel="Nro. de Referencia"
            iconoLabel={{ nombre: 'barcode-outline', color: '#3498db' }}
            control={control}
            name="referencia"
            rules={validaciones.referencia}
            iconoInput={{ nombre: 'keypad', color: '#95a5a6' }}
            error={errors.referencia}
            placeholder="Ejm: 00123456"
            keyboardType="numeric"
            inputRef={referenciaRef}
          />
        </>
      )}

      {/* DESCRIPCIÓN */}
      <CampoFormulario
        tituloLabel="Descripción del Gasto"
        iconoLabel={{ nombre: 'document-text-outline', color: '#3498db' }}
        control={control}
        name="descripcion_gasto"
        rules={validaciones.descripcionGasto}
        iconoInput={{ nombre: 'reader-outline', color: '#95a5a6' }}
        error={errors.descripcion_gasto}
        placeholder="Motivo detallado..."
        inputRef={descripcionRef}
      />

    </ModalGeneral>
  );
}

const styles = StyleSheet.create({
  clasificacionRow: {
    flexDirection: 'row',
    marginBottom: 15,
    gap: 10,
  },
  clasificacionBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1.5,
    alignItems: 'center',
  },
  horizontalScroll: {
    marginBottom: 15,
  },
  pillOpcion: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 20,
    borderWidth: 1.5,
    marginRight: 8,
  },
  accionesImagenRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
    marginBottom: 12,
  },
  ocrHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: -4,
    marginBottom: 12,
    paddingHorizontal: 4,
  },
  ocrHintText: {
    color: '#8e44ad',
    fontSize: 12,
    fontWeight: '500',
    flex: 1,
  },
  ocrExitoText: {
    color: '#27ae60',
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },
  ocrResultadoWrapper: {
    marginBottom: 12,
  },
  alertaFraudeBox: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginTop: 2,
  },
  alertaFraudeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  alertaFraudeTitulo: {
    fontWeight: 'bold',
    fontSize: 13,
    flex: 1,
  },
  alertaFraudeItem: {
    fontSize: 12,
    marginTop: 2,
    lineHeight: 17,
  },
  datePickerBoton: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 48,
    marginBottom: 12,
    gap: 10,
  },
  datePickerTexto: {
    flex: 1,
    fontSize: 15,
  },
});