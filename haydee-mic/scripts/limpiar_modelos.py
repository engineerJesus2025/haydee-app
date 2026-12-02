"""Mueve a modelos/historico/ los .pkl versionados que NO están activos.

Ejecutar después de cada reentreno, antes del git commit.
"""
import json
import shutil
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))

from app.configuracion import ARCHIVO_MODELO_ACTIVO, DIR_MODELOS

DIR_HISTORICO = DIR_MODELOS / "historico"
DIR_HISTORICO.mkdir(exist_ok=True)

# Recolectar todos los .pkl referenciados (activos + fallback)
data = json.loads(ARCHIVO_MODELO_ACTIVO.read_text())
activos = {
    entry["archivo"].split("/")[-1]           # solo el nombre, sin path
    for entry in data.get("campo_modelos", {}).values()
    if entry.get("archivo")
}

# Fallback: los que apunta reranker_config.json
from app.selector_campos import CONFIGURACION_SELECCION
for cfg in CONFIGURACION_SELECCION.values():
    if cfg.get("modelo"):
        activos.add(cfg["modelo"])

# Mover a historico/ los versionados que NO estén activos
movidos = []
for pkl in DIR_MODELOS.glob("modelo_*_v[0-9]*.pkl"):
    if pkl.name in activos:
        continue
    destino = DIR_HISTORICO / pkl.name
    shutil.move(str(pkl), str(destino))
    movidos.append(pkl.name)

if movidos:
    print(f"Movidos a historico/: {len(movidos)} archivos")
    for m in movidos:
        print(f"  {m}")
else:
    print("Nada que archivar.")