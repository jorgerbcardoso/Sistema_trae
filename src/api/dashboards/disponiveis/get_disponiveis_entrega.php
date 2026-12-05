<?php
require_once __DIR__ . '/../../config.php';
require_once '/var/www/html/lib/ssw.php';

handleOptionsRequest();
validateRequestMethod('POST');

$auth   = authenticateAndGetUser();
$domain = $auth['domain'];
$g_sql  = connect();

$input = getRequestInput();
$sigla = strtoupper(trim($input['sigla'] ?? ''));

if (empty($sigla) || !preg_match('/^[A-Z0-9]{2,5}$/', $sigla)) {
    respondJson(['success' => false, 'message' => 'Sigla inválida.']);
}

if (!preg_match('/^[a-zA-Z0-9_]+$/', $domain)) {
    respondJson(['success' => false, 'message' => 'Domínio inválido.']);
}

if (in_array(strtoupper(trim($domain)), ['RVE', 'BNR'], true)) {
    if (in_array($sigla, ['SAL', 'DK4', 'TNE', 'DEV'], true)) {
        respondJson([
            'success' => true,
            'data' => [
                'ctes' => [],
                'sigla' => $sigla,
                'geradoEm' => date('d/m/Y H:i:s'),
            ],
        ]);
    }
}

// Cache em disco (mesmo padrão de get_disponiveis_transferencia): evita regerar o relatório 081
// e refazer toda a consulta pesada a cada mount do painel.
$cacheDirEnt = sys_get_temp_dir();
if (!is_string($cacheDirEnt) || trim($cacheDirEnt) === '') $cacheDirEnt = '/tmp';
$cacheKeyEnt = 'presto_disponiveis_entrega_'
    . strtolower(preg_replace('/[^a-zA-Z0-9_]/', '', (string)$domain)) . '_'
    . strtolower(preg_replace('/[^a-zA-Z0-9_]/', '', (string)$sigla)) . '.json';
