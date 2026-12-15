<?php
require_once __DIR__ . '/../../config.php';

handleOptionsRequest();
validateRequestMethod('POST');

$auth = authenticateAndGetUser();
$domain = $auth['domain'];

$input  = getRequestInput();
$data   = $input['data']  ?? '';
$tipo   = $input['tipo']  ?? '';
$filters = $input['filters'] ?? [];
$modo = strtoupper(trim((string)($input['modo'] ?? 'CTE')));
if (!in_array($modo, ['CTE', 'AGENDA'])) {
    $modo = 'CTE';
}

if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $data)) {
    respondJson(['success' => false, 'message' => 'Data inválida']);
}

if (!in_array($tipo, ['agendados', 'no_prazo', 'pendentes_no_prazo', 'atrasados', 'atrasados_sem_entrega', 'entregues_com_atraso'])) {
    respondJson(['success' => false, 'message' => 'Tipo inválido. Use agendados, no_prazo, pendentes_no_prazo, atrasados, atrasados_sem_entrega ou entregues_com_atraso']);
}

if (!preg_match('/^[a-zA-Z0-9_]+$/', $domain)) {
    respondJson(['success' => false, 'message' => 'Domínio inválido']);
}

$conn = connect();

$defaultOcorAgendamento = 15;
$ocorAgendamento = $defaultOcorAgendamento;

try {
    $resultEmpParam = sql("SELECT ocor_agendamento FROM {$domain}_emp_param LIMIT 1", [], $conn);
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
    "cte.data_prev_ent::date = $" . $paramIndex++,
];
$params[] = $data;

if ($modo !== 'AGENDA') {
    if ($tipo === 'no_prazo') {
        $whereConditions[] = "cte.data_entrega IS NOT NULL";
        $whereConditions[] = "cte.data_entrega <= (CASE WHEN COALESCE(cte.entrega_abonada, false) THEN CURRENT_DATE ELSE (CASE WHEN ocor.tipo = 'C' OR UPPER(BTRIM(COALESCE(cte.tp_documento, ''))) = 'REENTREGA' THEN CURRENT_DATE ELSE cte.data_prev_ent END) END)";
    }
    if ($tipo === 'pendentes_no_prazo') {
        $whereConditions[] = "cte.data_entrega IS NULL";
        $whereConditions[] = "(CASE WHEN COALESCE(cte.entrega_abonada, false) THEN CURRENT_DATE ELSE (CASE WHEN ocor.tipo = 'C' OR UPPER(BTRIM(COALESCE(cte.tp_documento, ''))) = 'REENTREGA' THEN CURRENT_DATE ELSE cte.data_prev_ent END) END)::date >= CURRENT_DATE";
    }
    if ($tipo === 'atrasados') {
        $whereConditions[] = "cte.data_prev_ent::date < CURRENT_DATE";
        $whereConditions[] = "(cte.data_entrega IS NULL OR cte.data_entrega > cte.data_prev_ent)";
        $whereConditions[] = "(COALESCE(cte.entrega_abonada, false) = FALSE AND (ocor.tipo IS DISTINCT FROM 'C') AND UPPER(BTRIM(COALESCE(cte.tp_documento, ''))) <> 'REENTREGA')";
    }
    if ($tipo === 'atrasados_sem_entrega') {
        $whereConditions[] = "cte.data_prev_ent::date < CURRENT_DATE";
        $whereConditions[] = "cte.data_entrega IS NULL";
        $whereConditions[] = "(COALESCE(cte.entrega_abonada, false) = FALSE AND (ocor.tipo IS DISTINCT FROM 'C') AND UPPER(BTRIM(COALESCE(cte.tp_documento, ''))) <> 'REENTREGA')";
    }
    if ($tipo === 'entregues_com_atraso') {
        $whereConditions[] = "cte.data_prev_ent::date < CURRENT_DATE";
        $whereConditions[] = "cte.data_entrega IS NOT NULL";
        $whereConditions[] = "cte.data_entrega > cte.data_prev_ent";
        $whereConditions[] = "(COALESCE(cte.entrega_abonada, false) = FALSE AND (ocor.tipo IS DISTINCT FROM 'C') AND UPPER(BTRIM(COALESCE(cte.tp_documento, ''))) <> 'REENTREGA')";
    }
}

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

$whereClause = 'WHERE ' . implode(' AND ', $whereConditions);

