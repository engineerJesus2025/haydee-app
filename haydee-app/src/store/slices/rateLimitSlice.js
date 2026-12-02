import { createSlice } from '@reduxjs/toolkit';

const initialState = {
  activo: false,
  permanente: false,
  expiracionMs: null,
};

const rateLimitSlice = createSlice({
  name: 'rateLimit',
  initialState,
  reducers: {
    activar(state, action) {
      const { segundos, permanente } = action.payload || {};
      state.activo = true;
      state.permanente = !!permanente;
      state.expiracionMs = permanente
        ? null
        : Date.now() + Math.max(1, Number(segundos) || 60) * 1000;

      console.log('[rateLimitSlice.activar]', action.payload);
    },
    desactivar() {
      return initialState;
    },
  },
});

export const { activar, desactivar } = rateLimitSlice.actions;
export default rateLimitSlice.reducer;