$cacheFileEnt = rtrim($cacheDirEnt, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . $cacheKeyEnt;
$cacheTtlEnt = 120;
if (is_file($cacheFileEnt)) {
    $mtEnt = @filemtime($cacheFileEnt);
    if ($mtEnt && (time() - $mtEnt) <= $cacheTtlEnt) {
        $rawEnt = @file_get_contents($cacheFileEnt);
        $cachedEnt = is_string($rawEnt) ? json_decode($rawEnt, true) : null;
        if (is_array($cachedEnt) && (($cachedEnt['success'] ?? false) === true)) {
            respondJson($cachedEnt);
        }
    }
}

ssw_login($domain);
set_time_limit(120);
ini_set('memory_limit', '256M');

register_shutdown_function(function() {
    $err = error_get_last();
    if ($err && in_array($err['type'], [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR])) {
        if (!headers_sent()) header('Content-Type: application/json');
        echo json_encode(['success' => false, 'message' => 'Erro fatal PHP: ' . $err['message'] . ' em ' . $err['file'] . ':' . $err['line']]);
    }
});

// Navega para a unidade correta antes de gerar o relatório
ssw_go('https://tms.ssw.inf.br/bin/menu01?act=TRO&f2=' . urlencode($sigla) . '&f3=101');

$agora12h    = time() + (12 * 3600);
$dataPrevMan = date('dmy', $agora12h);
$horaPrevMan = date('Hi', $agora12h);

// 1) Fila do ssw1440 primeiro (barato). Se o relatório 081 já estiver concluído na fila,
//    NÃO gera novamente via ssw0052.
$buscar081NaFila = static function() use ($sigla): ?string {
    $str1440 = ssw_go('https://tms.ssw.inf.br/bin/ssw1440');
    $posXml = strpos($str1440, '<xml');
    if ($posXml === false) return null;
    $str1440 = substr($str1440, $posXml);
    $endXml = strpos($str1440, '</xml>');
    if ($endXml !== false) $str1440 = substr($str1440, 0, $endXml) . '</xml>';
    $xml1440 = simplexml_load_string($str1440);
    if (!$xml1440) return null;

    for ($i = 0; $i <= 100; $i++) {
        $seq = $xml1440->xpath('rs/r/f0')[$i];
        if ($seq === null) break;
        $opc = $xml1440->xpath('rs/r/f1')[$i];
        $usr = $xml1440->xpath('rs/r/f3')[$i];
        $f4  = $xml1440->xpath('rs/r/f4')[$i];
        $sit = $xml1440->xpath('rs/r/f6')[$i];
        $f8  = $xml1440->xpath('rs/r/f8')[$i];

        $usr    = trim((string)$usr);
        $unidF4 = strtoupper(trim((string)$f4));

        if ((substr((string)$opc, 0, 3) == '081')
            && (($usr == 'presto') || ($usr == 'damasce1') || ($usr == 'claraj'))
            && ((string)$sit == 'Conclu&iacute;do')
            && ($unidF4 === strtoupper($sigla))
        ) {
            $f8dec = html_entity_decode((string)$f8);
            if (preg_match("/ajaxEnvia\s*\(\s*'DOW(\d+)'\s*\)/", $f8dec, $mDow)) {
                $htmlDow = ssw_go("https://tms.ssw.inf.br/bin/ssw1440?act=DOW{$mDow[1]}");
                if (preg_match('/value="([^"]+)"/', $htmlDow, $mVal)) {
                    $decoded = urldecode($mVal[1]);
                    if (preg_match("/abrir\s*\(\s*'([^']+)'\s*,\s*'[^']*'\s*,\s*\d+\s*,\s*\d+\s*,\s*'([^']+)'/", $decoded, $mArq)) {
                        $f = ssw_go("https://tms.ssw.inf.br/bin/ssw0424?act={$mArq[1]}&filename={$mArq[1]}&path={$mArq[2]}&down=1&nw=1");
                        if (!empty($f) && strlen($f) >= 100) return $f;
                    }
                }
            }
            break;
        }
    }
    return null;
};

$file = $buscar081NaFila();

if (empty($file) || strlen($file) < 100) {
    // 2) Não estava na fila: gera agora via ssw0052.
    $url0052 = 'https://tms.ssw.inf.br/bin/ssw0052?act=ENV'
        . '&data_prev_man='      . $dataPrevMan
        . '&hora_prev_man='      . $horaPrevMan
        . '&tp_cliente_pag=T'
        . '&tp_pessoa_dest=A'
        . '&status_ctrc=C'
        . '&ent_dificil=T'
        . '&ctrc_pendente=T'
        . '&lista_pendencias=N'
        . '&lista_descarregados=T'
        . '&unid_dest_final=T'
        . '&lista_reversa=T'
        . '&a_so_agend_obrig=T'
        . '&apenas_prioritarios=T'
        . '&id_tp_produto=T'
        . '&fg_enderecados=T'
        . '&relacionar_produtos=N'
        . '&relatorio_excel=S'
        . '&button_env_enable=ENV';

    $str0052 = ssw_go($url0052);

    if (substr($str0052, 0, 5) === '<foc ') {
        respondJson(['success' => false, 'message' => 'Erro SSW ao gerar relatório 081: ' . $str0052]);
    }

    $str0052dec  = urldecode($str0052);
    $queued081 = (strpos($str0052dec, 'Solicita &ccedil;&atilde;o enviada para processamento.') !== false);
    $actImediato = ssw_get_act($str0052dec);
    $arqImediato = ssw_get_arq($str0052dec);

    if (!$queued081 && !empty($actImediato) && !empty($arqImediato)) {
        $file = ssw_go("https://tms.ssw.inf.br/bin/ssw0424?act={$actImediato}&filename={$arqImediato}&path=&down=1&nw=1");
    }

    // 3) Geração assíncrona: aguarda o arquivo aparecer na fila (poll curto).
    for ($try = 0; ($try < 8) && (empty($file) || strlen($file) < 100); $try++) {
        $file = $buscar081NaFila();
        if (empty($file) || strlen($file) < 100) usleep(300000);
    }
}

if (empty($file) || strlen($file) < 100) {
    respondJson(['success' => false, 'message' => 'Relatório 081 não encontrado (nem gerado imediatamente nem na fila do ssw1440).']);
}

if (empty($file) || strlen($file) < 100) {
    respondJson(['success' => false, 'message' => 'Arquivo do relatório 081 vazio ou inválido.']);
}

$file   = mb_convert_encoding($file, 'UTF-8', 'ISO-8859-1');
$file   = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $file);
$file   = str_replace("\r\n", "\n", str_replace("\r", "\n", $file));
$linhas = explode("\n", $file);

$ctes    = [];
$cabecalho = null;