$ocorrenciaJoin = "
    LEFT JOIN (
        SELECT codigo::text as codigo, MAX(tipo) as tipo, MAX(descricao) as descricao
        FROM {$domain}_ocorrencia
        GROUP BY codigo::text
    ) ocor ON ocor.codigo = cte.ult_ocor::text
";

if ($modo === 'AGENDA') {
    $agendaFilterSql = 'TRUE';
    if ($tipo === 'no_prazo') $agendaFilterSql = 'all_delivered AND NOT any_late';
    elseif ($tipo === 'pendentes_no_prazo') $agendaFilterSql = '(NOT all_delivered) AND (NOT any_pending_late)';
    elseif ($tipo === 'entregues_com_atraso') $agendaFilterSql = 'all_delivered AND any_late';
    elseif ($tipo === 'atrasados_sem_entrega') $agendaFilterSql = '(NOT all_delivered) AND any_pending_late';
    elseif ($tipo === 'atrasados') $agendaFilterSql = '((NOT all_delivered) AND any_pending_late) OR (all_delivered AND any_late)';

    $query = "
        WITH base AS (
            SELECT
                md5(COALESCE(cte.cnpj_emit::text,'') || '|' || COALESCE(cte.cep_entrega::text,'') || '|' || COALESCE(cte.endereco_entrega::text,'')) AS agenda_id,
                cte.ser_cte,
                cte.nro_cte,
                cte.data_emissao::date AS data_emissao_dt,
                cte.data_prev_ent::date AS data_prev_ent_dt,
                TO_CHAR(cte.data_emissao,  'DD/MM/YYYY') AS data_emissao,
                TO_CHAR(cte.data_prev_ent, 'DD/MM/YYYY') AS data_prev_ent,
                TO_CHAR(cte.data_prev_ent, 'YYYY-MM-DD') AS data_prev_ent_iso,
                TO_CHAR(cte.data_ult_ocor, 'DD/MM/YYYY') AS data_ult_ocor,
                cte.data_entrega AS data_entrega,
                (CASE
                    WHEN COALESCE(cte.entrega_abonada, false) THEN CURRENT_DATE
                    WHEN ocor.tipo = 'C' OR UPPER(BTRIM(COALESCE(cte.tp_documento, ''))) = 'REENTREGA' THEN CURRENT_DATE
                    ELSE cte.data_prev_ent
                END) AS prev_eff,
                cte.nome_pag,
                cte.nome_dest,
                cte.cnpj_dest,
                COALESCE(c.email, '') AS email_dest,
                COALESCE(cte.nfs, '') AS nfs,
                COALESCE(cte.cnpj_emit::text, '') AS cnpj_emit,
                COALESCE(cte.cep_entrega::text, '') AS cep_entrega,
                COALESCE(cte.endereco_entrega::text, '') AS endereco_entrega,
                COALESCE(cte.bairro_entrega::text, '') AS bairro_entrega,
                CASE
                    WHEN cid_entr.seq_cidade IS NULL THEN ''
                    WHEN COALESCE(cid_entr.nome, '') = '' AND COALESCE(cid_entr.uf, '') = '' THEN ''
                    WHEN COALESCE(cid_entr.nome, '') = '' THEN COALESCE(cid_entr.uf, '')
                    WHEN COALESCE(cid_entr.uf, '') = '' THEN COALESCE(cid_entr.nome, '')
                    ELSE COALESCE(cid_entr.nome, '') || '/' || COALESCE(cid_entr.uf, '')
                END AS cidade_uf_entrega,
                COALESCE(cte.vlr_frete, 0) AS vlr_frete,
                COALESCE(cte.vlr_merc, 0) AS vlr_merc,
                COALESCE(cte.peso_real, 0) AS peso_real,
                COALESCE(cte.cubagem, 0) AS cubagem,
                COALESCE(cte.qtde_vol, 0) AS qtde_vol,
                CASE
                    WHEN cte.ult_ocor IS NOT NULL AND cte.ult_ocor <> 0
                    THEN LPAD(cte.ult_ocor::text, 2, '0') || ' - ' || COALESCE(ocor.descricao, '')
                    ELSE ''
                END AS ult_ocor
            FROM {$domain}_cte cte
            LEFT JOIN {$domain}_cliente c ON cte.cnpj_dest = c.cnpj
            LEFT JOIN cidade cid_entr ON cte.seq_cidade_entr = cid_entr.seq_cidade
            {$ocorrenciaJoin}
            {$whereClause}
        ),
        agenda_stats AS (
            SELECT
                agenda_id,
                BOOL_AND(data_entrega IS NOT NULL) AS all_delivered,
                BOOL_OR((data_entrega IS NOT NULL) AND (data_entrega > prev_eff)) AS any_late,
                BOOL_OR((data_entrega IS NULL) AND (prev_eff::date < CURRENT_DATE)) AS any_pending_late
            FROM base
            GROUP BY agenda_id
        ),
        agendas_filtradas AS (
            SELECT agenda_id
            FROM agenda_stats
            WHERE {$agendaFilterSql}
        ),
        base_sel AS (
            SELECT b.*
            FROM base b
            JOIN agendas_filtradas f ON f.agenda_id = b.agenda_id
        )
        SELECT
            agenda_id,
            MAX(cnpj_emit) AS cnpj_emit,
            MAX(cep_entrega) AS cep_entrega,
            MAX(endereco_entrega) AS endereco_entrega,
            MAX(bairro_entrega) AS bairro_entrega,
            MAX(nome_dest) AS nome_dest,
            MAX(cnpj_dest) AS cnpj_dest,
            MAX(email_dest) AS email_dest,
            (ARRAY_AGG(ser_cte ORDER BY data_emissao_dt DESC, nro_cte DESC))[1] AS ser_cte_principal,
            (ARRAY_AGG(nro_cte ORDER BY data_emissao_dt DESC, nro_cte DESC))[1] AS nro_cte_principal,
            (ARRAY_AGG(nfs ORDER BY data_emissao_dt DESC, nro_cte DESC))[1] AS nfs_principal,
            (ARRAY_AGG(data_emissao ORDER BY data_emissao_dt DESC, nro_cte DESC))[1] AS data_emissao_principal,
            (ARRAY_AGG(data_prev_ent ORDER BY data_prev_ent_dt ASC, data_emissao_dt DESC, nro_cte DESC))[1] AS data_prev_ent_principal,
            (ARRAY_AGG(data_prev_ent_iso ORDER BY data_prev_ent_dt ASC, data_emissao_dt DESC, nro_cte DESC))[1] AS data_prev_ent_iso_principal,
            (ARRAY_AGG(nome_pag ORDER BY data_emissao_dt DESC, nro_cte DESC))[1] AS nome_pag_principal,
            (ARRAY_AGG(ult_ocor ORDER BY data_emissao_dt DESC, nro_cte DESC))[1] AS ult_ocor_principal,
            COUNT(*) AS qtde_entregas,
            SUM(vlr_frete) AS total_vlr_frete,
            SUM(vlr_merc) AS total_vlr_merc,
            SUM(peso_real) AS total_peso_real,
            SUM(cubagem) AS total_cubagem,
            SUM(qtde_vol) AS total_qtde_vol,
            JSON_AGG(
                JSON_BUILD_OBJECT(
                    'ser_cte', ser_cte,
                    'nro_cte', nro_cte,
                    'data_emissao', data_emissao,
                    'data_prev_ent', data_prev_ent,
                    'data_prev_ent_iso', data_prev_ent_iso,
                    'nome_pag', nome_pag,
                    'nome_dest', nome_dest,
                    'cnpj_dest', cnpj_dest,
                    'email_dest', email_dest,
                    'nfs', nfs,
                    'cidade_uf_entrega', cidade_uf_entrega,
                    'endereco_entrega', endereco_entrega,
                    'bairro_entrega', bairro_entrega,
                    'ult_ocor', ult_ocor,
                    'data_ult_ocor', data_ult_ocor,
                    'vlr_frete', vlr_frete,
                    'vlr_merc', vlr_merc,
                    'peso_real', peso_real,
                    'cubagem', cubagem,
                    'qtde_vol', qtde_vol
                )
                ORDER BY data_emissao_dt DESC, nro_cte DESC
            ) AS ctes
        FROM base_sel
        GROUP BY agenda_id
        ORDER BY MAX(nome_dest), MAX(endereco_entrega), agenda_id
    ";
} else {
    $query = "
        SELECT
            cte.ser_cte,
            cte.nro_cte,
            TO_CHAR(cte.data_emissao,  'DD/MM/YYYY') AS data_emissao,
            TO_CHAR(cte.data_prev_ent, 'DD/MM/YYYY') AS data_prev_ent,
            TO_CHAR(cte.data_prev_ent, 'YYYY-MM-DD') AS data_prev_ent_iso,
            TO_CHAR(cte.data_ult_ocor, 'DD/MM/YYYY') AS data_ult_ocor,
            cte.nome_pag,
            cte.nome_dest,
            cte.cnpj_dest,
            COALESCE(c.email, '') AS email_dest,
            COALESCE(cte.nfs, '') AS nfs,
            COALESCE(cte.vlr_frete, 0) AS vlr_frete,
            COALESCE(cte.vlr_merc, 0) AS vlr_merc,
            COALESCE(cte.peso_real, 0) AS peso_real,
            COALESCE(cte.cubagem, 0) AS cubagem,
            COALESCE(cte.qtde_vol, 0) AS qtde_vol,
            CASE
                WHEN cte.ult_ocor IS NOT NULL AND cte.ult_ocor <> 0
                THEN LPAD(cte.ult_ocor::text, 2, '0') || ' - ' || COALESCE(ocor.descricao, '')
                ELSE ''
            END AS ult_ocor
        FROM {$domain}_cte cte
        LEFT JOIN {$domain}_cliente c ON cte.cnpj_dest = c.cnpj
        {$ocorrenciaJoin}
        {$whereClause}
        ORDER BY cte.cnpj_dest, cte.nome_dest, cte.data_emissao DESC
    ";
}

