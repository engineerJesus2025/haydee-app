import cv2


def aplicar_filtro_otsu(ruta_origen: str, ruta_destino: str) -> bool:
    """
    Para capturas digitales nítidas de cualquier banco.
    Elimina fondos de color mediante umbralización global de Otsu y deja el texto definido.
    """
    try:
        imagen = cv2.imread(ruta_origen, cv2.IMREAD_GRAYSCALE)
        if imagen is None:
            return False

        # Umbralización global de Otsu
        _, imagen_final = cv2.threshold(imagen, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)

        cv2.imwrite(ruta_destino, imagen_final)
        return True
    except Exception as error:
        print(f"Error en filtro Otsu: {error}")
        return False


def aplicar_filtro_adaptativo(ruta_origen: str, ruta_destino: str) -> bool:
    """
    Para fotografías de recibos físicos o con sombras.
    Calcula el umbral por bloques grandes y aplica un filtro de mediana
    para eliminar el ruido puntual del fondo.
    """
    try:
        imagen = cv2.imread(ruta_origen, cv2.IMREAD_GRAYSCALE)
        if imagen is None:
            return False

        # Suavizado Gaussiano inicial
        imagen_suave = cv2.GaussianBlur(imagen, (5, 5), 0)

        # Umbralización adaptativa con ventana de bloque amplia
        imagen_binaria = cv2.adaptiveThreshold(
            imagen_suave,
            255,
            cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
            cv2.THRESH_BINARY,
            41,
            5,
        )

        # Filtro de mediana (kernel 3x3) para borrar imperfecciones aisladas sin deformar caracteres
        imagen_limpia = cv2.medianBlur(imagen_binaria, 3)

        cv2.imwrite(ruta_destino, imagen_limpia)
        return True
    except Exception as error:
        print(f"Error en filtro adaptativo: {error}")
        return False