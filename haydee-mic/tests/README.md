# Tests — Microservicio OCR Haydee

Tests de regresión para el pipeline OCR y el detector de fraude.
**No requieren OCR, `.pkl`, ni red** — solo regex y heurísticas. Corren en ~1 s.

## Instalación

```bash
pip install pytest

# Desde la raíz del proyecto
pytest tests/ -v