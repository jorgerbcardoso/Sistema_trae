<?php
require_once __DIR__ . '/../../config.php';
require_once __DIR__ . '/../../lib/ssw_carregamento_ctes.php';

handleOptionsRequest();
validateRequestMethod('POST');

$auth    = authenticateAndGetUser();
$domain  = $auth['domain'];
$input   = getRequestInput();

$currentUser = getCurrentUser();
$unidade = strtoupper(trim(
    $input['unidade']
    ?? $currentUser['unidade_atual']
    ?? $currentUser['unidade']
    ?? ''
));
$login = $currentUser['username'] ?? $auth['user']['username'] ?? '';

if (empty($unidade)) {
    respondJson(['success' => false, 'message' => 'Unidade do usuário não identificada.']);
}

if (!preg_match('/^[a-zA-Z0-9_]+$/', $domain)) {
    respondJson(['success' => false, 'message' => 'Domínio inválido.']);
}

$conn = connect();

$tabelaCarregamento = "{$domain}_carregamento";
$tabelaVeiculo      = "{$domain}_veiculo";
$tabelaCap          = "{$domain}_carregamento_capacidade";
$tabelaLinha        = "{$domain}_linha";
$tabelaUnidade      = "{$domain}_unidade";

@pg_query($conn, "ALTER TABLE {$tabelaCarregamento} ADD COLUMN IF NOT EXISTS origem_criacao VARCHAR(20)");
@pg_query($conn, "ALTER TABLE {$tabelaCarregamento} ADD COLUMN IF NOT EXISTS data_finalizacao DATE");
@pg_query($conn, "ALTER TABLE {$tabelaCarregamento} ADD COLUMN IF NOT EXISTS hora_finalizacao TIME");
@pg_query($conn, "ALTER TABLE {$tabelaCarregamento} ADD COLUMN IF NOT EXISTS login_finalizacao VARCHAR(60)");
@pg_query($conn, "ALTER TABLE {$tabelaCarregamento} ADD COLUMN IF NOT EXISTS seq_carregamento INT");
@pg_query($conn, "ALTER TABLE {$tabelaCarregamento} ADD COLUMN IF NOT EXISTS adiado BOOLEAN DEFAULT FALSE");
@pg_query($conn, "ALTER TABLE {$tabelaCarregamento} ADD COLUMN IF NOT EXISTS setores_entrega TEXT");
@pg_query($conn, "ALTER TABLE {$tabelaCarregamento} ADD COLUMN IF NOT EXISTS setor_cte VARCHAR(30)");
@pg_query($conn, "ALTER TABLE {$tabelaCarregamento} ADD COLUMN IF NOT EXISTS lido BOOLEAN DEFAULT FALSE");
@pg_query($conn, "ALTER TABLE {$tabelaCarregamento} ADD COLUMN IF NOT EXISTS bipado BOOLEAN DEFAULT FALSE");
@pg_query($conn, "ALTER TABLE {$tabelaCarregamento} ADD COLUMN IF NOT EXISTS data_inicio_bipagem DATE");
@pg_query($conn, "ALTER TABLE {$tabelaCarregamento} ADD COLUMN IF NOT EXISTS hora_inicio_bipagem TIME");
@pg_query($conn, "ALTER TABLE {$tabelaCarregamento} ADD COLUMN IF NOT EXISTS login_inicio_bipagem VARCHAR(60)");
@pg_query($conn, "ALTER TABLE {$tabelaCap} ADD COLUMN IF NOT EXISTS vlr_frete_carreteiro NUMERIC");
@pg_query($conn, "ALTER TABLE {$tabelaCap} ADD COLUMN IF NOT EXISTS seq_carregamento INT");
@pg_query($conn, "ALTER TABLE {$tabelaCap} ADD COLUMN IF NOT EXISTS simulado BOOLEAN DEFAULT FALSE");
@pg_query($conn, "ALTER TABLE {$tabelaCap} ADD COLUMN IF NOT EXISTS nro_linha INT");
@pg_query($conn, "ALTER TABLE {$tabelaCap} ADD COLUMN IF NOT EXISTS seq_carregamento_conjunto INT");
@pg_query($conn, "ALTER TABLE {$tabelaCap} ADD COLUMN IF NOT EXISTS placa_definitiva VARCHAR(10)");
@pg_query($conn, "ALTER TABLE {$tabelaCap} ADD COLUMN IF NOT EXISTS placa_carreta VARCHAR(10)");
@pg_query($conn, "ALTER TABLE {$tabelaCap} ADD COLUMN IF NOT EXISTS cpf_motorista VARCHAR(20)");
@pg_query($conn, "ALTER TABLE {$tabelaCap} ADD COLUMN IF NOT EXISTS ddd_motorista VARCHAR(5)");
@pg_query($conn, "ALTER TABLE {$tabelaCap} ADD COLUMN IF NOT EXISTS fone_motorista VARCHAR(20)");
@pg_query($conn, "ALTER TABLE {$tabelaCap} ADD COLUMN IF NOT EXISTS qtde_pallets INT");
@pg_query($conn, "ALTER TABLE {$tabelaCap} ADD COLUMN IF NOT EXISTS conferente VARCHAR(80)");
@pg_query($conn, "ALTER TABLE {$tabelaCap} ADD COLUMN IF NOT EXISTS ajudantes VARCHAR(120)");
@pg_query($conn, "ALTER TABLE {$tabelaCap} ADD COLUMN IF NOT EXISTS doca VARCHAR(20)");
@pg_query($conn, "ALTER TABLE {$tabelaCap} ADD COLUMN IF NOT EXISTS custo_entrega NUMERIC");
@pg_query($conn, "ALTER TABLE {$tabelaCap} ADD COLUMN IF NOT EXISTS tp_carregamento VARCHAR(1)");
@pg_query($conn, "ALTER TABLE {$tabelaCap} ADD COLUMN IF NOT EXISTS destino VARCHAR(30)");
@pg_query($conn, "ALTER TABLE {$tabelaCap} ADD COLUMN IF NOT EXISTS paradas TEXT");
@pg_query($conn, "ALTER TABLE {$tabelaCap} ADD COLUMN IF NOT EXISTS data_impressao DATE");
@pg_query($conn, "ALTER TABLE {$tabelaCap} ADD COLUMN IF NOT EXISTS hora_impressa TIME");
@pg_query($conn, "ALTER TABLE {$tabelaCap} ADD COLUMN IF NOT EXISTS login_impressao VARCHAR(60)");

$seqName = "{$domain}_seq_carregamento_seq";
@pg_query($conn, "CREATE SEQUENCE IF NOT EXISTS {$seqName}");
@pg_query($conn, "ALTER TABLE {$tabelaCarregamento} ALTER COLUMN seq_carregamento SET DEFAULT nextval('{$seqName}')");

$modo = strtolower(trim((string)($input['modo'] ?? 'ativos')));
$dias = (int)($input['dias'] ?? 30);
if ($dias <= 0) $dias = 30;
if ($dias > 90) $dias = 90;
$dataInicio = date('Y-m-d', strtotime('-' . ($dias - 1) . ' days'));

$filtroSerieRve = (in_array(strtoupper($domain), ['RVE', 'BNR'], true)) ? " AND UPPER(COALESCE(c.ser_cte, '')) <> 'SAS'" : "";

