import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import Icon from 'react-native-vector-icons/Ionicons';
import { useTema } from '../hooks/useTema';

export default function BannerErrorParcial({
  mensaje = 'Algunas tarjetas no cargaron.',
  onRetry,
  reintentando = false,
}) {
  const { colores } = useTema();

  return (
    <View style={[styles.container, { backgroundColor: '#f39c1215', borderColor: '#f39c1240' }]}>
      <Icon name="alert-circle-outline" size={20} color="#f39c12" style={styles.icono} />

      <Text style={[styles.texto, { color: colores.textTitle }]} numberOfLines={2}>
        {mensaje}
      </Text>

      <TouchableOpacity
        onPress={onRetry}
        disabled={reintentando || !onRetry}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        style={[
          styles.botonRetry,
          { backgroundColor: '#f39c12', opacity: reintentando ? 0.5 : 1 },
        ]}
      >
        {reintentando ? (
          <ActivityIndicator size="small" color="#fff" />
        ) : (
          <>
            <Icon name="refresh" size={14} color="#fff" />
            <Text style={styles.botonRetryTexto}>Reintentar</Text>
          </>
        )}
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    marginHorizontal: 4,
    marginBottom: 12,
  },
  icono: { marginTop: 1 },
  texto: { flex: 1, fontSize: 13, fontWeight: '500', lineHeight: 18 },
  botonRetry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  botonRetryTexto: { color: '#fff', fontSize: 12, fontWeight: '700' },
});