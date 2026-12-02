import React, { useCallback } from 'react';
import { View, Text, StyleSheet, Modal, ActivityIndicator } from 'react-native';

import HeaderPrincipal from '../components/HeaderPrincipal';
import PagoCard from '../components/PagoCard';
import ModalDetalles from '../components/ModalDetalles';
import ResumenFinancieroCard from '../components/ResumenFinancieroCard';
import ModalFormularioPago from '../components/ModalFormularioPago';
import ModalEstadoCuenta from '../components/ModalEstadoCuenta';
import ListaRefrescable from '../components/ListaRefrescable';
import BotonRegistrar from '../components/BotonRegistrar';
import CargandoOverlay from '../components/CargandoOverlay';
import SkeletonCard from '../components/SkeletonCard';
import SelectorMesAnio from '../components/SelectorMesAnio';
import VistaError from '../components/VistaError';
import BannerPagosPendientes from '../components/BannerPagosPendientes';

import { useTema } from './../hooks/useTema';
import { usePagos } from '../hooks/usePagos';
import { usePermisos } from '../hooks/usePermisos';

export default function PagosScreen() {
  const { colores } = useTema();
  const estilosPagos = getEstilosPagos(colores);

  const {
    listaPagos, loading, error, totalDeuda, listaDeudas, 
    modalPagoVisible, modalEdicionVisible, modalEstadoCuentaVisible,
    cargandoDetalle, pagoSeleccionado, pagoAEditar,
    setModalPagoVisible, setModalEstadoCuentaVisible,
    abrirDetalles, cerrarDetalles, abrirEdicion, cerrarEdicion,
    obtenerPagos, handleAprobar, handleRechazar, handleEliminar,
    mesFiltro, anioFiltro, cambiarFiltroFecha, periodosDisponibles,
    procesandoEstado, eliminando, inicializando, tasa, handleGenerarRecibo, generandoRecibo,
  } = usePagos();

  const { esAdmin, puedeModificarPagos } = usePermisos();

  const estaCargando = loading || inicializando;
  const totalDeudaUsd = tasa > 0 ? totalDeuda / tasa : null;

  const renderHeader = () => {
    const tienePagosPendientes = listaPagos.some(p => p.estado.toUpperCase() === 'PENDIENTE');

    return (
      <View style={{ paddingBottom: 5 }}>
        <ResumenFinancieroCard
          monto={totalDeuda}
          montoUsd={totalDeudaUsd}
          tasa={tasa}
          titulo={esAdmin ? "Deuda de los Apartamentos" : "Tu Deuda Pendiente"}
          moneda="Bs."
          tipo="deuda"
          onAccion={() => setModalEstadoCuentaVisible(true)}
          textoAccion="Ver Estado"
          cargando={estaCargando}
        />

        {!esAdmin && tienePagosPendientes && (
          <BannerPagosPendientes visible={!esAdmin && tienePagosPendientes} />
        )}

        <Text style={[estilosPagos.title, { marginTop: 15, marginBottom: 10, paddingHorizontal: 0 }]}>
          Historial de Pagos
        </Text>

        <SelectorMesAnio
          periodosDisponibles={periodosDisponibles}
          mesActual={mesFiltro}
          anioActual={anioFiltro}
          onCambiarMes={(m, a) => cambiarFiltroFecha(m, a)}
        />

        {estaCargando && (
          <View style={{ paddingTop: 10 }}>
            <SkeletonCard tipo="pago" />
            <SkeletonCard tipo="pago" />
            <SkeletonCard tipo="pago" />
          </View>
        )}
      </View>
    );
  };

  const ALTURA_HEADER = 200;
  const ALTURA_ITEM = 150;

  const elGetItemLayout = useCallback((data, index) => ({
    length: ALTURA_ITEM,
    offset: (ALTURA_ITEM * index) + ALTURA_HEADER,
    index,
  }), []);

  return (
    <View style={{ flex: 1, backgroundColor: colores.background }}>
      <HeaderPrincipal />

      <View style={[estilosPagos.mainContentContainer, { flex: 1, paddingHorizontal: 0, paddingVertical: 0, padding: 0 }]}>

        {error ? (
          <VistaError mensaje={error} onRetry={() => obtenerPagos(true)} />
        ) : (
          <ListaRefrescable
            data={estaCargando ? [] : listaPagos}
            keyExtractor={(item) => item.id.toString()}
            cargando={estaCargando && listaPagos.length > 0}
            onRefresh={() => obtenerPagos(true)}
            ListHeaderComponent={renderHeader()}
            cargandoInicial={estaCargando && listaPagos.length === 0}
            renderItem={({ item }) => (
              <PagoCard pago={item} onPressDetalles={abrirDetalles} tasa={tasa} />
            )}
            mensajeVacio="No hay pagos registrados este mes."
            getItemLayout={elGetItemLayout}
          />
        )}
      </View>

      <BotonRegistrar
        puedeRegistrar={puedeModificarPagos}
        modalAbrir={() => setModalPagoVisible(true)}
      />

      <ModalDetalles
        visible={modalEstadoCuentaVisible === false && modalEdicionVisible === false && pagoSeleccionado !== null}
        onClose={cerrarDetalles}
        titulo="Detalles del Pago"
        tasa={tasa}
        datos={pagoSeleccionado}
        campos={[
          { key: 'estado', label: 'Estado' },
          { key: 'monto', label: 'Monto Total' },
          { key: 'mensualidad', label: 'Mensualidad' },
          { key: 'apartamento', label: 'Apartamento' },
          { key: 'fecha', label: 'Fecha de registro', formato: 'fecha_legible' },
          { key: 'observacion', label: 'Observación' }
        ]}
        mostrarImagen={true}
        esAdmin={esAdmin}
        puedeEditar={pagoSeleccionado?.puede_editar ?? null}
        puedeEliminar={pagoSeleccionado?.puede_eliminar ?? null}
        onAprobar={handleAprobar}
        onRechazar={handleRechazar}
        onEditar={abrirEdicion}
        onEliminar={handleEliminar}
        procesando={procesandoEstado}
        eliminando={eliminando}
        onGenerarRecibo={handleGenerarRecibo}
        generandoRecibo={generandoRecibo}
        labelEditar="Editar pago"
        labelEliminar="Anular pago"
      />

      {/* CREAR */}
      <ModalFormularioPago
        visible={modalPagoVisible}
        onClose={() => setModalPagoVisible(false)}
        modo="crear"
      />

      {/* EDITAR */}
      <ModalFormularioPago
        visible={modalEdicionVisible}
        onClose={(exito) => cerrarEdicion(exito === true)}
        modo="editar"
        pagoAEditar={pagoAEditar}
      />

      <ModalEstadoCuenta
        visible={modalEstadoCuentaVisible}
        onClose={() => setModalEstadoCuentaVisible(false)}
        totalDeuda={totalDeuda}
        totalDeudaUsd={totalDeudaUsd}
        listaDeudas={listaDeudas}
        moneda="Bs."
        tasa={tasa}
      />

      <Modal transparent visible={generandoRecibo} animationType="fade" statusBarTranslucent>
        <View style={estilosPagos.overlayCarga}>
          <View style={[estilosPagos.cajaCarga, { backgroundColor: colores.card }]}>
            <ActivityIndicator size="large" color={colores.primario || '#3498db'} />
            <Text style={[estilosPagos.textoCarga, { color: colores.textTitle }]}>
              Generando recibo PDF...
            </Text>
          </View>
        </View>
      </Modal>

      <CargandoOverlay visible={cargandoDetalle} mensaje="Obteniendo recibo..." />
    </View>
  );
}

const getEstilosPagos = (colores) => StyleSheet.create({
  mainContentContainer: { flex: 1, backgroundColor: colores.background },
  title: { fontSize: 24, fontWeight: '700', color: colores.textTitle, marginBottom: 16, paddingHorizontal: 4 },
  overlayCarga: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  cajaCarga: {
    paddingVertical: 24,
    paddingHorizontal: 32,
    borderRadius: 16,
    alignItems: 'center',
    gap: 12,
    elevation: 6,
  },
  textoCarga: {
    fontSize: 15,
    fontWeight: '600',
  },
});