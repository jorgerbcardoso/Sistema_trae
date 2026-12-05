<?php

function relatorio_carregamentos_table_exists($conn, string $table): bool
{
    static $cache = [];
    $key = strtolower($table);
    if (array_key_exists($key, $cache)) return $cache[$key];
    $res = sql(
        "SELECT 1
         FROM information_schema.tables
         WHERE table_schema = 'public' AND lower(table_name) = lower(\$1)
         LIMIT 1",
        [$table],
        $conn
    );
    $cache[$key] = $res && pg_num_rows($res) > 0;
    return $cache[$key];
}

function relatorio_carregamentos_column_exists($conn, string $table, string $column): bool
{
    static $cache = [];
    $tableKey = strtolower($table);
    if (!isset($cache[$tableKey])) {
        $cache[$tableKey] = [];
        $res = sql(
            "SELECT lower(column_name) AS column_name
             FROM information_schema.columns
             WHERE table_schema = 'public'
               AND lower(table_name) = lower(\$1)",
            [$table],
            $conn
        );
        while ($res && ($row = pg_fetch_assoc($res))) {
            $cache[$tableKey][(string)$row['column_name']] = true;
        }
    }
    return isset($cache[$tableKey][strtolower($column)]);
}

function relatorio_carregamentos_build_query($conn, string $domain, array $filters): array
{
    $tblCar = "{$domain}_carregamento";
    $tblCap = "{$domain}_carregamento_capacidade";
    $tblCte = "{$domain}_cte";
    $tblVeiculo = "{$domain}_veiculo";
    $tblProprietario = "{$domain}_proprietario";
    $tblFrete = "{$domain}_frete_disponivel";

    $hasFrete = relatorio_carregamentos_table_exists($conn, $tblFrete);
    $hasProprietario = relatorio_carregamentos_table_exists($conn, $tblProprietario);
    $hasCapacidade = relatorio_carregamentos_table_exists($conn, $tblCap);
    $hasCarPeso = relatorio_carregamentos_column_exists($conn, $tblCar, 'peso_cte');
    $hasCarCubagem = relatorio_carregamentos_column_exists($conn, $tblCar, 'cubagem_cte');
    $hasCarMercadoria = relatorio_carregamentos_column_exists($conn, $tblCar, 'vlr_merc_cte');
    $hasCarFrete = relatorio_carregamentos_column_exists($conn, $tblCar, 'vlr_frete_cte');
    $hasCarVolumes = relatorio_carregamentos_column_exists($conn, $tblCar, 'qtde_vol_cte');
    $hasCarHoraInclusao = relatorio_carregamentos_column_exists($conn, $tblCar, 'hora_inclusao');
    $hasCarFinalizacao = relatorio_carregamentos_column_exists($conn, $tblCar, 'data_finalizacao');
    $hasCarHoraFinalizacao = relatorio_carregamentos_column_exists($conn, $tblCar, 'hora_finalizacao');
    $hasCarSetor = relatorio_carregamentos_column_exists($conn, $tblCar, 'setor_cte');
    $hasCarDestinoCte = relatorio_carregamentos_column_exists($conn, $tblCar, 'destino_cte');
    $hasCarDestino = relatorio_carregamentos_column_exists($conn, $tblCar, 'destino');
    $hasCarUnidades = relatorio_carregamentos_column_exists($conn, $tblCar, 'unidades');
    $hasCapSimulado = $hasCapacidade && relatorio_carregamentos_column_exists($conn, $tblCap, 'simulado');
    $hasCapTipo = $hasCapacidade && relatorio_carregamentos_column_exists($conn, $tblCap, 'tp_carregamento');
    $hasCapImpressao = $hasCapacidade && relatorio_carregamentos_column_exists($conn, $tblCap, 'data_impressao');
    $hasCapDestino = $hasCapacidade && relatorio_carregamentos_column_exists($conn, $tblCap, 'destino');
    $hasCapParadas = $hasCapacidade && relatorio_carregamentos_column_exists($conn, $tblCap, 'paradas');
    $hasVeiculo = relatorio_carregamentos_table_exists($conn, $tblVeiculo)
        && relatorio_carregamentos_column_exists($conn, $tblVeiculo, 'placa')
        && relatorio_carregamentos_column_exists($conn, $tblVeiculo, 'cnpj_proprietario');
    $hasDoc = relatorio_carregamentos_table_exists($conn, $tblCte)
        && relatorio_carregamentos_column_exists($conn, $tblCte, 'ser_cte')
        && relatorio_carregamentos_column_exists($conn, $tblCte, 'nro_cte');
    $hasSeqDoc = $hasDoc && relatorio_carregamentos_column_exists($conn, $tblCte, 'seq_cte');
    $hasPesoReal = $hasDoc && relatorio_carregamentos_column_exists($conn, $tblCte, 'peso_real');
    $hasPesoCalc = $hasDoc && relatorio_carregamentos_column_exists($conn, $tblCte, 'peso_calc');
    $hasTipoDocumento = $hasDoc && relatorio_carregamentos_column_exists($conn, $tblCte, 'tp_documento');

    $params = [];
    $bind = static function ($value) use (&$params): string {
        $params[] = $value;
        return '$' . count($params);
    };

    $dateFrom = $bind($filters['inclusao_de']);
    $dateTo = $bind($filters['inclusao_ate']);
    $candidateWhere = [
        "c.data_inclusao >= {$dateFrom}::date
         AND c.data_inclusao < ({$dateTo}::date + INTERVAL '1 day')",
        "c.seq_carregamento IS NOT NULL",
    ];

    if (($filters['unidade'] ?? '') !== '') {
        $candidateWhere[] = 'UPPER(BTRIM(c.unidade)) = ' . $bind(strtoupper($filters['unidade']));
    }
    if (($filters['placa'] ?? '') !== '') {
        $candidateWhere[] = 'UPPER(BTRIM(c.placa_provisoria)) = ' . $bind(strtoupper($filters['placa']));
    }
    if (($filters['cnpj_proprietario'] ?? '') !== '') {
        $candidateWhere[] = $hasVeiculo ? "EXISTS (
            SELECT 1
            FROM {$tblVeiculo} vf
            WHERE UPPER(BTRIM(vf.placa)) = UPPER(BTRIM(c.placa_provisoria))
              AND regexp_replace(COALESCE(vf.cnpj_proprietario, ''), '[^0-9]', '', 'g') = "
            . $bind(preg_replace('/\D+/', '', (string)$filters['cnpj_proprietario'])) . "
        )" : 'FALSE';
    }

    $carPesoExpr = $hasCarPeso ? 'c.peso_cte' : 'NULL::numeric';
    $carCubagemExpr = $hasCarCubagem ? 'c.cubagem_cte' : 'NULL::numeric';
    $carMercExpr = $hasCarMercadoria ? 'c.vlr_merc_cte' : 'NULL::numeric';
    $carFreteExpr = $hasCarFrete ? 'c.vlr_frete_cte' : 'NULL::numeric';
    $carVolumesExpr = $hasCarVolumes ? 'c.qtde_vol_cte' : 'NULL::numeric';
    $horaInclusaoExpr = $hasCarHoraInclusao ? 'c.hora_inclusao::time' : "TIME '00:00'";
    $finalizacaoExpr = $hasCarFinalizacao ? 'MAX(c.data_finalizacao)' : 'NULL::date';
    $horaFinalizacaoExpr = $hasCarHoraFinalizacao ? 'MAX(c.hora_finalizacao)' : 'NULL::time';

    $docJoin = 'LEFT JOIN LATERAL (
        SELECT NULL::numeric AS peso_real, NULL::numeric AS peso_calc,
               NULL::numeric AS cubagem, NULL::numeric AS qtde_vol,
               FALSE AS is_service
    ) doc ON TRUE';
    if ($hasDoc) {
        $pesoRealExpr = $hasPesoReal ? 'cte.peso_real' : 'NULL::numeric';
        $pesoCalcExpr = $hasPesoCalc ? 'cte.peso_calc' : 'NULL::numeric';
        $cubagemExpr = relatorio_carregamentos_column_exists($conn, $tblCte, 'cubagem') ? 'cte.cubagem' : 'NULL::numeric';
        $volumesExpr = relatorio_carregamentos_column_exists($conn, $tblCte, 'qtde_vol') ? 'cte.qtde_vol' : 'NULL::numeric';
        $docServiceExpr = $hasTipoDocumento
            ? "(UPPER(BTRIM(COALESCE(cte.tp_documento, ''))) = 'PRES SERVICO'
                AND UPPER(BTRIM(COALESCE(cte.ser_cte, ''))) = '999')"
            : 'FALSE';
        $seqOrder = $hasSeqDoc ? 'ORDER BY cte.seq_cte DESC' : '';
        $docJoin = "
            LEFT JOIN LATERAL (
                SELECT {$pesoRealExpr} AS peso_real, {$pesoCalcExpr} AS peso_calc,
                       {$cubagemExpr} AS cubagem, {$volumesExpr} AS qtde_vol,
                       {$docServiceExpr} AS is_service
                FROM {$tblCte} cte
                WHERE cte.ser_cte = c.ser_cte
                  AND cte.nro_cte = c.nro_cte
                {$seqOrder}
                LIMIT 1
            ) doc ON TRUE
        ";
    }

    $vehicleJoin = $hasVeiculo
        ? "LEFT JOIN LATERAL (
               SELECT v.cnpj_proprietario
               FROM {$tblVeiculo} v
               WHERE UPPER(BTRIM(v.placa)) = UPPER(BTRIM(c.placa_provisoria))
               ORDER BY v.cnpj_proprietario NULLS LAST
               LIMIT 1
           ) ve ON TRUE"
        : 'LEFT JOIN LATERAL (SELECT NULL::text AS cnpj_proprietario) ve ON TRUE';
    $ownerJoin = $hasProprietario
        ? "LEFT JOIN LATERAL (
               SELECT MAX(prop.nome) AS nome
               FROM {$tblProprietario} prop
               WHERE regexp_replace(COALESCE(prop.cnpj, ''), '[^0-9]', '', 'g')
                   = regexp_replace(COALESCE(ve.cnpj_proprietario, ''), '[^0-9]', '', 'g')
           ) prop ON TRUE"
        : "LEFT JOIN LATERAL (SELECT NULL::text AS nome) prop ON TRUE";
    $freteJoin = $hasFrete
        ? "LEFT JOIN {$tblFrete} fd
                 ON UPPER(BTRIM(fd.sigla_emit)) = UPPER(BTRIM(c.ser_cte))
                AND UPPER(BTRIM(fd.sigla_carregamento)) = UPPER(BTRIM(c.unidade))"
        : 'LEFT JOIN LATERAL (SELECT 100::numeric AS percentual) fd ON TRUE';

    $destinoParts = [];
    if ($hasCarSetor) $destinoParts[] = "NULLIF(c.setor_cte, '')";
    if ($hasCarDestinoCte) $destinoParts[] = "NULLIF(c.destino_cte, '')";
    $destCteExpr = $destinoParts
        ? "NULLIF(UPPER(BTRIM(COALESCE(" . implode(', ', $destinoParts) . "))), '')"
        : "NULL::text";
    $capDestinoExpr = $hasCapDestino ? "MAX(NULLIF(UPPER(BTRIM(cap.destino)), ''))" : "NULL::text";
    $capParadasExpr = $hasCapParadas ? "MAX(NULLIF(UPPER(BTRIM(cap.paradas)), ''))" : "NULL::text";
    $carUnidadesExpr = $hasCarUnidades ? "MAX(NULLIF(UPPER(BTRIM(c.unidades)), ''))" : "NULL::text";
    $carDestinoExpr = $hasCarDestino ? "MAX(NULLIF(UPPER(BTRIM(c.destino)), ''))" : "NULL::text";
    $simuladoExpr = $hasCapSimulado ? "COALESCE(BOOL_OR(COALESCE(cap.simulado, FALSE)), FALSE)" : "FALSE";
    $tipoExpr = $hasCapTipo ? "MAX(UPPER(NULLIF(BTRIM(cap.tp_carregamento), '')))" : "NULL::text";
    $impressaoExpr = $hasCapImpressao ? "BOOL_OR(cap.data_impressao IS NOT NULL)" : "FALSE";
    $candidateSql = "
        SELECT c.unidade, c.seq_carregamento
        FROM {$tblCar} c
        WHERE " . implode(' AND ', $candidateWhere) . "
        GROUP BY c.unidade, c.seq_carregamento
    ";

    $baseSql = "
        WITH candidatos AS ({$candidateSql}),
        base AS (
            SELECT
                c.unidade,
                c.seq_carregamento,
                MAX(UPPER(BTRIM(c.placa_provisoria))) AS placa,
                MIN(c.data_inclusao::date + COALESCE({$horaInclusaoExpr}, TIME '00:00')) AS inclusao,
                {$finalizacaoExpr} AS finalizacao,
                {$horaFinalizacaoExpr} AS hora_finalizacao,
                COALESCE(
                    NULLIF(STRING_AGG(DISTINCT CASE WHEN NOT COALESCE(doc.is_service, FALSE) THEN {$destCteExpr} END, ', ' ORDER BY CASE WHEN NOT COALESCE(doc.is_service, FALSE) THEN {$destCteExpr} END), ''),
                    {$capDestinoExpr},
                    {$capParadasExpr},
                    {$carUnidadesExpr},
                    {$carDestinoExpr}
                ) AS destinos,
                COALESCE(SUM(CASE WHEN NOT COALESCE(doc.is_service, FALSE) THEN COALESCE(doc.peso_real, {$carPesoExpr}, 0) ELSE 0 END), 0) AS peso_real,
                COALESCE(SUM(CASE WHEN NOT COALESCE(doc.is_service, FALSE) THEN COALESCE(doc.peso_calc, 0) ELSE 0 END), 0) AS peso_calc,
                COALESCE(SUM(CASE WHEN NOT COALESCE(doc.is_service, FALSE) THEN COALESCE(doc.cubagem, {$carCubagemExpr}, 0) ELSE 0 END), 0) AS cubagem,
                COALESCE(SUM(CASE WHEN NOT COALESCE(doc.is_service, FALSE) THEN COALESCE({$carFreteExpr}, 0) * (COALESCE(fd.percentual, 100)::numeric / 100.0) ELSE 0 END), 0) AS frete_disponivel,
                COALESCE(SUM(CASE WHEN NOT COALESCE(doc.is_service, FALSE) THEN COALESCE({$carMercExpr}, 0) ELSE 0 END), 0) AS vlr_merc,
                COALESCE(SUM(CASE WHEN NOT COALESCE(doc.is_service, FALSE) THEN COALESCE({$carFreteExpr}, 0) ELSE 0 END), 0) AS vlr_frete,
                COALESCE(SUM(CASE WHEN NOT COALESCE(doc.is_service, FALSE) THEN COALESCE(doc.qtde_vol, {$carVolumesExpr}, 0) ELSE 0 END), 0) AS volumes,
                COUNT(*) FILTER (WHERE c.nro_cte::text ~ '^[0-9]+$' AND (c.nro_cte::text)::int > 0 AND NOT COALESCE(doc.is_service, FALSE)) AS total_ctes,
                {$simuladoExpr} AS simulado,
                {$tipoExpr} AS tp_carregamento,
                {$impressaoExpr} AS ordem_impressa,
                MAX(COALESCE(prop.nome, '')) AS proprietario,
                MAX(COALESCE(ve.cnpj_proprietario, '')) AS cnpj_proprietario
            FROM candidatos k
            INNER JOIN {$tblCar} c
                    ON c.unidade = k.unidade
                   AND c.seq_carregamento = k.seq_carregamento
            " . ($hasCapacidade
                ? "LEFT JOIN {$tblCap} cap
                          ON cap.unidade = c.unidade
                         AND cap.seq_carregamento = c.seq_carregamento"
                : "LEFT JOIN LATERAL (
                       SELECT FALSE AS simulado, NULL::text AS tp_carregamento,
                              NULL::date AS data_impressao, NULL::text AS destino,
                              NULL::text AS paradas
                   ) cap ON TRUE") . "
            {$vehicleJoin}
            {$ownerJoin}
            {$freteJoin}
            {$docJoin}
            GROUP BY c.unidade, c.seq_carregamento
        ),
        tipado AS (
            SELECT
                base.*,
                COALESCE(
                    NULLIF(base.tp_carregamento, ''),
                    CASE
                        WHEN COALESCE(base.destinos, '') = ''
                          OR base.destinos = UPPER(BTRIM(base.unidade))
                        THEN 'E'
                        ELSE 'T'
                    END
                ) AS tipo_carregamento,
                CASE
                    WHEN base.simulado THEN 'Simulado'
                    WHEN base.finalizacao IS NULL THEN 'Iniciado'
                    ELSE 'Finalizado'
                END AS status,
                EXTRACT(EPOCH FROM (
                    COALESCE(
                        base.finalizacao::timestamp + COALESCE(base.hora_finalizacao::time, TIME '00:00'),
                        CURRENT_TIMESTAMP
                    ) - base.inclusao
                )) / 3600.0 AS tempo_horas
            FROM base
        )
        SELECT *
        FROM tipado
    ";

    $outerWhere = [
        'inclusao::date BETWEEN $1::date AND $2::date',
    ];
    if (($filters['finalizacao_de'] ?? '') !== '') {
        $outerWhere[] = 'finalizacao::date >= ' . $bind($filters['finalizacao_de']) . '::date';
    }
    if (($filters['finalizacao_ate'] ?? '') !== '') {
        $outerWhere[] = 'finalizacao::date <= ' . $bind($filters['finalizacao_ate']) . '::date';
    }
    if (($filters['status'] ?? 'Todos') !== 'Todos') {
        $outerWhere[] = 'status = ' . $bind($filters['status']);
    }
    if (($filters['tipo_carregamento'] ?? 'Todos') !== 'Todos') {
        $outerWhere[] = 'tipo_carregamento = ' . $bind($filters['tipo_carregamento']);
    }
    if (($filters['ordem_impressa'] ?? 'Todos') !== 'Todos') {
        $outerWhere[] = 'ordem_impressa = ' . $bind(($filters['ordem_impressa'] ?? '') === 'Sim');
    }
    if (($filters['tempo_min'] ?? '') !== '') {
        $outerWhere[] = 'tempo_horas >= ' . $bind((float)$filters['tempo_min']);
    }
    if (($filters['tempo_max'] ?? '') !== '') {
        $outerWhere[] = 'tempo_horas <= ' . $bind((float)$filters['tempo_max']);
    }

    $sql = "WITH dados AS ({$baseSql}) SELECT * FROM dados";
    if ($outerWhere) $sql .= ' WHERE ' . implode(' AND ', $outerWhere);

    return ['sql' => $sql, 'params' => $params];
}

function relatorio_carregamentos_sort_sql(string $sort, string $direction): string
{
    $columns = [
        'unidade' => 'unidade',
        'seq_carregamento' => 'seq_carregamento',
        'placa' => 'placa',
        'inclusao' => 'inclusao',
        'finalizacao' => 'finalizacao',
        'destinos' => 'destinos',
        'peso_real' => 'peso_real',
        'peso_calc' => 'peso_calc',
        'cubagem' => 'cubagem',
        'frete_disponivel' => 'frete_disponivel',
        'vlr_merc' => 'vlr_merc',
        'vlr_frete' => 'vlr_frete',
        'proprietario' => 'proprietario',
        'status' => 'status',
        'tipo_carregamento' => 'tipo_carregamento',
        'ordem_impressa' => 'ordem_impressa',
        'tempo_horas' => 'tempo_horas',
    ];
    $column = $columns[$sort] ?? 'inclusao';
    $dir = strtolower($direction) === 'asc' ? 'ASC' : 'DESC';
    return "{$column} {$dir} NULLS LAST, unidade ASC, seq_carregamento DESC";
}
