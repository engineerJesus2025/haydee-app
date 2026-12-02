import { useState, useEffect, useCallback } from 'react';
import { handshakeService } from '../servicios/handshakeService';

export default function useHandshake({ autoIniciar = true } = {}) {
  const [snapshot, setSnapshot] = useState({
    estado: handshakeService.estado,
    llaveLista: handshakeService.llaveLista,
  });

  useEffect(() => {
    return handshakeService.suscribir(setSnapshot);
  }, []);

  useEffect(() => {
    if (autoIniciar) handshakeService.iniciar().catch(() => {});
  }, [autoIniciar]);

  const reintentarManual = useCallback(() => handshakeService.iniciar(true), []);

  return {
    llaveLista: snapshot.llaveLista,
    estadoConexion: snapshot.estado,
    reintentarManual,
  };
}