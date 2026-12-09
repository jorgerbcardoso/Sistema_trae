<?php
ini_set('display_errors', '0');
error_reporting(E_ALL & ~E_DEPRECATED);
ini_set('log_errors', '1');
ini_set('memory_limit', '512M');
set_time_limit(0);

while (ob_get_level()) ob_end_clean();
ob_start();

$exportStage = 'bootstrap';
register_shutdown_function(static function () use (&$exportStage): void {
    $error = error_get_last();
    if (!$error || !in_array($error['type'], [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR, E_USER_ERROR], true)) {
        return;
    }
    error_log(sprintf(
        '[exportar_relatorio_carregamentos][%s] Fatal: %s em %s:%d',
        $exportStage,
        $error['message'] ?? 'erro desconhecido',
        $error['file'] ?? 'arquivo desconhecido',
        (int)($error['line'] ?? 0)
    ));
    while (ob_get_level()) ob_end_clean();
    if (!headers_sent()) {
        http_response_code(500);
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode(['success' => false, 'message' => 'Não foi possível gerar a planilha.']);
    }
});

require_once __DIR__ . '/../../config.php';
set_exception_handler(static function (Throwable $e) use (&$exportStage): void {
    error_log(sprintf(
        '[exportar_relatorio_carregamentos][%s] %s em %s:%d',
        $exportStage,
        $e->getMessage(),
        $e->getFile(),
        $e->getLine()
    ));
    while (ob_get_level()) ob_end_clean();
    if (!headers_sent()) header('Content-Type: application/json; charset=utf-8');
    http_response_code(500);
    echo json_encode(['success' => false, 'message' => 'Não foi possível gerar a planilha.']);
    exit;
});

require_once __DIR__ . '/../../config/phpspreadsheet_loader.php';
require_once __DIR__ . '/relatorio_carregamentos_query.php';

use PhpOffice\PhpSpreadsheet\Spreadsheet;
use PhpOffice\PhpSpreadsheet\Writer\Xlsx;
use PhpOffice\PhpSpreadsheet\Style\Alignment;
use PhpOffice\PhpSpreadsheet\Style\Border;
use PhpOffice\PhpSpreadsheet\Style\Fill;
use PhpOffice\PhpSpreadsheet\Worksheet\Drawing;

$exportStage = 'validacao';
handleOptionsRequest();
validateRequestMethod('POST');

$auth = authenticateAndGetUser();
$domain = strtoupper(trim((string)($auth['domain'] ?? '')));
if (!preg_match('/^[A-Z0-9_]+$/', $domain)) {
    respondJson(['success' => false, 'message' => 'Domínio inválido.']);
}
$input = getRequestInput();
$currentUser = getCurrentUser();
$unidadeUsuario = strtoupper(trim((string)($currentUser['unidade_atual'] ?? $currentUser['unidade'] ?? '')));
$isMtz = $unidadeUsuario === 'MTZ';
if ($unidadeUsuario === '') {
    respondJson(['success' => false, 'message' => 'Unidade do usuário não identificada.'], 403);
}

