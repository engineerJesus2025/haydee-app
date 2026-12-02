<?php
/**
 * Panel de análisis OCR
 */
$mostrarCandidatos = $mostrarCandidatos ?? false;
?>
<div id="ocr_analisis_panel" class="d-none mb-3">

    <div id="ocr_banner_confianza" class="alert alert-warning d-none mb-2 py-2">
        <i class="bi bi-exclamation-triangle-fill me-2"></i>
        <span id="ocr_banner_confianza_texto" class="small fw-semibold"></span>
    </div>

    <div id="ocr_analisis_fraude" class="card mb-2 d-none border-danger-subtle">
        <div class="card-body py-3">
            <div class="d-flex justify-content-between align-items-center mb-2">
                <h6 class="mb-0 small fw-bold">
                    <i class="bi bi-shield-shaded me-1 text-primary"></i>Análisis de seguridad
                </h6>
                <span id="ocr_riesgo_badge"></span>
            </div>
            <div class="mb-2">
                <div class="d-flex justify-content-between small text-body-secondary mb-1">
                    <span>Nivel de riesgo</span>
                    <span id="ocr_riesgo_score">0%</span>
                </div>
                <div class="progress" style="height: 6px;">
                    <div id="ocr_riesgo_progress" class="progress-bar" role="progressbar"
                         style="width: 0%;" aria-valuemin="0" aria-valuemax="100"></div>
                </div>
            </div>
            <div id="ocr_alertas_container" class="d-none mt-3">
                <h6 class="small text-body-secondary fw-bold mb-2">
                    <i class="bi bi-list-check me-1"></i>Alertas detectadas
                </h6>
                <ul id="ocr_alertas_list" class="list-unstyled mb-0"></ul>
            </div>
            <div id="ocr_checkbox_container" class="form-check mt-3 d-none">
                <input type="checkbox" class="form-check-input" id="ocr_confirmar_alertas">
                <label class="form-check-label fw-semibold small" for="ocr_confirmar_alertas">
                    Revisé las alertas y confirmo el registro
                </label>
            </div>
        </div>
    </div>

    <?php if ($mostrarCandidatos): ?>
    <div id="ocr_candidatos_container" class="card mb-2 d-none border-info-subtle">
        <div class="card-body py-3">
            <label for="ocr_candidatos_select" class="form-label small fw-bold mb-2">
                <i class="bi bi-people me-1 text-info"></i>Múltiples apartamentos coinciden — seleccione el correcto
            </label>
            <select id="ocr_candidatos_select" class="form-select form-select-sm">
                <option value="">Seleccione un apartamento</option>
            </select>
        </div>
    </div>
    <?php endif; ?>

    <div id="ocr_advertencias_container" class="d-none small text-body-secondary">
        <ul id="ocr_advertencias_list" class="list-unstyled mb-0"></ul>
    </div>

</div>