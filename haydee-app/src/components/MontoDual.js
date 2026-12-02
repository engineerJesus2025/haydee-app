import React, { memo } from 'react';
import { View, Text } from 'react-native';
import { useTema } from '../hooks/useTema';

const fmt = (n) => {
  const v = Number(n) || 0;
  return v.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

/**
 * Monto con conversión Bs. / USD.
 *
 * monedaPrincipal:
 *  - 'auto' → USD si hay montoUsd válido, sino Bs.
 *  - 'usd'  → fuerza USD (cae a Bs. si no hay montoUsd válido)
 *  - 'bs'   → siempre Bs. (comportamiento antiguo)
 *
 * disposicion:
 *  - 'vertical' → línea grande + secundaria (Bs. pequeño gris si USD es principal)
 *  - 'compacto' → una sola línea "principal · secundaria"
 */
const MontoDual = ({
  montoBs = 0,
  montoUsd = null,
  tasa = null,
  monedaBs = 'Bs.',
  monedaUsd = '$',
  colorPrincipal,
  colorSecundario,
  tamanioPrincipal = 32,
  tamanioSecundario = 13,
  disposicion = 'vertical',
  mostrarTasa = false,
  monedaPrincipal = 'auto',
}) => {
  const { colores } = useTema();
  const colorP = colorPrincipal ?? colores.text;
  const colorS = colorSecundario ?? colores.textPlaceholder;

  const tieneUsd = montoUsd != null && !isNaN(montoUsd);
  const mostrarT = mostrarTasa && tasa != null && !isNaN(tasa) && tasa > 0;
  const usarUsdPrimario = tieneUsd && monedaPrincipal !== 'bs';

  // ── compacto ─────────────────────────────────────────────
  if (disposicion === 'compacto') {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap' }}>
        <Text style={{ fontSize: tamanioSecundario, fontWeight: '700', color: colorP }}>
          {usarUsdPrimario
            ? `${monedaUsd} ${fmt(montoUsd)}`
            : `${monedaBs} ${fmt(montoBs)}`}
        </Text>
        {usarUsdPrimario ? (
          <Text style={{ fontSize: tamanioSecundario - 1, color: colorS, marginLeft: 6 }}>
            · {monedaBs} {fmt(montoBs)}
          </Text>
        ) : tieneUsd ? (
          <Text style={{ fontSize: tamanioSecundario - 1, color: colorS, marginLeft: 6 }}>
            · {monedaUsd} {fmt(montoUsd)}
          </Text>
        ) : null}
      </View>
    );
  }

  // ── USD principal ($ grande, Bs. pequeño gris) ───────────
  if (usarUsdPrimario) {
    return (
      <View style={{ flexShrink: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', flexShrink: 1 }}>
          <Text style={{ fontSize: tamanioPrincipal * 0.55, fontWeight: '600', color: colorP, marginRight: 6 }}>
            {monedaUsd}
          </Text>
          <Text
            style={{
              fontSize: tamanioPrincipal,
              fontWeight: '800',
              color: colorP,
              letterSpacing: -0.5,
              flexShrink: 1,
            }}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.55}
          >
            {fmt(montoUsd)}
          </Text>
        </View>

        <Text
          style={{ fontSize: tamanioSecundario, color: colorS, fontWeight: '500', marginTop: 2 }}
          numberOfLines={1}
        >
          {monedaBs} {fmt(montoBs)}
        </Text>

        {mostrarT && (
          <Text style={{ fontSize: tamanioSecundario - 2, color: colorS, marginTop: 1 }}>
            · Tasa {fmt(tasa)}
          </Text>
        )}
      </View>
    );
  }

  // ── Bs. principal (fallback) ─────────────────────────────
  return (
    <View style={{ flexShrink: 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', flexShrink: 1 }}>
        <Text style={{ fontSize: tamanioPrincipal * 0.55, fontWeight: '600', color: colorP, marginRight: 6 }}>
          {monedaBs}
        </Text>
        <Text
          style={{
            fontSize: tamanioPrincipal,
            fontWeight: '800',
            color: colorP,
            letterSpacing: -0.5,
            flexShrink: 1,
          }}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.55}
        >
          {fmt(montoBs)}
        </Text>
      </View>

      {(tieneUsd || mostrarT) && (
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 2, flexWrap: 'wrap' }}>
          {tieneUsd && (
            <Text style={{ fontSize: tamanioSecundario, color: colorS, fontWeight: '600' }}>
              ≈ {monedaUsd} {fmt(montoUsd)}
            </Text>
          )}
          {mostrarT && (
            <Text style={{ fontSize: tamanioSecundario - 2, color: colorS, marginLeft: tieneUsd ? 8 : 0 }}>
              · Tasa {fmt(tasa)}
            </Text>
          )}
        </View>
      )}
    </View>
  );
};

export default memo(MontoDual);