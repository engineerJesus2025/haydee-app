import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import Icon from 'react-native-vector-icons/Ionicons';
import { useTema } from '../hooks/useTema';
import MontoDual from './MontoDual';
import { formatearFechaLegible } from '../utils/dateUtils';

export default function GastoCard({ gasto, onPressDetalles, tasa = null }) {
  const { colores } = useTema();
console.log(gasto)
  // Normalización defensiva
  const concepto = gasto.concepto || 'Sin concepto';
  const clasificacion = (
    gasto.clasificacion ||
    (['FIJO', 'VARIABLE'].includes((gasto.tipo || '').toUpperCase()) ? gasto.tipo : null) ||
    'VARIABLE'
  ).toUpperCase();
  const montoBs = parseFloat(gasto.monto_total ?? gasto.monto) || 0;
  const fecha = gasto.ultima_fecha || gasto.fecha;

  const esFijo = clasificacion === 'FIJO';
  const colorTipo = esFijo ? '#3498db' : '#e67e22';
  const iconoTipo = esFijo ? 'business-outline' : 'flash-outline';

  const tasaEfectiva = gasto.tasa_dolar != null && parseFloat(gasto.tasa_dolar) > 0
    ? parseFloat(gasto.tasa_dolar)
    : tasa;
  const montoUsd = tasaEfectiva > 0 ? montoBs / tasaEfectiva : null;

  return (
    <View style={[styles.card, { backgroundColor: colores.inputBackground }]}>
      <View style={styles.header}>
        <View style={styles.infoPrincipal}>
          <Text style={[styles.categoria, { color: colores.textTitle }]} numberOfLines={1}>
            {concepto}
          </Text>
          <Text style={styles.proveedor} numberOfLines={1}>
            {gasto.proveedor || 'Sin proveedor'}
          </Text>
        </View>

        <View style={styles.montoContainer}>
          <MontoDual
            montoBs={montoBs}
            montoUsd={montoUsd}
            tasa={tasaEfectiva}
            colorPrincipal={colores.text}
            colorSecundario={colores.textPlaceholder}
            tamanioPrincipal={18}
            tamanioSecundario={11}
            disposicion="vertical"
            monedaPrincipal="auto"
          />
        </View>
      </View>

      <View style={styles.body}>
        <View style={[styles.etiquetaTipo, { backgroundColor: colorTipo + '20' }]}>
          <Icon name={iconoTipo} size={14} color={colorTipo} style={{ marginRight: 4 }} />
          <Text style={[styles.textoTipo, { color: colorTipo }]}>
            {esFijo ? 'Fijo' : 'Variable'}
          </Text>
        </View>

        {fecha && (
          <Text style={styles.fecha}>{formatearFechaLegible(fecha)}</Text>
        )}
      </View>

      <TouchableOpacity
        style={[styles.botonVerMas, { borderTopColor: colores.border }]}
        onPress={() => onPressDetalles(gasto)}
      >
        <Text style={styles.botonTexto}>Ver factura / Detalles</Text>
        <Icon name="chevron-forward" size={18} color="#007BFF" />
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 12, marginBottom: 16, elevation: 2, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.1, shadowRadius: 3, overflow: 'hidden' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', padding: 16, paddingBottom: 8, gap: 10 },
  infoPrincipal: { flex: 1, minWidth: 0, paddingRight: 4 },
  categoria: { fontSize: 16, fontWeight: 'bold', marginBottom: 4 },
  proveedor: { fontSize: 13, color: '#7f8c8d' },
  montoContainer: { alignItems: 'flex-end', flexShrink: 0, maxWidth: '55%' },
  body: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingBottom: 16 },
  etiquetaTipo: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 12 },
  textoTipo: { fontSize: 12, fontWeight: '600' },
  fecha: { fontSize: 13, color: '#95a5a6' },
  botonVerMas: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 12, paddingHorizontal: 16, borderTopWidth: 1 },
  botonTexto: { color: '#007BFF', fontWeight: '600', fontSize: 14 },
});