$parseDate = static function ($value): ?DateTimeImmutable {
    $value = trim((string)$value);
    if ($value === '') return null;
    $date = DateTimeImmutable::createFromFormat('!Y-m-d', $value);
    $errors = DateTimeImmutable::getLastErrors();
    if (!$date || ($errors && ($errors['warning_count'] > 0 || $errors['error_count'] > 0))) return null;
    return $date->format('Y-m-d') === $value ? $date : null;
};
$today = new DateTimeImmutable('today');
$inclusaoDeRaw = trim((string)($input['inclusao_de'] ?? ''));
$inclusaoAteRaw = trim((string)($input['inclusao_ate'] ?? ''));
$inclusaoDe = $inclusaoDeRaw === '' ? $today->modify('-29 days') : $parseDate($inclusaoDeRaw);
$inclusaoAte = $inclusaoAteRaw === '' ? $today : $parseDate($inclusaoAteRaw);
$finalizacaoDe = $parseDate($input['finalizacao_de'] ?? '');
$finalizacaoAte = $parseDate($input['finalizacao_ate'] ?? '');
if (!$inclusaoDe || !$inclusaoAte || $inclusaoAte < $inclusaoDe || $inclusaoDe->diff($inclusaoAte)->days + 1 > 90) {
    respondJson(['success' => false, 'message' => 'O período de inclusão deve ter no máximo 90 dias.']);
}
if (((string)($input['finalizacao_de'] ?? '') !== '' || (string)($input['finalizacao_ate'] ?? '') !== '')
    && (!$finalizacaoDe || !$finalizacaoAte || $finalizacaoAte < $finalizacaoDe || $finalizacaoDe->diff($finalizacaoAte)->days + 1 > 90)) {
    respondJson(['success' => false, 'message' => 'O período de finalização deve ser completo e ter no máximo 90 dias.']);
}

$statusInput = (string)($input['status'] ?? 'Todos');
$ordemImpressaInput = (string)($input['ordem_impressa'] ?? 'Todos');
$tipoCarregamentoInput = (string)($input['tipo_carregamento'] ?? 'Todos');
$tempoMinRaw = array_key_exists('tempo_min', $input) ? trim((string)$input['tempo_min']) : '0';
$tempoMaxRaw = array_key_exists('tempo_max', $input) ? trim((string)$input['tempo_max']) : '9999';
if (($tempoMinRaw !== '' && !is_numeric($tempoMinRaw)) || ($tempoMaxRaw !== '' && !is_numeric($tempoMaxRaw))) {
    respondJson(['success' => false, 'message' => 'Informe limites de tempo válidos.']);
}
$filters = [
    'inclusao_de' => $inclusaoDe->format('Y-m-d'),
    'inclusao_ate' => $inclusaoAte->format('Y-m-d'),
    'finalizacao_de' => $finalizacaoDe ? $finalizacaoDe->format('Y-m-d') : '',
    'finalizacao_ate' => $finalizacaoAte ? $finalizacaoAte->format('Y-m-d') : '',
    'unidade' => $isMtz ? strtoupper(trim((string)($input['unidade'] ?? ''))) : $unidadeUsuario,
    'placa' => strtoupper(trim((string)($input['placa'] ?? ''))),
    'cnpj_proprietario' => preg_replace('/\D+/', '', (string)($input['cnpj_proprietario'] ?? '')),
    'status' => in_array($statusInput, ['Todos', 'Simulado', 'Iniciado', 'Finalizado'], true) ? $statusInput : 'Todos',
    'ordem_impressa' => in_array($ordemImpressaInput, ['Todos', 'Sim', 'Não'], true) ? $ordemImpressaInput : 'Todos',
    'tipo_carregamento' => in_array($tipoCarregamentoInput, ['Todos', 'T', 'E'], true) ? $tipoCarregamentoInput : 'Todos',
    'tempo_min' => $tempoMinRaw === '' ? '' : max(0, (float)$tempoMinRaw),
    'tempo_max' => $tempoMaxRaw === '' ? '' : max(0, (float)$tempoMaxRaw),
];
if ($filters['tempo_min'] !== '' && $filters['tempo_max'] !== '' && $filters['tempo_min'] > $filters['tempo_max']) {
    respondJson(['success' => false, 'message' => 'O tempo mínimo não pode ser maior que o máximo.']);
}

$exportStage = 'consulta';
$conn = connect();

