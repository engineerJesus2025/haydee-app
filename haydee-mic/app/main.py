import asyncio
import json
import logging
import os
import tempfile
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager

from pathlib import Path
from fastapi import BackgroundTasks, FastAPI, File, Form, Header, HTTPException, UploadFile

import app.selector_campos as selector_campos
from app.auditoria import calcular_hash_sha256, registrar_auditoria
from app.detector_fraude import evaluar_riesgo_comprobante
from app.motor_ocr import ejecutar_pipeline_ocr
from app.control_version_modelos import cargar_modelo_activo
from app.configuracion import DIR_DATASET, DIR_MODELOS

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass


logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("main")

# Si API_KEY_SECRETA fuera None y llegara un request sin header X-API-Key,
# la comparación (None == None) permitiría el acceso indebido.
API_KEY_SECRETA = os.getenv("HAYDEE_API_KEY")
if not API_KEY_SECRETA:
    raise RuntimeError(
        "\n"
        "═══ FALTA HAYDEE_API_KEY ═══\n"
        "  LOCAL:\n"
        "    cp .env.example .env   # y edita el valor\n"
        "  HF SPACES:\n"
        "    Settings → Variables and secrets → New secret\n"
        "    Name: HAYDEE_API_KEY  |  Value: tu clave\n"
        "════════════════════════════\n"
    )

# Executor dedicado a OCR (CPU-bound, fuera del event loop principal).
# max_workers=1 serializa el OCR para ajustarse a 1 vCPU en HF Spaces free.
OCR_MAX_WORKERS = int(os.getenv("HAYDEE_OCR_MAX_WORKERS", "1"))
OCR_TIMEOUT_SEGUNDOS = float(os.getenv("HAYDEE_OCR_TIMEOUT_S", "60"))
_OCR_EXECUTOR = ThreadPoolExecutor(
    max_workers=OCR_MAX_WORKERS,
    thread_name_prefix="ocr",
)


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("=== Iniciando microservicio OCR Haydee ===")
    try:
        selector_campos.mostrar_configuracion()
    except Exception as error:
        logger.warning(f"[RERANKER] {error}")

    # Precarga opcional del modelo EasyOCR en memoria
    if os.getenv("HAYDEE_PRELOAD_OCR", "1") == "1":
        try:
            from app import motor_ocr
            motor_ocr._get_reader()
            logger.info("[OCR] EasyOCR precargado")
        except Exception as error:
            logger.warning(f"[OCR] No se pudo precargar: {error}")

    yield

    logger.info("[SHUTDOWN] Deteniendo executor OCR...")
    _OCR_EXECUTOR.shutdown(wait=False, cancel_futures=True)


app = FastAPI(lifespan=lifespan)


def _ejecutar_ocr_y_limpiar_temporal(ruta_temporal: str) -> dict:
    """Ejecuta el pipeline OCR y garantiza el borrado del archivo temporal.
    El hilo dueño del archivo lo elimina para que el handler async pueda
    aplicar timeout sin dejar archivos huérfanos ni corromper la lectura.
    """
    try:
        return ejecutar_pipeline_ocr(ruta_temporal)
    finally:
        try:
            if os.path.exists(ruta_temporal):
                os.remove(ruta_temporal)
        except OSError as error:
            logger.warning(f"[TEMP] No se pudo borrar {ruta_temporal}: {error}")