// ─── Metadados/join da tabela de CT-es (usado no select base e nas re-agregações) ─
$tblCte  = "{$domain}_cte";
$cteCols = null;
$cteCol = function(string $col) use ($conn, $tblCte, &$cteCols): bool {
    if ($cteCols === null) {
        $cteCols = [];
        try {
            $resCols = sql(
                "SELECT column_name
                 FROM information_schema.columns
                 WHERE table_schema = 'public'
                   AND lower(table_name) = lower(\$1)",
                [$tblCte],
                $conn
            );
            while ($resCols && ($r = pg_fetch_assoc($resCols))) {
                $name = strtolower(trim((string)($r['column_name'] ?? '')));
                if ($name !== '') $cteCols[$name] = true;
            }
        } catch (Exception $e) {
            $cteCols = [];
        }
    }
    return isset($cteCols[strtolower($col)]);
};
$carCols = null;
$carCol = function(string $col) use ($conn, $tabelaCarregamento, &$carCols): bool {
    if ($carCols === null) {
        $carCols = [];
        try {
            $resCols = sql(
                "SELECT column_name
                 FROM information_schema.columns
                 WHERE table_schema = 'public'
                   AND lower(table_name) = lower(\$1)",
                [$tabelaCarregamento],
                $conn
            );
            while ($resCols && ($r = pg_fetch_assoc($resCols))) {
                $name = strtolower(trim((string)($r['column_name'] ?? '')));
                if ($name !== '') $carCols[$name] = true;
            }
        } catch (Exception $e) {
            $carCols = [];
        }
    }
    return isset($carCols[strtolower($col)]);
};
$tableExists = function(string $table) use ($conn): bool {
    try {
        $resTable = sql(
            "SELECT 1
             FROM information_schema.tables
             WHERE table_schema = 'public' AND lower(table_name) = lower(\$1)
             LIMIT 1",
            [$table],
            $conn
        );
        return $resTable && pg_num_rows($resTable) > 0;
    } catch (Exception $e) {
        return false;
    }
};

