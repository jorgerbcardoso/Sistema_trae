<?php
require_once __DIR__ . '/../../config.php';

handleOptionsRequest();
validateRequestMethod('POST');

$auth   = authenticateAndGetUser();
$domain = $auth['domain'];

$input   = getRequestInput();
$periodo = (int)($input['periodo'] ?? 7);
$filters = $input['filters'] ?? [];
$modo = strtoupper(trim((string)($input['modo'] ?? 'CTE')));
if (!in_array($modo, ['CTE', 'AGENDA'])) {
    $modo = 'CTE';
}

if (!in_array($periodo, [7, 15, 30])) {
    respondJson(['success' => false, 'message' => 'Período inválido. Use 7, 15 ou 30.']);
}

$g_sql = connect();

if (!preg_match('/^[a-zA-Z0-9_]+$/', $domain)) {
    respondJson(['success' => false, 'message' => 'Domínio inválido']);
}

$defaultOcorAgendamento = 15;
$ocorAgendamento = $defaultOcorAgendamento;

try {
    $resultEmpParam = sql("SELECT ocor_agendamento FROM {$domain}_emp_param LIMIT 1", [], $g_sql);
    $rowEmpParam = $resultEmpParam ? pg_fetch_assoc($resultEmpParam) : null;
    if ($rowEmpParam && $rowEmpParam['ocor_agendamento'] !== null && $rowEmpParam['ocor_agendamento'] !== '') {
        $ocorAgendamento = (int)$rowEmpParam['ocor_agendamento'];
    }
} catch (Exception $e) {
}

$params     = [];
$paramIndex = 1;
$whereConditions = [
    "cte.status <> 'C'",
    "(cte.tp_documento IS NULL OR (LTRIM(cte.tp_documento) NOT ILIKE 'COMPLEMENTAR%' AND LTRIM(cte.tp_documento) NOT ILIKE 'PALETIZADO%' AND LTRIM(cte.tp_documento) NOT ILIKE 'ARMAZENAGEM%'))",
    "UPPER(BTRIM(COALESCE(cte.tp_documento, ''))) <> 'REENTREGA'",
    "UPPER(BTRIM(COALESCE(cte.tp_documento, ''))) <> 'MANUAL'",
    "cte.ult_ocor_agend = {$ocorAgendamento}",
];

if (!empty($filters['unidadeDestino']) && is_array($filters['unidadeDestino']) && count($filters['unidadeDestino']) > 0) {
    $placeholders = [];
    foreach ($filters['unidadeDestino'] as $sigla) {
        $placeholders[] = '$' . $paramIndex++;
        $params[] = $sigla;
    }
    $whereConditions[] = 'cte.sigla_dest IN (' . implode(', ', $placeholders) . ')';
}
if (!empty($filters['cnpjPagador'])) {
    $whereConditions[] = 'cte.cnpj_pag = $' . $paramIndex++;
    $params[] = $filters['cnpjPagador'];
}
if (!empty($filters['cnpjDestinatario'])) {
    $whereConditions[] = 'cte.cnpj_dest = $' . $paramIndex++;
    $params[] = $filters['cnpjDestinatario'];
}

$whereClause = implode(' AND ', $whereConditions);

$agendaKeyExpr = "md5(COALESCE(cte.cnpj_emit::text,'') || '|' || COALESCE(cte.cep_entrega::text,'') || '|' || COALESCE(cte.endereco_entrega::text,''))";
$countExpr = ($modo === 'AGENDA') ? "COUNT(DISTINCT {$agendaKeyExpr})" : "COUNT(*)";

$query = "
    WITH dias AS (
        SELECT generate_series(
            CURRENT_DATE - INTERVAL '{$periodo} days',
            CURRENT_DATE - INTERVAL '1 day',
            '1 day'::interval
        )::date AS dia
    ),
    agendados AS (
        SELECT
            cte.data_prev_ent::date AS dia,
            {$countExpr} AS total
        FROM {$domain}_cte cte
        WHERE {$whereClause}
          AND cte.data_prev_ent IS NOT NULL
        GROUP BY dia
    ),
    entregues AS (
        SELECT
            cte.data_prev_ent::date AS dia,
            {$countExpr} AS total
        FROM {$domain}_cte cte
        LEFT JOIN (
            SELECT codigo::text as codigo, MAX(tipo) as tipo
            FROM {$domain}_ocorrencia
            GROUP BY codigo::text
        ) oc ON oc.codigo = cte.ult_ocor::text
        WHERE {$whereClause}
          AND cte.data_prev_ent IS NOT NULL
          AND data_entrega IS NOT NULL
          AND data_entrega <= (CASE WHEN COALESCE(cte.entrega_abonada, false) THEN CURRENT_DATE ELSE (CASE WHEN oc.tipo = 'C' OR UPPER(BTRIM(COALESCE(cte.tp_documento, ''))) = 'REENTREGA' THEN CURRENT_DATE ELSE cte.data_prev_ent END) END)
        GROUP BY dia
    )
    SELECT
        dias.dia,
        COALESCE(agendados.total, 0) AS agendados,
        COALESCE(entregues.total, 0) AS entregues
    FROM dias
    LEFT JOIN agendados ON agendados.dia = dias.dia
    LEFT JOIN entregues ON entregues.dia  = dias.dia
    ORDER BY dias.dia ASC
";

$result = count($params) > 0
    ? pg_query_params($g_sql, $query, $params)
    : pg_query($g_sql, $query);

if (!$result) {
    respondJson(['success' => false, 'message' => 'Erro na query: ' . pg_last_error($g_sql)]);
}

$diasData = [];
while ($row = pg_fetch_assoc($result)) {
    $ts        = strtotime($row['dia']);
    $agendados = (int)$row['agendados'];
    $entregues = (int)$row['entregues'];
    $performance = $agendados > 0 ? round(($entregues / $agendados) * 100, 1) : 0;
    $diasData[] = [
        'data'        => date('d/m', $ts),
        'dataIso'     => $row['dia'],
        'agendados'   => $agendados,
        'entregues'   => $entregues,
        'performance' => $performance,
    ];
}

respondJson([
    'success' => true,
    'data'    => ['diasData' => $diasData],
]);
