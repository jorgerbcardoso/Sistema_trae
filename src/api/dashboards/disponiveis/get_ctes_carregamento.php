<?php
require_once __DIR__ . '/../../config.php';
require_once __DIR__ . '/../../lib/ssw_carregamento_ctes.php';

handleOptionsRequest();
validateRequestMethod('POST');

$auth   = authenticateAndGetUser();
$domain = $auth['domain'];

$input  = getRequestInput();
$placa  = strtoupper(trim($input['placa'] ?? ''));
$seqCarreg = (int)($input['seq_carregamento'] ?? 0);

if ($seqCarreg <= 0 && empty($placa)) {
    respondJson(['success' => false, 'message' => 'Placa ou seq_carregamento não informado.']);
}
if (!preg_match('/^[a-zA-Z0-9_]+$/', $domain)) {
    respondJson(['success' => false, 'message' => 'Domínio inválido.']);
}

function tabelaExisteCtesCarreg($conn, string $tableName): bool {
    $t = strtolower(trim($tableName));
    if ($t === '') return false;
    $res = sql(
        "SELECT 1
         FROM information_schema.tables
         WHERE table_schema = 'public'
           AND lower(table_name) = lower($1)
         LIMIT 1",
        [$t],
        $conn
    );
    return ($res && pg_num_rows($res) > 0);
}

function getTabelaUnidadesDominioCtesCarreg($conn, string $domain): string {
    $domain = trim((string)$domain);
    $t1 = $domain . '_unidade';
    $t2 = $domain . '_unidades';
    if (tabelaExisteCtesCarreg($conn, $t1)) return $t1;
    if (tabelaExisteCtesCarreg($conn, $t2)) return $t2;
    return $t1;
}

function parseListaUnidadesCompartCtesCarreg(string $csv): array {
    $csv = strtoupper(trim((string)$csv));
    if ($csv === '') return [];
    $parts = preg_split('/[,\s;]+/', $csv);
    if (!is_array($parts)) return [];
    $out = [];
    foreach ($parts as $p) {
        $u = strtoupper(trim((string)$p));
        if ($u === '') continue;
        if (!preg_match('/^[A-Z0-9]{2,5}$/', $u)) continue;
        $out[$u] = true;
    }
    return array_keys($out);
}

function cleanSiglaCtesCarreg($v): string {
    $s = strtoupper(trim((string)$v));
    $s = preg_replace('/[^A-Z0-9]/', '', $s);
    return is_string($s) ? $s : '';
}

function buildMapaDestinoCompartilhadoCtesCarreg($conn, string $tblUnidade): array {
    $map = [];
    $tblUnidade = trim((string)$tblUnidade);
    if ($tblUnidade === '') return $map;
    $res = sql(
        "SELECT sigla, unidades_compart
         FROM {$tblUnidade}
         WHERE COALESCE(TRIM(unidades_compart), '') <> ''",
        [],
        $conn
    );
    while ($res && ($row = pg_fetch_assoc($res))) {
        $main = strtoupper(trim((string)($row['sigla'] ?? '')));
        if ($main === '' || !preg_match('/^[A-Z0-9]{2,5}$/', $main)) continue;
        $lista = parseListaUnidadesCompartCtesCarreg((string)($row['unidades_compart'] ?? ''));
        foreach ($lista as $u) {
            if (!isset($map[$u])) $map[$u] = $main;
        }
    }
    return $map;
}

$currentUser = getCurrentUser();
$unidadeSessao = strtoupper(trim(
    $currentUser['unidade_atual']
    ?? $currentUser['unidade']
    ?? ''
));
$unidade = strtoupper(trim(
    $input['unidade']
    ?? $unidadeSessao
    ?? ''
));
if ($unidadeSessao === '') {
    respondJson(['success' => false, 'message' => 'Unidade do usuário não identificada.']);
}
if ($unidadeSessao !== 'MTZ' && $unidade !== $unidadeSessao) {
    respondJson(['success' => false, 'message' => 'Unidade não autorizada.']);
}

