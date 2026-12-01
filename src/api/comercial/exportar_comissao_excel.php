<?php
/**
 * ============================================
 * API: COMERCIAL - EXPORTAR COMISSÃO (EXCEL)
 * ============================================
 * Gera a planilha de comissão do BI Comercial em .xlsx (PhpSpreadsheet),
 * com a logo da transportadora e a logo do Presto.
 *
 * POST (JSON)
 * - ini=YYYY-MM-DD   (início do período)
 * - fim=YYYY-MM-DD   (fim do período)
 * - login=xxxx       (opcional: filtra por vendedor)
 * - tp_frete=C|F     (opcional: CIF / FOB)
 * - tv=S|N           (opcional: filtra vendedores de tele-vendas)
 * - tipo=sintetica|analitica
 *     sintetica  → 1 aba com os totais por vendedor
 *     analitica  → 1 aba por vendedor, com os CT-es que compõem a comissão
 * ============================================
 */
use PhpOffice\PhpSpreadsheet\Spreadsheet;
use PhpOffice\PhpSpreadsheet\Writer\Xlsx;
use PhpOffice\PhpSpreadsheet\Style\Fill;
use PhpOffice\PhpSpreadsheet\Style\Border;
use PhpOffice\PhpSpreadsheet\Style\Alignment;
use PhpOffice\PhpSpreadsheet\Style\NumberFormat;
use PhpOffice\PhpSpreadsheet\Worksheet\Drawing;
use PhpOffice\PhpSpreadsheet\Shared\Date as ExcelDate;
use PhpOffice\PhpSpreadsheet\Cell\Coordinate;

ini_set('display_errors', '0');
error_reporting(0);
ini_set('memory_limit', '512M');
set_time_limit(0);

while (ob_get_level()) {
    ob_end_clean();
}
ob_start();

$exportFatalTratado = false;
register_shutdown_function(static function () use (&$exportFatalTratado): void {
    if ($exportFatalTratado) return;
    $erro = error_get_last();
    $tiposFatais = [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR, E_USER_ERROR, E_RECOVERABLE_ERROR];
    if (!$erro || !in_array($erro['type'], $tiposFatais, true)) return;

    error_log('[exportar_comissao_excel] Fatal PHP: ' . $erro['message'] . ' em ' . $erro['file'] . ':' . $erro['line']);
    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    if (!headers_sent()) {
        http_response_code(500);
        header('Content-Type: application/json; charset=utf-8');
    }
    echo json_encode([
        'success' => false,
        'message' => 'Não foi possível gerar a planilha Excel. Tente novamente.',
    ], JSON_UNESCAPED_UNICODE);
});

require_once __DIR__ . '/../config.php';

set_exception_handler(static function (Throwable $e) use (&$exportFatalTratado): void {
    $exportFatalTratado = true;
    error_log('[exportar_comissao_excel] ' . $e->getMessage());
    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    http_response_code(500);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode([
        'success' => false,
        'message' => 'Não foi possível gerar a planilha Excel. Tente novamente.',
        'detail' => $e->getMessage(),
    ], JSON_UNESCAPED_UNICODE);
    exit;
});

require_once '/var/www/html/sistema/api/config/phpspreadsheet_loader.php';

handleOptionsRequest();
validateRequestMethod('POST');

$auth = authenticateAndGetUser();
$domain = strtolower(trim((string)($auth['domain'] ?? '')));
if ($domain === '' || !preg_match('/^[a-z0-9_]+$/', $domain)) {
    respondJson(['success' => false, 'message' => 'Domínio inválido.'], 400);
}

$conn   = connect();
$tblCte = "{$domain}_cte";
$tblLiq = "{$domain}_cte_liq";
$tblCli = "{$domain}_cliente";
$tblVc  = "{$domain}_vendedor_cliente";
$tblVnd = "{$domain}_vendedor";

function excelColunaExiste(string $tabela, string $coluna): bool {
    global $conn;
    $r = sql(
        "SELECT 1 FROM information_schema.columns WHERE table_name = $1 AND column_name = $2 LIMIT 1",
        [$tabela, $coluna],
        $conn
    );
    return $r && pg_num_rows($r) > 0;
}

// ============================================
// PARÂMETROS
// ============================================
$input = getRequestInput();

$isDate = function (string $s): bool {
    return (bool)preg_match('/^\d{4}-\d{2}-\d{2}$/', $s);
};

