<?php
/**
 * Reconstroi destino, paradas e linha em carregamento_capacidade usando os
 * CT-es associados a cada carregamento, em todos os dominios ativos.
 *
 * Uso:
 *   php backfill_carregamento_capacidade.php              (simulacao)
 *   php backfill_carregamento_capacidade.php --execute    (grava alteracoes)
 *   php backfill_carregamento_capacidade.php RVE --execute (um dominio)
 */
if (php_sapi_name() !== 'cli') {
    header('HTTP/1.1 403 Forbidden');
    exit('Acesso restrito a CLI.');
}

require_once '/var/www/html/lib/presto.php';

function backfill_table_exists($conn, string $table): bool {
    $res = @pg_query_params($conn, 'SELECT to_regclass($1)', [strtolower($table)]);
    if (!$res || pg_num_rows($res) === 0) return false;
    $name = pg_fetch_result($res, 0, 0);
    return $name !== null && $name !== '';
}

function backfill_column_exists($conn, string $table, string $column): bool {
    $res = @pg_query_params(
        $conn,
        "SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND lower(table_name) = $1 AND lower(column_name) = $2
         LIMIT 1",
        [strtolower($table), strtolower($column)]
    );
    return $res && pg_num_rows($res) > 0;
}

function backfill_csv(string $value): array {
    $items = preg_split('/[,\s;]+/', strtoupper(trim($value))) ?: [];
    $seen = [];
    $result = [];
    foreach ($items as $item) {
        $item = trim($item);
        if ($item === '' || !preg_match('/^[A-Z0-9]{2,5}$/', $item) || isset($seen[$item])) continue;
        $seen[$item] = true;
        $result[] = $item;
    }
    return $result;
}

function backfill_match_line(array $lines, array $destinations): ?array {
    $needed = array_values(array_unique($destinations));
    if (!$needed) return null;

    $best = null;
    $bestScore = null;
    foreach ($lines as $line) {
        $destination = strtoupper(trim((string)($line['sigla_dest'] ?? '')));
        $number = (int)($line['nro_linha'] ?? 0);
        if ($destination === '' || $number <= 0) continue;

        $stops = backfill_csv((string)($line['unidades'] ?? ''));
        $route = array_values(array_unique(array_merge($stops, [$destination])));
        $positions = array_flip($route);
        $orderPenalty = 0;
        $lastPosition = -1;
        $missing = 0;
        foreach ($needed as $unit) {
            if (!isset($positions[$unit])) {
                $missing++;
                continue;
            }
            $position = $positions[$unit];
            if ($lastPosition > $position) $orderPenalty++;
            $lastPosition = $position;
        }
        if ($missing > 0) continue;
        $score = ($orderPenalty * 100) + (max(0, count($route) - count($needed)) * 10);
        if ($bestScore === null || $score < $bestScore) {
            $bestScore = $score;
            $best = [
                'nro_linha' => $number,
                'destino' => $destination,
            ];
        }
    }
    return $best;
}

$args = array_slice($argv, 1);
$execute = in_array('--execute', $args, true);
$domainFilter = '';
foreach ($args as $arg) {
    if ($arg !== '--execute' && strpos($arg, '--') !== 0) {
        $domainFilter = strtoupper(trim($arg));
        break;
    }
}

echo "Backfill de destino/paradas de carregamentos\n";
echo $execute ? "Modo: EXECUCAO\n" : "Modo: SIMULACAO (use --execute para gravar)\n";
if ($domainFilter !== '') echo "Dominio: {$domainFilter}\n";

$conn = connect();
if (!$conn) {
    fwrite(STDERR, "ERRO: nao foi possivel conectar ao PostgreSQL.\n");
    exit(1);
}

$sqlDomains = "SELECT domain FROM domains WHERE domain NOT IN ('XXX', 'EVI') AND is_active = TRUE";
$paramsDomains = [];
if ($domainFilter !== '') {
    $sqlDomains .= ' AND UPPER(domain) = $1';
    $paramsDomains[] = $domainFilter;
}
$resDomains = @pg_query_params($conn, $sqlDomains, $paramsDomains);
if (!$resDomains) {
    fwrite(STDERR, "ERRO: nao foi possivel listar os dominios ativos.\n");
    exit(1);
}

