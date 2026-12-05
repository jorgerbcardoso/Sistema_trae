<?php
require_once __DIR__ . '/../../config.php';
require_once __DIR__ . '/relatorio_carregamentos_query.php';

set_exception_handler(static function (Throwable $e): void {
    error_log('[get_relatorio_carregamentos] ' . $e->getMessage());
    if (!headers_sent()) header('Content-Type: application/json; charset=utf-8');
    http_response_code(500);
    echo json_encode(['success' => false, 'message' => 'Não foi possível carregar o relatório.']);
    exit;
});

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
$action = strtolower(trim((string)($input['acao'] ?? 'buscar')));
$conn = connect();

$tblCar = "{$domain}_carregamento";
$tblVeiculo = "{$domain}_veiculo";
$tblProprietario = "{$domain}_proprietario";
$tblUnidade = "{$domain}_unidade";

if ($action === 'opcoes') {
    $units = [];
    $unitTable = relatorio_carregamentos_table_exists($conn, $tblUnidade)
        ? $tblUnidade
        : "{$domain}_unidades";
    if (relatorio_carregamentos_table_exists($conn, $unitTable)) {
        $unitLabelExpr = relatorio_carregamentos_column_exists($conn, $unitTable, 'nome')
            ? "COALESCE(MAX(nome), '')"
            : "''::text";
        $res = sql(
            "SELECT UPPER(BTRIM(sigla)) AS value, {$unitLabelExpr} AS label
             FROM {$unitTable}
             WHERE COALESCE(BTRIM(sigla), '') <> ''
             GROUP BY UPPER(BTRIM(sigla))
             ORDER BY UPPER(BTRIM(sigla))",
            [],
            $conn
        );
        while ($res && ($row = pg_fetch_assoc($res))) {
            $units[] = ['value' => $row['value'], 'label' => trim($row['label'])];
        }
    }
    if (!$isMtz && $unidadeUsuario !== '') {
        $units = [['value' => $unidadeUsuario, 'label' => $unidadeUsuario]];
    }
    respondJson(['success' => true, 'unidades' => $units]);
}

if ($action === 'buscar_opcoes') {
    $kind = strtolower(trim((string)($input['tipo'] ?? '')));
    $term = strtoupper(trim((string)($input['termo'] ?? '')));
    $like = '%' . $term . '%';
    $unidadeOpcao = $isMtz
        ? strtoupper(trim((string)($input['unidade'] ?? '')))
        : $unidadeUsuario;
    $items = [];
    if (in_array($kind, ['placa', 'proprietario'], true) && (function_exists('mb_strlen') ? mb_strlen($term) : strlen($term)) < 3) {
        respondJson(['success' => true, 'items' => []]);
    }
    if ($kind === 'placa') {
        $from = [];
        if (relatorio_carregamentos_table_exists($conn, $tblVeiculo)) {
            $from[] = "SELECT UPPER(BTRIM(placa)) AS value
                       FROM {$tblVeiculo}
                       WHERE COALESCE(BTRIM(placa), '') <> ''
                         AND UPPER(BTRIM(placa)) ILIKE \$1";
        }
        if (relatorio_carregamentos_table_exists($conn, $tblCar)) {
            $unitClause = '';
            $params = [$like];
            if ($unidadeOpcao !== '') {
                $params[] = $unidadeOpcao;
                $unitClause = ' AND UPPER(BTRIM(unidade)) = $2';
            }
            $from[] = "SELECT UPPER(BTRIM(placa_provisoria)) AS value
                       FROM {$tblCar}
                       WHERE COALESCE(BTRIM(placa_provisoria), '') <> ''
                         AND UPPER(BTRIM(placa_provisoria)) ILIKE \$1";
            $from[count($from) - 1] .= $unitClause;
        } else {
            $params = [$like];
        }
        if ($from) {
            $res = sql(
                "SELECT value FROM (" . implode(' UNION ', $from) . ") p
                 GROUP BY value
                 ORDER BY value
                 LIMIT 100",
                $params,
                $conn
            );
            while ($res && ($row = pg_fetch_assoc($res))) $items[] = ['value' => $row['value'], 'label' => $row['value']];
        }
    } elseif ($kind === 'proprietario' && relatorio_carregamentos_table_exists($conn, $tblProprietario)) {
        $res = sql(
            "SELECT cnpj AS value, COALESCE(nome, '') AS label
             FROM {$tblProprietario}
             WHERE UPPER(COALESCE(nome, '') || ' ' || COALESCE(cnpj, '')) ILIKE \$1
             ORDER BY nome
             LIMIT 100",
            [$like],
            $conn
        );
        while ($res && ($row = pg_fetch_assoc($res))) {
            $items[] = ['value' => $row['value'], 'label' => trim($row['label'])];
        }
    }
    respondJson(['success' => true, 'items' => $items]);
}

