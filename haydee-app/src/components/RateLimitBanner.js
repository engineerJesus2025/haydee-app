import React, { useEffect } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import Icon from 'react-native-vector-icons/Ionicons';
import { useDispatch } from 'react-redux';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTema } from '../hooks/useTema';
import { useRateLimitCountdown } from '../hooks/useRateLimitCountdown';
import { desactivar } from '../store/slices/rateLimitSlice';

export default function RateLimitBanner({ topOffset = 60 }) {
  const dispatch = useDispatch();
  const { colores } = useTema();
  const insets = useSafeAreaInsets();
  const { activo, permanente, segundosRestantes } = useRateLimitCountdown();

  // Auto-dismiss 2.5s después de llegar a 0 (tiempo para que el user lea)
  useEffect(() => {
    if (!activo || permanente) return;
    if (segundosRestantes > 0) return;
    const t = setTimeout(() => dispatch(desactivar()), 2500);
    return () => clearTimeout(t);
  }, [activo, permanente, segundosRestantes, dispatch]);

  if (!activo) return null;

  const mm = String(Math.floor(segundosRestantes / 60)).padStart(2, '0');
  const ss = String(segundosRestantes % 60).padStart(2, '0');
  const expirado = !permanente && segundosRestantes === 0;
  const colorFondo = permanente ? '#c0392b' : '#f39c12';

  return (
    <View style={[styles.container, { backgroundColor: colorFondo, top: insets.top + topOffset }]}>
      <Icon name={permanente ? 'shield-off' : 'hourglass-outline'} size={20} color="#fff" />

      <View style={{ flex: 1, marginLeft: 10 }}>
        <Text style={styles.titulo}>
          {permanente ? 'Acceso bloqueado' : 'Demasiadas peticiones'}
        </Text>
        <Text style={styles.mensaje}>
          {permanente
            ? 'Tu acceso fue suspendido. Contacta al administrador.'
            : expirado
              ? 'Ya puedes reintentar la operación.'
              : `Espera ${mm}:${ss} antes de reintentar.`}
        </Text>
      </View>

      <TouchableOpacity
        onPress={() => dispatch(desactivar())}
        style={styles.boton}
        activeOpacity={0.8}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      >
        <Icon name="close" size={14} color={colorFondo} />
        <Text style={[styles.botonTexto, { color: colorFondo }]}>
          {expirado ? 'OK' : 'Ocultar'}
        </Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute', left: 8, right: 8, zIndex: 9999, elevation: 9999,
    flexDirection: 'row', alignItems: 'center',
    paddingVertical: 12, paddingHorizontal: 14, borderRadius: 10,
    shadowColor: '#000', shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.2, shadowRadius: 6,
  },
  titulo:  { color: '#fff', fontWeight: '700', fontSize: 14 },
  mensaje: { color: '#fff', fontSize: 13, marginTop: 2, opacity: 0.95 },
  boton: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: '#fff', paddingVertical: 6, paddingHorizontal: 10, borderRadius: 8,
  },
  botonTexto: { fontWeight: '700', fontSize: 12 },
});