foreach ($linhas as $linha) {
    $linha = trim($linha);
    if ($linha === '') continue;

    $arr = str_getcsv($linha, ';');

    if (count($arr) < 10) continue;

    $setor       = trim($arr[0]  ?? '');
    $ctrc        = trim($arr[2]  ?? '');
    $pagador     = trim($arr[7]  ?? '');
    $destinata   = trim($arr[8]  ?? '');
    $endereco    = trim($arr[9]  ?? '');
    $cidade      = trim($arr[10] ?? '');
    $bairro      = trim($arr[11] ?? '');
    $cep         = trim($arr[12] ?? '');
    $previ       = trim($arr[13] ?? '');
    $agendamento = trim($arr[14] ?? '');
    $agendamento = preg_replace('/\s+/', ' ', (string)$agendamento);
    if (preg_match('/^(\d{2}\/\d{2})(\d{2}:\d{2}(?::\d{2})?)$/', $agendamento, $mAg)) {
        $agendamento = $mAg[1] . ' ' . $mAg[2];
    } elseif (preg_match('/^(\d{2}\/\d{2}\/\d{2,4})(\d{2}:\d{2}(?::\d{2})?)$/', $agendamento, $mAg)) {
        $agendamento = $mAg[1] . ' ' . $mAg[2];
    }
    $nfiscal     = trim($arr[15] ?? '');
    $valMerc     = trim($arr[16] ?? '');
    $kgRea       = trim($arr[17] ?? '');
    $m3          = trim($arr[18] ?? '');
    $qVol        = trim($arr[20] ?? '');
    $frete       = trim($arr[22] ?? '');
    $codUltOcor  = trim($arr[23] ?? '');
    $descUltOcor = trim($arr[24] ?? '');
    $dataUltOcor = trim($arr[25] ?? '');
    $flagB       = trim($arr[26] ?? '');
    $prevChegada = trim($arr[27] ?? '');
    $manifesto   = trim($arr[28] ?? '');
    $cnpjDest    = trim($arr[30] ?? '');

    if ($setor == 'SETOR') continue;

    $isEmTransito = !empty($prevChegada) && strpos(strtoupper($prevChegada), 'HOJE') !== false;

    $prevDate = '';
    $tsPrevi = null;
    if (!empty($previ)) {
        $p = trim($previ);
        if (!preg_match('/^31\/12\/50$/', $p) && !preg_match('/^31\/12\/2050$/', $p)) {
            $parts = explode('/', $p);
            if (count($parts) === 3) {
                $dia = (int)$parts[0];
                $mes = (int)$parts[1];
                $anoRaw = trim($parts[2]);
                $ano = (int)$anoRaw;
                if (strlen($anoRaw) <= 2) {
                    $ano = 2000 + $ano;
                }
                if ($dia >= 1 && $dia <= 31 && $mes >= 1 && $mes <= 12 && $ano >= 2000 && $ano <= ((int)date('Y') + 5)) {
                    $prevDate = sprintf('%02d/%02d', $dia, $mes);
                    $tsPrevi = mktime(0, 0, 0, $mes, $dia, $ano);
                }
            }
        }
    }

    $diasAtraso    = 0;
    $atrasoEntrega = null;
    if ($tsPrevi !== null && !$isEmTransito) {
        $tsHoje  = mktime(0, 0, 0, (int)date('m'), (int)date('d'), (int)date('Y'));
        $diasAtraso = (int)floor(($tsHoje - $tsPrevi) / 86400);
        if ($diasAtraso <= 0) {
            $atrasoEntrega = 'verde';
        } elseif ($diasAtraso <= 2) {
            $atrasoEntrega = 'amarelo';
        } elseif ($diasAtraso <= 5) {
            $atrasoEntrega = 'laranja';
        } else {
            $atrasoEntrega = 'vermelho';
        }
    }

    $ctrcNorm = strtoupper(preg_replace('/\s+/', '', (string)$ctrc));
    $serCte = '';
    $nroCte = 0;
    if (preg_match('/^([A-Z0-9]{3})(\d{6})/', $ctrcNorm, $mCte)) {
        $serCte = (string)$mCte[1];
        $nroCte = (int)$mCte[2];
    }

    $ctes[] = [
        'ctrc'         => $ctrc,
        'serCte'       => $serCte,
        'nroCte'       => $nroCte,
        'emissao'      => '',
        'chegadaUnid'  => '',
        'unidAtual'    => '',
        'setor'        => $setor,
        'nfiscal'      => $nfiscal,
        'pagador'      => $pagador,
        'destinatario' => $destinata,
        'cnpjDest'     => $cnpjDest,
        'endereco'     => $endereco,
        'cidade'       => $cidade,
        'bairro'       => $bairro,
        'cep'          => $cep,
        'prevEnt'      => $prevDate !== '' ? $prevDate : '—',
        'agendamento'  => $agendamento,
        'vlrMerc'      => $valMerc,
        'peso'         => $kgRea,
        'cubagem'      => $m3,
        'qtdeVol'      => $qVol,
        'frete'        => $frete,
        'codUltOcor'   => $codUltOcor,
        'descUltOcor'  => $descUltOcor,
        'dataUltOcor'  => $dataUltOcor,
        'agendObrig'   => ($flagB === 'S'),
        'prevChegada'  => $prevChegada,
        'manifesto'    => $manifesto,
        'diasAtraso'   => $diasAtraso,
        'emTransito'   => $isEmTransito,
        'atrasoEntrega'=> $atrasoEntrega,
    ];
}