if ($action !== 'buscar') {
    respondJson(['success' => false, 'message' => 'Ação inválida.']);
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
$defaultStart = $today->modify('-29 days')->format('Y-m-d');
$inclusaoDeRaw = trim((string)($input['inclusao_de'] ?? ''));
$inclusaoAteRaw = trim((string)($input['inclusao_ate'] ?? ''));
$inclusaoDeParsed = $parseDate($inclusaoDeRaw);
$inclusaoAteParsed = $parseDate($inclusaoAteRaw);
$inclusaoDe = $inclusaoDeRaw === '' ? $defaultStart : ($inclusaoDeParsed?->format('Y-m-d') ?? '');
$inclusaoAte = $inclusaoAteRaw === '' ? $today->format('Y-m-d') : ($inclusaoAteParsed?->format('Y-m-d') ?? '');
$finalizacaoDeRaw = trim((string)($input['finalizacao_de'] ?? ''));
$finalizacaoAteRaw = trim((string)($input['finalizacao_ate'] ?? ''));
$finalizacaoDe = $parseDate($finalizacaoDeRaw);
$finalizacaoAte = $parseDate($finalizacaoAteRaw);

$dateFrom = $parseDate($inclusaoDe);
$dateTo = $parseDate($inclusaoAte);
if (!$dateFrom || !$dateTo || $dateTo < $dateFrom || $dateFrom->diff($dateTo)->days + 1 > 90) {
    respondJson(['success' => false, 'message' => 'O período de inclusão deve ser válido e ter no máximo 90 dias.']);
}
if (($finalizacaoDeRaw !== '' || $finalizacaoAteRaw !== '')
    && (!$finalizacaoDe || !$finalizacaoAte || $finalizacaoAte < $finalizacaoDe || $finalizacaoDe->diff($finalizacaoAte)->days + 1 > 90)) {
    respondJson(['success' => false, 'message' => 'O período de finalização deve ser informado completo e ter no máximo 90 dias.']);
}

$unidade = $isMtz
    ? strtoupper(trim((string)($input['unidade'] ?? '')))
    : $unidadeUsuario;
$owner = trim((string)($input['cnpj_proprietario'] ?? ''));
$statusInput = (string)($input['status'] ?? 'Todos');
$ordemImpressaInput = (string)($input['ordem_impressa'] ?? 'Todos');
$tipoCarregamentoInput = (string)($input['tipo_carregamento'] ?? 'Todos');
$tempoMinRaw = array_key_exists('tempo_min', $input) ? trim((string)$input['tempo_min']) : '0';
$tempoMaxRaw = array_key_exists('tempo_max', $input) ? trim((string)$input['tempo_max']) : '9999';
if (($tempoMinRaw !== '' && !is_numeric($tempoMinRaw)) || ($tempoMaxRaw !== '' && !is_numeric($tempoMaxRaw))) {
    respondJson(['success' => false, 'message' => 'Informe limites de tempo válidos.']);
}
$filters = [
    'inclusao_de' => $inclusaoDe,
    'inclusao_ate' => $inclusaoAte,
    'finalizacao_de' => $finalizacaoDe?->format('Y-m-d') ?? '',
    'finalizacao_ate' => $finalizacaoAte?->format('Y-m-d') ?? '',
    'unidade' => $unidade,
    'placa' => strtoupper(trim((string)($input['placa'] ?? ''))),
    'cnpj_proprietario' => preg_replace('/\D+/', '', $owner),
    'status' => in_array($statusInput, ['Todos', 'Simulado', 'Iniciado', 'Finalizado'], true) ? $statusInput : 'Todos',
    'ordem_impressa' => in_array($ordemImpressaInput, ['Todos', 'Sim', 'Não'], true) ? $ordemImpressaInput : 'Todos',
    'tipo_carregamento' => in_array($tipoCarregamentoInput, ['Todos', 'T', 'E'], true) ? $tipoCarregamentoInput : 'Todos',
    'tempo_min' => $tempoMinRaw === '' ? '' : max(0, (float)$tempoMinRaw),
    'tempo_max' => $tempoMaxRaw === '' ? '' : max(0, (float)$tempoMaxRaw),
];
if ($filters['tempo_min'] !== '' && $filters['tempo_max'] !== '' && $filters['tempo_min'] > $filters['tempo_max']) {
    respondJson(['success' => false, 'message' => 'O tempo mínimo não pode ser maior que o máximo.']);
}

$built = relatorio_carregamentos_build_query($conn, $domain, $filters);
$baseSql = $built['sql'];
$params = $built['params'];
$page = max(1, (int)($input['pagina'] ?? 1));
$pageSize = 50;
$offset = ($page - 1) * $pageSize;
$sort = relatorio_carregamentos_sort_sql(
    (string)($input['ordenar_por'] ?? 'inclusao'),
    (string)($input['direcao'] ?? 'desc')
);
$queryParams = $params;
$queryParams[] = $pageSize;
$limitPlaceholder = '$' . count($queryParams);
$queryParams[] = $offset;
$offsetPlaceholder = '$' . count($queryParams);

// Materializa o conjunto filtrado uma vez para reaproveitá-lo nos totais,
// gráficos e registros paginados, evitando três execuções da mesma consulta-base.
$resReport = sql(
    "WITH report_data AS ({$baseSql}),
     summary_data AS (
         SELECT
            COUNT(*) AS total,
            COUNT(*) FILTER (WHERE tipo_carregamento = 'T') AS transferencias,
            COUNT(*) FILTER (WHERE tipo_carregamento = 'E') AS entregas,
            COUNT(*) FILTER (WHERE status = 'Simulado') AS simulados,
            COUNT(*) FILTER (WHERE status = 'Iniciado') AS iniciados,
            COUNT(*) FILTER (WHERE status = 'Finalizado') AS finalizados,
            COALESCE(SUM(peso_real), 0) AS peso_real,
            COALESCE(SUM(peso_calc), 0) AS peso_calc,
            COALESCE(SUM(cubagem), 0) AS cubagem,
            COALESCE(SUM(frete_disponivel), 0) AS frete_disponivel,
            COALESCE(SUM(vlr_merc), 0) AS vlr_merc,
            COALESCE(SUM(vlr_frete), 0) AS vlr_frete,
            COALESCE(SUM(volumes), 0) AS volumes,
            COALESCE(AVG(tempo_horas), 0) AS tempo_medio_horas
         FROM report_data
     ),
     status_data AS (
         SELECT status AS categoria, COUNT(*) AS quantidade
         FROM report_data
         GROUP BY status
     ),
     tipo_data AS (
         SELECT CASE WHEN tipo_carregamento = 'T' THEN 'Transferência' ELSE 'Entrega' END AS categoria,
                COUNT(*) AS quantidade
         FROM report_data
         GROUP BY tipo_carregamento
     ),
     dia_data AS (
         SELECT TO_CHAR(inclusao::date, 'YYYY-MM-DD') AS categoria,
                COUNT(*) AS quantidade,
                COALESCE(SUM(vlr_frete), 0) AS frete,
                COALESCE(AVG(tempo_horas), 0) AS tempo_medio_horas
         FROM report_data
         GROUP BY inclusao::date
     ),
     page_data AS (
         SELECT * FROM report_data
         ORDER BY {$sort}
         LIMIT {$limitPlaceholder} OFFSET {$offsetPlaceholder}
     )
     SELECT
        (SELECT row_to_json(s)::text FROM summary_data s) AS summary_json,
        jsonb_build_object(
            'status', COALESCE((
                SELECT jsonb_agg(jsonb_build_object('categoria', categoria, 'quantidade', quantidade) ORDER BY categoria)
                FROM status_data
            ), '[]'::jsonb),
            'tipo', COALESCE((
                SELECT jsonb_agg(jsonb_build_object('categoria', categoria, 'quantidade', quantidade) ORDER BY categoria)
                FROM tipo_data
            ), '[]'::jsonb),
            'dias', COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                    'categoria', categoria,
                    'quantidade', quantidade,
                    'frete', frete,
                    'tempo_medio_horas', tempo_medio_horas
                ) ORDER BY categoria)
                FROM dia_data
            ), '[]'::jsonb)
        )::text AS charts_json,
        COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY {$sort}) FROM page_data p), '[]'::jsonb)::text AS rows_json
    ",
    $queryParams,
    $conn
);

if (!$resReport || !($reportRow = pg_fetch_assoc($resReport))) {
    error_log('[get_relatorio_carregamentos] Falha na consulta consolidada.');
    respondJson(['success' => false, 'message' => 'Não foi possível carregar o relatório.']);
}

$summary = json_decode((string)($reportRow['summary_json'] ?? ''), true);
$charts = json_decode((string)($reportRow['charts_json'] ?? ''), true);
$rows = json_decode((string)($reportRow['rows_json'] ?? ''), true);
if (!is_array($summary)) $summary = [];
if (!is_array($charts)) $charts = ['status' => [], 'tipo' => [], 'dias' => []];
if (!is_array($rows)) $rows = [];

respondJson([
    'success' => true,
    'rows' => $rows,
    'summary' => $summary,
    'charts' => $charts,
    'page' => $page,
    'page_size' => $pageSize,
    'pages' => max(1, (int)ceil(((int)($summary['total'] ?? 0)) / $pageSize)),
    'filters' => $filters,
]);