$hasSeqCte = $cteCol('seq_cte');
$joinCteMatch = $hasSeqCte
    ? ("
        LEFT JOIN LATERAL (
            SELECT *
            FROM {$tblCte} cte2
            WHERE UPPER(BTRIM(cte2.ser_cte)) = UPPER(BTRIM(c.ser_cte))
              AND cte2.nro_cte = c.nro_cte
              AND NOT (
                    UPPER(BTRIM(COALESCE(cte2.tp_documento, ''))) = 'PRES SERVICO'
                AND UPPER(BTRIM(COALESCE(cte2.ser_cte, ''))) = '999'
              )
            ORDER BY cte2.seq_cte DESC
            LIMIT 1
        ) cte ON TRUE
    ")
    : ("
        LEFT JOIN {$tblCte} cte
               ON UPPER(BTRIM(cte.ser_cte)) = UPPER(BTRIM(c.ser_cte))
              AND cte.nro_cte = c.nro_cte
              AND NOT (
                    UPPER(BTRIM(COALESCE(cte.tp_documento, ''))) = 'PRES SERVICO'
                AND UPPER(BTRIM(COALESCE(cte.ser_cte, ''))) = '999'
              )
    ");
// Cubagem do documento: fallback quando a cubagem gravada no carregamento for 0
$selCubDoc = $cteCol('cubagem') ? "COALESCE(cte.cubagem, 0)" : "0";
$selBnrMercCrit = (strtoupper($domain) === 'BNR' && $cteCol('cnpj_emit') && $cteCol('vlr_merc'))
    ? "BOOL_OR(regexp_replace(COALESCE(cte.cnpj_emit::text, ''), '\\\\D', '', 'g') = '88933114003827' AND COALESCE(cte.vlr_merc, 0) >= 300000) AS bnr_merc_critico,"
    : "FALSE AS bnr_merc_critico,";

$sqlCarregamentos = "
    SELECT
        c.seq_carregamento,
        c.placa_provisoria,
        MAX(
            CASE
                WHEN UPPER(COALESCE(c.origem_criacao, '')) = 'SSW' THEN 3
                WHEN UPPER(COALESCE(c.origem_criacao, '')) = 'AUTO' THEN 2
                WHEN UPPER(COALESCE(c.origem_criacao, '')) = 'MANUAL' THEN 1
                ELSE 0
            END
        ) AS origem_rank,
        SUM(
            CASE
                WHEN (c.nro_cte::text ~ '^[0-9]+$' AND (c.nro_cte::text)::int > 0) THEN 1
                ELSE 0
            END
        ) AS total_ctes,
        SUM(
            CASE
                WHEN (c.nro_cte::text ~ '^[0-9]+$' AND (c.nro_cte::text)::int > 0 AND COALESCE(c.lido, FALSE) = TRUE) THEN 1
                ELSE 0
            END
        ) AS total_lidos_transfer,
        SUM(
            CASE
                WHEN (c.nro_cte::text ~ '^[0-9]+$' AND (c.nro_cte::text)::int > 0 AND COALESCE(c.bipado, FALSE) = TRUE) THEN 1
                ELSE 0
            END
        ) AS total_bipados,
        MIN(c.data_inicio_bipagem) AS data_inicio_bipagem,
        MIN(c.hora_inicio_bipagem) AS hora_inicio_bipagem,
        COALESCE(SUM(COALESCE(c.vlr_frete_cte, 0)), 0) AS total_frete,
        COALESCE(SUM(COALESCE(c.vlr_merc_cte, 0)), 0)  AS total_mercadoria,
        {$selBnrMercCrit}
        COALESCE(SUM(COALESCE(c.peso_cte, 0)), 0)      AS total_peso,
        COALESCE(SUM(COALESCE(NULLIF(c.cubagem_cte, 0), {$selCubDoc})), 0) AS total_cubagem,
        MIN((c.data_inclusao::timestamp + c.hora_inclusao::time)) AS inicio_ts,
        MAX((c.data_finalizacao::timestamp + c.hora_finalizacao::time)) AS fim_ts,
        BOOL_OR(COALESCE(c.adiado, FALSE))       AS adiado,
        BOOL_OR(
            TRIM(UPPER(COALESCE(c.destino, ''))) = ''
            OR TRIM(UPPER(COALESCE(c.destino, ''))) = UPPER($1)
        ) AS destino_vazio,
        MIN(c.login_inclusao)                   AS login_criacao,
        MAX(c.data_finalizacao)                 AS data_finalizacao,
        MAX(c.hora_finalizacao)                 AS hora_finalizacao,
        MAX(c.login_finalizacao)                AS login_finalizacao,
        MAX(cap.nro_linha)                      AS nro_linha,
        COALESCE(
            (SELECT NULLIF(BTRIM(destino), '') FROM {$tabelaCarregamento}
             WHERE unidade = \$1 AND seq_carregamento = c.seq_carregamento
               AND NULLIF(BTRIM(destino), '') IS NOT NULL LIMIT 1),
            MAX(NULLIF(BTRIM(cap.destino), ''))
        ) AS destino,
        COALESCE(
            (SELECT NULLIF(BTRIM(unidades), '') FROM {$tabelaCarregamento}
             WHERE unidade = \$1 AND seq_carregamento = c.seq_carregamento
               AND NULLIF(BTRIM(unidades), '') IS NOT NULL LIMIT 1),
            MAX(NULLIF(BTRIM(cap.paradas), ''))
        ) AS paradas,
        (SELECT setores_entrega FROM {$tabelaCarregamento} WHERE unidade = \$1 AND seq_carregamento = c.seq_carregamento AND setores_entrega IS NOT NULL AND setores_entrega <> '' LIMIT 1) AS setores_entrega,
        v.capacidade_ton,
        v.capacidade_m3,
        cap.cap_ton,
        cap.cap_m3,
        cap.vlr_frete_carreteiro,
        cap.custo_entrega,
        COALESCE(cap.simulado, FALSE) AS simulado,
        MAX(cap.tp_carregamento) AS tp_carregamento,
        MAX(cap.data_impressao) AS data_impressao,
        MAX(cap.hora_impressa) AS hora_impressa,
        MAX(cap.login_impressao) AS login_impressao,
        cap.seq_carregamento_conjunto
    FROM {$tabelaCarregamento} c
    LEFT JOIN {$tabelaVeiculo} v
           ON UPPER(v.placa) = UPPER(c.placa_provisoria)
    LEFT JOIN {$tabelaCap} cap
           ON cap.unidade = \$1 AND cap.seq_carregamento = c.seq_carregamento
    {$joinCteMatch}
    WHERE c.unidade = \$1 {$filtroSerieRve}
    GROUP BY c.seq_carregamento, c.placa_provisoria, v.capacidade_ton, v.capacidade_m3, cap.cap_ton, cap.cap_m3, cap.vlr_frete_carreteiro, cap.custo_entrega, cap.simulado, cap.nro_linha, cap.seq_carregamento_conjunto
";

if ($modo === 'calendario') {
    $sqlCarregamentos .= "
    HAVING
        MAX(c.data_finalizacao) IS NULL
        OR MIN(c.data_inclusao) >= \$2
        OR MAX(c.data_finalizacao) >= \$2
    ORDER BY MIN(c.data_inclusao) DESC, MIN(c.hora_inclusao) DESC
";
} else {
    $sqlCarregamentos .= "
    HAVING MAX(c.data_finalizacao) IS NULL
    ORDER BY MIN(c.data_inclusao) DESC, MIN(c.hora_inclusao) DESC
";
}

try {
    $paramsSql = [$unidade];
    if ($modo === 'calendario') $paramsSql[] = $dataInicio;
    $resCarregamentos = sql($sqlCarregamentos, $paramsSql, $conn);
} catch (Exception $e) {
    respondJson(['success' => false, 'message' => 'Erro ao buscar carregamentos.']);
}

$carregamentos = [];
$idxPorPlaca   = [];
$idxPorSeq     = [];

while ($resCarregamentos && ($row = pg_fetch_assoc($resCarregamentos))) {
    $placa = $row['placa_provisoria'] ?? '';
    if ($placa === '') continue;
    $seqCarreg = ($row['seq_carregamento'] !== null && $row['seq_carregamento'] !== '') ? (int)$row['seq_carregamento'] : null;

    $destino = strtoupper(trim($row['destino'] ?? ''));
    // Fallback: extrai destino da placa fictícia (ex: SAO-CTB → CTB)
    if ($destino === '' && preg_match('/^[A-Z0-9]{2,5}-([A-Z0-9]{2,5})$/', $placa, $m)) {
        $destino = strtoupper($m[1]);
    }
    $paradas = $row['paradas'] ?? '';

    $capTon = $row['cap_ton'] !== null ? (float)$row['cap_ton'] : ($row['capacidade_ton'] !== null ? (float)$row['capacidade_ton'] : null);
    $capM3  = $row['cap_m3']  !== null ? (float)$row['cap_m3']  : ($row['capacidade_m3']  !== null ? (float)$row['capacidade_m3']  : null);
    $vlrFreteCarreteiro = ($row['vlr_frete_carreteiro'] !== null && $row['vlr_frete_carreteiro'] !== '') ? (float)$row['vlr_frete_carreteiro'] : null;
    $custoEntrega = ($row['custo_entrega'] !== null && $row['custo_entrega'] !== '') ? (float)$row['custo_entrega'] : null;
    $vlrMinFrete = null;

    if ($capTon === null || $capTon <= 0) $capTon = 27.0;
    if ($capM3  === null || $capM3  <= 0) $capM3  = 67.0;

    $idx = count($carregamentos);
    $idxPorPlaca[$placa] = $idx;
    if ($seqCarreg !== null && $seqCarreg > 0) $idxPorSeq[$seqCarreg] = $idx;
    $rank = (int)($row['origem_rank'] ?? 0);
    $origemCriacao = null;
    if ($rank >= 3) $origemCriacao = 'SSW';
    elseif ($rank === 2) $origemCriacao = 'AUTO';
    elseif ($rank === 1) $origemCriacao = 'MANUAL';
    else {
        if (preg_match('/^[A-Z0-9]{2,5}-[A-Z0-9]{2,5}$/', $placa)) $origemCriacao = 'AUTO';
        else $origemCriacao = 'MANUAL';
    }
    $inicioTs = (string)($row['inicio_ts'] ?? '');
    $fimTs = (string)($row['fim_ts'] ?? '');
    $dataCriacao = $inicioTs !== '' ? substr($inicioTs, 0, 10) : ($row['data_criacao'] ?? null);
    $horaCriacao = $inicioTs !== '' ? substr($inicioTs, 11, 8) : ($row['hora_criacao'] ?? null);
    $dataFinal = $fimTs !== '' ? substr($fimTs, 0, 10) : ($row['data_finalizacao'] ?? null);
    $horaFinal = $fimTs !== '' ? substr($fimTs, 11, 8) : ($row['hora_finalizacao'] ?? null);

    // Tipo do carregamento: sempre considerar a coluna tp_carregamento; fallback por setores_entrega/destino.
    $tpCarreg = strtoupper(trim((string)($row['tp_carregamento'] ?? '')));
    $setoresEntregaRaw = trim((string)($row['setores_entrega'] ?? ''));
    if ($setoresEntregaRaw !== '') {
        $tpCarreg = 'E';
    } elseif ($tpCarreg !== 'T' && $tpCarreg !== 'E') {
        $tpCarreg = (((string)($row['destino_vazio'] ?? '')) === 't') ? 'E' : 'T';
    }

    $totalLidosTransfer = (int)($row['total_lidos_transfer'] ?? 0);
    $totalBipados = (int)($row['total_bipados'] ?? 0);
    $totalLidos = max($totalLidosTransfer, $totalBipados);

    $carregamentos[] = [
        'seq_carregamento'  => $seqCarreg,
        'placa_provisoria' => $placa,
        'origem_criacao'   => $origemCriacao,
        'tp_carregamento'  => $tpCarreg,
        'modo_carregamento' => ($tpCarreg === 'E') ? 'ENTREGA' : 'TRANSFERENCIA',
        'setores_entrega'  => ($row['setores_entrega'] ?? null),
        'simulado'         => ((string)($row['simulado'] ?? '') === 't'),
        'total_ctes'       => (int)($row['total_ctes'] ?? 0),
        'total_lidos'      => $totalLidos,
        'bipagem_iniciada' => (($row['data_inicio_bipagem'] ?? null) !== null && (string)($row['data_inicio_bipagem'] ?? '') !== ''),
        'total_frete'      => (float)($row['total_frete'] ?? 0),
        'total_frete_cif'  => null,
        'total_frete_fob'  => null,
        'total_mercadoria' => (float)($row['total_mercadoria'] ?? 0),
        'bnr_merc_critico' => ((string)($row['bnr_merc_critico'] ?? '') === 't'),
        'total_peso'       => (float)($row['total_peso'] ?? 0),
        'total_cubagem'    => (float)($row['total_cubagem'] ?? 0),
        'data_criacao'     => $dataCriacao,
        'hora_criacao'     => $horaCriacao,
        'login_criacao'    => $row['login_criacao'] ?? '',
        'data_finalizacao' => $dataFinal,
        'hora_finalizacao' => $horaFinal,
        'login_finalizacao' => $row['login_finalizacao'] ?? null,
        'data_impressao'   => ($row['data_impressao'] ?? null),
        'hora_impressa'    => ($row['hora_impressa'] ?? null),
        'login_impressao'  => (isset($row['login_impressao']) && trim((string)$row['login_impressao']) !== '') ? trim((string)$row['login_impressao']) : null,
        'adiado'           => ((string)($row['adiado'] ?? '') === 't'),
        'nro_linha'        => ($row['nro_linha'] !== null && $row['nro_linha'] !== '') ? (int)$row['nro_linha'] : null,
        'capacidade_ton'   => $capTon,
        'capacidade_m3'    => $capM3,
        'vlr_min_frete'    => $vlrMinFrete,
        'vlr_frete_carreteiro' => $vlrFreteCarreteiro,
        'custo_entrega'    => ($tpCarreg === 'E') ? $custoEntrega : null,
        'seq_carregamento_conjunto' => ($row['seq_carregamento_conjunto'] !== null && $row['seq_carregamento_conjunto'] !== '') ? (int)$row['seq_carregamento_conjunto'] : null,
        'destino'          => $destino !== '' ? $destino : null,
        'paradas'          => $paradas !== '' ? $paradas : null,
        'ctes'             => [],
    ];
}

if (count($carregamentos) === 0) {
    respondJson(['success' => true, 'carregamentos' => []]);
}

$mapDestinoCompart = [];
$mapHubCompartCsv = [];
try {
    $resUnid = sql(
        "SELECT sigla, COALESCE(unidades_compart, '') AS unidades_compart
         FROM {$tabelaUnidade}
         WHERE COALESCE(unidades_compart, '') <> ''",
        [],
        $conn
    );
    if ($resUnid) {
        while ($ru = pg_fetch_assoc($resUnid)) {
            $hubSigla = strtoupper(trim((string)($ru['sigla'] ?? '')));
            if ($hubSigla === '') continue;
            $csv = strtoupper(trim((string)($ru['unidades_compart'] ?? '')));
            if ($csv === '') continue;
            if (!isset($mapHubCompartCsv[$hubSigla])) $mapHubCompartCsv[$hubSigla] = $csv;
            $parts = preg_split('/[,\s;]+/', $csv);
            if (!is_array($parts)) continue;
            foreach ($parts as $p) {
                $u = strtoupper(trim((string)$p));
                if ($u === '' || !preg_match('/^[A-Z0-9]{2,5}$/', $u)) continue;
                if (!isset($mapDestinoCompart[$u])) $mapDestinoCompart[$u] = $hubSigla;
            }
        }
    }
} catch (Exception $e) {
    $mapDestinoCompart = [];
    $mapHubCompartCsv = [];
}

$linhasMap = [];
$nros = [];
foreach ($carregamentos as $c) {
    $n = (int)($c['nro_linha'] ?? 0);
    if ($n > 0) $nros[$n] = true;
}
if (count($nros) > 0) {
    $listaNros = array_keys($nros);
    foreach (array_chunk($listaNros, 500) as $chunk) {
        $params = [$unidade];
        $ph = [];
        $p = 2;
        foreach ($chunk as $n) {
            $ph[] = '$' . $p;
            $params[] = (int)$n;
            $p += 1;
        }
        if (empty($ph)) continue;
        $q = "
            SELECT
                nro_linha,
                COALESCE(nome, '') AS nome,
                COALESCE(sigla_dest, '') AS sigla_dest,
                COALESCE(unidades, '') AS unidades
            FROM {$tabelaLinha}
            WHERE sigla_emit = \$1
              AND nro_linha IN (" . implode(',', $ph) . ")
        ";
        $resLin = @pg_query_params($conn, $q, $params);
        if ($resLin) {
            while ($r = pg_fetch_assoc($resLin)) {
                $n = (int)($r['nro_linha'] ?? 0);
                if ($n <= 0) continue;
                $linhasMap[$n] = [
                    'linha_nome' => (string)($r['nome'] ?? ''),
                    'linha_dest' => (string)($r['sigla_dest'] ?? ''),
                    'linha_unidades' => (string)($r['unidades'] ?? ''),
                ];
            }
        }
    }
}

if (count($linhasMap) > 0) {
    foreach ($carregamentos as &$c) {
        $n = (int)($c['nro_linha'] ?? 0);
        $origemCri = strtoupper(trim((string)($c['origem_criacao'] ?? '')));
        $isManualOrAdiado = ($origemCri === 'MANUAL') || ((bool)($c['adiado'] ?? false));
        if ($n > 0 && isset($linhasMap[$n])) {
            $c['linha_nome'] = $linhasMap[$n]['linha_nome'];
            $c['linha_dest'] = $linhasMap[$n]['linha_dest'];
            $c['linha_unidades'] = $linhasMap[$n]['linha_unidades'];
            if (!$isManualOrAdiado) {
                $destLinha = strtoupper(trim((string)($linhasMap[$n]['linha_dest'] ?? '')));
                if ($destLinha !== '') {
                    $c['destino'] = $destLinha;
                }
            }
        } else {
            $c['linha_nome'] = null;
            $c['linha_dest'] = null;
            $c['linha_unidades'] = null;
        }
    }
    unset($c);
}

$normCsvSiglas = static function(string $csv): string {
    $csv = strtoupper(trim((string)$csv));
    if ($csv === '') return '';
    $parts = preg_split('/[,\s;]+/', $csv);
    if (!is_array($parts)) return '';
    $out = [];
    $seen = [];
    foreach ($parts as $p) {
        $u = strtoupper(trim((string)$p));
        if ($u === '' || !preg_match('/^[A-Z0-9]{2,5}$/', $u)) continue;
        if (isset($seen[$u])) continue;
        $seen[$u] = true;
        $out[] = $u;
    }
    return implode(',', $out);
};

$linhasPorRota = [];
try {
    $resAllLin = sql(
        "SELECT nro_linha, COALESCE(nome, '') AS nome, COALESCE(sigla_dest, '') AS sigla_dest, COALESCE(unidades, '') AS unidades
         FROM {$tabelaLinha}
         WHERE sigla_emit = $1",
        [$unidade],
        $conn
    );
    while ($resAllLin && ($r = pg_fetch_assoc($resAllLin))) {
        $n = (int)($r['nro_linha'] ?? 0);
        if ($n <= 0) continue;
        $dest = strtoupper(trim((string)($r['sigla_dest'] ?? '')));
        if ($dest === '') continue;
        $key = $normCsvSiglas((string)($r['unidades'] ?? '')) . '>' . $dest;
        $linhasPorRota[$key] = [
            'nro_linha' => $n,
            'linha_nome' => (string)($r['nome'] ?? ''),
            'linha_dest' => $dest,
            'linha_unidades' => (string)($r['unidades'] ?? ''),
        ];
    }
} catch (Exception $e) {
    $linhasPorRota = [];
}

foreach ($carregamentos as &$c) {
    $tp = strtoupper(trim((string)($c['tp_carregamento'] ?? '')));
    $seq = (int)($c['seq_carregamento'] ?? 0);
    $n = (int)($c['nro_linha'] ?? 0);
    $destFinal = strtoupper(trim((string)($c['destino'] ?? '')));
    if ($tp !== 'T' || $seq <= 0 || $destFinal === '' || $n > 0) continue;
    $key = $normCsvSiglas((string)($c['paradas'] ?? '')) . '>' . $destFinal;
    if (!isset($linhasPorRota[$key])) continue;
    $match = $linhasPorRota[$key];
    $c['nro_linha'] = (int)($match['nro_linha'] ?? 0) ?: null;
    $c['linha_nome'] = (string)($match['linha_nome'] ?? '');
    $c['linha_dest'] = (string)($match['linha_dest'] ?? '');
    $c['linha_unidades'] = (string)($match['linha_unidades'] ?? '');
    try {
        sql(
            "UPDATE {$tabelaCap}
             SET nro_linha = $3
             WHERE unidade = $1
               AND seq_carregamento = $2
               AND (nro_linha IS NULL OR nro_linha = 0)",
            [$unidade, $seq, (int)($match['nro_linha'] ?? 0)],
            $conn
        );
    } catch (Exception $e) {}
}
unset($c);
foreach ($carregamentos as &$c) {
    $destinoFinal = strtoupper(trim((string)($c['destino'] ?? '')));
    $hub = null;
    if ($destinoFinal !== '' && isset($mapDestinoCompart[$destinoFinal])) {
        $hub = (string)$mapDestinoCompart[$destinoFinal];
    }
    $c['hub_destino_compart'] = ($hub !== null && $hub !== '') ? $hub : null;
}
unset($c);

$hubsSet = [];
foreach ($mapDestinoCompart as $u => $hub) {
    $hub = strtoupper(trim((string)$hub));
    if ($hub !== '') $hubsSet[$hub] = true;
}

$seqs = [];
foreach ($carregamentos as $c) {
    $seq = (int)($c['seq_carregamento'] ?? 0);
    if ($seq > 0) $seqs[$seq] = true;
}

$destinosPorSeq = [];
if (count($seqs) > 0) {
    $listaSeqs = array_keys($seqs);
    foreach (array_chunk($listaSeqs, 500) as $chunk) {
        $params = [$unidade];
        $ph = [];
        $p = 2;
        foreach ($chunk as $seq) {
            $ph[] = '$' . $p;
            $params[] = (int)$seq;
            $p += 1;
        }
        if (empty($ph)) continue;
        $q = "
            SELECT
                seq_carregamento,
                UPPER(COALESCE(NULLIF(setor_cte, ''), NULLIF(destino_cte, ''), NULLIF(destino, ''))) AS dest
            FROM {$tabelaCarregamento}
            WHERE unidade = \$1
              AND seq_carregamento IN (" . implode(',', $ph) . ")
              AND COALESCE(nro_cte, 0) > 0
              AND COALESCE(NULLIF(setor_cte, ''), NULLIF(destino_cte, ''), NULLIF(destino, '')) IS NOT NULL
            GROUP BY seq_carregamento, UPPER(COALESCE(NULLIF(setor_cte, ''), NULLIF(destino_cte, ''), NULLIF(destino, '')))
        ";
        $res = sql($q, $params, $conn);
        if ($res) {
            while ($r = pg_fetch_assoc($res)) {
                $seq = (int)($r['seq_carregamento'] ?? 0);
                $dest = strtoupper(trim((string)($r['dest'] ?? '')));
                if ($seq <= 0 || $dest === '') continue;
                if (!isset($destinosPorSeq[$seq])) $destinosPorSeq[$seq] = [];
                $destinosPorSeq[$seq][] = $dest;
            }
        }
    }
}

foreach ($carregamentos as &$c) {
    $seq = (int)($c['seq_carregamento'] ?? 0);
    $destFinal = strtoupper(trim((string)($c['destino'] ?? '')));
    $destinos = $seq > 0 && isset($destinosPorSeq[$seq]) ? $destinosPorSeq[$seq] : [];
    $tpCarreg = strtoupper(trim((string)($c['tp_carregamento'] ?? '')));
    $setoresEntrega = strtoupper(trim((string)($c['setores_entrega'] ?? '')));

    $isCentralizadora = ($destFinal !== '' && isset($hubsSet[$destFinal]));
    $c['destino_centralizadora'] = $isCentralizadora;
    $c['unidades_compart'] = $isCentralizadora ? (string)($mapHubCompartCsv[$destFinal] ?? '') : '';
    $origem = strtoupper(trim((string)($c['origem_criacao'] ?? '')));
    $adiado = (bool)($c['adiado'] ?? false);
    $forcarManual = ($origem === 'MANUAL') || $adiado;

    $out = [];
    $seen = [];

    if ($tpCarreg === 'E' && $setoresEntrega !== '') {
        $parts = preg_split('/[,\s;]+/', $setoresEntrega);
        if (is_array($parts)) {
            foreach ($parts as $p) {
                $s = strtoupper(trim((string)$p));
                if ($s === '') continue;
                if (isset($seen[$s])) continue;
                $seen[$s] = true;
                $out[] = $s;
            }
        }
    }

    if (!$forcarManual || $origem === 'MANUAL') {
        foreach ($destinos as $d) {
            $d = strtoupper(trim((string)$d));
            if ($d === '') continue;
            if ($d === '' || isset($seen[$d])) continue;
            $seen[$d] = true;
            $out[] = $d;
        }
    }

    if ($forcarManual || count($out) === 0) {
        $paradasStr = strtoupper(trim((string)($c['paradas'] ?? '')));
        $parts = $paradasStr !== '' ? preg_split('/[,\s;]+/', $paradasStr) : [];
        if (is_array($parts)) {
            foreach ($parts as $p) {
                $u = strtoupper(trim((string)$p));
                if ($u === '' || !preg_match('/^[A-Z0-9]{2,5}$/', $u)) continue;
                if ($destFinal !== '' && $u === $destFinal) continue;
                if ($u === '' || isset($seen[$u])) continue;
                $seen[$u] = true;
                $out[] = $u;
            }
        }
    }

    if ($destFinal !== '') {
        $out = array_values(array_filter($out, function($d) use ($destFinal) { return $d !== $destFinal; }));
        $out[] = $destFinal;
    }

    if (count($out) === 0 && $destFinal !== '') $out = [$destFinal];
    $c['destinos_card'] = count($out) > 0 ? implode(', ', $out) : null;
}
unset($c);

if ($modo === 'calendario') {
    $dtMinRestore = date('Y-m-d', strtotime('-2 days'));
    $maxRestore = 8;
    $did = 0;
    foreach ($carregamentos as $idx => $car) {
        if ($did >= $maxRestore) break;
        $dataFinal = trim((string)($car['data_finalizacao'] ?? ''));
        $qtd = (int)($car['total_ctes'] ?? 0);
        $sim = (bool)($car['simulado'] ?? false);
        if ($sim) continue;
        if ($qtd > 0) continue;
        if ($dataFinal === '' || $dataFinal < $dtMinRestore) continue;
        $seq = (int)($car['seq_carregamento'] ?? 0);
        if ($seq <= 0) continue;
        $dtRef = null;
        if (preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $dataFinal, $m)) {
            $dtRef = DateTime::createFromFormat('Y-m-d', "{$m[1]}-{$m[2]}-{$m[3]}");
        }

        $out = ssw_restore_ctes_carregamento($conn, $domain, $unidade, $login, $car, $dtRef);
        $added = (int)($out['added'] ?? 0);
        if (($out['success'] ?? false) && $added > 0) {
            $did += 1;
            try {
                $filtroSerieRveAgg = (in_array(strtoupper($domain), ['RVE', 'BNR'], true)) ? " AND UPPER(COALESCE(c.ser_cte, '')) <> 'SAS'" : "";
                $resAgg = sql(
                    "SELECT
                        COUNT(*) FILTER (WHERE c.nro_cte > 0) AS total_ctes,
                        COALESCE(SUM(COALESCE(c.vlr_frete_cte, 0)), 0) AS total_frete,
                        COALESCE(SUM(COALESCE(c.vlr_merc_cte, 0)), 0)  AS total_mercadoria,
                        COALESCE(SUM(COALESCE(c.peso_cte, 0)), 0)      AS total_peso,
                        COALESCE(SUM(COALESCE(NULLIF(c.cubagem_cte, 0), {$selCubDoc})), 0) AS total_cubagem
                     FROM {$tabelaCarregamento} c
                     {$joinCteMatch}
                     WHERE c.unidade = $1
                       AND c.seq_carregamento = $2
                       {$filtroSerieRveAgg}",
                    [$unidade, $seq],
                    $conn
                );
                if ($resAgg && pg_num_rows($resAgg) > 0) {
                    $ra = pg_fetch_assoc($resAgg);
                    $carregamentos[$idx]['total_ctes'] = (int)($ra['total_ctes'] ?? 0);
                    $carregamentos[$idx]['total_frete'] = (float)($ra['total_frete'] ?? 0);
                    $carregamentos[$idx]['total_mercadoria'] = (float)($ra['total_mercadoria'] ?? 0);
                    $carregamentos[$idx]['total_peso'] = (float)($ra['total_peso'] ?? 0);
                    $carregamentos[$idx]['total_cubagem'] = (float)($ra['total_cubagem'] ?? 0);
                }
            } catch (Exception $e) {
            }
        }
    }

    $hasLoadSector = $carCol('setor_cte');
    $hasLoadDestination = $carCol('destino_cte');
    $hasLoadNumber = $carCol('nro_cte');
    $hasLoadSeries = $carCol('ser_cte');
    $hasActualDestination = $cteCol('sigla_dest') && $cteCol('ser_cte') && $cteCol('nro_cte')
        && $hasLoadNumber && $hasLoadSeries;
    $actualDestinationSelect = $hasActualDestination
        ? "NULLIF(UPPER(BTRIM(actual.sigla_dest)), '')"
        : "NULL::text";
    $actualDestinationJoin = '';
    if ($hasActualDestination) {
        $actualCidadeJoin = '';
        if (
            in_array(strtoupper($domain), ['RVE', 'BNR'], true)
            && $cteCol('seq_cidade_entr')
            && $tableExists("{$domain}_cid_param")
        ) {
            $actualDestinationSelect = "CASE
                WHEN UPPER(BTRIM(COALESCE(actual.sigla_dest, ''))) = 'FEC'
                 AND COALESCE(cidp.unidade, '') <> ''
                THEN UPPER(BTRIM(cidp.unidade))
                ELSE NULLIF(UPPER(BTRIM(actual.sigla_dest)), '')
            END";
            $actualCidadeJoin = "LEFT JOIN {$domain}_cid_param cidp ON cidp.seq_cidade = actual.seq_cidade_entr";
        }
        $actualCidadeSelect = ($actualCidadeJoin !== '') ? ', cte.seq_cidade_entr' : '';
        $actualDestinationJoin = "
            LEFT JOIN LATERAL (
                SELECT UPPER(BTRIM(cte.sigla_dest::text)) AS sigla_dest{$actualCidadeSelect}
                FROM {$tblCte} cte
                WHERE regexp_replace(UPPER(BTRIM(cte.ser_cte::text)), '[^A-Z0-9]', '', 'g')
                        = regexp_replace(UPPER(BTRIM(c.ser_cte::text)), '[^A-Z0-9]', '', 'g')
                  AND CAST(NULLIF(regexp_replace(cte.nro_cte::text, '[^0-9]', '', 'g'), '') AS BIGINT)
                        = CAST(NULLIF(regexp_replace(c.nro_cte::text, '[^0-9]', '', 'g'), '') AS BIGINT)
                LIMIT 1
            ) actual ON TRUE
            {$actualCidadeJoin}
        ";
    }
    $loadDestinationParts = [];
    if ($hasLoadDestination) {
        $loadDestinationSelect = "NULLIF(UPPER(BTRIM(c.destino_cte::text)), '')";
        if ($actualCidadeJoin !== '') {
            $loadDestinationSelect = "CASE
                WHEN UPPER(BTRIM(COALESCE(c.destino_cte::text, ''))) = 'FEC'
                 AND COALESCE(cidp.unidade, '') <> ''
                THEN UPPER(BTRIM(cidp.unidade))
                ELSE NULLIF(UPPER(BTRIM(c.destino_cte::text)), '')
            END";
        }
        $loadDestinationParts[] = $loadDestinationSelect;
    }
    $loadDestinationParts[] = $actualDestinationSelect;
    if ($hasLoadSector) $loadDestinationParts[] = "NULLIF(UPPER(BTRIM(c.setor_cte::text)), '')";
    $liveDestinationExpr = 'COALESCE(' . implode(', ', $loadDestinationParts) . ')';
    $liveDestinationsBySeq = [];
    $sqlLiveDestinations = "
        SELECT c.seq_carregamento, {$liveDestinationExpr} AS destino
        FROM {$tabelaCarregamento} c
        {$actualDestinationJoin}
        WHERE c.unidade = \$1
          AND c.seq_carregamento IS NOT NULL
          AND c.nro_cte::text ~ '^[0-9]+$'
          AND (c.nro_cte::text)::BIGINT > 0
          {$filtroSerieRve}
          " . ($hasLoadNumber && $hasLoadSeries ? '' : 'AND FALSE') . "
        ORDER BY c.seq_carregamento, c.data_inclusao, c.hora_inclusao, c.nro_cte
    ";
    try {
        $resLiveDestinations = sql($sqlLiveDestinations, [$unidade], $conn);
        while ($resLiveDestinations && ($rowDestination = pg_fetch_assoc($resLiveDestinations))) {
            $seq = (int)($rowDestination['seq_carregamento'] ?? 0);
            $destination = strtoupper(trim((string)($rowDestination['destino'] ?? '')));
            if ($seq <= 0 || !preg_match('/^[A-Z0-9]{2,5}$/', $destination)) continue;
            if (!isset($liveDestinationsBySeq[$seq])) $liveDestinationsBySeq[$seq] = [];
            if (!in_array($destination, $liveDestinationsBySeq[$seq], true)) {
                $liveDestinationsBySeq[$seq][] = $destination;
            }
        }
    } catch (Exception $e) {
        $liveDestinationsBySeq = [];
    }
    foreach ($carregamentos as &$carregamento) {
        $seq = (int)($carregamento['seq_carregamento'] ?? 0);
        $destinations = $liveDestinationsBySeq[$seq] ?? [];
        if (count($destinations) > 0) {
            $carregamento['destinos_card'] = implode(', ', $destinations);
            if (trim((string)($carregamento['destino'] ?? '')) === '') {
                $carregamento['destino'] = $destinations[count($destinations) - 1];
            }
        } else {
            $savedRoute = [];
            foreach ([
                (string)($carregamento['paradas'] ?? ''),
                (string)($carregamento['destino'] ?? ''),
            ] as $routeValue) {
                foreach (preg_split('/[,\s;]+/', strtoupper(trim($routeValue))) ?: [] as $unit) {
                    $unit = trim((string)$unit);
                    if ($unit !== '' && preg_match('/^[A-Z0-9]{2,5}$/', $unit) && !in_array($unit, $savedRoute, true)) {
                        $savedRoute[] = $unit;
                    }
                }
            }
            if (count($savedRoute) > 0) $carregamento['destinos_card'] = implode(', ', $savedRoute);
        }
    }
    unset($carregamento);

    respondJson(['success' => true, 'carregamentos' => $carregamentos]);
}

$rotas = [];
$rotaPorIdx = [];
foreach ($carregamentos as $idx => $car) {
    $dest = strtoupper(trim((string)($car['destino'] ?? '')));
    if ($dest === '') continue;
    $paradasStr = (string)($car['paradas'] ?? '');
    $paradasArr = array_filter(array_map('trim', explode(',', strtoupper($paradasStr))), function($p) { return $p !== ''; });
    $paradasNorm = implode(',', $paradasArr);
    $key = $dest . '|' . $paradasNorm;
    $rotaPorIdx[$idx] = $key;
    $rotas[$key] = ['dest' => $dest, 'paradas' => $paradasNorm];
}

if (count($rotas) > 0) {
    $valuesSql = [];
    $paramsLinhas = [$unidade];
    $p = 2;
    foreach ($rotas as $r) {
        $valuesSql[] = '($' . $p . ', $' . ($p + 1) . ')';
        $paramsLinhas[] = $r['dest'];
        $paramsLinhas[] = $r['paradas'];
        $p += 2;
    }

    $sqlLinhas = "
        SELECT
            l.sigla_dest,
            COALESCE(l.unidades, '') AS unidades,
            l.vlr_min_frete
        FROM {$tabelaLinha} l
        INNER JOIN (VALUES " . implode(', ', $valuesSql) . ") AS v(sigla_dest, unidades)
            ON v.sigla_dest = l.sigla_dest
           AND v.unidades = COALESCE(l.unidades, '')
        WHERE l.sigla_emit = \$1
    ";

    try {
        $resLinhas = sql($sqlLinhas, $paramsLinhas, $conn);
        $minPorRota = [];
        while ($resLinhas && ($lr = pg_fetch_assoc($resLinhas))) {
            $k = strtoupper(trim((string)($lr['sigla_dest'] ?? ''))) . '|' . (string)($lr['unidades'] ?? '');
            $minPorRota[$k] = ($lr['vlr_min_frete'] !== null && $lr['vlr_min_frete'] !== '') ? (float)$lr['vlr_min_frete'] : null;
        }
        foreach ($rotaPorIdx as $idx => $key) {
            if (array_key_exists($key, $minPorRota)) {
                $carregamentos[$idx]['vlr_min_frete'] = $minPorRota[$key];
            }
        }
    } catch (Exception $e) {
    }
}

// ─── Busca CT-es de cada carregamento ─────────────────────────────────────────
$tblOcor = "{$domain}_ocorrencia";

$selVlrMerc = "c.vlr_merc_cte";
$selVlrFrete = "c.vlr_frete_cte";
$selTpFrete = $cteCol('tp_frete') ? "COALESCE(cte.tp_frete::text, '')" : "''";
$selPeso = "c.peso_cte";
$selCub = "c.cubagem_cte";
$selVol = "c.qtde_vol_cte";

$selDestPainel = "UPPER(BTRIM(COALESCE(c.destino_cte, ''))) AS destino_cte_painel,";
$joinOcorExtra = "
    LEFT JOIN {$tblOcor} ocorr
           ON ocorr.codigo = cte.ult_ocor
";
$selCodUltOcor = $cteCol('ult_ocor') ? "COALESCE(cte.ult_ocor::text, '')" : "''";
$selDescUltOcor = $cteCol('ult_ocor') ? "COALESCE(ocorr.descricao, '')" : "''";
$selDataUltOcor = ($cteCol('data_ult_ocor') || $cteCol('ult_ocor'))
    ? "COALESCE(TO_CHAR(cte.data_ult_ocor::date, 'DD/MM/YYYY'), '')"
    : "''";
$selHoraUltOcor = $cteCol('hora_ult_ocor')
    ? "COALESCE(TO_CHAR(NULLIF(cte.hora_ult_ocor::text, '')::time, 'HH24:MI'), '')"
    : "''";
$selPesoCalc = $cteCol('peso_calc') ? "COALESCE(cte.peso_calc::text, '')" : "''";
$selPlacaColeta = $cteCol('placa_coleta') ? "COALESCE(cte.placa_coleta, '')" : "''";
$hasSeqCidadeEntregaEntr = $cteCol('seq_cidade_entr');
$hasSeqCidadeEntrega = $cteCol('seq_cidade');
$hasSiglaDestEntrega = $cteCol('sigla_dest');
$joinCidadeEntrega = ($hasSeqCidadeEntregaEntr || $hasSeqCidadeEntrega)
    ? ("LEFT JOIN cidade cdent ON cdent.seq_cidade = cte." . ($hasSeqCidadeEntregaEntr ? "seq_cidade_entr" : "seq_cidade"))
    : "";
$selCidadeEntrega = ($hasSeqCidadeEntregaEntr || $hasSeqCidadeEntrega) ? "COALESCE(cdent.nome || '/' || cdent.uf, '')" : "''";
$selUnidadeEntrega = $hasSiglaDestEntrega ? "UPPER(BTRIM(COALESCE(cte.sigla_dest, '')))" : "''";
$selCepEntrega = $cteCol('cep_entrega') ? "COALESCE(cte.cep_entrega::text, '')" : "''";
$selEnderecoEntrega = $cteCol('endereco_entrega') ? "COALESCE(cte.endereco_entrega, '')" : "''";
$selBairroEntrega = $cteCol('bairro_entrega') ? "COALESCE(cte.bairro_entrega, '')" : "''";
$selCustoSeguro = $cteCol('custo_seguro') ? "COALESCE(cte.custo_seguro::text, '')" : "''";
$selCustoIcms = $cteCol('custo_icms') ? "COALESCE(cte.custo_icms::text, '')" : "''";
$selCustoPisCofins = $cteCol('custo_pis_cofins') ? "COALESCE(cte.custo_pis_cofins::text, '')" : "''";
$selCustoGris = $cteCol('custo_gris') ? "COALESCE(cte.custo_gris::text, '')" : "''";
$selCustoPedagio = $cteCol('custo_pedagio') ? "COALESCE(cte.custo_pedagio::text, '')" : "''";
$selCustoExpedicao = $cteCol('custo_expedicao') ? "COALESCE(cte.custo_expedicao::text, '')" : "''";
$selCustoTransbordo = $cteCol('custo_transbordo') ? "COALESCE(cte.custo_transbordo::text, '')" : "''";
$selCustoVendedor = $cteCol('custo_vendedor') ? "COALESCE(cte.custo_vendedor::text, '')" : "''";
$selCustoRecepcao = $cteCol('custo_recepcao') ? "COALESCE(cte.custo_recepcao::text, '')" : "''";
$selCustoDespDiv = $cteCol('custo_desp_div') ? "COALESCE(cte.custo_desp_div::text, '')" : "''";
$selCustoTransfReal = $cteCol('custo_transferencia_real') ? "COALESCE(cte.custo_transferencia_real::text, '')" : "''";
if (in_array(strtoupper($domain), ['RVE', 'BNR'], true)) {
    $tblCidParam = "{$domain}_cid_param";
    if ($hasSiglaDestEntrega && $hasSeqCidadeEntregaEntr) {
        $selUnidadeEntrega = "CASE
            WHEN UPPER(BTRIM(COALESCE(cte.sigla_dest, ''))) = 'FEC'
             AND COALESCE(cidp.unidade, '') <> ''
            THEN UPPER(BTRIM(cidp.unidade))
            ELSE UPPER(BTRIM(COALESCE(cte.sigla_dest, '')))
        END";
    }
    $joinCteDest = "
        {$joinCteMatch}
        {$joinOcorExtra}
        {$joinCidadeEntrega}
        LEFT JOIN {$tblCidParam} cidp
               ON cidp.seq_cidade = cte.seq_cidade_entr
    ";
    $selDestPainel = "CASE
        WHEN UPPER(BTRIM(COALESCE(c.destino_cte, ''))) = 'FEC' AND COALESCE(cidp.unidade, '') <> '' THEN UPPER(BTRIM(cidp.unidade))
        ELSE UPPER(BTRIM(COALESCE(c.destino_cte, '')))
    END AS destino_cte_painel,";
} else {
    $joinCteDest = "
        {$joinCteMatch}
        {$joinOcorExtra}
        {$joinCidadeEntrega}
    ";
}

$sqlCtes = "
    SELECT
        c.seq_carregamento,
        c.placa_provisoria,
        c.nro_cte,
        c.ser_cte,
        c.destino_cte,
        {$selDestPainel}
        c.setor_cte,
        c.data_emissao_cte,
        c.data_prev_ent_cte,
        c.remetente_cte,
        c.destinatario_cte,
        c.pagador_cte,
        c.cidade_destino_cte,
        {$selVlrMerc} AS vlr_merc_cte,
        {$selVlrFrete} AS vlr_frete_cte,
        {$selTpFrete} AS tp_frete_cte,
        {$selPeso} AS peso_cte,
        {$selCub} AS cubagem_cte,
        {$selVol} AS qtde_vol_cte,
        c.login_inclusao,
        c.data_inclusao,
        c.hora_inclusao,
        {$selCodUltOcor} AS cod_ult_ocor_cte,
        {$selDescUltOcor} AS desc_ult_ocor_cte,
        {$selDataUltOcor} AS data_ult_ocor_cte,
        {$selHoraUltOcor} AS hora_ult_ocor_cte,
        {$selPesoCalc} AS peso_calc_cte,
        {$selPlacaColeta} AS placa_coleta_cte,
        {$selCidadeEntrega} AS cidade_entrega_cte,
        {$selUnidadeEntrega} AS unidade_entrega_cte,
        {$selCepEntrega} AS cep_entrega_cte,
        {$selEnderecoEntrega} AS endereco_entrega_cte,
        {$selBairroEntrega} AS bairro_entrega_cte,
        {$selCustoSeguro} AS custo_seguro_cte,
        {$selCustoIcms} AS custo_icms_cte,
        {$selCustoPisCofins} AS custo_pis_cofins_cte,
        {$selCustoGris} AS custo_gris_cte,
        {$selCustoPedagio} AS custo_pedagio_cte,
        {$selCustoExpedicao} AS custo_expedicao_cte,
        {$selCustoTransbordo} AS custo_transbordo_cte,
        {$selCustoVendedor} AS custo_vendedor_cte,
        {$selCustoRecepcao} AS custo_recepcao_cte,
        {$selCustoDespDiv} AS custo_desp_div_cte,
        {$selCustoTransfReal} AS custo_transferencia_real_cte
    FROM {$tabelaCarregamento} c
    {$joinCteDest}
    WHERE c.unidade = \$1
      AND (c.nro_cte::text ~ '^[0-9]+$' AND (c.nro_cte::text)::int > 0)
      {$filtroSerieRve}
    ORDER BY c.placa_provisoria, c.data_inclusao, c.hora_inclusao
";

try {
    $resCtes = sql($sqlCtes, [$unidade], $conn);
    while ($resCtes && ($cteRow = pg_fetch_assoc($resCtes))) {
        $seqCte = ($cteRow['seq_carregamento'] !== null && $cteRow['seq_carregamento'] !== '') ? (int)$cteRow['seq_carregamento'] : 0;
        if ($seqCte <= 0) continue;
        if (!isset($idxPorSeq[$seqCte])) continue;
        $idx = $idxPorSeq[$seqCte];

        $serCte = $cteRow['ser_cte'] ?? '';
        $nroCte = $cteRow['nro_cte'] !== null ? (int)$cteRow['nro_cte'] : 0;
        $ctrc   = ($nroCte > 0 && $serCte !== '') ? ($serCte . str_pad($nroCte, 6, '0', STR_PAD_LEFT)) : '';

        $vlrFreteNum = (float)($cteRow['vlr_frete_cte'] ?? 0);
        $tpFrete = strtoupper(trim((string)($cteRow['tp_frete_cte'] ?? '')));
        if ($tpFrete === 'C') {
            $carregamentos[$idx]['total_frete_cif'] = (float)($carregamentos[$idx]['total_frete_cif'] ?? 0) + $vlrFreteNum;
        } elseif ($tpFrete !== '') {
            $carregamentos[$idx]['total_frete_fob'] = (float)($carregamentos[$idx]['total_frete_fob'] ?? 0) + $vlrFreteNum;
        } else {
            $pag = strtoupper(trim((string)($cteRow['pagador_cte'] ?? '')));
            $dest = strtoupper(trim((string)($cteRow['destinatario_cte'] ?? '')));
            if ($pag !== '' && $dest !== '' && $pag === $dest) {
                $carregamentos[$idx]['total_frete_fob'] = (float)($carregamentos[$idx]['total_frete_fob'] ?? 0) + $vlrFreteNum;
            } else {
                $carregamentos[$idx]['total_frete_cif'] = (float)($carregamentos[$idx]['total_frete_cif'] ?? 0) + $vlrFreteNum;
            }
        }

        $cteItem = [
            'seq_cte'        => $nroCte,
            'nroCte'         => $nroCte,
            'ser_cte'        => $serCte,
            'ctrc'           => $ctrc,
            'destino_cte'    => strtoupper(trim($cteRow['destino_cte'] ?? '')),
            'destino_cte_painel' => strtoupper(trim($cteRow['destino_cte_painel'] ?? '')),
            'setor'          => strtoupper(trim($cteRow['setor_cte'] ?? '')),
            'data_emissao'   => $cteRow['data_emissao_cte'] ?? '',
            'data_prev_ent'  => $cteRow['data_prev_ent_cte'] ?? '',
            'remetente'      => $cteRow['remetente_cte'] ?? '',
            'destinatario'   => $cteRow['destinatario_cte'] ?? '',
            'pagador'        => $cteRow['pagador_cte'] ?? '',
            'cidade'         => $cteRow['cidade_destino_cte'] ?? '',
            'vlr_merc'       => $cteRow['vlr_merc_cte'] ?? '',
            'vlr_frete'      => $cteRow['vlr_frete_cte'] ?? '',
            'tp_frete'       => $cteRow['tp_frete_cte'] ?? '',
            'peso'           => $cteRow['peso_cte'] ?? '',
            'cubagem'        => $cteRow['cubagem_cte'] ?? '',
            'qtde_vol'       => $cteRow['qtde_vol_cte'] ?? '',
            'login_inclusao' => $cteRow['login_inclusao'] ?? '',
            'data_inclusao'  => $cteRow['data_inclusao'] ?? null,
            'hora_inclusao'  => $cteRow['hora_inclusao'] ?? null,
            'codUltOcor'     => (string)($cteRow['cod_ult_ocor_cte'] ?? ''),
            'descUltOcor'    => (string)($cteRow['desc_ult_ocor_cte'] ?? ''),
            'dataUltOcor'    => trim(
                ((string)($cteRow['data_ult_ocor_cte'] ?? ''))
                . (((string)($cteRow['hora_ult_ocor_cte'] ?? '')) !== '' ? (' ' . (string)($cteRow['hora_ult_ocor_cte'] ?? '')) : '')
            ),
        ];
        if (($cteRow['peso_calc_cte'] ?? '') !== '') $cteItem['pesoCalc'] = (string)$cteRow['peso_calc_cte'];
        if (($cteRow['placa_coleta_cte'] ?? '') !== '') $cteItem['placaColeta'] = (string)$cteRow['placa_coleta_cte'];
        if (($cteRow['cidade_entrega_cte'] ?? '') !== '') $cteItem['cidadeEntrega'] = (string)$cteRow['cidade_entrega_cte'];
        if (($cteRow['unidade_entrega_cte'] ?? '') !== '') $cteItem['unidadeEntrega'] = (string)$cteRow['unidade_entrega_cte'];
        if (($cteRow['cep_entrega_cte'] ?? '') !== '') $cteItem['cepEntrega'] = (string)$cteRow['cep_entrega_cte'];
        if (($cteRow['endereco_entrega_cte'] ?? '') !== '') $cteItem['enderecoEntrega'] = (string)$cteRow['endereco_entrega_cte'];
        if (($cteRow['bairro_entrega_cte'] ?? '') !== '') $cteItem['bairroEntrega'] = (string)$cteRow['bairro_entrega_cte'];
        foreach ([
            'custoSeguro' => 'custo_seguro_cte',
            'custoIcms' => 'custo_icms_cte',
            'custoPisCofins' => 'custo_pis_cofins_cte',
            'custoGris' => 'custo_gris_cte',
            'custoPedagio' => 'custo_pedagio_cte',
            'custoExpedicao' => 'custo_expedicao_cte',
            'custoTransbordo' => 'custo_transbordo_cte',
            'custoVendedor' => 'custo_vendedor_cte',
            'custoRecepcao' => 'custo_recepcao_cte',
            'custoDespDiv' => 'custo_desp_div_cte',
            'custoTransferenciaReal' => 'custo_transferencia_real_cte',
        ] as $k => $dbk) {
            if (($cteRow[$dbk] ?? '') !== '') $cteItem[$k] = (string)$cteRow[$dbk];
        }
        $carregamentos[$idx]['ctes'][] = $cteItem;
    }
} catch (Exception $e) {}

$recalcDestinosCardFromCtes = function(array &$c) {
    $origem = strtoupper(trim((string)($c['origem_criacao'] ?? '')));
    $adiado = (bool)($c['adiado'] ?? false);
    $forcarManual = ($origem === 'MANUAL') || $adiado;
    $mesclarDestinosManual = $origem === 'MANUAL';
    if ($forcarManual && !$mesclarDestinosManual) return;

    $destFinal = strtoupper(trim((string)($c['destino'] ?? '')));
    $out = [];
    $seen = [];
    $ctes = isset($c['ctes']) && is_array($c['ctes']) ? $c['ctes'] : [];

    if (count($ctes) > 0) {
        foreach ($ctes as $cte) {
            $d = '';
            foreach ([
                $cte['destino_cte_painel'] ?? '',
                $cte['destino_cte'] ?? '',
                $cte['unidadeEntrega'] ?? '',
                $cte['setor'] ?? '',
            ] as $candidate) {
                $candidate = strtoupper(trim((string)$candidate));
                if ($candidate !== '') {
                    $d = $candidate;
                    break;
                }
            }
            if ($d === '' || !preg_match('/^[A-Z0-9]{2,5}$/', $d)) continue;
            if (isset($seen[$d])) continue;
            $seen[$d] = true;
            $out[] = $d;
        }
    }

    if ($mesclarDestinosManual || count($out) === 0) {
        $paradasStr = strtoupper(trim((string)($c['paradas'] ?? '')));
        $parts = $paradasStr !== '' ? preg_split('/[,\s;]+/', $paradasStr) : [];
        if (is_array($parts)) {
            foreach ($parts as $p) {
                $u = strtoupper(trim((string)$p));
                if ($u === '' || !preg_match('/^[A-Z0-9]{2,5}$/', $u)) continue;
                if (isset($seen[$u])) continue;
                $seen[$u] = true;
                $out[] = $u;
            }
        }
    }

    if ($destFinal !== '') {
        $out = array_values(array_filter($out, function($d) use ($destFinal) { return $d !== $destFinal; }));
        $out[] = $destFinal;
    }

    if (count($out) === 0 && $destFinal !== '') $out = [$destFinal];
    $c['destinos_card'] = count($out) > 0 ? implode(', ', $out) : null;
};

foreach ($carregamentos as &$c) {
    $recalcDestinosCardFromCtes($c);
}
unset($c);

respondJson(['success' => true, 'carregamentos' => $carregamentos]);