// Se os registros já vieram do frontend (tela), reaproveita-os e evita nova consulta ao banco.
$providedRows = $input['rows'] ?? null;
$rowsData = [];
if (is_array($providedRows)) {
    foreach ($providedRows as $r) {
        if (is_array($r) || is_object($r)) {
            $rowsData[] = (array)$r;
        }
    }
} else {
    $built = relatorio_carregamentos_build_query($conn, $domain, $filters);
    $res = sql(
        "SELECT * FROM ({$built['sql']}) r
         ORDER BY " . relatorio_carregamentos_sort_sql('inclusao', 'desc'),
        $built['params'],
        $conn
    );
    if (!$res) {
        $sqlError = $conn ? pg_last_error($conn) : 'Conexão com o banco indisponível.';
        error_log('[exportar_relatorio_carregamentos][consulta] ' . $sqlError);
        respondJson(['success' => false, 'message' => 'Erro ao consultar carregamentos para exportação.']);
    }
    while ($row = pg_fetch_assoc($res)) {
        $rowsData[] = $row;
    }
}

$exportStage = 'montagem';
$spreadsheet = new Spreadsheet();
$sheet = $spreadsheet->getActiveSheet();
$sheet->setTitle('Relatório');
$spreadsheet->getDefaultStyle()->getFont()->setName('Calibri')->setSize(10);
$headers = [
    'Unidade', 'Seq. Carregamento', 'Placa', 'Status', 'Tipo',
    'Inclusão', 'Finalização', 'Destinos', 'Proprietário',
    'Peso Real (kg)', 'Peso Cálculo (kg)', 'Cubagem (m³)',
    'Frete Disponível (R$)', 'Vlr NF (R$)', 'Vlr Frete (R$)',
    'Volumes', 'CT-es', 'Ordem Impressa', 'Tempo (h)',
];
$widths = [10, 17, 13, 14, 16, 19, 19, 28, 28, 16, 19, 15, 22, 17, 18, 12, 10, 16, 16];
$lastCol = \PhpOffice\PhpSpreadsheet\Cell\Coordinate::stringFromColumnIndex(count($headers));
$lastColIndex = \PhpOffice\PhpSpreadsheet\Cell\Coordinate::columnIndexFromString($lastCol);
$headerRightCol = \PhpOffice\PhpSpreadsheet\Cell\Coordinate::stringFromColumnIndex($lastColIndex - 1);
$columnWidthsPx = array_map(static fn($width) => (int)round(($width * 7) + 5), $widths);
foreach ($widths as $index => $width) {
    $column = \PhpOffice\PhpSpreadsheet\Cell\Coordinate::stringFromColumnIndex($index + 1);
    $sheet->getColumnDimension($column)->setWidth($width);
}

$sheet->mergeCells("C1:{$headerRightCol}2");
$sheet->setCellValue('C1', 'RELATÓRIO DE CARREGAMENTOS');
$sheet->mergeCells("C3:{$headerRightCol}3");
$sheet->setCellValue('C3', 'Sistema de Gestão');
$sheet->mergeCells("C4:{$headerRightCol}4");
$sheet->setCellValue('C4', 'Inclusão: ' . $inclusaoDe->format('d/m/Y') . ' a ' . $inclusaoAte->format('d/m/Y'));
$sheet->mergeCells("C5:{$headerRightCol}5");
$sheet->setCellValue(
    'C5',
    'Finalização: ' . ($finalizacaoDe && $finalizacaoAte
        ? $finalizacaoDe->format('d/m/Y') . ' a ' . $finalizacaoAte->format('d/m/Y')
        : 'Todos')
);
$sheet->mergeCells("C6:{$headerRightCol}6");
$sheet->setCellValue('C6', 'Gerado em: ' . date('d/m/Y H:i'));
$sheet->getRowDimension(1)->setRowHeight(24);
$sheet->getRowDimension(2)->setRowHeight(18);
$sheet->getRowDimension(3)->setRowHeight(16);
$sheet->getRowDimension(4)->setRowHeight(18);
$sheet->getRowDimension(5)->setRowHeight(18);
$sheet->getRowDimension(6)->setRowHeight(18);
$sheet->getStyle("C1:{$headerRightCol}2")->applyFromArray([
    'font' => ['bold' => true, 'size' => 14, 'color' => ['rgb' => '000000']],
    'alignment' => ['horizontal' => Alignment::HORIZONTAL_CENTER, 'vertical' => Alignment::VERTICAL_CENTER],
]);
$sheet->getStyle("C3:{$headerRightCol}6")->applyFromArray([
    'font' => ['size' => 9, 'color' => ['rgb' => '475569']],
    'alignment' => ['horizontal' => Alignment::HORIZONTAL_CENTER, 'vertical' => Alignment::VERTICAL_CENTER],
]);