$ini   = trim((string)($input['ini'] ?? ''));
$fim   = trim((string)($input['fim'] ?? ''));
$login = trim((string)($input['login'] ?? ''));
$tpFreteIn = strtoupper(trim((string)($input['tp_frete'] ?? '')));
$tvIn  = strtoupper(trim((string)($input['tv'] ?? '')));
$tipo  = strtolower(trim((string)($input['tipo'] ?? 'sintetica')));
if (!in_array($tipo, ['sintetica', 'analitica'], true)) {
    $tipo = 'sintetica';
}

if (!$isDate($ini) || !$isDate($fim)) {
    $ini = date('Y-m-01');
    $fim = date('Y-m-t');
}
if ($ini > $fim) {
    $tmp = $ini; $ini = $fim; $fim = $tmp;
}

// ============================================
// EXPRESSÕES (mesma regra do bi_comercial.php)
// ============================================
$liqHasData  = excelColunaExiste($tblLiq, 'data_liquidacao');
$vndHasFlags = excelColunaExiste($tblVnd, 'com_vend_desc_icms');
$vndHasTele  = excelColunaExiste($tblVnd, 'tele_vendas');

$cnpjVc  = "regexp_replace(COALESCE(vc.cnpj::text, ''), '\\\\D', '', 'g')";
$cnpjPag = "regexp_replace(COALESCE(cte.cnpj_pag::text, ''), '\\\\D', '', 'g')";
$cnpjCli = "regexp_replace(COALESCE(c.cnpj::text, ''), '\\\\D', '', 'g')";

$percExpr = "
    CASE
        WHEN vc.data_ini_conquista IS NOT NULL
             AND cte.data_emissao >= vc.data_ini_conquista
             AND (vc.data_fin_conquista IS NULL OR cte.data_emissao <= vc.data_fin_conquista)
            THEN vc.perc_conquista
        WHEN vc.data_ini_manutencao IS NOT NULL
             AND cte.data_emissao >= vc.data_ini_manutencao
             AND (vc.data_fin_manutencao IS NULL OR cte.data_emissao <= vc.data_fin_manutencao)
            THEN vc.perc_manutencao
        WHEN vc.data_ini_manutencao2 IS NOT NULL
             AND cte.data_emissao >= vc.data_ini_manutencao2
             AND (vc.data_fin_manutencao2 IS NULL OR cte.data_emissao <= vc.data_fin_manutencao2)
            THEN vc.perc_manutencao2
        ELSE NULL
    END";

$vndFlag = static function (string $col) use ($vndHasFlags): string {
    return $vndHasFlags ? "COALESCE(v.{$col}, FALSE)" : "FALSE";
};
$flagIcms = $vndFlag('com_vend_desc_icms');
$flagPis  = $vndFlag('com_vend_desc_pis_cofins');
$flagLiq  = $vndFlag('com_vend_apenas_liq');
$flagEntr = $vndFlag('com_vend_apenas_entr');

$baseFrete = "(COALESCE(cte.vlr_frete, 0)
    - CASE WHEN {$flagIcms} THEN COALESCE(cte.vlr_icms, 0) ELSE 0 END
    - CASE WHEN {$flagPis}  THEN COALESCE(cte.vlr_pis_cofins, 0) ELSE 0 END)";

$elig = "((NOT {$flagLiq}) OR EXISTS (SELECT 1 FROM {$tblLiq} l WHERE l.seq_cte = cte.seq_cte))
    AND ((NOT {$flagEntr}) OR cte.data_entrega IS NOT NULL)";

$baseCalcExpr  = "(CASE WHEN ({$elig}) AND ({$percExpr}) IS NOT NULL THEN {$baseFrete} ELSE 0 END)";
$comExpr       = "({$baseCalcExpr} * COALESCE({$percExpr}, 0) / 100.0)";
$compComissao  = "({$elig}) AND ({$percExpr}) IS NOT NULL";

// ============================================
// WHERE + PARÂMETROS
// ============================================
$whereParts = [
    "cte.status <> 'C'",
    "NOT (UPPER(BTRIM(COALESCE(cte.tp_documento, ''))) = 'PRES SERVICO'
          AND UPPER(BTRIM(COALESCE(cte.ser_cte, ''))) = '999')",
];
$params = [];
$p = 1;
$whereParts[] = "cte.data_emissao >= \${$p}"; $params[] = $ini; $p++;
$whereParts[] = "cte.data_emissao <= \${$p}"; $params[] = $fim; $p++;