$conn = connect();
$tabela = "{$domain}_carregamento";
$tabelaCap = "{$domain}_carregamento_capacidade";
$tblCte = "{$domain}_cte";
$cteTableOk = tabelaExisteCtesCarreg($conn, $tblCte);
$hasSeqCte = false;
$hasTpFrete = false;
$hasCnpjEmit = false;
$hasUltOcor = false;
$hasDataUltOcor = false;
$hasHoraUltOcor = false;
if ($cteTableOk) {
    try {
        $resCols = sql(
            "SELECT column_name
             FROM information_schema.columns
             WHERE table_schema = 'public'
               AND lower(table_name) = lower($1)",
            [$tblCte],
            $conn
        );
        while ($resCols && ($r = pg_fetch_assoc($resCols))) {
            $name = strtolower(trim((string)($r['column_name'] ?? '')));
            if ($name === 'seq_cte') $hasSeqCte = true;
            if ($name === 'tp_frete') $hasTpFrete = true;
            if ($name === 'cnpj_emit') $hasCnpjEmit = true;
            if ($name === 'ult_ocor') $hasUltOcor = true;
            if ($name === 'data_ult_ocor') $hasDataUltOcor = true;
            if ($name === 'hora_ult_ocor') $hasHoraUltOcor = true;
        }
    } catch (Exception $e) {
        $hasSeqCte = false;
        $hasTpFrete = false;
        $hasCnpjEmit = false;
        $hasUltOcor = false;
        $hasDataUltOcor = false;
        $hasHoraUltOcor = false;
    }
}
$domainUpper = strtoupper($domain);
$tblCidParam = "{$domain}_cid_param";
$cidParamOk = (($domainUpper === 'RVE') || ($domainUpper === 'BNR')) && $cteTableOk && tabelaExisteCtesCarreg($conn, $tblCidParam);
$tblUnidade = getTabelaUnidadesDominioCtesCarreg($conn, $domain);
$mapDestinoCompart = buildMapaDestinoCompartilhadoCtesCarreg($conn, $tblUnidade);

$filtroSerieRve = (in_array(strtoupper($domain), ['RVE', 'BNR'], true)) ? " AND UPPER(COALESCE(car.ser_cte, '')) <> 'SAS'" : "";

$whereSql = $seqCarreg > 0
    ? "car.unidade = \$1 AND car.seq_carregamento = \$2"
    : "car.unidade = \$1 AND UPPER(car.placa_provisoria) = \$2";
$params = $seqCarreg > 0 ? [$unidade, $seqCarreg] : [$unidade, $placa];

$joinCte = $cteTableOk
    ? ($hasSeqCte
        ? "LEFT JOIN LATERAL (
               SELECT *
               FROM {$tblCte} cte2
               WHERE UPPER(BTRIM(cte2.ser_cte)) = UPPER(BTRIM(car.ser_cte))
                 AND cte2.nro_cte = car.nro_cte
                 AND NOT (
                       UPPER(BTRIM(COALESCE(cte2.tp_documento, ''))) = 'PRES SERVICO'
                   AND UPPER(BTRIM(COALESCE(cte2.ser_cte, ''))) = '999'
                 )
               ORDER BY cte2.seq_cte DESC
               LIMIT 1
           ) cte ON TRUE"
        : "LEFT JOIN {$tblCte} cte
               ON UPPER(BTRIM(cte.ser_cte)) = UPPER(BTRIM(car.ser_cte))
              AND cte.nro_cte = car.nro_cte
              AND NOT (
                    UPPER(BTRIM(COALESCE(cte.tp_documento, ''))) = 'PRES SERVICO'
                AND UPPER(BTRIM(COALESCE(cte.ser_cte, ''))) = '999'
              )")
    : "";
