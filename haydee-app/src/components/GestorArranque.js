import React, { useEffect, useState, useRef } from 'react';
import { View, Text, StyleSheet, Animated } from 'react-native';
import { useDispatch } from 'react-redux';
import * as SplashScreen from 'expo-splash-screen';
import LottieView from 'lottie-react-native';

import { bootSilencioso } from '../store/slices/usuarioSlice';
import { cargarTemaGlobal } from '../store/slices/temaSlice';
import { handshakeService } from '../servicios/handshakeService';
import Navigation from '../navigation/Navigation';
import { useTema } from '../hooks/useTema';

SplashScreen.preventAutoHideAsync();

export default function GestorArranque() {
  const dispatch = useDispatch();
  const { colores } = useTema();
  const [bootFinalizado, setBootFinalizado] = useState(false);
  const [mostrarAnimacion, setMostrarAnimacion] = useState(true);
  const fadeAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const inicializarApp = async () => {
      const tiempoInicio = Date.now();
      try {
        await dispatch(cargarTemaGlobal()).unwrap();
        await handshakeService.iniciar();
        await dispatch(bootSilencioso()).unwrap();
      } catch (error) {
        console.log('Arranque sin sesión o con error:', error.message || error);
      } finally {
        setBootFinalizado(true);
        const tiempoTranscurrido = Date.now() - tiempoInicio;
        const tiempoEspera = Math.max(0, 2000 - tiempoTranscurrido);
        setTimeout(() => {
          Animated.timing(fadeAnim, {
            toValue: 0, duration: 600, useNativeDriver: true,
          }).start(() => setMostrarAnimacion(false));
        }, tiempoEspera);
      }
    };
    inicializarApp();
  }, [dispatch]);

  const onLottieMontado = async () => {
    await SplashScreen.hideAsync();
  };

  return (
    <View style={{ flex: 1 }}>
      {bootFinalizado && <Navigation />}
      {mostrarAnimacion && (
        <Animated.View
          style={[
            styles.contenedorOverlay,
            {
              backgroundColor: colores.background,
              opacity: fadeAnim,
              position: bootFinalizado ? 'absolute' : 'relative',
            },
          ]}
          onLayout={onLottieMontado}
        >
          <LottieView
            source={require('../../assets/animacion-carga.json')}
            autoPlay
            loop
            style={styles.animacionEdificio}
          />
          <Text style={[styles.textoCargando, { color: colores.textTitle }]}>
            Cargando...
          </Text>
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  contenedorOverlay: { flex: 1, justifyContent: 'center', alignItems: 'center', top: 0, bottom: 0, left: 0, right: 0, zIndex: 9999 },
  animacionEdificio: { width: 280, height: 280 },
  textoCargando: { marginTop: 20, fontSize: 16, fontWeight: '600', letterSpacing: 1.5, textTransform: 'uppercase' },
});