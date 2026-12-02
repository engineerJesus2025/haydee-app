"""
Catálogo de bancos venezolanos.
"""

CATALOGO_BANCOS: dict[str, dict] = {
    "0102": {
        "nombre": "Banco de Venezuela",
        "alias": ["banco de venezuela", "bdv", "pagomóvilbdv", "pagomovilbdv"],
    },
    "0104": {
        "nombre": "Banco Venezolano de Crédito",
        "alias": ["banco venezolano de crédito", "banco venezolano de credito", "bvc"],
    },
    "0105": {
        "nombre": "Banco Mercantil",
        "alias": ["mercantil", "tpago", "banco mercantil"],
    },
    "0108": {
        "nombre": "BBVA Provincial",
        "alias": ["provincial", "bbva provincial", "bbva", "dinero rápido", "dinero rapido"],
    },
    "0114": {
        "nombre": "Bancaribe",
        "alias": ["bancaribe"],
    },
    "0115": {
        "nombre": "Banco Exterior",
        "alias": ["banco exterior", "exterior"],
    },
    "0134": {
        "nombre": "Banesco",
        "alias": ["banesco"],
    },
    "0151": {
        "nombre": "Banco Fondo Común (BFC)",
        "alias": ["fondo común", "fondo comun", "bfc"],
    },
    "0163": {
        "nombre": "Banco del Tesoro",
        "alias": ["banco del tesoro", "tesoro"],
    },
    "0168": {
        "nombre": "Bancrecer",
        "alias": ["bancrecer"],
    },
    "0172": {
        "nombre": "Bancamiga",
        "alias": ["bancamiga", "bgncamiga", "bencamiga", "bancarniga", "bancariga"],
    },
    "0175": {
        "nombre": "Banco Bicentenario / BDT",
        "alias": [
            "bicentenario",
            "banco bicentenario",
            "banco digital de los trabajadores",
            "bdt",
        ],
    },
    "0191": {
        "nombre": "Banco Nacional de Crédito (BNC)",
        "alias": [
            "banco nacional de crédito",
            "banco nacional de credito",
            "bnc",
            "ahorro naranja bnc",
        ],
    },
}

# Codigos validos (usado como set para búsquedas O(1))
CODIGOS_BANCOS: set[str] = set(CATALOGO_BANCOS.keys())

# Alias por codigo (usado por motor_ocr y generar_candidatos)
ALIAS_POR_CODIGO: dict[str, list[str]] = {
    codigo: datos["alias"] for codigo, datos in CATALOGO_BANCOS.items()
}

# Codigos que el generador incluye como distractores negativos
# (bancos inexistentes que el modelo debe aprender a descartar)
CODIGOS_BANCO_INEXISTENTES: list[str] = ["0197", "0198", "0199"]