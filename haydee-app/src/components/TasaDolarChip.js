import React from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator } from 'react-native';
import Icon from 'react-native-vector-icons/Ionicons';
import { useTema } from '../hooks/useTema';

export default function TasaDolarChip({ tasa, onRefresh = null, refreshing = false }) {
  const { colores } = useTema();

  if (!tasa || tasa <= 0) return null;

  return (
    <View style={{
      flexDirection: 'row',
      alignItems: 'center',
      marginBottom: 2,
      paddingVertical: 8,
      paddingHorizontal: 16,
      borderRadius: 10,
      backgroundColor: colores.card,
      borderWidth: 1,
      borderColor: colores.border,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.05,
      shadowRadius: 4,
      elevation: 2,
      gap: 14,
    }}>
      {/* Ícono con círculo de fondo */}
      <View style={{
        width: 42,
        height: 42,
        borderRadius: 21,
        backgroundColor: (colores.primario || '#3498db') + '15',
        justifyContent: 'center',
        alignItems: 'center',
      }}>
        <Icon name="cash-outline" size={22} color={colores.primario || '#3498db'} />
      </View>

      {/* Textos */}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{
          fontSize: 11,
          fontWeight: '700',
          color: colores.textPlaceholder,
          textTransform: 'uppercase',
          letterSpacing: 0.6,
        }}>
          Tasa BCV
        </Text>
        <Text style={{
          fontSize: 20,
          fontWeight: '800',
          color: colores.text,
          marginTop: 2,
          letterSpacing: -0.3,
        }}>
          Bs. {tasa.toFixed(2)}
          <Text style={{
            fontSize: 13,
            fontWeight: '600',
            color: colores.textPlaceholder,
          }}>
            {' '}/ $
          </Text>
        </Text>
      </View>

      {/* Botón refresh */}
      {onRefresh && (
        <TouchableOpacity
          onPress={onRefresh}
          disabled={refreshing}
          style={{
            padding: 10,
            borderRadius: 10,
            backgroundColor: (colores.primario || '#3498db') + '10',
          }}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          {refreshing ? (
            <ActivityIndicator size="small" color={colores.primario || '#3498db'} />
          ) : (
            <Icon name="refresh-outline" size={20} color={colores.primario || '#3498db'} />
          )}
        </TouchableOpacity>
      )}
    </View>
  );
}