if ($tpFreteIn === 'C' || $tpFreteIn === 'F') {
    $whereParts[] = "cte.tp_frete = \${$p}"; $params[] = $tpFreteIn; $p++;
}
if ($login !== '' && $login !== '__todos__') {
    $whereParts[] = "LOWER(vc.login) = LOWER(\${$p})"; $params[] = $login; $p++;
}
if ($vndHasTele && ($tvIn === 'S' || $tvIn === 'N')) {
    $whereParts[] = $tvIn === 'S'
        ? "COALESCE(v.tele_vendas, FALSE) = TRUE"
        : "COALESCE(v.tele_vendas, FALSE) = FALSE";
}
$whereSql = implode("\n        AND ", $whereParts);

$periodoTxt = date('d/m/Y', strtotime($ini)) . ' a ' . date('d/m/Y', strtotime($fim));
$filtrosTxt = [];
$filtrosTxt[] = 'Período: ' . $periodoTxt;
if ($login !== '' && $login !== '__todos__') $filtrosTxt[] = 'Vendedor: ' . $login;
if ($tpFreteIn === 'C' || $tpFreteIn === 'F') $filtrosTxt[] = 'Frete: ' . ($tpFreteIn === 'C' ? 'CIF' : 'FOB');
if ($tvIn === 'S' || $tvIn === 'N') $filtrosTxt[] = 'Tele-vendas: ' . ($tvIn === 'S' ? 'Sim' : 'Não');
$filtrosLinha = implode('   |   ', $filtrosTxt);

// ============================================
// CONSULTAS
// ============================================
// Vendedores comissionados (totais por vendedor).
$qVend = "WITH vincs AS (
        SELECT
            LOWER(vc.login) AS login,
            COALESCE(v.nome, vc.login) AS vendedor_nome,
            cte.seq_cte,
            COALESCE(cte.vlr_frete, 0) AS vlr_frete,
            {$baseCalcExpr} AS base_calculo,
            {$comExpr} AS comissao,
            ({$elig}) AS elegivel,
            ({$percExpr}) AS perc_com
        FROM {$tblCte} cte
        INNER JOIN {$tblVc} vc ON {$cnpjVc} = {$cnpjPag}
        LEFT  JOIN {$tblVnd} v ON LOWER(v.login) = LOWER(vc.login)
        WHERE {$whereSql}
    )
    SELECT
        login,
        MAX(vendedor_nome) AS nome,
        COUNT(DISTINCT seq_cte)::int AS ctes,
        COALESCE(SUM(vlr_frete), 0) AS frete,
        COALESCE(SUM(base_calculo), 0) AS base_calculo,
        COALESCE(SUM(comissao), 0) AS comissao
    FROM vincs
    WHERE login IS NOT NULL AND login <> '' AND elegivel AND perc_com IS NOT NULL
    GROUP BY login
    ORDER BY comissao DESC, frete DESC";

$rVend = sql($qVend, $params, $conn);
$vendedores = [];
if ($rVend) {
    while ($row = pg_fetch_assoc($rVend)) {
        $vendedores[] = [
            'login'        => (string)$row['login'],
            'nome'         => (string)$row['nome'],
            'ctes'         => (int)$row['ctes'],
            'frete'        => (float)$row['frete'],
            'base_calculo' => (float)$row['base_calculo'],
            'comissao'     => (float)$row['comissao'],
        ];
    }
}

if (empty($vendedores)) {
    if (ob_get_level()) { ob_end_clean(); }
    respondJson(['success' => false, 'message' => 'Nenhuma comissão encontrada para os filtros informados.'], 404);
}

