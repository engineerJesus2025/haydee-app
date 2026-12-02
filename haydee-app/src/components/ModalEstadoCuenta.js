import React, { useMemo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useTema } from '../hooks/useTema';
import Icon from 'react-native-vector-icons/Ionicons';

import ModalGeneral from './ModalGeneral';
import CustomBoton from './CustomBoton';
import MontoDual from './MontoDual';
import { formatearMesAnio } from '../utils/dateUtils';

export default function ModalEstadoCuenta({
  visible,
  onClose,
  totalDeuda,
  totalDeudaUsd = null,
  listaDeudas = [],
  moneda = 'Bs.',
  tasa = null,
}) {
  const { colores } = useTema();

  const deudasAgrupadas = useMemo(() => {
    return listaDeudas.reduce((acc, item) => {
      const apto = item.nro_apartamento || 'Sin asignar';
      if (!acc[apto]) acc[apto] = { total: 0, items: [] };
      acc[apto].items.push(item);
      acc[apto].total += parseFloat(item.pendiente) || 0;
      return acc;
    }, {});
  }, [listaDeudas]);

  const usdFrom = (bs, usdValue) => {
    if (usdValue != null) return parseFloat(usdValue);
    return tasa > 0 ? bs / tasa : null;
  };

  const totalDeudaNum = parseFloat(totalDeuda) || 0;

  const BotonesFooter = (
    <CustomBoton
      titulo="Cerrar Detalles"
      evento={onClose}
      icono={{ nombre: 'close-circle-outline', color: '#fff' }}
      estilos={{ backgroundColor: '#95a5a6' }}
      fuente={16}
    />
  );

  return (
    <ModalGeneral
      visible={visible}
      onClose={onClose}
      titulo="Estado de Cuenta"
      iconoHeader={{ name: 'receipt-outline', color: '#E1E1F7' }}
      footer={BotonesFooter}
      esFormulario={false}
    >
      {/* Resumen global */}
      <View style={[styles.resumenCaja, { backgroundColor: colores.card }]}>
        <Text style={styles.resumenTexto}>Deuda Global Pendiente</Text>
        <View style={{ alignItems: 'center', marginTop: 4 }}>
          <MontoDual
            montoBs={totalDeudaNum}
            montoUsd={usdFrom(totalDeudaNum, totalDeudaUsd)}
            tasa={tasa}
            monedaBs={moneda}
            monedaUsd="$"
            colorPrincipal={colores.error || '#e74c3c'}
            colorSecundario={colores.textPlaceholder}
            tamanioPrincipal={30}
            tamanioSecundario={13}
            disposicion="vertical"
            monedaPrincipal="auto"
            mostrarTasa={tasa != null && tasa > 0}
          />
        </View>
      </View>

      <Text style={[styles.tituloDesglose, { color: colores.textTitle }]}>
        Desglose por Apartamento
      </Text>

      {Object.entries(deudasAgrupadas).map(([apto, data]) => {
        const totalAptoBs = data.total;
        const totalAptoUsd = tasa > 0 ? totalAptoBs / tasa : null;

        return (
          <View
            key={apto}
            style={[styles.tarjetaApto, { backgroundColor: colores.card, borderColor: colores.border }]}
          >
            <View style={[styles.headerApto, { borderBottomColor: colores.border }]}>
              <View style={styles.headerIzquierda}>
                <Icon name="business-outline" size={20} color={colores.primario} />
                <Text style={[styles.textoApto, { color: colores.textTitle }]}>Apto {apto}</Text>
              </View>
              <View style={{ alignItems: 'flex-end', flexShrink: 0, maxWidth: '50%' }}>
                <MontoDual
                  montoBs={totalAptoBs}
                  montoUsd={totalAptoUsd}
                  monedaBs={moneda}
                  monedaUsd="$"
                  colorPrincipal={colores.error || '#e74c3c'}
                  colorSecundario={colores.textPlaceholder}
                  tamanioPrincipal={16}
                  tamanioSecundario={10}
                  disposicion="vertical"
                  monedaPrincipal="auto"
                />
              </View>
            </View>

            {data.items.map((item, index) => {
              const montoOriginal = parseFloat(item.monto_original) || 0;
              const pendiente = parseFloat(item.pendiente) || 0;
              const pendienteUsd = item.pendiente_usd != null
                ? parseFloat(item.pendiente_usd)
                : tasa > 0
                ? pendiente / tasa
                : null;
              const tieneAbono = pendiente < montoOriginal;
              const esUltimo = index === data.items.length - 1;
              const abonoBs = montoOriginal - pendiente;

              return (
                <View
                  key={item.id_mensualidad}
                  style={[
                    styles.itemDeuda,
                    !esUltimo && { borderBottomWidth: 1, borderBottomColor: colores.border + '50' },
                  ]}
                >
                  <View style={styles.itemInfo}>
                    <Text style={[styles.itemConcepto, { color: colores.text }]}>
                      {formatearMesAnio(item.mes, item.anio)}
                    </Text>
                    {tieneAbono && (
                      <Text style={[styles.itemAbono, { color: colores.success || '#27ae60' }]}>
                        (Abonó {moneda} {abonoBs.toFixed(2)})
                      </Text>
                    )}
                  </View>

                  <View style={styles.itemMontosDer}>
                    <MontoDual
                      montoBs={pendiente}
                      montoUsd={pendienteUsd}
                      monedaBs={moneda}
                      monedaUsd="$"
                      colorPrincipal={colores.textTitle}
                      colorSecundario={colores.textPlaceholder}
                      disposicion="compacto"
                      tamanioSecundario={14}
                      monedaPrincipal="auto"
                    />
                    {tieneAbono && (
                      <Text style={[styles.itemMontoOriginal, { color: colores.textPlaceholder }]}>
                        de {moneda} {montoOriginal.toFixed(2)}
                      </Text>
                    )}
                  </View>
                </View>
              );
            })}
          </View>
        );
      })}

      {listaDeudas.length === 0 && (
        <Text style={{ textAlign: 'center', marginTop: 20, fontSize: 16, color: colores.success || '#27ae60' }}>
          ¡Todo está al día! No hay deudas registradas.
        </Text>
      )}

      <View style={styles.infoContainer}>
        <Icon name="information-circle-outline" size={20} color={colores.textPlaceholder} />
        <Text style={[styles.infoTexto, { color: colores.textPlaceholder }]}>
          Si alguno de estos montos ya fue cancelado, por favor repórtalo en el botón "+" de la pantalla principal de Pagos.
        </Text>
      </View>
    </ModalGeneral>
  );
}

