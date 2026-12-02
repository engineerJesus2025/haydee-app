---
title: Haydee Ocr
emoji: 👁
colorFrom: pink
colorTo: red
sdk: docker
pinned: false
license: mit
---

# Haydee — Microservicio OCR de comprobantes de pago

Escanea comprobantes de Pago Móvil / transferencias venezolanas,
extrae los campos y evalúa riesgo de fraude.

## Endpoints
- `POST /v1/ocr` — recibe imagen + contexto, devuelve campos + análisis de fraude
- `GET  /health` — health check

## Auth
Header `X-API-Key` con el valor de `HAYDEE_API_KEY`.

## Estructura del proyecto
[tabla con app/, ml/, data/, modelos/, reportes/, tests/]

## Glosario
Ver `app/selector_campos.py` para términos como "candidato", "característica",
"modo solo_registrar" y "red_neuronal".