$tblCte = "{$domain}_cte";
$tblOcor = "{$domain}_ocorrencia";
$infoPorCte = [];

$cteColsEnt = null;
$cteColEnt = static function(string $col) use ($g_sql, $tblCte, &$cteColsEnt): bool {
    if ($cteColsEnt === null) {
        $cteColsEnt = [];
        try {
            $resCols = @pg_query_params($g_sql,
                "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND lower(table_name) = lower($1)",
                [$tblCte]
            );
            while ($resCols && ($r = pg_fetch_assoc($resCols))) {
                $name = strtolower(trim((string)($r['column_name'] ?? '')));
                if ($name !== '') $cteColsEnt[$name] = true;
            }
        } catch (Exception $e) {
            $cteColsEnt = [];
        }
    }
    return isset($cteColsEnt[strtolower($col)]);
};

$selPesoCalcEnt = $cteColEnt('peso_calc') ? "COALESCE(c.peso_calc::text, '')" : "''";
$selPlacaColetaEnt = $cteColEnt('placa_coleta') ? "COALESCE(c.placa_coleta, '')" : "''";
$hasSeqCidadeEntrEnt = $cteColEnt('seq_cidade_entr');
$hasSeqCidadeEnt = $cteColEnt('seq_cidade');
$hasSiglaDestEnt = $cteColEnt('sigla_dest');
$joinCidadeEnt = ($hasSeqCidadeEntrEnt || $hasSeqCidadeEnt)
    ? ("LEFT JOIN cidade cd ON cd.seq_cidade = c." . ($hasSeqCidadeEntrEnt ? "seq_cidade_entr" : "seq_cidade"))
    : "";
$selCidadeEntregaEnt = ($hasSeqCidadeEntrEnt || $hasSeqCidadeEnt) ? "COALESCE(cd.nome || '/' || cd.uf, '')" : "''";
$selUnidadeEntregaEnt = $hasSiglaDestEnt ? "UPPER(BTRIM(COALESCE(c.sigla_dest, '')))" : "''";
$selCepEntregaEnt = $cteColEnt('cep_entrega') ? "COALESCE(c.cep_entrega::text, '')" : "''";
$selEnderecoEntregaEnt = $cteColEnt('endereco_entrega') ? "COALESCE(c.endereco_entrega, '')" : "''";
$selBairroEntregaEnt = $cteColEnt('bairro_entrega') ? "COALESCE(c.bairro_entrega, '')" : "''";
$selCustoSeguroEnt = $cteColEnt('custo_seguro') ? "COALESCE(c.custo_seguro::text, '')" : "''";
$selCustoIcmsEnt = $cteColEnt('custo_icms') ? "COALESCE(c.custo_icms::text, '')" : "''";
$selCustoPisCofinsEnt = $cteColEnt('custo_pis_cofins') ? "COALESCE(c.custo_pis_cofins::text, '')" : "''";
$selCustoGrisEnt = $cteColEnt('custo_gris') ? "COALESCE(c.custo_gris::text, '')" : "''";
$selCustoPedagioEnt = $cteColEnt('custo_pedagio') ? "COALESCE(c.custo_pedagio::text, '')" : "''";
$selCustoExpedicaoEnt = $cteColEnt('custo_expedicao') ? "COALESCE(c.custo_expedicao::text, '')" : "''";
$selCustoTransbordoEnt = $cteColEnt('custo_transbordo') ? "COALESCE(c.custo_transbordo::text, '')" : "''";
$selCustoVendedorEnt = $cteColEnt('custo_vendedor') ? "COALESCE(c.custo_vendedor::text, '')" : "''";
$selCustoRecepcaoEnt = $cteColEnt('custo_recepcao') ? "COALESCE(c.custo_recepcao::text, '')" : "''";
$selCustoDespDivEnt = $cteColEnt('custo_desp_div') ? "COALESCE(c.custo_desp_div::text, '')" : "''";
$selCustoTransfRealEnt = $cteColEnt('custo_transferencia_real') ? "COALESCE(c.custo_transferencia_real::text, '')" : "''";

