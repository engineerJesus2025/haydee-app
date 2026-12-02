import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import Icon from 'react-native-vector-icons/Ionicons';
import { useTema } from '../hooks/useTema';
import MontoDual from './MontoDual';

export default function MensualidadCard({ mensualidad, onPressDetalles, tasa = null }) {
  const { colores } = useTema();

  const restanteBs = parseFloat(mensualidad.restante) || 0;
  const totalBs = parseFloat(mensualidad.total) || 0;
  const montoHeaderBs = parseFloat(mensualidad.monto || mensualidad.total) || 0;

  const tieneDeuda = restanteBs > 0;

  const usdFrom = (bs, keyUsd) => {
    if (mensualidad[keyUsd] != null) return parseFloat(mensualidad[keyUsd]);
    return tasa > 0 ? bs / tasa : null;
  };

  return (
    <View style={[styles.card, { backgroundColor: colores.card }]}>
      <View style={[styles.header, { borderBottomColor: colores.border }]}>
        <Text style={[styles.mesTexto, { color: colores.textTitle }]}>
          {mensualidad.fecha || mensualidad.mes}
        </Text>

        <View style={styles.headerMonto}>
          <MontoDual
            montoBs={montoHeaderBs}
            montoUsd={usdFrom(montoHeaderBs, 'monto_usd')}
            tasa={tasa}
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
        <View style={styles.filaMonto}>
          <Text style={[styles.etiqueta, { color: colores.textPlaceholder }]}>Total del mes:</Text>
          <MontoDual
            montoBs={totalBs}
            montoUsd={usdFrom(totalBs, 'total_usd')}
            monedaBs="Bs."
            monedaUsd="$"
            colorPrincipal={colores.text}
            colorSecundario={colores.textPlaceholder}
            disposicion="compacto"
            tamanioSecundario={14}
            monedaPrincipal="auto"
          />
        </View>

        <View style={styles.filaMonto}>
          <Text style={[styles.etiqueta, { color: colores.textPlaceholder }]}>Restante por pagar:</Text>
          <View style={{ alignItems: 'flex-end' }}>
            {!tieneDeuda ? (
              <View style={{ backgroundColor: '#27ae6020', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 12 }}>
                <Text style={{ color: '#27ae60', fontSize: 11, fontWeight: '700' }}>SOLVENTE</Text>
              </View>
            ) : (
              <MontoDual
                montoBs={restanteBs}
                montoUsd={usdFrom(restanteBs, 'restante_usd')}
                monedaBs="Bs."
                monedaUsd="$"
                colorPrincipal={tieneDeuda ? '#e74c3c' : colores.text}
                colorSecundario={colores.textPlaceholder}
                disposicion="compacto"
                tamanioSecundario={14}
                monedaPrincipal="auto"
              />
              
            )}
          </View>
        </View>
      </View>

      <TouchableOpacity
        style={[styles.botonDetalle, { borderTopColor: colores.border }]}
        onPress={() => onPressDetalles(mensualidad)}
      >
        <Text style={styles.botonTextoAzul}>Ver Presupuesto</Text>
        <Icon name="chevron-forward" size={18} color="#007BFF" />
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 12, padding: 15, marginBottom: 15, elevation: 3, shadowColor: '#000', shadowOpacity: 0.1, shadowRadius: 5, shadowOffset: { width: 0, height: 2 } },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', borderBottomWidth: 1, paddingBottom: 10, marginBottom: 10, gap: 8 },
  mesTexto: { fontSize: 18, fontWeight: 'bold', flexShrink: 1 },
  headerMonto: { alignItems: 'flex-end', flexShrink: 0, maxWidth: '50%' },
  body: { marginBottom: 15 },
  filaMonto: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, gap: 8 },
  etiqueta: { fontSize: 14, flexShrink: 1 },
  botonDetalle: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 12, borderTopWidth: 1 },
  botonTextoAzul: { color: '#007BFF', fontWeight: '600', fontSize: 15 },
});