@app.post("/v1/ocr")
async def procesar_comprobante(
    file: UploadFile = File(...),
    contexto: str | None = Form(None),
    x_api_key: str = Header(None, alias="X-API-Key"),
):
    if x_api_key != API_KEY_SECRETA:
        raise HTTPException(status_code=401, detail="No autorizado. API Key inválida.")

    contenido = await file.read()
    hash_imagen = calcular_hash_sha256(contenido)

    # Se usa NamedTemporaryFile para evitar colisiones entre peticiones
    # concurrentes que suban archivos con el mismo nombre (ej. "comprobante.jpg").
    with tempfile.NamedTemporaryFile(suffix=".img", delete=False) as archivo_temporal:
        archivo_temporal.write(contenido)
        ruta_temporal = archivo_temporal.name

    # Se delega el OCR al ThreadPoolExecutor para no bloquear el event loop
    # y permitir que /health responda aunque /v1/ocr esté saturado.
    loop = asyncio.get_running_loop()
    try:
        resultado = await asyncio.wait_for(
            loop.run_in_executor(
                _OCR_EXECUTOR,
                _ejecutar_ocr_y_limpiar_temporal,
                ruta_temporal,
            ),
            timeout=OCR_TIMEOUT_SEGUNDOS,
        )
    except asyncio.TimeoutError:
        logger.warning(f"[TIMEOUT] OCR excedió {OCR_TIMEOUT_SEGUNDOS}s para {file.filename}")
        raise HTTPException(
            status_code=504,
            detail=(
                f"Timeout procesando comprobante (>{OCR_TIMEOUT_SEGUNDOS}s). "
                "Reintente en unos segundos o use entrada manual."
            ),
        )

    # Un JSON de contexto malformado se ignora para no provocar un error 500
    try:
        contexto_condominio = json.loads(contexto) if contexto else {}
    except json.JSONDecodeError:
        logger.warning(f"[CONTEXTO] JSON inválido recibido ({file.filename}), se ignora")
        contexto_condominio = {}

    resultado["analisis_fraude"] = evaluar_riesgo_comprobante(
        resultado["datos"],
        resultado["metadatos"],
        contexto_condominio,
    )
    resultado["metadatos"]["hash_imagen"] = hash_imagen

    info_modelos = cargar_modelo_activo()
    resultado["metadatos"]["modelo_version"] = info_modelos.get("version_global") or "baseline"
    resultado["metadatos"]["modelos_activos"] = {
        campo: datos.get("version")
        for campo, datos in info_modelos.get("campo_modelos", {}).items()
    }

    configuracion_actual = (
        getattr(selector_campos, "CONFIGURACION_SELECCION", None)
        or getattr(selector_campos, "CONFIGURACION_POR_DEFECTO", {})
    )
    registrar_auditoria(
        hash_imagen,
        file.filename or "unknown",
        resultado,
        configuracion_actual,
    )

    return resultado


@app.post("/v1/reentrenar", status_code=202)
async def reentrenar_modelos(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    version: str | None = Form(None),
    force_promote: bool = Form(False),
    x_api_key: str = Header(None, alias="X-API-Key"),
):
    if x_api_key != API_KEY_SECRETA:
        raise HTTPException(status_code=401, detail="No autorizado. API Key inválida.")

    if _LOCK_REENTRENAMIENTO.locked():
        raise HTTPException(
            status_code=409,
            detail="Ya existe un proceso de reentrenamiento en ejecución.",
        )

    if not (file.filename or "").lower().endswith(".zip"):
        raise HTTPException(status_code=400, detail="Se requiere un archivo .zip válido.")

    contenido = await file.read()
    if not contenido:
        raise HTTPException(status_code=400, detail="El archivo ZIP está vacío.")

    with tempfile.NamedTemporaryFile(suffix=".zip", delete=False) as tmp_zip:
        tmp_zip.write(contenido)
        ruta_zip = Path(tmp_zip.name)

    version_efectiva = version or calcular_version_trimestral()
    background_tasks.add_task(
        ejecutar_reentrenamiento_desde_zip,
        ruta_zip,
        version_efectiva,
        force_promote,
    )

    return {
        "estatus": "iniciado",
        "mensaje": "Paquete recibido. Reentrenamiento iniciado en segundo plano.",
        "version": version_efectiva,
        "consultar_en": "/v1/reentrenar/estado",
    }


@app.get("/v1/reentrenar/estado")
async def estado_reentrenamiento(
    x_api_key: str = Header(None, alias="X-API-Key"),
):
    if x_api_key != API_KEY_SECRETA:
        raise HTTPException(status_code=401, detail="No autorizado. API Key inválida.")

    return obtener_estado_reentrenamiento()


@app.get("/v1/modelos/evolucion")
async def evolucion_modelos(
    x_api_key: str = Header(None, alias="X-API-Key"),
):
    if x_api_key != API_KEY_SECRETA:
        raise HTTPException(status_code=401, detail="No autorizado. API Key inválida.")

    activo = cargar_modelo_activo()

    # Tamaño actual del corpus acumulado
    total_imagenes_corpus = 0
    ruta_dataset = DIR_DATASET / "dataset_entrenamiento.json"
    if ruta_dataset.exists():
        try:
            ds = json.loads(ruta_dataset.read_text(encoding="utf-8"))
            total_imagenes_corpus = len(ds.get("imagenes", {}))
        except Exception:
            pass

    # Historial cronológico de ciclos champion/challenger
    historial = []
    ruta_historial = DIR_MODELOS / "historial_promociones.jsonl"
    if ruta_historial.exists():
        with ruta_historial.open(encoding="utf-8") as f:
            for linea in f:
                if linea.strip():
                    historial.append(json.loads(linea))

    return {
        "version_global_activa": activo.get("version_global") or "baseline",
        "ultima_actualizacion": activo.get("fecha_actualizacion"),
        "corpus_imagenes_acumuladas": total_imagenes_corpus,
        "modelos_en_produccion": activo.get("campo_modelos", {}),
        "historial_evaluaciones": historial[-20:],  # Últimas 20 evaluaciones
    }


@app.get("/health")
async def health():
    return {"status": "ok"}