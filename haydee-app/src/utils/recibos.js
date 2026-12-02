import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';

/**
 * Guarda un PDF (recibido como base64) en el cache del dispositivo
 */
export const guardarYAbrirPDF = async (pdfBase64, nombreArchivo) => {
  if (!pdfBase64) throw new Error('El PDF vino vacío.');

  const uri = `${FileSystem.cacheDirectory}${nombreArchivo}`;
  await FileSystem.writeAsStringAsync(uri, pdfBase64, { encoding: 'base64' });

  const puedeCompartir = await Sharing.isAvailableAsync();
  if (!puedeCompartir) {
    return { uri, compartido: false };
  }

  await Sharing.shareAsync(uri, {
    mimeType: 'application/pdf',
    dialogTitle: 'Enviar recibo',
    UTI: 'com.adobe.pdf',
  });

  return { uri, compartido: true };
};