$joinCidParam = $cidParamOk ? "LEFT JOIN {$tblCidParam} cidp ON cidp.seq_cidade = cte.seq_cidade_entr" : "";
$tblOcor = "{$domain}_ocorrencia";
$ocorTableOk = $cteTableOk && $hasUltOcor && tabelaExisteCtesCarreg($conn, $tblOcor);
$joinOcor = $ocorTableOk ? "LEFT JOIN {$tblOcor} ocur ON ocur.codigo = cte.ult_ocor" : "";
$selNfs = $cteTableOk ? "COALESCE(cte.nfs, '') AS nfs," : "'' AS nfs,";
$selUnidFec = $cidParamOk ? "COALESCE(cidp.unidade, '') AS unidade_fec," : "'' AS unidade_fec,";
$selTpFrete = ($cteTableOk && $hasTpFrete) ? "COALESCE(cte.tp_frete::text, '') AS tp_frete," : "'' AS tp_frete,";
$selCnpjEmit = ($cteTableOk && $hasCnpjEmit) ? "COALESCE(cte.cnpj_emit::text, '') AS cnpj_emit," : "'' AS cnpj_emit,";
$selCodUltOcor = ($cteTableOk && $hasUltOcor) ? "COALESCE(cte.ult_ocor::text, '') AS cod_ult_ocor," : "'' AS cod_ult_ocor,";
$selDescUltOcor = $ocorTableOk ? "COALESCE(ocur.descricao, '') AS desc_ult_ocor," : "'' AS desc_ult_ocor,";
$selTipoUltOcor = $ocorTableOk ? "COALESCE(ocur.tipo, '') AS tipo_ult_ocor," : "'' AS tipo_ult_ocor,";
$selDataUltOcor = ($cteTableOk && $hasDataUltOcor) ? "COALESCE(TO_CHAR(cte.data_ult_ocor::date, 'DD/MM/YYYY'), '') AS data_ult_ocor," : "'' AS data_ult_ocor,";
$selHoraUltOcor = ($cteTableOk && $hasHoraUltOcor) ? "COALESCE(TO_CHAR(NULLIF(cte.hora_ult_ocor::text, '')::time, 'HH24:MI'), '') AS hora_ult_ocor," : "'' AS hora_ult_ocor,";
$joinCap = "LEFT JOIN {$tabelaCap} cap ON cap.unidade = car.unidade AND cap.seq_carregamento = car.seq_carregamento";

$sql = "
    SELECT
        car.nro_cte,
        car.ser_cte,
        COALESCE(NULLIF(car.unidade_carregamento, ''), car.unidade) AS unidade_carregamento,
        car.destino_cte,
        COALESCE(car.setor_cte, '') AS setor_cte,
        {$selNfs}
        {$selUnidFec}
        {$selTpFrete}
        {$selCnpjEmit}
        {$selCodUltOcor}
        {$selDescUltOcor}
        {$selTipoUltOcor}
        {$selDataUltOcor}
        {$selHoraUltOcor}
        TO_CHAR(
            CASE
                WHEN car.data_emissao_cte IS NULL THEN NULL
                WHEN EXTRACT(YEAR FROM car.data_emissao_cte) = 1 THEN
                    car.data_emissao_cte + make_interval(
                        years => (
                            (CASE
                                WHEN EXTRACT(MONTH FROM CURRENT_DATE) >= 11 AND EXTRACT(MONTH FROM car.data_emissao_cte) <= 2
                                    THEN EXTRACT(YEAR FROM CURRENT_DATE)::int + 1
                                ELSE EXTRACT(YEAR FROM CURRENT_DATE)::int
                             END) - 1
                        )
                    )
                ELSE car.data_emissao_cte
            END,
            'DD/MM/YYYY'
        ) AS data_emissao,
        TO_CHAR(
            CASE
                WHEN car.data_prev_ent_cte IS NULL THEN NULL
                WHEN EXTRACT(YEAR FROM car.data_prev_ent_cte) = 1 THEN
                    car.data_prev_ent_cte + make_interval(
                        years => (
                            (CASE
                                WHEN EXTRACT(MONTH FROM CURRENT_DATE) >= 11 AND EXTRACT(MONTH FROM car.data_prev_ent_cte) <= 2
                                    THEN EXTRACT(YEAR FROM CURRENT_DATE)::int + 1
                                ELSE EXTRACT(YEAR FROM CURRENT_DATE)::int
                             END) - 1
                        )
                    )
                ELSE car.data_prev_ent_cte
            END,
            'DD/MM/YYYY'
        ) AS data_prev_ent,
        car.remetente_cte,
        car.destinatario_cte,
        car.pagador_cte,
        car.cidade_destino_cte,
        COALESCE(car.vlr_merc_cte, 0)   AS vlr_merc,
        COALESCE(car.vlr_frete_cte, 0)  AS vlr_frete,
        COALESCE(car.peso_cte, 0)       AS peso,
        COALESCE(car.cubagem_cte, 0)    AS cubagem,
        COALESCE(car.qtde_vol_cte, 0)   AS qtde_vol,
        COALESCE(car.bipado, FALSE)    AS bipado,
        CASE
            WHEN COALESCE(
                NULLIF(UPPER(BTRIM(COALESCE(cap.tp_carregamento, ''))), ''),
                CASE WHEN TRIM(COALESCE(car.destino, '')) = '' THEN 'E' ELSE 'T' END
            ) = 'E'
                THEN COALESCE(car.bipado, FALSE)
            ELSE COALESCE(car.lido, FALSE)
        END AS lido
    FROM {$tabela} car
    {$joinCap}
    {$joinCte}
    {$joinOcor}
    {$joinCidParam}
    WHERE {$whereSql}
      AND car.nro_cte > 0
      {$filtroSerieRve}
    ORDER BY car.data_inclusao ASC, car.hora_inclusao ASC