$totais = ['carregamentos' => 0, 'atualizacoes' => 0, 'ignorados' => 0];
while ($domainRow = pg_fetch_assoc($resDomains)) {
    $domain = strtoupper(trim((string)($domainRow['domain'] ?? '')));
    if ($domain === '' || !preg_match('/^[A-Z0-9_]+$/', $domain)) continue;

    $tblCar = "{$domain}_carregamento";
    $tblCap = "{$domain}_carregamento_capacidade";
    $tblCte = "{$domain}_cte";
    $tblLinha = "{$domain}_linha";
    echo "\n[{$domain}]\n";

    if (!backfill_table_exists($conn, $tblCar) || !backfill_table_exists($conn, $tblCap)) {
        echo "  Pulado: tabela de carregamento ou capacidade ausente.\n";
        continue;
    }

    $capColumns = [
        'destino' => 'VARCHAR(30)',
        'paradas' => 'TEXT',
        'nro_linha' => 'INT',
        'tp_carregamento' => 'VARCHAR(1)',
    ];
    $missingCapColumns = [];
    foreach ($capColumns as $column => $type) {
        if (!backfill_column_exists($conn, $tblCap, $column)) $missingCapColumns[$column] = $type;
    }
    if (count($missingCapColumns) > 0) {
        if (!$execute) {
            echo "  Simulacao: colunas ausentes seriam criadas: " . implode(', ', array_keys($missingCapColumns)) . ".\n";
        } else {
            $schemaOk = true;
            foreach ($missingCapColumns as $column => $type) {
                if (!@pg_query($conn, "ALTER TABLE {$tblCap} ADD COLUMN IF NOT EXISTS {$column} {$type}")) {
                    $schemaOk = false;
                    break;
                }
            }
            if (!$schemaOk) {
                echo "  ERRO ao preparar colunas em {$tblCap}: " . pg_last_error($conn) . "\n";
                continue;
            }
        }
    }
    $hasCapDestino = !isset($missingCapColumns['destino']) || $execute;
    $hasCapParadas = !isset($missingCapColumns['paradas']) || $execute;
    $hasCapLinha = !isset($missingCapColumns['nro_linha']) || $execute;
    $hasCapTipo = !isset($missingCapColumns['tp_carregamento']) || $execute;

    $hasSetor = backfill_column_exists($conn, $tblCar, 'setor_cte');
    $hasDest = backfill_column_exists($conn, $tblCar, 'destino_cte');
    $hasActualDest = backfill_table_exists($conn, $tblCte)
        && backfill_column_exists($conn, $tblCte, 'ser_cte')
        && backfill_column_exists($conn, $tblCte, 'nro_cte')
        && backfill_column_exists($conn, $tblCte, 'sigla_dest');
    if (!$hasDest && !$hasActualDest) {
        echo "  Pulado: nao ha coluna de destino nos CT-es.\n";
        continue;
    }

    $destinationParts = [];
    if ($hasSetor) $destinationParts[] = "NULLIF(UPPER(BTRIM(c.setor_cte::text)), '')";
    if ($hasDest) $destinationParts[] = "NULLIF(UPPER(BTRIM(c.destino_cte::text)), '')";
    if ($hasActualDest) $destinationParts[] = "NULLIF(UPPER(BTRIM(actual.sigla_dest)), '')";
    $destinationExpr = 'COALESCE(' . implode(', ', $destinationParts) . ')';

    $joinActual = '';
    if ($hasActualDest) {
        $orderActual = backfill_column_exists($conn, $tblCte, 'seq_cte') ? 'ORDER BY cte.seq_cte DESC' : '';
        $joinActual = "
            LEFT JOIN LATERAL (
                SELECT UPPER(BTRIM(cte.sigla_dest::text)) AS sigla_dest
                FROM {$tblCte} cte
                WHERE UPPER(BTRIM(cte.ser_cte::text)) = UPPER(BTRIM(c.ser_cte::text))
                  AND cte.nro_cte = c.nro_cte
                {$orderActual}
                LIMIT 1
            ) actual ON TRUE
        ";
    }

    $hasSectors = backfill_column_exists($conn, $tblCar, 'setores_entrega');
    $selSector = $hasSetor ? "COALESCE(c.setor_cte, '')" : "''";
    $selDest = $hasDest ? "COALESCE(c.destino_cte, '')" : "''";
    $selSectors = $hasSectors ? "COALESCE(c.setores_entrega, '')" : "''";
    $selCapDestino = $hasCapDestino ? "COALESCE(cap.destino, '')" : "''";
    $selCapParadas = $hasCapParadas ? "COALESCE(cap.paradas, '')" : "''";
    $selCapLinha = $hasCapLinha ? "COALESCE(cap.nro_linha, 0)" : '0';
    $selCapTipo = $hasCapTipo ? "COALESCE(cap.tp_carregamento, '')" : "''";
    $joinCidParam = '';
    $actualDestExpr = "NULLIF(UPPER(BTRIM(actual.sigla_dest)), '')";
    if (
        $hasActualDest
        && in_array($domain, ['RVE', 'BNR'], true)
        && backfill_table_exists($conn, "{$domain}_cid_param")
        && backfill_column_exists($conn, $tblCte, 'seq_cidade_entr')
        && backfill_column_exists($conn, "{$domain}_cid_param", 'seq_cidade')
        && backfill_column_exists($conn, "{$domain}_cid_param", 'unidade')
    ) {
        $joinCidParam = "
            LEFT JOIN {$domain}_cid_param cidp
                   ON cidp.seq_cidade = actual.seq_cidade_entr
        ";
        $actualDestExpr = "CASE
            WHEN UPPER(BTRIM(actual.sigla_dest)) = 'FEC'
             THEN COALESCE(NULLIF(UPPER(BTRIM(cidp.unidade)), ''), 'FEC')
            ELSE NULLIF(UPPER(BTRIM(actual.sigla_dest)), '')
        END";
    }
    if ($hasActualDest) {
        $joinActual = str_replace(
            'SELECT UPPER(BTRIM(cte.sigla_dest::text)) AS sigla_dest',
            "SELECT UPPER(BTRIM(cte.sigla_dest::text)) AS sigla_dest, cte.seq_cidade_entr",
            $joinActual
        );
        if (!backfill_column_exists($conn, $tblCte, 'seq_cidade_entr')) {
            $joinActual = str_replace(', cte.seq_cidade_entr', '', $joinActual);
        }
        $joinActual .= $joinCidParam;
    }
    if ($hasActualDest) {
        $destinationExpr = str_replace(
            "NULLIF(UPPER(BTRIM(actual.sigla_dest)), '')",
            $actualDestExpr,
            $destinationExpr
        );
    }
    $qLoads = "
        SELECT
            c.unidade,
            c.seq_carregamento,
            COALESCE(c.placa_provisoria, '') AS placa_provisoria,
            {$destinationExpr} AS destino_cte,
            {$selSector} AS setor_cte,
            {$selDest} AS destino_cte_original,
            COALESCE(c.destino, '') AS destino_carregamento,
            COALESCE(c.unidades, '') AS paradas_carregamento,
            {$selSectors} AS setores_entrega,
            {$selCapDestino} AS destino_capacidade,
            {$selCapParadas} AS paradas_capacidade,
            {$selCapLinha} AS nro_linha,
            {$selCapTipo} AS tp_carregamento
        FROM {$tblCar} c
        LEFT JOIN {$tblCap} cap
               ON cap.unidade = c.unidade
              AND cap.seq_carregamento = c.seq_carregamento
        {$joinActual}
        WHERE c.seq_carregamento IS NOT NULL
          AND c.nro_cte::text ~ '^[0-9]+$'
          AND (c.nro_cte::text)::bigint > 0
        ORDER BY c.unidade, c.seq_carregamento, c.data_inclusao, c.hora_inclusao, c.ser_cte, c.nro_cte
    ";
    $resLoads = @pg_query($conn, $qLoads);
    if (!$resLoads) {
        echo "  ERRO ao ler os CT-es: " . pg_last_error($conn) . "\n";
        continue;
    }

    $loads = [];
    while ($row = pg_fetch_assoc($resLoads)) {
        $unit = strtoupper(trim((string)($row['unidade'] ?? '')));
        $seq = (int)($row['seq_carregamento'] ?? 0);
        if ($unit === '' || $seq <= 0) continue;
        $key = $unit . '|' . $seq;
        if (!isset($loads[$key])) {
            $loads[$key] = [
                'unidade' => $unit,
                'seq' => $seq,
                'placa' => strtoupper(trim((string)($row['placa_provisoria'] ?? ''))),
                'destinos' => [],
                'frequencias' => [],
                'destino_carregamento' => '',
                'paradas_carregamento' => '',
                'destino_capacidade' => '',
                'paradas_capacidade' => '',
                'nro_linha' => (int)($row['nro_linha'] ?? 0),
                'tp_carregamento' => strtoupper(trim((string)($row['tp_carregamento'] ?? ''))),
                'tem_setores_entrega' => false,
            ];
        }
        $load = &$loads[$key];
        if ($load['placa'] === '') $load['placa'] = strtoupper(trim((string)($row['placa_provisoria'] ?? '')));
        foreach ([
            'destino_carregamento' => 'destino_carregamento',
            'paradas_carregamento' => 'paradas_carregamento',
            'destino_capacidade' => 'destino_capacidade',
            'paradas_capacidade' => 'paradas_capacidade',
        ] as $target => $source) {
            if ($load[$target] === '') $load[$target] = strtoupper(trim((string)($row[$source] ?? '')));
        }
        if ($load['tp_carregamento'] === '') $load['tp_carregamento'] = strtoupper(trim((string)($row['tp_carregamento'] ?? '')));
        if (trim((string)($row['setores_entrega'] ?? '')) !== '') $load['tem_setores_entrega'] = true;

        $destination = strtoupper(trim((string)($row['destino_cte'] ?? '')));
        if (preg_match('/^[A-Z0-9]{2,5}$/', $destination)) {
            if (!isset($load['frequencias'][$destination])) $load['destinos'][] = $destination;
            $load['frequencias'][$destination] = ($load['frequencias'][$destination] ?? 0) + 1;
        }
        unset($load);
    }

    $linesByUnit = [];
    if (backfill_table_exists($conn, $tblLinha)) {
        $resLines = @pg_query(
            $conn,
            "SELECT UPPER(BTRIM(sigla_emit)) AS sigla_emit, nro_linha,
                    UPPER(BTRIM(sigla_dest)) AS sigla_dest, COALESCE(unidades, '') AS unidades
             FROM {$tblLinha}
             WHERE COALESCE(BTRIM(sigla_emit), '') <> ''
               AND COALESCE(BTRIM(sigla_dest), '') <> ''
             ORDER BY nro_linha"
        );
        while ($resLines && ($line = pg_fetch_assoc($resLines))) {
            $unit = strtoupper(trim((string)($line['sigla_emit'] ?? '')));
            if ($unit !== '') $linesByUnit[$unit][] = $line;
        }
    }

    $pending = [];
    foreach ($loads as $load) {
        if (count($load['destinos']) === 0) {
            $totais['ignorados']++;
            continue;
        }
        $line = backfill_match_line($linesByUnit[$load['unidade']] ?? [], $load['destinos']);
        $primary = $line['destino'] ?? '';
        if ($primary === '') {
            $frequencies = $load['frequencias'];
            uksort($frequencies, function($a, $b) use ($frequencies) {
                $byCount = $frequencies[$b] <=> $frequencies[$a];
                return $byCount !== 0 ? $byCount : strcmp($a, $b);
            });
            $primary = (string)array_key_first($frequencies);
        }

        $destination = $load['destino_capacidade'] !== ''
            ? $load['destino_capacidade']
            : ($load['destino_carregamento'] !== '' ? $load['destino_carregamento'] : $primary);
        $paradas = $load['paradas_capacidade'] !== ''
            ? $load['paradas_capacidade']
            : ($load['paradas_carregamento'] !== ''
                ? $load['paradas_carregamento']
                : implode(',', array_values(array_filter($load['destinos'], function($dest) use ($destination) {
                    return $dest !== $destination;
                }))));
        $lineNumber = $load['nro_linha'] > 0 ? $load['nro_linha'] : (int)($line['nro_linha'] ?? 0);
        $operation = $load['tp_carregamento'] !== ''
            ? $load['tp_carregamento']
            : ($load['tem_setores_entrega']
                ? 'E'
                : (($destination !== '' && $destination !== $load['unidade']) ? 'T' : 'E'));

        $pending[] = [
            'unidade' => $load['unidade'],
            'seq' => $load['seq'],
            'placa' => $load['placa'],
            'destino' => $destination,
            'paradas' => $paradas,
            'nro_linha' => $lineNumber,
            'tp' => $operation,
        ];
    }

    $totais['carregamentos'] += count($pending);
    echo "  Carregamentos com destinos recuperaveis: " . count($pending) . "\n";
    if (!$execute) {
        $totais['atualizacoes'] += count($pending);
        continue;
    }

    if (!@pg_query($conn, 'BEGIN')) {
        echo "  ERRO ao iniciar transacao.\n";
        continue;
    }
    $domainUpdated = 0;
    $capacityRowsUpdated = 0;
    $failed = false;
    foreach ($pending as $item) {
        $params = [
            $item['unidade'],
            $item['seq'],
            $item['destino'],
            $item['paradas'],
            $item['nro_linha'] > 0 ? $item['nro_linha'] : null,
            $item['tp'],
        ];
        $resCap = @pg_query_params(
            $conn,
            "UPDATE {$tblCap}
             SET destino = COALESCE(NULLIF(BTRIM(destino), ''), NULLIF(\$3, '')),
                 paradas = COALESCE(NULLIF(BTRIM(paradas), ''), NULLIF(\$4, '')),
                 nro_linha = COALESCE(NULLIF(nro_linha, 0), \$5),
                 tp_carregamento = COALESCE(NULLIF(BTRIM(tp_carregamento), ''), NULLIF(\$6, ''))
             WHERE unidade = \$1 AND seq_carregamento = \$2",
            $params
        );
        $resCar = @pg_query_params(
            $conn,
            "UPDATE {$tblCar}
             SET destino = COALESCE(NULLIF(BTRIM(destino), ''), NULLIF(\$3, '')),
                 unidades = COALESCE(NULLIF(BTRIM(unidades), ''), NULLIF(\$4, ''))
             WHERE unidade = \$1 AND seq_carregamento = \$2",
            [$item['unidade'], $item['seq'], $item['destino'], $item['paradas']]
        );
        if (!$resCap || !$resCar) {
            $failed = true;
            echo "  ERRO seq {$item['seq']}: " . pg_last_error($conn) . "\n";
            break;
        }
        $capacityRowsUpdated += pg_affected_rows($resCap);
        $domainUpdated++;
    }

    if ($failed) {
        @pg_query($conn, 'ROLLBACK');
        echo "  Transacao revertida por falha.\n";
    } elseif (@pg_query($conn, 'COMMIT')) {
        $totais['atualizacoes'] += $domainUpdated;
        echo "  Carregamentos atualizados: {$domainUpdated}; registros de capacidade encontrados: {$capacityRowsUpdated}\n";
    } else {
        @pg_query($conn, 'ROLLBACK');
        echo "  ERRO ao confirmar transacao.\n";
    }
}

echo "\nResumo: {$totais['carregamentos']} carregamentos elegiveis, "
    . "{$totais['atualizacoes']} " . ($execute ? 'processados' : 'previstos') . ", "
    . "{$totais['ignorados']} sem destino recuperavel.\n";