// CT-es por vendedor (apenas na versão analítica).
$ctesPorVendedor = [];
if ($tipo === 'analitica') {
    $liqExpr = $liqHasData
        ? "(SELECT MAX(l.data_liquidacao) FROM {$tblLiq} l WHERE l.seq_cte = cte.seq_cte)"
        : "NULL";

    $qCtes = "
        SELECT
            LOWER(vc.login) AS login,
            COALESCE(c.nome, cte.nome_pag) AS cliente_nome,
            cte.ser_cte,
            cte.nro_cte,
            cte.tp_documento,
            cte.nfs,
            cte.data_emissao,
            cte.data_entrega,
            {$liqExpr} AS data_liquidacao,
            COALESCE(cte.peso_real, 0) AS peso_real,
            COALESCE(cte.vlr_merc, 0)  AS vlr_merc,
            COALESCE(cte.vlr_frete, 0) AS vlr_frete,
            {$baseCalcExpr} AS base_calculo,
            {$percExpr} AS perc_com,
            {$comExpr} AS comissao
        FROM {$tblCte} cte
        INNER JOIN {$tblVc} vc ON {$cnpjVc} = {$cnpjPag}
        LEFT  JOIN {$tblVnd} v ON LOWER(v.login) = LOWER(vc.login)
        LEFT  JOIN {$tblCli} c ON {$cnpjCli} = {$cnpjPag}
        WHERE {$whereSql}
          AND {$compComissao}
        ORDER BY login, cliente_nome, cte.ser_cte, cte.nro_cte";

    $rCtes = sql($qCtes, $params, $conn);
    if ($rCtes) {
        while ($row = pg_fetch_assoc($rCtes)) {
            $lg = (string)$row['login'];
            $nfs = trim((string)($row['nfs'] ?? ''));
            $nf  = $nfs !== '' ? trim(explode(',', $nfs)[0]) : '';
            $ctesPorVendedor[$lg][] = [
                'cliente_nome'    => (string)($row['cliente_nome'] ?? ''),
                'ser_cte'         => (string)($row['ser_cte'] ?? ''),
                'nro_cte'         => (int)($row['nro_cte'] ?? 0),
                'tp_documento'    => (string)($row['tp_documento'] ?? ''),
                'nf'              => $nf,
                'data_emissao'    => (string)($row['data_emissao'] ?? ''),
                'data_entrega'    => (string)($row['data_entrega'] ?? ''),
                'data_liquidacao' => (string)($row['data_liquidacao'] ?? ''),
                'peso_real'       => (float)($row['peso_real'] ?? 0),
                'vlr_merc'        => (float)($row['vlr_merc'] ?? 0),
                'vlr_frete'       => (float)($row['vlr_frete'] ?? 0),
                'base_calculo'    => (float)($row['base_calculo'] ?? 0),
                'perc_com'        => $row['perc_com'] !== null ? (float)$row['perc_com'] : null,
                'comissao'        => (float)($row['comissao'] ?? 0),
            ];
        }
    }
}

// ============================================
// LOGOS
// ============================================
$logoTranspUrl = '';
try {
    $resLogo = sql(
        "SELECT logo_light FROM domains WHERE domain = $1 LIMIT 1",
        [strtoupper($domain)],
        $conn
    );
    if ($resLogo && pg_num_rows($resLogo) > 0) {
        $rowLogo = pg_fetch_assoc($resLogo);
        $logoTranspUrl = trim((string)($rowLogo['logo_light'] ?? ''));
    }
} catch (Exception $e) {
    $logoTranspUrl = '';
}
if ($logoTranspUrl !== '' && stripos($logoTranspUrl, 'http') !== 0) {
    $host = $_SERVER['HTTP_HOST'] ?? 'webpresto.com.br';
    $logoTranspUrl = "https://{$host}/" . ltrim($logoTranspUrl, '/');
}
$logoPrestoUrl = 'https://webpresto.com.br/images/logo_rel.png';

function excelBaixarLogo(?string $url): ?string {
    if (!$url) return null;
    try {
        $bin = @file_get_contents($url);
        if ($bin === false || $bin === '') return null;
        $tmp = tempnam(sys_get_temp_dir(), 'logo_') . '.png';
        @file_put_contents($tmp, $bin);
        return is_file($tmp) ? $tmp : null;
    } catch (Exception $e) {
        return null;
    }
}
$logoTranspFile = excelBaixarLogo($logoTranspUrl !== '' ? $logoTranspUrl : null);
$logoPrestoFile = excelBaixarLogo($logoPrestoUrl);

// ============================================
// ESTILOS
// ============================================
$darkBlue = '1F4E79';
$lightBlue = 'D9E2F3';
$bgTotal = 'DDEBF7';
$gridBorder = 'A6A6A6';