";

$res = sql($sql, $params, $conn);

$ctes     = [];
$totFrete = 0.0;
$totMerc  = 0.0;
$totPeso  = 0.0;
$totCub   = 0.0;
$totVol   = 0;

while ($res && ($row = pg_fetch_assoc($res))) {
    $serCte = $row['ser_cte'] ?? '';
    $nroCte = (int)($row['nro_cte'] ?? 0);
    $ctrc   = ($nroCte > 0 && $serCte !== '') ? ($serCte . str_pad($nroCte, 6, '0', STR_PAD_LEFT)) : ('#' . $nroCte);

    // Valores vêm de colunas numéricas da base (padrão americano) -> parser da base.
    $vlrFrete = parseNumeroBase($row['vlr_frete'] ?? 0);
    $vlrMerc = parseNumeroBase($row['vlr_merc'] ?? 0);
    $pesoNum  = parseNumeroBase($row['peso'] ?? 0);
    $cubNum   = parseNumeroBase($row['cubagem'] ?? 0);
    $qtdeVol  = (int)($row['qtde_vol'] ?? 0);

    $destOrig = cleanSiglaCtesCarreg($row['destino_cte'] ?? '');
    $unidFec = strtoupper(trim((string)($row['unidade_fec'] ?? '')));
    $destPainel = ((($domainUpper === 'RVE') || ($domainUpper === 'BNR')) && $destOrig === 'FEC' && $unidFec !== '') ? $unidFec : $destOrig;
    $destMain = $destPainel !== '' ? (string)($mapDestinoCompart[$destPainel] ?? $destPainel) : '';
    $destMain = strtoupper(trim((string)$destMain));
    $destDisplay = ($destMain !== '' && $destPainel !== '' && $destMain !== $destPainel) ? ($destMain . ' (' . $destPainel . ')') : $destPainel;

    $totFrete += $vlrFrete;
    $totMerc  += $vlrMerc;
    $totPeso  += $pesoNum;
    $totCub   += $cubNum;
    $totVol   += $qtdeVol;

    $setor = cleanSiglaCtesCarreg($row['setor_cte'] ?? '');
    if ($setor === '') $setor = cleanSiglaCtesCarreg($row['destino_cte'] ?? '');

    $ctes[] = [
        'seq_cte'       => $nroCte,   // compatibilidade com frontend
        'ctrc'          => $ctrc,
        'nfs'           => $row['nfs'] ?? '',
        'cnpj_emit'     => $row['cnpj_emit'] ?? '',
        'codUltOcor'    => (string)($row['cod_ult_ocor'] ?? ''),
        'descUltOcor'   => (string)($row['desc_ult_ocor'] ?? ''),
        'tipoUltOcor'   => (string)($row['tipo_ult_ocor'] ?? ''),
        'dataUltOcor'   => trim(
            ((string)($row['data_ult_ocor'] ?? ''))
            . (((string)($row['hora_ult_ocor'] ?? '')) !== '' ? (' ' . (string)($row['hora_ult_ocor'] ?? '')) : '')
        ),
        'unidade_carregamento' => strtoupper(trim($row['unidade_carregamento'] ?? '')),
        'data_emissao'  => $row['data_emissao'] ?? '',
        'data_prev_ent' => $row['data_prev_ent'] ?? '',
        'sigla_dest'    => $destOrig,
        'sigla_dest_painel' => $destPainel,
        'setor'         => $setor,
        'sigla_dest_principal' => $destMain,
        'sigla_dest_display' => $destDisplay,
        'tp_frete'      => $row['tp_frete'] ?? '',
        'nome_pag'      => $row['pagador_cte'] ?? '',
        'destinatario'  => $row['destinatario_cte'] ?? '',
        'remetente'     => $row['remetente_cte'] ?? '',
        'cidade'        => $row['cidade_destino_cte'] ?? '',
        'vlr_frete'     => round($vlrFrete, 2),
        'peso'          => round($pesoNum, 2),
        'cubagem'       => round($cubNum, 3),
        'qtde_vol'      => $qtdeVol,
        'bipado'        => ((string)($row['bipado'] ?? '') === 't'),
        'lido'          => ((string)($row['lido'] ?? '') === 't'),
    ];
}