$exportStage = 'logo';
$logoPrestoUrl = 'https://webpresto.com.br/images/logo_rel.png';
$logoEmpresaUrl = '';
try {
    $resLogoEmpresa = sql(
        "SELECT COALESCE(logo_light, '') AS logo_light
         FROM domains
         WHERE UPPER(domain) = UPPER($1)
         LIMIT 1",
        [$domain],
        $conn
    );
    if ($resLogoEmpresa && pg_num_rows($resLogoEmpresa) > 0) {
        $rowLogoEmpresa = pg_fetch_assoc($resLogoEmpresa);
        $logoEmpresaUrl = trim((string)($rowLogoEmpresa['logo_light'] ?? ''));
    }
} catch (Throwable $e) {
    error_log('[exportar_relatorio_carregamentos][logo_empresa] ' . $e->getMessage());
}
if ($logoEmpresaUrl !== '' && stripos($logoEmpresaUrl, 'http') !== 0) {
    $host = $_SERVER['HTTP_HOST'] ?? 'webpresto.com.br';
    $logoEmpresaUrl = "https://{$host}/" . ltrim($logoEmpresaUrl, '/');
}
$logoEmpresaPath = strtolower((string)(parse_url($logoEmpresaUrl, PHP_URL_PATH) ?: $logoEmpresaUrl));
$logoPrestoPath = strtolower((string)(parse_url($logoPrestoUrl, PHP_URL_PATH) ?: $logoPrestoUrl));
if ($logoEmpresaPath === $logoPrestoPath || basename($logoEmpresaPath) === 'logo_rel.png') {
    $logoEmpresaUrl = '';
}
if ($domain === 'ACV' && $logoEmpresaUrl === '') {
    $logoEmpresaUrl = 'https://www.webpresto.com.br/images/logos_clientes/aceville.png';
}

$logoTempFiles = [];
$attachHeaderLogo = static function (
    string $url,
    string $name,
    string $coordinate,
    int $height,
    int $offsetX,
    int $offsetY,
    bool $alignToLastColumn = false
) use ($sheet, $columnWidthsPx, &$logoTempFiles): void {
    $logoContext = stream_context_create(['http' => ['timeout' => 2]]);
    $imageData = @file_get_contents($url, false, $logoContext);
    if (!is_string($imageData) || $imageData === '') return;

    $imageInfo = @getimagesizefromstring($imageData);
    if (!is_array($imageInfo) || empty($imageInfo[0]) || empty($imageInfo[1])) return;
    switch ((int)($imageInfo[2] ?? 0)) {
        case IMAGETYPE_JPEG:
            $extension = '.jpg';
            break;
        case IMAGETYPE_GIF:
            $extension = '.gif';
            break;
        case IMAGETYPE_PNG:
            $extension = '.png';
            break;
        default:
            return;
    }

    $tmpBase = tempnam(sys_get_temp_dir(), 'presto_relatorio_logo_');
    if ($tmpBase === false) return;
    $tmpImage = $tmpBase . $extension;
    @unlink($tmpBase);
    if (@file_put_contents($tmpImage, $imageData) === false) return;

    try {
        $drawing = new Drawing();
        $drawing->setName($name);
        $drawing->setPath($tmpImage);
        $drawing->setHeight($height);
        if ($alignToLastColumn) {
            $naturalWidthPx = ((int)$imageInfo[0] * $height) / (int)$imageInfo[1];
            $targetLeftPx = max(0, (int)round(array_sum($columnWidthsPx) - $naturalWidthPx));
            $columnStartPx = 0;
            foreach ($columnWidthsPx as $index => $columnWidthPx) {
                if ($targetLeftPx < $columnStartPx + $columnWidthPx || $index === count($columnWidthsPx) - 1) {
                    $coordinate = \PhpOffice\PhpSpreadsheet\Cell\Coordinate::stringFromColumnIndex($index + 1) . '1';
                    $offsetX = max(0, $targetLeftPx - $columnStartPx);
                    break;
                }
                $columnStartPx += $columnWidthPx;
            }
        }
        $drawing->setCoordinates($coordinate);
        $drawing->setOffsetX($offsetX);
        $drawing->setOffsetY($offsetY);
        $drawing->setWorksheet($sheet);
        $logoTempFiles[] = $tmpImage;
    } catch (Throwable $e) {
        @unlink($tmpImage);
        error_log('[exportar_relatorio_carregamentos][logo] ' . $e->getMessage());
    }
};