if (!empty($ctes)) {
    $ctrcs = [];
    $seen = [];
    foreach ($ctes as $c) {
        $ctrc = strtoupper(preg_replace('/\s+/', '', (string)($c['ctrc'] ?? '')));
        if ($ctrc === '') continue;
        $k = $ctrc;
        if (isset($seen[$k])) continue;
        $seen[$k] = true;
        $ctrcs[] = $ctrc;
    }

    foreach (array_chunk($ctrcs, 500) as $chunk) {
        $params = [];
        $values = [];
        $p = 1;
        foreach ($chunk as $ctrc) {
            $values[] = "($" . $p . ")";
            $params[] = $ctrc;
            $p += 1;
        }
        if (empty($values)) continue;

        $q = "
            WITH req(ctrc) AS (VALUES " . implode(',', $values) . ")
            SELECT DISTINCT ON (UPPER(BTRIM(c.ser_cte)), c.nro_cte)
                UPPER(BTRIM(c.ser_cte)) AS ser_cte,
                c.nro_cte,
                TO_CHAR(c.data_emissao::date, 'DD/MM/YYYY') AS emissao,
                TO_CHAR(c.data_chegada_unid::date, 'DD/MM/YYYY') AS chegada_unid,
                COALESCE(c.unid_atual, '') AS unid_atual,
                COALESCE(c.ult_ocor::text, '') AS cod_ult_ocor,
                COALESCE(o.descricao, '') AS desc_ult_ocor,
                COALESCE(TO_CHAR(c.data_ult_ocor::date, 'DD/MM/YYYY'), '') AS data_ult_ocor,
                COALESCE(TO_CHAR(NULLIF(c.hora_ult_ocor::text, '')::time, 'HH24:MI'), '') AS hora_ult_ocor,
                {$selPesoCalcEnt} AS peso_calc,
                {$selPlacaColetaEnt} AS placa_coleta,
                {$selCidadeEntregaEnt} AS cidade_entrega,
                {$selUnidadeEntregaEnt} AS unidade_entrega,
                {$selCepEntregaEnt} AS cep_entrega,
                {$selEnderecoEntregaEnt} AS endereco_entrega,
                {$selBairroEntregaEnt} AS bairro_entrega,
                {$selCustoSeguroEnt} AS custo_seguro,
                {$selCustoIcmsEnt} AS custo_icms,
                {$selCustoPisCofinsEnt} AS custo_pis_cofins,
                {$selCustoGrisEnt} AS custo_gris,
                {$selCustoPedagioEnt} AS custo_pedagio,
                {$selCustoExpedicaoEnt} AS custo_expedicao,
                {$selCustoTransbordoEnt} AS custo_transbordo,
                {$selCustoVendedorEnt} AS custo_vendedor,
                {$selCustoRecepcaoEnt} AS custo_recepcao,
                {$selCustoDespDivEnt} AS custo_desp_div,
                {$selCustoTransfRealEnt} AS custo_transferencia_real
            FROM {$tblCte} c
            LEFT JOIN {$tblOcor} o
              ON o.codigo = c.ult_ocor
            {$joinCidadeEnt}
            JOIN req r
              ON r.ctrc ~ '^[A-Za-z0-9]{3}[0-9]{6}'
             AND UPPER(BTRIM(c.ser_cte)) = UPPER(SUBSTRING(r.ctrc FROM 1 FOR 3))
             AND c.nro_cte = CAST(SUBSTRING(r.ctrc FROM 4 FOR 6) AS int)
             AND NOT (
                   UPPER(BTRIM(COALESCE(c.tp_documento, ''))) = 'PRES SERVICO'
               AND UPPER(BTRIM(COALESCE(c.ser_cte, ''))) = '999'
             )
            ORDER BY UPPER(BTRIM(c.ser_cte)), c.nro_cte, c.data_emissao DESC NULLS LAST
        ";
        $resEmi = @pg_query_params($g_sql, $q, $params);
        if (!$resEmi) {
            $qBase = "
                WITH req(ctrc) AS (VALUES " . implode(',', $values) . ")
                SELECT DISTINCT ON (UPPER(BTRIM(c.ser_cte)), c.nro_cte)
                    UPPER(BTRIM(c.ser_cte)) AS ser_cte,
                    c.nro_cte,
                    TO_CHAR(c.data_emissao::date, 'DD/MM/YYYY') AS emissao,
                    TO_CHAR(c.data_chegada_unid::date, 'DD/MM/YYYY') AS chegada_unid,
                    COALESCE(c.unid_atual, '') AS unid_atual,
                    {$selPesoCalcEnt} AS peso_calc,
                    {$selPlacaColetaEnt} AS placa_coleta,
                    {$selCidadeEntregaEnt} AS cidade_entrega,
                    {$selUnidadeEntregaEnt} AS unidade_entrega,
                    {$selCepEntregaEnt} AS cep_entrega,
                    {$selEnderecoEntregaEnt} AS endereco_entrega,
                    {$selBairroEntregaEnt} AS bairro_entrega,
                    {$selCustoSeguroEnt} AS custo_seguro,
                    {$selCustoIcmsEnt} AS custo_icms,
                    {$selCustoPisCofinsEnt} AS custo_pis_cofins,
                    {$selCustoGrisEnt} AS custo_gris,
                    {$selCustoPedagioEnt} AS custo_pedagio,
                    {$selCustoExpedicaoEnt} AS custo_expedicao,
                    {$selCustoTransbordoEnt} AS custo_transbordo,
                    {$selCustoVendedorEnt} AS custo_vendedor,
                    {$selCustoRecepcaoEnt} AS custo_recepcao,
                    {$selCustoDespDivEnt} AS custo_desp_div,
                    {$selCustoTransfRealEnt} AS custo_transferencia_real
                FROM {$tblCte} c
                {$joinCidadeEnt}
                JOIN req r
                  ON r.ctrc ~ '^[A-Za-z0-9]{3}[0-9]{6}'
                 AND UPPER(BTRIM(c.ser_cte)) = UPPER(SUBSTRING(r.ctrc FROM 1 FOR 3))
                 AND c.nro_cte = CAST(SUBSTRING(r.ctrc FROM 4 FOR 6) AS int)
                 AND NOT (
                       UPPER(BTRIM(COALESCE(c.tp_documento, ''))) = 'PRES SERVICO'
                   AND UPPER(BTRIM(COALESCE(c.ser_cte, ''))) = '999'
                 )
                ORDER BY UPPER(BTRIM(c.ser_cte)), c.nro_cte, c.data_emissao DESC NULLS LAST
            ";
            $resEmi = @pg_query_params($g_sql, $qBase, $params);
        }
        if ($resEmi) {
            while ($row = pg_fetch_assoc($resEmi)) {
                $k = ((string)($row['ser_cte'] ?? '')) . '|' . (int)($row['nro_cte'] ?? 0);
                $infoPorCte[$k] = [
                    'emissao' => (string)($row['emissao'] ?? ''),
                    'chegadaUnid' => (string)($row['chegada_unid'] ?? ''),
                    'unidAtual' => (string)($row['unid_atual'] ?? ''),
                    'codUltOcor' => (string)($row['cod_ult_ocor'] ?? ''),
                    'descUltOcor' => (string)($row['desc_ult_ocor'] ?? ''),
                    'dataUltOcor' => trim(
                        ((string)($row['data_ult_ocor'] ?? ''))
                        . (((string)($row['hora_ult_ocor'] ?? '')) !== '' ? (' ' . (string)($row['hora_ult_ocor'] ?? '')) : '')
                    ),
                    'pesoCalc' => (string)($row['peso_calc'] ?? ''),
                    'placaColeta' => (string)($row['placa_coleta'] ?? ''),
                    'cidadeEntrega' => (string)($row['cidade_entrega'] ?? ''),
                    'unidadeEntrega' => (string)($row['unidade_entrega'] ?? ''),
                    'cepEntrega' => (string)($row['cep_entrega'] ?? ''),
                    'enderecoEntrega' => (string)($row['endereco_entrega'] ?? ''),
                    'bairroEntrega' => (string)($row['bairro_entrega'] ?? ''),
                    'custoSeguro' => (string)($row['custo_seguro'] ?? ''),
                    'custoIcms' => (string)($row['custo_icms'] ?? ''),
                    'custoPisCofins' => (string)($row['custo_pis_cofins'] ?? ''),
                    'custoGris' => (string)($row['custo_gris'] ?? ''),
                    'custoPedagio' => (string)($row['custo_pedagio'] ?? ''),
                    'custoExpedicao' => (string)($row['custo_expedicao'] ?? ''),
                    'custoTransbordo' => (string)($row['custo_transbordo'] ?? ''),
                    'custoVendedor' => (string)($row['custo_vendedor'] ?? ''),
                    'custoRecepcao' => (string)($row['custo_recepcao'] ?? ''),
                    'custoDespDiv' => (string)($row['custo_desp_div'] ?? ''),
                    'custoTransferenciaReal' => (string)($row['custo_transferencia_real'] ?? ''),
                ];
            }
        }
    }

    foreach ($ctes as &$c) {
        $k = ((string)($c['serCte'] ?? '')) . '|' . (int)($c['nroCte'] ?? 0);
        if (isset($infoPorCte[$k]) && is_array($infoPorCte[$k])) {
            if ($infoPorCte[$k]['emissao'] !== '') $c['emissao'] = $infoPorCte[$k]['emissao'];
            if ($infoPorCte[$k]['chegadaUnid'] !== '') $c['chegadaUnid'] = $infoPorCte[$k]['chegadaUnid'];
            if ($infoPorCte[$k]['unidAtual'] !== '') $c['unidAtual'] = $infoPorCte[$k]['unidAtual'];
            if (($infoPorCte[$k]['codUltOcor'] ?? '') !== '' || ($infoPorCte[$k]['descUltOcor'] ?? '') !== '') {
                $c['codUltOcor'] = (string)($infoPorCte[$k]['codUltOcor'] ?? ($c['codUltOcor'] ?? ''));
                $c['descUltOcor'] = (string)($infoPorCte[$k]['descUltOcor'] ?? ($c['descUltOcor'] ?? ''));
                if (($infoPorCte[$k]['dataUltOcor'] ?? '') !== '') {
                    $c['dataUltOcor'] = (string)($infoPorCte[$k]['dataUltOcor']);
                }
            }
            if (($infoPorCte[$k]['pesoCalc'] ?? '') !== '') $c['pesoCalc'] = $infoPorCte[$k]['pesoCalc'];
            if (($infoPorCte[$k]['placaColeta'] ?? '') !== '') $c['placaColeta'] = $infoPorCte[$k]['placaColeta'];
            if (($infoPorCte[$k]['cidadeEntrega'] ?? '') !== '') $c['cidadeEntrega'] = $infoPorCte[$k]['cidadeEntrega'];
            if (($infoPorCte[$k]['unidadeEntrega'] ?? '') !== '') $c['unidadeEntrega'] = $infoPorCte[$k]['unidadeEntrega'];
            if (($infoPorCte[$k]['cepEntrega'] ?? '') !== '') $c['cepEntrega'] = $infoPorCte[$k]['cepEntrega'];
            if (($infoPorCte[$k]['enderecoEntrega'] ?? '') !== '') $c['enderecoEntrega'] = $infoPorCte[$k]['enderecoEntrega'];
            if (($infoPorCte[$k]['bairroEntrega'] ?? '') !== '') $c['bairroEntrega'] = $infoPorCte[$k]['bairroEntrega'];
            foreach (['custoSeguro','custoIcms','custoPisCofins','custoGris','custoPedagio','custoExpedicao','custoTransbordo','custoVendedor','custoRecepcao','custoDespDiv','custoTransferenciaReal'] as $ck) {
                if (($infoPorCte[$k][$ck] ?? '') !== '') $c[$ck] = $infoPorCte[$k][$ck];
            }
        }
    }
    unset($c);
}