if (count($ctes) === 0 && $seqCarreg > 0) {
    $resBase = null;
    try {
        $resBase = sql(
            "SELECT
                seq_carregamento,
                placa_provisoria,
                destino,
                unidades,
                setores_entrega,
                origem_criacao,
                data_finalizacao,
                hora_finalizacao,
                login_finalizacao
             FROM {$tabela}
             WHERE unidade = $1
               AND seq_carregamento = $2
             ORDER BY data_inclusao DESC, hora_inclusao DESC
             LIMIT 1",
            [$unidade, $seqCarreg],
            $conn
        );
    } catch (Exception $e) {
        $resBase = null;
    }

    if ($resBase && pg_num_rows($resBase) > 0) {
        $rowBase = pg_fetch_assoc($resBase);
        $dataFinal = trim((string)($rowBase['data_finalizacao'] ?? ''));
        if ($dataFinal !== '' && preg_match('/^(\d{4})-(\d{2})-(\d{2})/', $dataFinal, $m)) {
            $dtRef = DateTime::createFromFormat('Y-m-d', "{$m[1]}-{$m[2]}-{$m[3]}");
        } else {
            $dtRef = null;
        }

        $out = ssw_restore_ctes_carregamento($conn, $domain, $unidade, ($currentUser['username'] ?? $auth['user']['username'] ?? ''), $rowBase, $dtRef);
        if (($out['success'] ?? false) && ((int)($out['added'] ?? 0) > 0 || (int)($out['updated'] ?? 0) > 0)) {
            $res = sql($sql, $params, $conn);
            $ctes = [];
            $totFrete = 0.0;
            $totPeso = 0.0;
            $totCub = 0.0;
            $totVol = 0;
            while ($res && ($row = pg_fetch_assoc($res))) {
                $serCte = $row['ser_cte'] ?? '';
                $nroCte = (int)($row['nro_cte'] ?? 0);
                $ctrc   = ($nroCte > 0 && $serCte !== '') ? ($serCte . str_pad($nroCte, 6, '0', STR_PAD_LEFT)) : ('#' . $nroCte);

                // Valores vêm de colunas numéricas da base (padrão americano) -> parser da base.
                $vlrFrete = parseNumeroBase($row['vlr_frete'] ?? 0);
                $pesoNum  = parseNumeroBase($row['peso'] ?? 0);
                $cubNum   = parseNumeroBase($row['cubagem'] ?? 0);
                $qtdeVol  = (int)($row['qtde_vol'] ?? 0);

                $destOrig = cleanSiglaCtesCarreg($row['destino_cte'] ?? '');
                $unidFec = strtoupper(trim((string)($row['unidade_fec'] ?? '')));
                $destPainel = ((($domainUpper === 'RVE') || ($domainUpper === 'BNR')) && $destOrig === 'FEC' && $unidFec !== '') ? $unidFec : $destOrig;
                $destMain = $destPainel !== '' ? (string)($mapDestinoCompart[$destPainel] ?? $destPainel) : '';
                $destMain = strtoupper(trim((string)$destMain));
                $destDisplay = ($destMain !== '' && $destPainel !== '' && $destMain !== $destPainel) ? ($destMain . ' (' . $destPainel . ')') : $destPainel;

                $totFrete += $vlrFrete;
                $totPeso  += $pesoNum;
                $totCub   += $cubNum;
                $totVol   += $qtdeVol;

                $setor = cleanSiglaCtesCarreg($row['setor_cte'] ?? '');
                if ($setor === '') $setor = cleanSiglaCtesCarreg($row['destino_cte'] ?? '');

                $ctes[] = [
                    'seq_cte'       => $nroCte,
                    'ctrc'          => $ctrc,
                    'nfs'           => $row['nfs'] ?? '',
                    'cnpj_emit'     => $row['cnpj_emit'] ?? '',
                    'codUltOcor'    => (string)($row['cod_ult_ocor'] ?? ''),
                    'descUltOcor'   => (string)($row['desc_ult_ocor'] ?? ''),
                    'tipoUltOcor'   => (string)($row['tipo_ult_ocor'] ?? ''),
                    'dataUltOcor'   => trim(
                        ((string)($row['data_ult_ocor'] ?? ''))
                        . (((string)($row['hora_ult_ocor'] ?? '')) !== '' ? (' ' . (string)($row['hora_ult_ocor'] ?? '')) : '')
                    ),
                    'unidade_carregamento' => strtoupper(trim($row['unidade_carregamento'] ?? '')),
                    'data_emissao'  => $row['data_emissao'] ?? '',
                    'data_prev_ent' => $row['data_prev_ent'] ?? '',
                    'sigla_dest'    => $destOrig,
                    'sigla_dest_painel' => $destPainel,
                    'setor'         => $setor,
                    'sigla_dest_principal' => $destMain,
                    'sigla_dest_display' => $destDisplay,
                    'tp_frete'      => $row['tp_frete'] ?? '',
                    'nome_pag'      => $row['pagador_cte'] ?? '',
                    'destinatario'  => $row['destinatario_cte'] ?? '',
                    'remetente'     => $row['remetente_cte'] ?? '',
                    'cidade'        => $row['cidade_destino_cte'] ?? '',
                    'vlr_frete'     => round($vlrFrete, 2),
                    'peso'          => round($pesoNum, 2),
                    'cubagem'       => round($cubNum, 3),
                    'qtde_vol'      => $qtdeVol,
                    'bipado'        => ((string)($row['bipado'] ?? '') === 't'),
                    'lido'          => ((string)($row['lido'] ?? '') === 't'),
                ];
            }
        }
    }
}

respondJson([
    'success' => true,
    'ctes'    => $ctes,
    'totais'  => [
        'vlr_frete' => round($totFrete, 2),
        'vlr_merc'  => round($totMerc, 2),
        'peso'      => round($totPeso, 2),
        'cubagem'   => round($totCub, 3),
        'qtde_vol'  => $totVol,
    ],
]);