if ($logoEmpresaUrl !== '') {
    $attachHeaderLogo($logoEmpresaUrl, 'Logo da transportadora', 'A1', 52, 8, 6);
}
if ($domain !== 'ACV') {
    $attachHeaderLogo($logoPrestoUrl, 'Logo Presto', $lastCol . '1', 50, 0, 3, true);
}

$headerRow = 8;
$sheet->fromArray($headers, null, "A{$headerRow}");
$sheet->getStyle("A{$headerRow}:{$lastCol}{$headerRow}")->applyFromArray([
    'font' => ['bold' => true, 'color' => ['rgb' => 'FFFFFF']],
    'fill' => ['fillType' => Fill::FILL_SOLID, 'startColor' => ['rgb' => '17365D']],
    'alignment' => ['horizontal' => Alignment::HORIZONTAL_CENTER, 'vertical' => Alignment::VERTICAL_CENTER, 'wrapText' => true],
    'borders' => ['allBorders' => ['borderStyle' => Border::BORDER_THIN, 'color' => ['rgb' => 'A6A6A6']]],
]);
$sheet->getRowDimension($headerRow)->setRowHeight(32);

$formatDate = static function ($date, $time = ''): string {
    $date = trim((string)$date);
    if ($date === '') return '';
    try {
        $dt = new DateTime($date);
        $time = trim((string)$time);
        if ($time !== '') {
            $parts = explode(':', $time);
            $dt->setTime((int)($parts[0] ?? 0), (int)($parts[1] ?? 0));
        }
        return $dt->format('d/m/Y H:i');
    } catch (Exception $e) {
        return $date;
    }
};
$rowIndex = $headerRow + 1;
$totals = ['peso_real' => 0, 'peso_calc' => 0, 'cubagem' => 0, 'frete_disponivel' => 0, 'vlr_merc' => 0, 'vlr_frete' => 0, 'volumes' => 0, 'total_ctes' => 0];
$exportStage = 'preenchimento';
foreach ($rowsData as $item) {
    $type = strtoupper(trim((string)($item['tipo_carregamento'] ?? '')));
    $values = [
        $item['unidade'] ?? '',
        (int)($item['seq_carregamento'] ?? 0),
        $item['placa'] ?? '',
        $item['status'] ?? '',
        $type === 'T' ? 'Transferência' : 'Entrega',
        $formatDate($item['inclusao'] ?? ''),
        $formatDate($item['finalizacao'] ?? '', $item['hora_finalizacao'] ?? ''),
        $item['destinos'] ?? '',
        $item['proprietario'] ?? '',
        parseNumeroBr($item['peso_real'] ?? 0),
        parseNumeroBr($item['peso_calc'] ?? 0),
        parseNumeroBr($item['cubagem'] ?? 0),
        parseMoedaBr($item['frete_disponivel'] ?? 0),
        parseMoedaBr($item['vlr_merc'] ?? 0),
        parseMoedaBr($item['vlr_frete'] ?? 0),
        (int)($item['volumes'] ?? 0),
        (int)($item['total_ctes'] ?? 0),
        in_array(($item['ordem_impressa'] ?? ''), ['t', '1'], true) ? 'Sim' : 'Não',
        round(parseNumeroBr($item['tempo_horas'] ?? 0), 2),
    ];
    $sheet->fromArray($values, null, "A{$rowIndex}", true);
    // Campos monetários usam parseMoedaBr (ponto = milhar); peso/cubagem usam parseNumeroBr.
    $moneyKeys = ['frete_disponivel' => 1, 'vlr_merc' => 1, 'vlr_frete' => 1];
    foreach ($totals as $key => $_) {
        $totals[$key] += isset($moneyKeys[$key]) ? parseMoedaBr($item[$key] ?? 0) : parseNumeroBr($item[$key] ?? 0);
    }
    $rowIndex++;
}