$parseDateBrTs = static function(string $s): ?int {
    $s = trim($s);
    if ($s === '') return null;
    if (preg_match('/^(\d{2})\/(\d{2})\/(\d{4})$/', $s, $m)) {
        return mktime(0, 0, 0, (int)$m[2], (int)$m[1], (int)$m[3]);
    }
    if (preg_match('/^(\d{2})\/(\d{2})\/(\d{2})$/', $s, $m)) {
        return mktime(0, 0, 0, (int)$m[2], (int)$m[1], 2000 + (int)$m[3]);
    }
    if (preg_match('/^(\d{2})\/(\d{2})$/', $s, $m)) {
        return mktime(0, 0, 0, (int)$m[2], (int)$m[1], (int)date('Y'));
    }
    return null;
};
$fmtDateBr = static function(int $ts): string {
    return date('d/m/Y', $ts);
};
foreach ($ctes as &$c) {
    $emissao = trim((string)($c['emissao'] ?? ''));
    $cheg = trim((string)($c['chegadaUnid'] ?? ''));
    $tsEmi = $parseDateBrTs($emissao);
    $tsCheg = $parseDateBrTs($cheg);
    if ($cheg === '' && $emissao !== '') {
        $c['chegadaUnid'] = $tsEmi !== null ? $fmtDateBr($tsEmi) : $emissao;
    } elseif ($tsEmi !== null && $tsCheg !== null && $tsEmi > $tsCheg) {
        $c['chegadaUnid'] = $fmtDateBr($tsEmi);
    }
}
unset($c);

