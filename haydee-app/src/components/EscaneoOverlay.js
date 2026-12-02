import React, { useState, useEffect, useRef } from 'react';
import { View, StyleSheet } from 'react-native';
import LottieView from 'lottie-react-native';

const ANIMACION_IA  = require('../../assets/escaner_ia_animacion.json');
const ANIMACION_DOC = require('../../assets/leyendo_imagen_animacion.json');
const MARGEN_MS = 500;

export default function EscaneoOverlay({ visible, width = 200, height = 200 }) {
  const [fase, setFase] = useState('ia');
  const [sessionKey, setSessionKey] = useState(0);
  const [prevVisible, setPrevVisible] = useState(visible);
  const timeoutRef = useRef(null);

  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (visible) {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
      setFase('ia');
      setSessionKey(k => k + 1);
    }
  }

  // Limpieza al desmontar
  useEffect(() => {
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  if (!visible) return null;

  const handleFinish = () => {
    timeoutRef.current = setTimeout(() => {
      setFase('doc');
      timeoutRef.current = null;
    }, MARGEN_MS);
  };

  return (
    <View style={[styles.container, { width, height }]} pointerEvents="none">
      <View style={styles.tinte} />

      {fase === 'ia' ? (
        <LottieView
          key={`ia-${sessionKey}`}
          source={ANIMACION_IA}
          autoPlay
          loop={false}
          onAnimationFinish={handleFinish}
          style={{ width, height }}
          resizeMode="cover"
          renderMode="software"
        />
      ) : (
        <LottieView
          key={`doc-${sessionKey}`}
          source={ANIMACION_DOC}
          autoPlay
          loop
          style={{ width, height }}
          resizeMode="cover"
          renderMode="software"
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { position: 'absolute', top: 0, left: 0, borderRadius: 12, overflow: 'hidden' },
  tinte: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.35)' },
});