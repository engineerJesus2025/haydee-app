import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { criptografiaMovil } from '../utils/criptografiaMovil';

const URL_BASE = process.env.EXPO_PUBLIC_URL_BASE;
const MAX_INTENTOS = 3;
const ESPERA_REINTENTO_MS = 2000;
const TIMEOUT_MS = 5000;

/**
 * Usa `axios` directo (NO `clienteApi`) para evitar dependencia circular,
 * porque `clienteApi` lo importará para delegar el retry del 403.
 */
class HandshakeService {
  constructor() {
    this.estado = 'inicial';        // 'inicial' | 'conectando' | 'reintentando' | 'conectado' | 'fallo'
    this.llaveLista = false;
    this._promesaEnCurso = null;
    this._suscriptores = new Set();
  }

  // ── Observabilidad ────────────────────────────────────────
  suscribir(callback) {
    this._suscriptores.add(callback);
    callback(this._snapshot());
    return () => this._suscriptores.delete(callback);
  }

  _snapshot() {
    return { estado: this.estado, llaveLista: this.llaveLista };
  }

  _notificar() {
    const snap = this._snapshot();
    this._suscriptores.forEach(cb => cb(snap));
  }

  _setEstado(estado, llaveLista) {
    this.estado = estado;
    if (llaveLista !== undefined) this.llaveLista = llaveLista;
    this._notificar();
  }

  // ── Ejecución ─────────────────────────────────────────────
  async iniciar(forzar = false) {
    // Idempotente: si ya hay llave y no se fuerza, no hace nada
    if (this.llaveLista && !forzar) return true;
    // Coalescing: si ya hay uno en curso, todos esperan al mismo
    if (this._promesaEnCurso) return this._promesaEnCurso;

    this._promesaEnCurso = this._ejecutar();
    try {
      return await this._promesaEnCurso;
    } finally {
      this._promesaEnCurso = null;
    }
  }

  async _ejecutar() {
    for (let intento = 1; intento <= MAX_INTENTOS; intento++) {
      try {
        this._setEstado(intento === 1 ? 'conectando' : 'reintentando');

        const dispositivoId = await criptografiaMovil.getDispositivoId();
        const respuesta = await axios.get(`${URL_BASE}/api/index.php`, {
          params: { endpoint: 'handshake' },
          headers: { 'X-Dispositivo-Id': dispositivoId },
          timeout: TIMEOUT_MS,
        });

        if (respuesta.data?.estatus && respuesta.data.public_key) {
          criptografiaMovil.setLlavePublica(respuesta.data.public_key);
          this._setEstado('conectado', true);
          this._sincronizarTasaDolar(); // fire & forget
          return true;
        }
        throw new Error('Respuesta de handshake inválida');
      } catch (error) {
        console.warn(`[Handshake] Intento ${intento}/${MAX_INTENTOS}:`, error.message);
        if (intento === MAX_INTENTOS) {
          this._setEstado('fallo', false);
          throw error;
        }
        await new Promise(r => setTimeout(r, ESPERA_REINTENTO_MS));
      }
    }
  }

  // ── DolarAPI (tercero, sin cifrado) ───────────────────────
  async _sincronizarTasaDolar() {
    try {
      const fechaGuardada = await AsyncStorage.getItem('fecha_tasa_dolar');
      const hoy = new Date().toDateString();
      if (fechaGuardada && new Date(fechaGuardada).toDateString() === hoy) return;

      const respuesta = await fetch('https://ve.dolarapi.com/v1/dolares/oficial');
      if (!respuesta.ok) throw new Error('DolarAPI no responde');
      const data = await respuesta.json();

      await AsyncStorage.setItem('fecha_tasa_dolar', data.fechaActualizacion);
      await AsyncStorage.setItem('tasa_dolar', data.promedio.toFixed(2).toString());
    } catch (error) {
      console.warn('[DolarAPI] silencioso:', error.message);
    }
  }
}

export const handshakeService = new HandshakeService();