$tblSetor = "{$domain}_setor";
$setorInfo = [];
try {
    $tblSetorCheck = strtolower($tblSetor);
    $regRes = @pg_query_params($g_sql, "SELECT to_regclass($1) AS reg", ['public.' . $tblSetorCheck]);
    $regRow = $regRes ? pg_fetch_assoc($regRes) : null;
    $tblExists = $regRow && !empty($regRow['reg']);

    if ($tblExists && !empty($ctes)) {
        $keys = [];
        $seen = [];
        foreach ($ctes as $c) {
            $k = strtoupper(trim((string)($c['setor'] ?? '')));
            if ($k === '' || $k === 'SEM SETOR') continue;
            if (isset($seen[$k])) continue;
            $seen[$k] = true;
            $keys[] = $k;
        }

        if (!empty($keys)) {
            $params = [$sigla];
            $ph = [];
            $p = 2;
            foreach ($keys as $k) {
                $ph[] = '$' . $p;
                $params[] = $k;
                $p += 1;
            }

            $qSet = "
                SELECT DISTINCT ON (UPPER(BTRIM(s.unidade)), UPPER(BTRIM(s.setor)))
                    UPPER(BTRIM(s.setor)) AS setor_key,
                    COALESCE(s.nome, '') AS nome,
                    COALESCE(s.cep_ini::text, '') AS cep_ini,
                    COALESCE(s.cep_fin::text, '') AS cep_fin
                FROM {$tblSetor} s
                WHERE UPPER(BTRIM(s.unidade)) = UPPER(BTRIM($1))
                  AND UPPER(BTRIM(s.setor)) IN (" . implode(',', $ph) . ")
                ORDER BY UPPER(BTRIM(s.unidade)), UPPER(BTRIM(s.setor)), s.nome NULLS LAST, s.cep_ini NULLS LAST, s.cep_fin NULLS LAST
            ";

            $resSet = @pg_query_params($g_sql, $qSet, $params);
            if ($resSet) {
                while ($row = pg_fetch_assoc($resSet)) {
                    $k = strtoupper(trim((string)($row['setor_key'] ?? '')));
                    if ($k === '') continue;
                    $setorInfo[$k] = [
                        'nome' => (string)($row['nome'] ?? ''),
                        'cep_ini' => (string)($row['cep_ini'] ?? ''),
                        'cep_fin' => (string)($row['cep_fin'] ?? ''),
                    ];
                }
            }
        }
    }
} catch (Exception $e) {
}

foreach ($ctes as &$c) {
    $k = strtoupper(trim((string)($c['setor'] ?? '')));
    if ($k !== '' && isset($setorInfo[$k])) {
        $c['setorNome'] = $setorInfo[$k]['nome'];
        $c['setorCepIni'] = $setorInfo[$k]['cep_ini'];
        $c['setorCepFin'] = $setorInfo[$k]['cep_fin'];
    } else {
        $c['setorNome'] = '';
        $c['setorCepIni'] = '';
        $c['setorCepFin'] = '';
    }
}
unset($c);

$respostaEntrega = [
    'success' => true,
    'data'    => [
        'ctes'     => $ctes,
        'sigla'    => $sigla,
        'geradoEm' => date('d/m/Y H:i:s'),
    ],
];
@file_put_contents($cacheFileEnt, json_encode($respostaEntrega));
respondJson($respostaEntrega);

