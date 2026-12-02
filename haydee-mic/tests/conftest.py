import os
import sys
from pathlib import Path

DIRECTORIO_RAIZ = Path(__file__).resolve().parent.parent
if str(DIRECTORIO_RAIZ) not in sys.path:
    sys.path.insert(0, str(DIRECTORIO_RAIZ))

# main.py exige esta variable al importar; los tests no la necesitan real.
os.environ.setdefault("HAYDEE_API_KEY", "clave-ficticia-para-tests")