$styleTitle = [
    'font' => ['bold' => true, 'size' => 14, 'color' => ['rgb' => '000000']],
    'alignment' => ['horizontal' => Alignment::HORIZONTAL_CENTER, 'vertical' => Alignment::VERTICAL_CENTER],
];
$styleSub = [
    'font' => ['italic' => true, 'size' => 9, 'color' => ['rgb' => '1F4E79']],
    'fill' => ['fillType' => Fill::FILL_SOLID, 'startColor' => ['rgb' => $lightBlue]],
    'alignment' => ['horizontal' => Alignment::HORIZONTAL_CENTER, 'vertical' => Alignment::VERTICAL_CENTER],
];
$styleHead = [
    'font' => ['bold' => true, 'size' => 10, 'color' => ['rgb' => 'FFFFFF']],
    'fill' => ['fillType' => Fill::FILL_SOLID, 'startColor' => ['rgb' => $darkBlue]],
    'alignment' => ['horizontal' => Alignment::HORIZONTAL_CENTER, 'vertical' => Alignment::VERTICAL_CENTER, 'wrapText' => true],
    'borders' => ['allBorders' => ['borderStyle' => Border::BORDER_THIN, 'color' => ['rgb' => $gridBorder]]],
];
$styleTotal = [
    'font' => ['bold' => true, 'size' => 10, 'color' => ['rgb' => '1F4E79']],
    'fill' => ['fillType' => Fill::FILL_SOLID, 'startColor' => ['rgb' => $bgTotal]],
    'borders' => ['allBorders' => ['borderStyle' => Border::BORDER_THIN, 'color' => ['rgb' => $gridBorder]]],
];
$styleGrid = [
    'borders' => ['allBorders' => ['borderStyle' => Border::BORDER_THIN, 'color' => ['rgb' => $gridBorder]]],
];

function excelColLetter(int $idx): string {
    return Coordinate::stringFromColumnIndex($idx);
}

// ============================================
// MONTAGEM
// ============================================
$spreadsheet = new Spreadsheet();
$spreadsheet->getDefaultStyle()->getFont()->setName('Calibri')->setSize(10);

/**
 * Desenha o cabeçalho (logos + título + filtros) e a linha de títulos das colunas.
 * Devolve o número da próxima linha livre (dados começam nela).
 */
function montarCabecalho($ws, string $titulo, string $filtrosLinha, array $cols, ?string $logoTranspFile, ?string $logoPrestoFile): int {
    global $styleTitle, $styleSub, $styleHead, $styleGrid;

    $lastIdx = count($cols);
    $lastLetter = excelColLetter($lastIdx);

    $ws->getDefaultRowDimension()->setRowHeight(15);
    $ws->getRowDimension(1)->setRowHeight(26);
    $ws->getRowDimension(2)->setRowHeight(18);
    $ws->getRowDimension(3)->setRowHeight(16);

    // Título centralizado (deixa a coluna A e a última livres para as logos).
    $titleStart = $lastIdx >= 3 ? 'C' : 'B';
    $titleEnd = excelColLetter(max(2, $lastIdx - 1));
    if ($titleStart !== $titleEnd) {
        $ws->mergeCells("{$titleStart}1:{$titleEnd}2");
    }
    $ws->setCellValue("{$titleStart}1", $titulo);
    $ws->getStyle("A1:{$lastLetter}2")->applyFromArray($styleGrid);
    $ws->getStyle("{$titleStart}1:{$titleEnd}2")->applyFromArray($styleTitle);

    // Faixa de filtros / período.
    $ws->mergeCells("A3:{$lastLetter}3");
    $ws->setCellValue('A3', $filtrosLinha);
    $ws->getStyle("A3:{$lastLetter}3")->applyFromArray($styleSub);
    $ws->getStyle("A3:{$lastLetter}3")->applyFromArray($styleGrid);

    // Cabeçalho das colunas.
    $headRow = 5;
    $ws->getRowDimension(4)->setRowHeight(6);
    $ws->getRowDimension($headRow)->setRowHeight(28);
    foreach ($cols as $i => $col) {
        $letter = excelColLetter($i + 1);
        $ws->setCellValue("{$letter}{$headRow}", $col['h']);
        $ws->getColumnDimension($letter)->setWidth($col['w']);
    }
    $ws->getStyle("A{$headRow}:{$lastLetter}{$headRow}")->applyFromArray($styleHead);

    // Logos flutuantes.
    if ($logoTranspFile && is_file($logoTranspFile)) {
        try {
            $d = new Drawing();
            $d->setName('Logo Transportadora');
            $d->setPath($logoTranspFile);
            $d->setCoordinates('A1');
            $d->setHeight(46);
            $d->setOffsetX(6);
            $d->setOffsetY(4);
            $d->setWorksheet($ws);
        } catch (Exception $e) {
        }
    }
    if ($logoPrestoFile && is_file($logoPrestoFile)) {
        try {
            $ultimaColunaPx = (int)floor(((float)($cols[$lastIdx - 1]['w'] ?? 8.43) * 7) + 5);
            $d = new Drawing();
            $d->setName('Logo Presto');
            $d->setPath($logoPrestoFile);
            $d->setCoordinates("{$lastLetter}1");
            $d->setHeight(50);
            $d->setOffsetX(max(0, $ultimaColunaPx - $d->getWidth() - 6));
            $d->setOffsetY(4);
            $d->setWorksheet($ws);
        } catch (Exception $e) {
        }
    }

    return $headRow + 1;
}