$result = pg_query_params($conn, $query, $params);

if (!$result) {
    respondJson(['success' => false, 'message' => 'Erro na query: ' . pg_last_error($conn)]);
}

if ($modo === 'AGENDA') {
    $agendas = [];
    while ($row = pg_fetch_assoc($result)) {
        $agendas[] = [
            'agenda_id' => $row['agenda_id'],
            'cnpj_emit' => $row['cnpj_emit'],
            'cep_entrega' => $row['cep_entrega'],
            'endereco_entrega' => $row['endereco_entrega'],
            'bairro_entrega' => $row['bairro_entrega'],
            'ser_cte' => $row['ser_cte_principal'],
            'nro_cte' => $row['nro_cte_principal'],
            'nfs' => $row['nfs_principal'],
            'data_emissao' => $row['data_emissao_principal'],
            'data_prev_ent' => $row['data_prev_ent_principal'],
            'data_prev_ent_iso' => $row['data_prev_ent_iso_principal'],
            'nome_pag' => $row['nome_pag_principal'],
            'nome_dest' => $row['nome_dest'],
            'cnpj_dest' => $row['cnpj_dest'],
            'email_dest' => $row['email_dest'],
            'ult_ocor' => $row['ult_ocor_principal'],
            'qtde_entregas' => (int)($row['qtde_entregas'] ?? 0),
            'total_vlr_frete' => (float)($row['total_vlr_frete'] ?? 0),
            'total_vlr_merc' => (float)($row['total_vlr_merc'] ?? 0),
            'total_peso_real' => (float)($row['total_peso_real'] ?? 0),
            'total_cubagem' => (float)($row['total_cubagem'] ?? 0),
            'total_qtde_vol' => (int)($row['total_qtde_vol'] ?? 0),
            'ctes' => $row['ctes'] ? json_decode($row['ctes'], true) : [],
        ];
    }

    respondJson([
        'success' => true,
        'data' => [
            'agendas' => $agendas,
            'total' => count($agendas),
        ],
    ]);
} else {
    $ctes = [];
    while ($row = pg_fetch_assoc($result)) {
        $ctes[] = [
            'ser_cte'           => $row['ser_cte'],
            'nro_cte'           => $row['nro_cte'],
            'data_emissao'      => $row['data_emissao'],
            'data_prev_ent'     => $row['data_prev_ent'],
            'data_prev_ent_iso' => $row['data_prev_ent_iso'],
            'data_ult_ocor'     => $row['data_ult_ocor'],
            'nome_pag'          => $row['nome_pag'],
            'nome_dest'         => $row['nome_dest'],
            'cnpj_dest'         => $row['cnpj_dest'],
            'email_dest'        => $row['email_dest'],
            'nfs'               => $row['nfs'],
            'ult_ocor'          => $row['ult_ocor'],
            'vlr_frete'         => $row['vlr_frete'],
            'vlr_merc'          => $row['vlr_merc'],
            'peso_real'         => $row['peso_real'],
            'cubagem'           => $row['cubagem'],
            'qtde_vol'          => $row['qtde_vol'],
        ];
    }

    respondJson([
        'success' => true,
        'data' => [
            'ctes'  => $ctes,
            'total' => count($ctes),
        ],
    ]);
}