$dataEnd = max($headerRow + 1, $rowIndex - 1);
$totalRow = $rowIndex;
$sheet->setCellValue("A{$totalRow}", 'TOTAL');
$sheet->setCellValue("J{$totalRow}", $totals['peso_real']);
$sheet->setCellValue("K{$totalRow}", $totals['peso_calc']);
$sheet->setCellValue("L{$totalRow}", $totals['cubagem']);
$sheet->setCellValue("M{$totalRow}", $totals['frete_disponivel']);
$sheet->setCellValue("N{$totalRow}", $totals['vlr_merc']);
$sheet->setCellValue("O{$totalRow}", $totals['vlr_frete']);
$sheet->setCellValue("P{$totalRow}", $totals['volumes']);
$sheet->setCellValue("Q{$totalRow}", $totals['total_ctes']);
$sheet->getStyle("A{$totalRow}:{$lastCol}{$totalRow}")->applyFromArray([
    'font' => ['bold' => true, 'color' => ['rgb' => 'FFFFFF']],
    'fill' => ['fillType' => Fill::FILL_SOLID, 'startColor' => ['rgb' => '1F4E79']],
    'borders' => ['allBorders' => ['borderStyle' => Border::BORDER_THIN, 'color' => ['rgb' => 'A6A6A6']]],
]);
if ($dataEnd >= $headerRow + 1) {
    $sheet->getStyle("A" . ($headerRow + 1) . ":{$lastCol}{$dataEnd}")->applyFromArray([
        'borders' => ['allBorders' => ['borderStyle' => Border::BORDER_HAIR, 'color' => ['rgb' => 'D1D5DB']]],
        'alignment' => ['vertical' => Alignment::VERTICAL_CENTER],
    ]);
}
$sheet->getStyle("J" . ($headerRow + 1) . ":L{$totalRow}")->getNumberFormat()->setFormatCode('#,##0.000');
$sheet->getStyle("M" . ($headerRow + 1) . ":O{$totalRow}")->getNumberFormat()->setFormatCode('"R$" #,##0.00');
$sheet->getStyle("S" . ($headerRow + 1) . ":S{$dataEnd}")->getNumberFormat()->setFormatCode('#,##0.00');
$sheet->getStyle("J" . ($headerRow + 1) . ":S{$totalRow}")->getAlignment()->setHorizontal(Alignment::HORIZONTAL_RIGHT);
$sheet->setAutoFilter("A{$headerRow}:{$lastCol}{$dataEnd}");
$sheet->freezePane('A' . ($headerRow + 1));
$sheet->getStyle('A' . ($headerRow + 1) . ":{$lastCol}{$dataEnd}")->getAlignment()->setVertical(Alignment::VERTICAL_CENTER);

if (ob_get_length()) ob_end_clean();
header('Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
header('Content-Disposition: attachment; filename="relatorio_carregamentos_' . date('Ymd_His') . '.xlsx"');
header('Cache-Control: max-age=0');
$writer = new Xlsx($spreadsheet);
$exportStage = 'gravacao';
$writer->save('php://output');
foreach ($logoTempFiles as $tmpLogoFile) {
    @unlink($tmpLogoFile);
}
exit;