function excelDataIso(?string $iso) {
    if (!$iso) return null;
    $ts = strtotime($iso);
    if ($ts === false) return null;
    return ExcelDate::PHPToExcel($ts);
}

// ---------- SINTÉTICA ----------
if ($tipo === 'sintetica') {
    $sheet = $spreadsheet->getActiveSheet();
    $sheet->setTitle('Comissao');

    $cols = [
        ['h' => 'Login',                'w' => 18, 'align' => 'left'],
        ['h' => 'Nome',                 'w' => 42, 'align' => 'left'],
        ['h' => "Qtde CT-es",           'w' => 11, 'align' => 'right'],
        ['h' => 'Frete Total (R$)',     'w' => 18, 'align' => 'right'],
        ['h' => 'Base de Cálculo (R$)', 'w' => 20, 'align' => 'right'],
        ['h' => 'Comissão (R$)',        'w' => 18, 'align' => 'right'],
    ];
    $row = montarCabecalho($sheet, 'MAPA DE COMISSIONAMENTO', $filtrosLinha, $cols, $logoTranspFile, $logoPrestoFile);
    $lastLetter = excelColLetter(count($cols));

    $totCtes = 0; $totFrete = 0.0; $totBase = 0.0; $totCom = 0.0;
    foreach ($vendedores as $v) {
        $sheet->setCellValue("A{$row}", $v['login']);
        $sheet->setCellValue("B{$row}", $v['nome']);
        $sheet->setCellValue("C{$row}", $v['ctes']);
        $sheet->setCellValue("D{$row}", $v['frete']);
        $sheet->setCellValue("E{$row}", $v['base_calculo']);
        $sheet->setCellValue("F{$row}", $v['comissao']);
        $sheet->getStyle("A{$row}:{$lastLetter}{$row}")->applyFromArray($styleGrid);
        $sheet->getStyle("A{$row}")->getAlignment()->setHorizontal(Alignment::HORIZONTAL_LEFT);
        $sheet->getStyle("B{$row}")->getAlignment()->setHorizontal(Alignment::HORIZONTAL_LEFT);
        $sheet->getStyle("C{$row}")->getNumberFormat()->setFormatCode('#,##0');
        $sheet->getStyle("D{$row}:F{$row}")->getNumberFormat()->setFormatCode('#,##0.00');
        $sheet->getStyle("C{$row}:F{$row}")->getAlignment()->setHorizontal(Alignment::HORIZONTAL_RIGHT);
        $totCtes += $v['ctes']; $totFrete += $v['frete']; $totBase += $v['base_calculo']; $totCom += $v['comissao'];
        $row++;
    }

    $sheet->setCellValue("A{$row}", 'TOTAL GERAL');
    $sheet->mergeCells("A{$row}:B{$row}");
    $sheet->setCellValue("C{$row}", $totCtes);
    $sheet->setCellValue("D{$row}", $totFrete);
    $sheet->setCellValue("E{$row}", $totBase);
    $sheet->setCellValue("F{$row}", $totCom);
    $sheet->getStyle("A{$row}:{$lastLetter}{$row}")->applyFromArray($styleTotal);
    $sheet->getStyle("A{$row}")->getAlignment()->setHorizontal(Alignment::HORIZONTAL_LEFT);
    $sheet->getStyle("C{$row}")->getNumberFormat()->setFormatCode('#,##0');
    $sheet->getStyle("D{$row}:F{$row}")->getNumberFormat()->setFormatCode('#,##0.00');
    $sheet->getStyle("C{$row}:F{$row}")->getAlignment()->setHorizontal(Alignment::HORIZONTAL_RIGHT);

    $sheet->freezePane('A6');
    $sheet->getPageSetup()->setFitToWidth(1)->setFitToHeight(0);
    $sheet->getPageMargins()->setTop(0.4)->setBottom(0.4)->setLeft(0.3)->setRight(0.3);

    $filename = 'comissao_sintetica_' . date('Ymd_His') . '.xlsx';
} else {
    // ---------- ANALÍTICA ----------
    $cols = [
        ['h' => 'Cliente',          'w' => 40],
        ['h' => 'CT-e',             'w' => 12],
        ['h' => 'NF',               'w' => 12],
        ['h' => 'Emissão',          'w' => 11],
        ['h' => 'Entrega',          'w' => 11],
        ['h' => 'Liquidação',       'w' => 11],
        ['h' => 'Peso (Kg)',        'w' => 12],
        ['h' => 'Vlr. NF (R$)',     'w' => 15],
        ['h' => 'Frete (R$)',       'w' => 15],
        ['h' => 'Base Calc. (R$)',  'w' => 16],
        ['h' => 'Perc. Com. (%)',   'w' => 13],
        ['h' => 'Vlr. Com. (R$)',   'w' => 15],
    ];
    $lastLetter = excelColLetter(count($cols));

    $usados = [];
    $primeiro = true;
    foreach ($vendedores as $v) {
        $rows = $ctesPorVendedor[$v['login']] ?? [];
        if (empty($rows)) continue;

        $base = trim((string)($v['nome'] !== '' ? $v['nome'] : $v['login']));
        $titulo = preg_replace('/[\[\]\*\/\\\\\?:]/', ' ', $base);
        $titulo = trim(preg_replace('/\s+/', ' ', (string)$titulo));
        if ($titulo === '') $titulo = 'Vendedor';
        $titulo = mb_substr($titulo, 0, 31);
        $nomeAba = $titulo;
        $n = 2;
        while (isset($usados[mb_strtolower($nomeAba)])) {
            $sufixo = ' (' . $n . ')';
            $nomeAba = mb_substr($titulo, 0, 31 - mb_strlen($sufixo)) . $sufixo;
            $n++;
        }
        $usados[mb_strtolower($nomeAba)] = true;

        if ($primeiro) {
            $sheet = $spreadsheet->getActiveSheet();
            $primeiro = false;
        } else {
            $sheet = $spreadsheet->createSheet();
        }
        $sheet->setTitle($nomeAba);

        $cab = 'Vendedor: ' . $v['nome'] . ' (' . $v['login'] . ')   |   ' . $filtrosLinha;
        $row = montarCabecalho($sheet, 'COMISSÃO POR CT-e', $cab, $cols, $logoTranspFile, $logoPrestoFile);

        $totCtes = 0; $totPeso = 0.0; $totMerc = 0.0; $totFrete = 0.0; $totBase = 0.0; $totCom = 0.0;
        foreach ($rows as $r) {
            $sheet->setCellValue("A{$row}", $r['cliente_nome']);
            $cteTxt = strtoupper(trim($r['ser_cte'])) . str_pad((string)$r['nro_cte'], 6, '0', STR_PAD_LEFT);
            $sheet->setCellValue("B{$row}", $cteTxt);
            $sheet->setCellValue("C{$row}", $r['nf']);
            $d = excelDataIso($r['data_emissao']); if ($d !== null) { $sheet->setCellValue("D{$row}", $d); $sheet->getStyle("D{$row}")->getNumberFormat()->setFormatCode('DD/MM/YYYY'); }
            $d = excelDataIso($r['data_entrega']); if ($d !== null) { $sheet->setCellValue("E{$row}", $d); $sheet->getStyle("E{$row}")->getNumberFormat()->setFormatCode('DD/MM/YYYY'); }
            $d = excelDataIso($r['data_liquidacao']); if ($d !== null) { $sheet->setCellValue("F{$row}", $d); $sheet->getStyle("F{$row}")->getNumberFormat()->setFormatCode('DD/MM/YYYY'); }
            $sheet->setCellValue("G{$row}", $r['peso_real']);
            $sheet->setCellValue("H{$row}", $r['vlr_merc']);
            $sheet->setCellValue("I{$row}", $r['vlr_frete']);
            $sheet->setCellValue("J{$row}", $r['base_calculo']);
            if ($r['perc_com'] !== null) {
                $sheet->setCellValue("K{$row}", $r['perc_com']);
            }
            $sheet->setCellValue("L{$row}", $r['comissao']);
            $sheet->getStyle("A{$row}:{$lastLetter}{$row}")->applyFromArray($styleGrid);
            $sheet->getStyle("A{$row}")->getAlignment()->setHorizontal(Alignment::HORIZONTAL_LEFT);
            $sheet->getStyle("B{$row}:C{$row}")->getAlignment()->setHorizontal(Alignment::HORIZONTAL_CENTER);
            $sheet->getStyle("G{$row}")->getNumberFormat()->setFormatCode('#,##0.0');
            $sheet->getStyle("H{$row}:J{$row}")->getNumberFormat()->setFormatCode('#,##0.00');
            $sheet->getStyle("K{$row}")->getNumberFormat()->setFormatCode('#,##0.00');
            $sheet->getStyle("L{$row}")->getNumberFormat()->setFormatCode('#,##0.00');
            $sheet->getStyle("G{$row}:L{$row}")->getAlignment()->setHorizontal(Alignment::HORIZONTAL_RIGHT);

            $totCtes++; $totPeso += $r['peso_real']; $totMerc += $r['vlr_merc'];
            $totFrete += $r['vlr_frete']; $totBase += $r['base_calculo']; $totCom += $r['comissao'];
            $row++;
        }

        $sheet->setCellValue("A{$row}", 'TOTAL · ' . $totCtes . ' CT-es');
        $sheet->mergeCells("A{$row}:F{$row}");
        $sheet->setCellValue("G{$row}", $totPeso);
        $sheet->setCellValue("H{$row}", $totMerc);
        $sheet->setCellValue("I{$row}", $totFrete);
        $sheet->setCellValue("J{$row}", $totBase);
        $sheet->setCellValue("L{$row}", $totCom);
        $sheet->getStyle("A{$row}:{$lastLetter}{$row}")->applyFromArray($styleTotal);
        $sheet->getStyle("A{$row}")->getAlignment()->setHorizontal(Alignment::HORIZONTAL_LEFT);
        $sheet->getStyle("G{$row}")->getNumberFormat()->setFormatCode('#,##0.0');
        $sheet->getStyle("H{$row}:J{$row}")->getNumberFormat()->setFormatCode('#,##0.00');
        $sheet->getStyle("L{$row}")->getNumberFormat()->setFormatCode('#,##0.00');
        $sheet->getStyle("G{$row}:L{$row}")->getAlignment()->setHorizontal(Alignment::HORIZONTAL_RIGHT);

        $sheet->freezePane('A6');
        $sheet->getPageSetup()->setFitToWidth(1)->setFitToHeight(0);
        $sheet->getPageMargins()->setTop(0.4)->setBottom(0.4)->setLeft(0.3)->setRight(0.3);
    }

    if ($primeiro) {
        // Nenhum vendedor com CT-es: mantém uma aba informativa.
        $sheet = $spreadsheet->getActiveSheet();
        $sheet->setTitle('Comissao');
        $cols = [['h' => 'Aviso', 'w' => 60]];
        $row = montarCabecalho($sheet, 'COMISSÃO POR CT-e', $filtrosLinha, $cols, $logoTranspFile, $logoPrestoFile);
        $sheet->setCellValue("A{$row}", 'Nenhum CT-e compõe a comissão para os filtros informados.');
    }

    $filename = 'comissao_analitica_' . date('Ymd_His') . '.xlsx';
    $spreadsheet->setActiveSheetIndex(0);
}

// ============================================
// SAÍDA
// ============================================
header('Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
header('Content-Disposition: attachment; filename="' . $filename . '"');
header('Cache-Control: max-age=0');

if (ob_get_level()) { ob_end_clean(); }

$spreadsheet->setActiveSheetIndex(0);
$writer = new Xlsx($spreadsheet);
$writer->setPreCalculateFormulas(false);
if (method_exists($writer, 'setUseDiskCaching')) {
    try {
        $writer->setUseDiskCaching(true, sys_get_temp_dir());
    } catch (Exception $e) {
    }
}
$writer->save('php://output');
exit;