const styles = StyleSheet.create({
  resumenCaja: { padding: 20, borderRadius: 12, alignItems: 'center', marginBottom: 20, elevation: 2, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.1, shadowRadius: 2 },
  resumenTexto: { fontSize: 14, color: '#7f8c8d', marginBottom: 5, textTransform: 'uppercase', letterSpacing: 0.5 },
  tituloDesglose: { fontSize: 18, fontWeight: '700', marginBottom: 12, marginLeft: 4 },
  tarjetaApto: { borderWidth: 1, borderRadius: 12, marginBottom: 16, overflow: 'hidden' },
  headerApto: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 12, backgroundColor: 'rgba(0,0,0,0.02)', borderBottomWidth: 1, gap: 8 },
  headerIzquierda: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  textoApto: { fontSize: 16, fontWeight: 'bold' },
  itemDeuda: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 14, gap: 8 },
  itemInfo: { flex: 1, paddingRight: 10, minWidth: 0 },
  itemConcepto: { fontSize: 15, fontWeight: '600', textTransform: 'capitalize' },
  itemAbono: { fontSize: 12, marginTop: 2, fontWeight: '500' },
  itemMontosDer: { alignItems: 'flex-end', flexShrink: 0 },
  itemMontoOriginal: { fontSize: 12, marginTop: 2 },
  infoContainer: { flexDirection: 'row', marginTop: 10, padding: 15, backgroundColor: 'rgba(0,0,0,0.03)', borderRadius: 10, alignItems: 'center' },
  infoTexto: { flex: 1, marginLeft: 10, fontSize: 13, lineHeight: 18 },
});