<?php
require_once __DIR__ . '/../../config.php';
require_once '/var/www/html/lib/ssw.php';

handleOptionsRequest();
validateRequestMethod('POST');

$auth     = authenticateAndGetUser();
$domain   = $auth['domain'];
$g_sql    = connect();

$input  = getRequestInput();
$sigla  = strtoupper(trim($input['sigla'] ?? ''));

if (empty($sigla) || !preg_match('/^[A-Z0-9]{2,5}$/', $sigla)) {
    respondJson(['success' => false, 'message' => 'Sigla inválida.']);
}

if (!preg_match('/^[a-zA-Z0-9_]+$/', $domain)) {
    respondJson(['success' => false, 'message' => 'Domínio inválido.']);
}

$cacheDir = sys_get_temp_dir();
if (!is_string($cacheDir) || trim($cacheDir) === '') $cacheDir = '/tmp';
$cacheKey = 'presto_disponiveis_transferencia_' . strtolower(preg_replace('/[^a-zA-Z0-9_]/', '', (string)$domain)) . '_' . strtolower(preg_replace('/[^a-zA-Z0-9_]/', '', (string)$sigla)) . '.json';
$cacheFile = rtrim($cacheDir, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . $cacheKey;
$cacheTtlSec = 120;
if (is_file($cacheFile)) {
    $mt = @filemtime($cacheFile);
    if ($mt && (time() - $mt) <= $cacheTtlSec) {
        $raw = @file_get_contents($cacheFile);
        $cached = is_string($raw) ? json_decode($raw, true) : null;
        if (is_array($cached) && (($cached['success'] ?? false) === true)) {
            respondJson($cached);
        }
    }
}

function tabelaExiste($conn, string $tableName): bool {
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

function getTabelaUnidadesDominio($conn, string $domain): string {
    $domain = trim((string)$domain);
    $t1 = $domain . '_unidade';
    $t2 = $domain . '_unidades';
    if (tabelaExiste($conn, $t1)) return $t1;
    if (tabelaExiste($conn, $t2)) return $t2;
    return $t1;
}

function parseListaUnidadesCompart(string $csv): array {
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

function buildMapaDestinoCompartilhado($conn, string $tblUnidade): array {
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
        $lista = parseListaUnidadesCompart((string)($row['unidades_compart'] ?? ''));
        foreach ($lista as $u) {
            if (!isset($map[$u])) $map[$u] = $main;
        }
    }
    return $map;
}

function destinoEfetivoEExibicao(string $destinoOriginal, array $map): array {
    $orig = strtoupper(trim((string)$destinoOriginal));
    if ($orig === '') return ['', '', ''];
    $main = (string)($map[$orig] ?? $orig);
    $main = strtoupper(trim($main));
    $display = ($main !== '' && $main !== $orig) ? ($main . ' (' . $orig . ')') : $orig;
    return [$main, $orig, $display];
}

function destinoBloqueadoRve(string $domain, string $siglaAtual, string $destino): bool {
    $d = strtoupper(trim($domain));
    if ($d !== 'RVE' && $d !== 'BNR') return false;

    $siglaAtual = strtoupper(trim($siglaAtual));
    $destino = strtoupper(trim($destino));

    if ($destino === '') return false;

    $bloqueados = ['SAL', 'DK4', 'TNE', 'DEV'];
    if (in_array($destino, $bloqueados, true)) return true;

    if ($siglaAtual === 'SAO' && $destino === 'CAM') return true;
    if ($siglaAtual === 'CAM' && $destino === 'SAO') return true;

    return false;
}

function parseBRNum($v): float {
    $s = trim((string)$v);
    if ($s === '') return 0.0;
    $s = str_replace('.', '', $s);
    $s = str_replace(',', '.', $s);
    $n = @(float)$s;
    return is_finite($n) ? $n : 0.0;
}

ssw_login($domain);
set_time_limit(120);
ini_set('memory_limit', '256M');
$agora = time();
$tblUnidade = getTabelaUnidadesDominio($g_sql, $domain);
$mapDestinoCompart = buildMapaDestinoCompartilhado($g_sql, $tblUnidade);

register_shutdown_function(function() {
    $err = error_get_last();
    if ($err && in_array($err['type'], [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR])) {
        if (!headers_sent()) header('Content-Type: application/json');
        echo json_encode(['success' => false, 'message' => 'Erro fatal PHP: ' . $err['message'] . ' em ' . $err['file'] . ':' . $err['line']]);
    }
});

function downloadRelatorio019($sigla, $agora) {
    $sigla = strtoupper(trim((string)$sigla));
    if ($sigla === '') return null;

    ssw_go('https://tms.ssw.inf.br/bin/menu01?act=TRO&f2=' . urlencode($sigla) . '&f3=101');

    // Consulta a fila do ssw1440 (barata). Retorna o arquivo 019 concluído da unidade, se existir.
    $tryFila019 = static function() use ($sigla): ?string {
        $str1440 = ssw_go('https://tms.ssw.inf.br/bin/ssw1440');
        $posXml = strpos($str1440, '<xml');
        if ($posXml === false) return null;
        $str1440 = substr($str1440, $posXml);
        $endXml = strpos($str1440, '</xml>');
        if ($endXml !== false) $str1440 = substr($str1440, 0, $endXml) . '</xml>';

        $xml1440 = simplexml_load_string($str1440);
        if (!$xml1440) return null;

        for ($i = 0; $i <= 120; $i++) {
            $seq = $xml1440->xpath('rs/r/f0')[$i];
            if ($seq === null) break;
            $opc = $xml1440->xpath('rs/r/f1')[$i];
            $f4  = $xml1440->xpath('rs/r/f4')[$i];
            $sit = $xml1440->xpath('rs/r/f6')[$i];
            $f8  = $xml1440->xpath('rs/r/f8')[$i];

            $unidF4 = strtoupper(trim((string)$f4));
            if ($unidF4 !== $sigla) continue;
            $sitDec = strtoupper(trim(html_entity_decode((string)$sit)));
            if ($sitDec === '' || strpos($sitDec, 'CONCLU') === false) continue;
            if (substr((string)$opc, 0, 3) !== '019') continue;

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
        return null;
    };

    // 1) Fila primeiro: evita disparar o ssw0036 quando o relatório já está na fila.
    $file = $tryFila019();
    if (!empty($file)) return $file;

    // 2) Não estava na fila: gera via ssw0036.
    $agora12h = $agora + (12 * 3600);
    $dataPrevMan = date('dmy', $agora12h);
    $horaPrevMan = date('Hi', $agora12h);
    $dataEmitCte = date('dmy', $agora);
    $horaEmitCte = date('Hi', $agora);

    $url0036 = 'https://tms.ssw.inf.br/bin/ssw0036?act=ENV'
        . '&l_siglas_familia=' . urlencode($sigla)
        . '&data_prev_man='    . $dataPrevMan
        . '&hora_prev_man='    . $horaPrevMan
        . '&data_emit_ctrc='   . $dataEmitCte
        . '&hora_emit_ctrc='   . $horaEmitCte
        . '&status_ctrc=C&ctrc_pendente=T&lista_pendencias=N&apenas_descarregados=T'
        . '&lista_reversa=T&apenas_prioritarios=T&id_tp_produto=T&fg_enderecados=T'
        . '&relacionar_produtos=N&relatorio_excel=S'
        . '&button_env_enable=ENV&button_env_disable=btn_envia';

    $str = ssw_go($url0036);
    if (substr($str, 0, 5) === '<foc ') return null;

    $strDec = urldecode($str);
    $queued = (strpos($strDec, 'Solicita &ccedil;&atilde;o enviada para processamento.') !== false);

    $act = $queued ? '' : ssw_get_act($strDec);
    $arq = $queued ? '' : ssw_get_arq($strDec);

    if ($act !== '' && $arq !== '') {
        $file = ssw_go("https://tms.ssw.inf.br/bin/ssw0424?act={$act}&filename={$arq}&path=&down=1&nw=0");
        if (!empty($file) && strlen($file) >= 100) return $file;
    }

    // 3) Geração assíncrona: aguarda o arquivo aparecer na fila (poll curto).
    for ($try = 0; $try < 10; $try++) {
        $file = $tryFila019();
        if (!empty($file)) return $file;
        usleep(300000);
    }

    return null;
}

$file = downloadRelatorio019($sigla, $agora);
if (empty($file) || strlen($file) < 100) {
    respondJson(['success' => false, 'message' => 'Relatório 019 não encontrado (nem gerado imediatamente nem na fila do ssw1440).']);
}

$file   = mb_convert_encoding($file, 'UTF-8', 'ISO-8859-1');
$file   = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $file);
$file   = str_replace("\r\n", "\n", str_replace("\r", "\n", $file));
$linhas = explode("\n", $file);

$ctes = [];

$normKey = static function(string $s): string {
    return preg_replace('/[^A-Z0-9]/', '', strtoupper(trim($s)));
};
$getCell = static function(array $row, array $idx, array $candidates) use ($normKey): string {
    foreach ($candidates as $c) {
        $k = $normKey($c);
        if (isset($idx[$k])) return trim((string)($row[$idx[$k]] ?? ''));
    }
    return '';
};

$headerLine = null;
foreach ($linhas as $l) {
    $t = trim((string)$l);
    if ($t === '') continue;
    if (strpos($t, ';') !== false && stripos($t, 'CTRC/GAI/PAL') !== false) {
        $headerLine = $t;
        break;
    }
}

if ($headerLine !== null) {
    $header = str_getcsv($headerLine, ';');
    if (!empty($header)) {
        $header[0] = preg_replace('/^\xEF\xBB\xBF/u', '', (string)$header[0]);
    }
    $idx = [];
    foreach ($header as $i => $h) {
        $key = $normKey((string)$h);
        if ($key !== '') $idx[$key] = $i;
    }

    $nomeUnidadeCache = [];
    $getNomeUnidade = static function(string $siglaUnid) use (&$nomeUnidadeCache, $tblUnidade, $g_sql): string {
        $k = strtoupper(trim($siglaUnid));
        if ($k === '') return '';
        if (array_key_exists($k, $nomeUnidadeCache)) return (string)$nomeUnidadeCache[$k];
        $res = sql("SELECT nome FROM {$tblUnidade} WHERE UPPER(sigla) = UPPER($1) LIMIT 1", [$k], $g_sql);
        $nome = '';
        if ($res && pg_num_rows($res) > 0) {
            $row = pg_fetch_assoc($res);
            $nome = (string)($row['nome'] ?? '');
        }
        $nomeUnidadeCache[$k] = $nome;
        return $nome;
    };

    $headerFound = false;
    foreach ($linhas as $linha) {
        $linha = trim((string)$linha);
        if ($linha === '') continue;
        if (!$headerFound) {
            if ($linha === $headerLine) $headerFound = true;
            continue;
        }

        $arr = str_getcsv($linha, ';');
        if (count($arr) < 5) continue;

        $ctrc = $getCell($arr, $idx, ['CTRC/GAI/PAL']);
        if (!preg_match('/^[A-Z0-9]{3}\d{6}-\d$/', $ctrc)) continue;

        $tipo        = $getCell($arr, $idx, ['T']);
        $autor       = $getCell($arr, $idx, ['AUTORIZACAO']);
        $previ       = $getCell($arr, $idx, ['PREV DE ENTREGA']);
        $nfiscal     = $getCell($arr, $idx, ['NFISCAL']);
        $pedido      = $getCell($arr, $idx, ['PEDIDO']);
        $remetente   = $getCell($arr, $idx, ['REMETENTE']);
        $pagador     = $getCell($arr, $idx, ['PAGADOR']);
        $destinatar  = $getCell($arr, $idx, ['DESTINATARIO']);
        $cidade      = $getCell($arr, $idx, ['CIDADE']);
        $uf          = $getCell($arr, $idx, ['UF']);
        $mercadoria  = parseBRNum($getCell($arr, $idx, ['MERCADORIA']));
        $frete       = parseBRNum($getCell($arr, $idx, ['FRETE']));
        $peso        = parseBRNum($getCell($arr, $idx, ['KGREA', 'KG REA', 'KG']));
        $m3          = parseBRNum($getCell($arr, $idx, ['M3']));
        $qvol        = $getCell($arr, $idx, ['QVOL']);
        $manifesto   = $getCell($arr, $idx, ['MANIFESTO/END']);
        $prevChegada = $getCell($arr, $idx, ['PREVCHEGADA']);

        $unidadeDestOrig = strtoupper($getCell($arr, $idx, ['DESTINO']));
        if ($unidadeDestOrig === '0') continue;
        if (destinoBloqueadoRve($domain, $sigla, $unidadeDestOrig)) continue;
        [$unidadeDest, $unidadeDestOriginal, $unidadeDestExibicao] = destinoEfetivoEExibicao($unidadeDestOrig, $mapDestinoCompart);
        $nomeDest = $getNomeUnidade($unidadeDest);

        $emTransito = $prevChegada !== '';

        $serCte = substr($ctrc, 0, 3);
        $nroCte = (int)substr($ctrc, 3, 6);

        $dataAutorTs = null;
        if ($autor !== '') {
            if (preg_match('/^(\d{2})\/(\d{2})\/(\d{4})$/', $autor, $ma)) {
                $dataAutorTs = mktime(0, 0, 0, (int)$ma[2], (int)$ma[1], (int)$ma[3]);
            } elseif (preg_match('/^(\d{2})\/(\d{2})\/(\d{2})$/', $autor, $ma)) {
                $dataAutorTs = mktime(0, 0, 0, (int)$ma[2], (int)$ma[1], (int)('20' . $ma[3]));
            }
        }

        $atrasoTransf = null;
        if ($emTransito && $prevChegada !== '') {
            $ts = null;
            if (preg_match('/^(\d{2})\/(\d{2})\/(\d{2,4})(?:\s+(\d{2}):(\d{2}))?$/', $prevChegada, $mp)) {
                $yy = strlen($mp[3]) === 2 ? (int)('20' . $mp[3]) : (int)$mp[3];
                $hh = isset($mp[4]) ? (int)$mp[4] : 0;
                $mi = isset($mp[5]) ? (int)$mp[5] : 0;
                $ts = mktime($hh, $mi, 0, (int)$mp[2], (int)$mp[1], $yy);
            }
            if ($ts !== null) {
                $diffSecs = $agora - $ts;
                if ($diffSecs <= 0) $atrasoTransf = 'verde';
                elseif ($diffSecs <= 7200) $atrasoTransf = 'amarelo';
                elseif ($diffSecs <= 14400) $atrasoTransf = 'laranja';
                else $atrasoTransf = 'vermelho';
            }
        }

        $indicadorSaida = null;
        if ($dataAutorTs !== null) {
            $diffDias = (int)(($agora - $dataAutorTs) / 86400);
            if ($diffDias <= 1) $indicadorSaida = 'verde';
            elseif ($diffDias == 2) $indicadorSaida = 'amarelo';
            elseif ($diffDias == 3) $indicadorSaida = 'laranja';
            else $indicadorSaida = 'vermelho';
        }

        $ctes[] = [
            'ctrc'           => $ctrc,
            'serCte'         => $serCte,
            'nroCte'         => $nroCte,
            'unidadeCarregamento' => $sigla,
            'unidadeOrigem'  => $sigla,
            'tipo'           => $tipo,
            'emissao'        => $autor,
            'chegadaUnid'    => '',
            'unidAtual'      => '',
            'prevEnt'        => $previ,
            'nfiscal'        => $nfiscal,
            'pedido'         => $pedido,
            'remetente'      => $remetente,
            'pagador'        => $pagador,
            'destinatario'   => $destinatar,
            'cidade'         => $cidade,
            'uf'             => $uf,
            'vlrNf'          => $mercadoria,
            'frete'          => $frete,
            'peso'           => $peso,
            'cubagem'        => $m3,
            'qtdeVol'        => trim((string)$qvol),
            'manifesto'      => $manifesto,
            'prevChegada'    => $prevChegada,
            'emTransito'     => $emTransito,
            'unidadeDest'    => $unidadeDest,
            'unidadeDestOriginal' => $unidadeDestOriginal,
            'unidadeDestExibicao' => $unidadeDestExibicao,
            'nomeDest'       => $nomeDest,
            'indicadorSaida' => $indicadorSaida,
            'atrasoTransf'   => $atrasoTransf,
        ];
    }
} else {
    $unidadeDestAtual = '';
    $nomeDestAtual    = '';
    $isResumo         = false;

    foreach ($linhas as $linha) {
        if (strpos($linha, 'CTRCS DISPONIVEIS PARA TRANSFERENCIA') !== false) continue;
        if (strpos($linha, 'CHEGADA PREVISTA') !== false) continue;
        if (strpos($linha, 'CTRC/GAI/PAL') !== false) continue;
        if (strpos($linha, '------------+') !== false) continue;
        if (strpos($linha, 'ssw0036') !== false) continue;
        if (strpos($linha, 'PAG:') !== false) continue;

        if (strpos($linha, 'TOTAL GERAL') !== false) {
            $isResumo = true;
        }
        if ($isResumo) continue;

        if (preg_match('/DESTINO FINAL:\s*([A-Z0-9]{2,5})\s+(.+)/', $linha, $m)) {
            $unidadeDestAtual = trim($m[1]);
            $nomeDestAtual    = trim($m[2]);
            continue;
        }

        if (preg_match('/^\s*TOTAL CTRCS\s+-\s+(NO ARMAZEM|EM TRANSITO)/', $linha)) {
            continue;
        }

        $ctrc = trim(substr($linha, 0, 13));
        if (!preg_match('/^[A-Z0-9]{3}\d{6}-\d$/', $ctrc)) continue;

        $tipo        = trim(substr($linha, 14, 1));
        $autor       = trim(substr($linha, 16, 5));
        $previ       = trim(substr($linha, 22, 5));
        $nfiscal     = trim(substr($linha, 28, 10));
        $pedido      = trim(substr($linha, 39, 12));
        $remetente   = trim(substr($linha, 52, 10));
        $pagador     = trim(substr($linha, 63, 14));
        $destinatar  = trim(substr($linha, 78, 10));
        $cidade      = trim(substr($linha, 89, 9));
        $uf          = trim(substr($linha, 99, 2));
        $mercadoria  = parseBRNum(trim(substr($linha, 106, 14)));
        $frete       = parseBRNum(trim(substr($linha, 121, 11)));
        $peso        = parseBRNum(trim(substr($linha, 133, 7)));
        $m3          = parseBRNum(trim(substr($linha, 141, 6)));
        $qvol        = trim(substr($linha, 148, 7));
        $manifesto   = trim(substr($linha, 162, 9));
        $prevChegada = trim(substr($linha, 174, 12));

        $emTransito = !empty($prevChegada);

        $serCte = substr($ctrc, 0, 3);
        $nroCte = (int)substr($ctrc, 3, 6);

        $dataAutorTs = null;
        if (!empty($autor) && preg_match('/^(\d{2})\/(\d{2})$/', $autor, $ma)) {
            $anoAtual    = date('Y');
            $dataAutorTs = mktime(0, 0, 0, (int)$ma[2], (int)$ma[1], (int)$anoAtual);
        }

        $atrasoTransf = null;
        if ($emTransito && preg_match('/^(\d{2})\/(\d{2})\s+(\d{2}):(\d{2})$/', $prevChegada, $mp)) {
            $anoAtual      = date('Y');
            $prevChegadaTs = mktime((int)$mp[3], (int)$mp[4], 0, (int)$mp[2], (int)$mp[1], (int)$anoAtual);
            $diffSecs      = $agora - $prevChegadaTs;
            if ($diffSecs <= 0) $atrasoTransf = 'verde';
            elseif ($diffSecs <= 7200) $atrasoTransf = 'amarelo';
            elseif ($diffSecs <= 14400) $atrasoTransf = 'laranja';
            else $atrasoTransf = 'vermelho';
        }

        $indicadorSaida = null;
        if ($dataAutorTs !== null) {
            $diffDias = (int)(($agora - $dataAutorTs) / 86400);
            if ($diffDias <= 1) $indicadorSaida = 'verde';
            elseif ($diffDias == 2) $indicadorSaida = 'amarelo';
            elseif ($diffDias == 3) $indicadorSaida = 'laranja';
            else $indicadorSaida = 'vermelho';
        }

        if (trim((string)$unidadeDestAtual) === '0') continue;
        if (destinoBloqueadoRve($domain, $sigla, (string)$unidadeDestAtual)) continue;
        [$unidadeDestEf, $unidadeDestOriginal, $unidadeDestExibicao] = destinoEfetivoEExibicao((string)$unidadeDestAtual, $mapDestinoCompart);
        $nomeDestEf = $getNomeUnidade($unidadeDestEf);

        $ctes[] = [
            'ctrc'           => $ctrc,
            'serCte'         => $serCte,
            'nroCte'         => $nroCte,
            'unidadeCarregamento' => $sigla,
            'unidadeOrigem'  => $sigla,
            'tipo'           => $tipo,
            'emissao'        => $autor,
            'chegadaUnid'    => '',
            'unidAtual'      => '',
            'prevEnt'        => $previ,
            'nfiscal'        => $nfiscal,
            'pedido'         => $pedido,
            'remetente'      => $remetente,
            'pagador'        => $pagador,
            'destinatario'   => $destinatar,
            'cidade'         => $cidade,
            'uf'             => $uf,
            'vlrNf'          => $mercadoria,
            'frete'          => $frete,
            'peso'           => $peso,
            'cubagem'        => $m3,
            'qtdeVol'        => trim($qvol),
            'manifesto'      => $manifesto,
            'prevChegada'    => $prevChegada,
            'emTransito'     => $emTransito,
            'unidadeDest'    => $unidadeDestEf,
            'unidadeDestOriginal' => $unidadeDestOriginal,
            'unidadeDestExibicao' => $unidadeDestExibicao,
            'nomeDest'       => ($nomeDestEf !== '' ? $nomeDestEf : $nomeDestAtual),
            'indicadorSaida' => $indicadorSaida,
            'atrasoTransf'   => $atrasoTransf,
        ];
    }
}

$tblCte = "{$domain}_cte";
$tblOcor = "{$domain}_ocorrencia";
$tblEmpParam = "{$domain}_emp_param";
$infoPorCte = [];

$cteCols = null;
$cteCol = static function(string $col) use ($g_sql, $tblCte, &$cteCols): bool {
    if ($cteCols === null) {
        $cteCols = [];
        try {
            $resCols = @pg_query_params($g_sql,
                "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND lower(table_name) = lower($1)",
                [$tblCte]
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

$selPesoCalc = $cteCol('peso_calc') ? "COALESCE(c.peso_calc::text, '')" : "''";
$selPlacaColeta = $cteCol('placa_coleta') ? "COALESCE(c.placa_coleta, '')" : "''";
$hasUltOcorAgend = $cteCol('ult_ocor_agend');
$hasEmpParam = tabelaExiste($g_sql, $tblEmpParam);
$empCols = null;
$empCol = static function(string $col) use ($g_sql, $tblEmpParam, &$empCols): bool {
    if ($empCols === null) {
        $empCols = [];
        try {
            $resCols = @pg_query_params($g_sql,
                "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND lower(table_name) = lower($1)",
                [$tblEmpParam]
            );
            while ($resCols && ($r = pg_fetch_assoc($resCols))) {
                $name = strtolower(trim((string)($r['column_name'] ?? '')));
                if ($name !== '') $empCols[$name] = true;
            }
        } catch (Exception $e) {
            $empCols = [];
        }
    }
    return isset($empCols[strtolower($col)]);
};
$hasOcorAgendamento = $hasEmpParam && $empCol('ocor_agendamento');
$joinEmpParam = ($hasUltOcorAgend && $hasOcorAgendamento)
    ? "LEFT JOIN (SELECT ocor_agendamento FROM {$tblEmpParam} WHERE ocor_agendamento IS NOT NULL LIMIT 1) ep ON TRUE"
    : "";
$selAgendado = ($hasUltOcorAgend && $hasOcorAgendamento)
    ? "CASE WHEN c.ult_ocor_agend IS NOT NULL AND ep.ocor_agendamento IS NOT NULL AND c.ult_ocor_agend = ep.ocor_agendamento THEN 1 ELSE 0 END"
    : "0";
$hasSeqCidadeEntr = $cteCol('seq_cidade_entr');
$hasSeqCidade = $cteCol('seq_cidade');
$hasSiglaDest = $cteCol('sigla_dest');
$joinCidade = ($hasSeqCidadeEntr || $hasSeqCidade)
    ? ("LEFT JOIN cidade cd ON cd.seq_cidade = c." . ($hasSeqCidadeEntr ? "seq_cidade_entr" : "seq_cidade"))
    : "";
$selCidadeEntrega = ($hasSeqCidadeEntr || $hasSeqCidade) ? "COALESCE(cd.nome || '/' || cd.uf, '')" : "''";
$selUnidadeEntrega = $hasSiglaDest ? "UPPER(BTRIM(COALESCE(c.sigla_dest, '')))" : "''";
$selCepEntrega = $cteCol('cep_entrega') ? "COALESCE(c.cep_entrega::text, '')" : "''";
$selEnderecoEntrega = $cteCol('endereco_entrega') ? "COALESCE(c.endereco_entrega, '')" : "''";
$selBairroEntrega = $cteCol('bairro_entrega') ? "COALESCE(c.bairro_entrega, '')" : "''";
$selCustoSeguro = $cteCol('custo_seguro') ? "COALESCE(c.custo_seguro::text, '')" : "''";
$selCustoIcms = $cteCol('custo_icms') ? "COALESCE(c.custo_icms::text, '')" : "''";
$selCustoPisCofins = $cteCol('custo_pis_cofins') ? "COALESCE(c.custo_pis_cofins::text, '')" : "''";
$selCustoGris = $cteCol('custo_gris') ? "COALESCE(c.custo_gris::text, '')" : "''";
$selCustoPedagio = $cteCol('custo_pedagio') ? "COALESCE(c.custo_pedagio::text, '')" : "''";
$selCustoExpedicao = $cteCol('custo_expedicao') ? "COALESCE(c.custo_expedicao::text, '')" : "''";
$selCustoTransbordo = $cteCol('custo_transbordo') ? "COALESCE(c.custo_transbordo::text, '')" : "''";
$selCustoVendedor = $cteCol('custo_vendedor') ? "COALESCE(c.custo_vendedor::text, '')" : "''";
$selCustoRecepcao = $cteCol('custo_recepcao') ? "COALESCE(c.custo_recepcao::text, '')" : "''";
$selCustoDespDiv = $cteCol('custo_desp_div') ? "COALESCE(c.custo_desp_div::text, '')" : "''";
$selCustoTransfReal = $cteCol('custo_transferencia_real') ? "COALESCE(c.custo_transferencia_real::text, '')" : "''";

if (!empty($ctes)) {
    $ctrcs = [];
    $seen = [];
    foreach ($ctes as $c) {
        $ctrc = strtoupper(trim((string)($c['ctrc'] ?? '')));
        if ($ctrc === '') continue;
        if (isset($seen[$ctrc])) continue;
        $seen[$ctrc] = true;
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

        $qWithOcor = "
            WITH req(ctrc) AS (VALUES " . implode(',', $values) . ")
            SELECT DISTINCT ON (UPPER(BTRIM(c.ser_cte)), c.nro_cte)
                UPPER(BTRIM(c.ser_cte)) AS ser_cte,
                c.nro_cte,
                TO_CHAR(c.data_chegada_unid::date, 'DD/MM/YYYY') AS chegada_unid,
                COALESCE(c.unid_atual, '') AS unid_atual,
                COALESCE(c.ult_ocor::text, '') AS cod_ult_ocor,
                COALESCE(o.descricao, '') AS desc_ult_ocor,
                COALESCE(o.tipo, '') AS tipo_ult_ocor,
                COALESCE(TO_CHAR(c.data_ult_ocor::date, 'DD/MM/YYYY'), '') AS data_ult_ocor,
                COALESCE(TO_CHAR(NULLIF(c.hora_ult_ocor::text, '')::time, 'HH24:MI'), '') AS hora_ult_ocor,
                {$selAgendado} AS agendado,
                {$selPesoCalc} AS peso_calc,
                {$selPlacaColeta} AS placa_coleta,
                {$selCidadeEntrega} AS cidade_entrega,
                {$selUnidadeEntrega} AS unidade_entrega,
                {$selCepEntrega} AS cep_entrega,
                {$selEnderecoEntrega} AS endereco_entrega,
                {$selBairroEntrega} AS bairro_entrega,
                {$selCustoSeguro} AS custo_seguro,
                {$selCustoIcms} AS custo_icms,
                {$selCustoPisCofins} AS custo_pis_cofins,
                {$selCustoGris} AS custo_gris,
                {$selCustoPedagio} AS custo_pedagio,
                {$selCustoExpedicao} AS custo_expedicao,
                {$selCustoTransbordo} AS custo_transbordo,
                {$selCustoVendedor} AS custo_vendedor,
                {$selCustoRecepcao} AS custo_recepcao,
                {$selCustoDespDiv} AS custo_desp_div,
                {$selCustoTransfReal} AS custo_transferencia_real
            FROM {$tblCte} c
            LEFT JOIN {$tblOcor} o
              ON o.codigo = c.ult_ocor
            {$joinEmpParam}
            {$joinCidade}
            JOIN req r
              ON r.ctrc ~ '^[A-Za-z0-9]{3}[0-9]{6}'
             AND UPPER(BTRIM(c.ser_cte)) = UPPER(SUBSTRING(r.ctrc FROM 1 FOR 3))
             AND c.nro_cte = CAST(SUBSTRING(r.ctrc FROM 4 FOR 6) AS int)
             AND NOT (
                   UPPER(BTRIM(COALESCE(c.tp_documento, ''))) = 'PRES SERVICO'
               AND UPPER(BTRIM(COALESCE(c.ser_cte, ''))) = '999'
             )
            ORDER BY UPPER(BTRIM(c.ser_cte)), c.nro_cte, c.data_chegada_unid DESC NULLS LAST
        ";
        $resInfo = @pg_query_params($g_sql, $qWithOcor, $params);
        if (!$resInfo) {
            $qBase = "
                WITH req(ctrc) AS (VALUES " . implode(',', $values) . ")
                SELECT DISTINCT ON (UPPER(BTRIM(c.ser_cte)), c.nro_cte)
                    UPPER(BTRIM(c.ser_cte)) AS ser_cte,
                    c.nro_cte,
                    TO_CHAR(c.data_chegada_unid::date, 'DD/MM/YYYY') AS chegada_unid,
                    COALESCE(c.unid_atual, '') AS unid_atual,
                    {$selAgendado} AS agendado,
                    {$selPesoCalc} AS peso_calc,
                    {$selPlacaColeta} AS placa_coleta,
                    {$selCidadeEntrega} AS cidade_entrega,
                    {$selUnidadeEntrega} AS unidade_entrega,
                    {$selCepEntrega} AS cep_entrega,
                    {$selEnderecoEntrega} AS endereco_entrega,
                    {$selBairroEntrega} AS bairro_entrega,
                    {$selCustoSeguro} AS custo_seguro,
                    {$selCustoIcms} AS custo_icms,
                    {$selCustoPisCofins} AS custo_pis_cofins,
                    {$selCustoGris} AS custo_gris,
                    {$selCustoPedagio} AS custo_pedagio,
                    {$selCustoExpedicao} AS custo_expedicao,
                    {$selCustoTransbordo} AS custo_transbordo,
                    {$selCustoVendedor} AS custo_vendedor,
                    {$selCustoRecepcao} AS custo_recepcao,
                    {$selCustoDespDiv} AS custo_desp_div,
                    {$selCustoTransfReal} AS custo_transferencia_real
                FROM {$tblCte} c
                {$joinEmpParam}
                {$joinCidade}
                JOIN req r
                  ON r.ctrc ~ '^[A-Za-z0-9]{3}[0-9]{6}'
                 AND UPPER(BTRIM(c.ser_cte)) = UPPER(SUBSTRING(r.ctrc FROM 1 FOR 3))
                 AND c.nro_cte = CAST(SUBSTRING(r.ctrc FROM 4 FOR 6) AS int)
                 AND NOT (
                       UPPER(BTRIM(COALESCE(c.tp_documento, ''))) = 'PRES SERVICO'
                   AND UPPER(BTRIM(COALESCE(c.ser_cte, ''))) = '999'
                 )
                ORDER BY UPPER(BTRIM(c.ser_cte)), c.nro_cte, c.data_chegada_unid DESC NULLS LAST
            ";
            $resInfo = @pg_query_params($g_sql, $qBase, $params);
        }
        if ($resInfo) {
            while ($row = pg_fetch_assoc($resInfo)) {
                $k = ((string)($row['ser_cte'] ?? '')) . '|' . (int)($row['nro_cte'] ?? 0);
                $infoPorCte[$k] = [
                    'chegadaUnid' => (string)($row['chegada_unid'] ?? ''),
                    'unidAtual' => (string)($row['unid_atual'] ?? ''),
                    'codUltOcor' => (string)($row['cod_ult_ocor'] ?? ''),
                    'descUltOcor' => (string)($row['desc_ult_ocor'] ?? ''),
                    'tipoUltOcor' => (string)($row['tipo_ult_ocor'] ?? ''),
                    'dataUltOcor' => trim(
                        (string)($row['data_ult_ocor'] ?? '')
                        . ((string)($row['hora_ult_ocor'] ?? '') !== '' ? (' ' . (string)($row['hora_ult_ocor'] ?? '')) : '')
                    ),
                    'agendado' => ((string)($row['agendado'] ?? '') === '1' || (string)($row['agendado'] ?? '') === 't' || (string)($row['agendado'] ?? '') === 'true'),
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

    $tsHoje = mktime(0, 0, 0, (int)date('m'), (int)date('d'), (int)date('Y'));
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
        $ser = strtoupper(trim((string)($c['serCte'] ?? '')));
        $nro = (int)($c['nroCte'] ?? 0);
        if ($ser === '' || $nro <= 0) {
            $ctrc = strtoupper(trim((string)($c['ctrc'] ?? '')));
            if ($ctrc !== '' && preg_match('/^([A-Z0-9]{3})(\d{6})-/', $ctrc, $m)) {
                $ser = strtoupper($m[1]);
                $nro = (int)$m[2];
                $c['serCte'] = $ser;
                $c['nroCte'] = $nro;
            }
        }
        $k = $ser . '|' . $nro;
        if (isset($infoPorCte[$k]) && is_array($infoPorCte[$k])) {
            $c['chegadaUnid'] = $infoPorCte[$k]['chegadaUnid'] ?? '';
            $c['unidAtual'] = $infoPorCte[$k]['unidAtual'] ?? '';
            $c['codUltOcor'] = $infoPorCte[$k]['codUltOcor'] ?? '';
            $c['descUltOcor'] = $infoPorCte[$k]['descUltOcor'] ?? '';
            $c['dataUltOcor'] = $infoPorCte[$k]['dataUltOcor'] ?? '';
            if (($infoPorCte[$k]['tipoUltOcor'] ?? '') !== '') $c['tipoUltOcor'] = $infoPorCte[$k]['tipoUltOcor'];
            if (($infoPorCte[$k]['agendado'] ?? false) === true) $c['agendado'] = true;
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

        $indic = null;
        $emissao = trim((string)($c['emissao'] ?? ''));
        $cheg = trim((string)($c['chegadaUnid'] ?? ''));
        $tsEmi = $parseDateBrTs($emissao);
        $tsCheg = $parseDateBrTs($cheg);
        if ($cheg === '' && $emissao !== '') {
            $cheg = $tsEmi !== null ? $fmtDateBr($tsEmi) : $emissao;
            $c['chegadaUnid'] = (string)$cheg;
        } elseif ($tsEmi !== null && $tsCheg !== null && $tsEmi > $tsCheg) {
            $cheg = $fmtDateBr($tsEmi);
            $c['chegadaUnid'] = $cheg;
        }
        if ($cheg !== '' && preg_match('/^(\d{2})\/(\d{2})\/(\d{4})$/', $cheg, $m)) {
            $tsCheg = mktime(0, 0, 0, (int)$m[2], (int)$m[1], (int)$m[3]);
            $diffDias = (int)floor(($tsHoje - $tsCheg) / 86400);
            if ($diffDias <= 1) $indic = 'verde';
            elseif ($diffDias == 2) $indic = 'amarelo';
            elseif ($diffDias == 3) $indic = 'laranja';
            else $indic = 'vermelho';
        }
        $c['indicadorSaida'] = $indic;
    }
    unset($c);
}

$ontem = date('dmy', strtotime('yesterday'));
$hoje  = date('dmy');

$param0166 = 'act=FIL_COL'
    . '&f2=' . urlencode(strtoupper($domain))
    . '&f14=' . $ontem
    . '&f15=' . $hoje
    . '&f16=I'
    . '&f17=E'
    . '&f19=' . urlencode($sigla);

$str166 = ssw_go('https://tms.ssw.inf.br/bin/ssw0166?' . $param0166);

if (
    strpos($str166, 'Sem movimento de coletas') !== false
    || strpos($str166, 'Nenhuma coleta encontrada') !== false
) {
    $coletas = [];
} else {
    if (substr($str166, 0, 5) === '<foc ') {
        respondJson(['success' => false, 'message' => 'Erro SSW (0166): ' . $str166]);
    }

    $str166 = urldecode($str166);
    $act166 = ssw_get_act($str166);
    $arq166 = ssw_get_arq($str166);

    if (empty($act166) || empty($arq166)) {
        respondJson(['success' => false, 'message' => 'Erro SSW (0166): parâmetros de download não encontrados.']);
    }

    $file166 = ssw_go("https://tms.ssw.inf.br/bin/ssw0424?act={$act166}&filename={$arq166}&path=&down=1&nw=0");

    if (empty($file166) || strlen($file166) < 100) {
        respondJson(['success' => false, 'message' => 'Arquivo do relatório 0166 vazio ou inválido.']);
    }

    $file166 = mb_convert_encoding($file166, 'UTF-8', 'ISO-8859-1');
    $file166 = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $file166);
    $file166 = str_replace("\r\n", "\n", str_replace("\r", "\n", $file166));
    $linhas166 = explode("\n", $file166);

    $coletas = [];
    $paresCidadeUf = [];

    $parseDataHora = static function(string $data, string $hora): ?int {
        $data = trim($data);
        $hora = trim($hora);
        if ($data === '') return null;
        if (!preg_match('/^(\d{2})\/(\d{2})\/(\d{4})$/', $data, $md)) return null;
        $h = 0;
        $m = 0;
        if ($hora !== '' && preg_match('/^(\d{2}):(\d{2})$/', $hora, $mh)) {
            $h = (int)$mh[1];
            $m = (int)$mh[2];
        }
        return mktime($h, $m, 0, (int)$md[2], (int)$md[1], (int)$md[3]);
    };

    foreach ($linhas166 as $linha) {
        $linha = trim((string)$linha);
        if ($linha === '') continue;

        $arr = str_getcsv($linha, ';');
        if (count($arr) < 35) continue;
        if (trim((string)$arr[0]) !== '3') continue;

        $isPreCad = false;
        foreach ($arr as $v) {
            if (strtoupper(trim((string)$v)) === 'PRE-CADASTRADA') { $isPreCad = true; break; }
        }
        if ($isPreCad) continue;

        $serColeta  = strtoupper(trim((string)($arr[1] ?? '')));
        $nroColeta  = trim((string)($arr[2] ?? ''));
        $remetente  = trim((string)($arr[7] ?? ''));
        $ctrcGerado = trim((string)($arr[17] ?? ''));

        if ($ctrcGerado !== '') continue;

        $cidadeDest = trim((string)($arr[20] ?? ''));
        $ufDest     = strtoupper(trim((string)($arr[21] ?? '')));

        $pesoReal = trim((string)($arr[25] ?? ''));
        $pesoCalc = trim((string)($arr[24] ?? ''));
        $peso     = $pesoReal !== '' ? $pesoReal : $pesoCalc;

        $qtdeVol  = trim((string)($arr[27] ?? ''));
        $valMerc  = trim((string)($arr[28] ?? ''));

        $limiteData = trim((string)($arr[30] ?? ''));
        $limiteHora = trim((string)($arr[31] ?? ''));
        $coletData  = trim((string)($arr[32] ?? ''));
        $coletHora  = trim((string)($arr[33] ?? ''));

        $dataHoreLim = $limiteData !== '' ? trim($limiteData . ' ' . $limiteHora) : '';
        $coletada    = $coletData !== '' ? trim($coletData . ' ' . $coletHora) : '';

        $limiteTs   = $parseDataHora($limiteData, $limiteHora);
        $coletadaTs = $parseDataHora($coletData, $coletHora);

        $statusColeta = 'pendente';
        $atrasoMin    = null;

        if ($coletData !== '') {
            $statusColeta = 'coletada';
            if ($limiteTs !== null && $coletadaTs !== null && $coletadaTs > $limiteTs) {
                $statusColeta = 'coletada_atrasada';
                $atrasoMin = (int)(($coletadaTs - $limiteTs) / 60);
            }
        } else {
            if ($limiteTs !== null && $agora > $limiteTs) {
                $statusColeta = 'atrasada';
                $atrasoMin = (int)(($agora - $limiteTs) / 60);
            }
        }

        $unidadeDest = '';
        if ($cidadeDest !== '' && $ufDest !== '') {
            $k = strtoupper($cidadeDest) . '|' . $ufDest;
            $paresCidadeUf[$k] = ['cidade' => $cidadeDest, 'uf' => $ufDest];
        }

        $coletas[] = [
            'serColeta'    => $serColeta,
            'nroColeta'    => $nroColeta,
            'remetente'    => $remetente,
            'cidadeRem'    => '',
            'cidadeDest'   => $cidadeDest,
            'ufDest'       => $ufDest,
            'unidadeDest'  => $unidadeDest,
            'paraEntrega'  => false,
            'dataHoreLim'  => $dataHoreLim,
            'coletada'     => $coletada,
            'valMerc'      => $valMerc,
            'qtdeVol'      => $qtdeVol,
            'peso'         => $peso,
            'statusColeta' => $statusColeta,
            'atrasoMin'    => $atrasoMin,
        ];
    }

    if (!empty($paresCidadeUf)) {
        $cidadeSeqMap = [];

        $pairs = [];
        $params = [];
        $pi = 1;
        foreach ($paresCidadeUf as $p) {
            $pairs[] = '($' . $pi . ', $' . ($pi + 1) . ')';
            $params[] = $p['cidade'];
            $params[] = $p['uf'];
            $pi += 2;
        }

        try {
            $resCid = sql(
                'WITH v(nome, uf) AS (VALUES ' . implode(', ', $pairs) . ')
                 SELECT v.nome, v.uf, c.seq_cidade
                   FROM v
                   LEFT JOIN cidade c
                     ON regexp_replace(unaccent(UPPER(c.nome)), \'\\s+\', \' \', \'g\') = regexp_replace(unaccent(UPPER(v.nome)), \'\\s+\', \' \', \'g\')
                    AND UPPER(c.uf) = UPPER(v.uf)',
                $params,
                $g_sql
            );
        } catch (Throwable $e) {
            $resCid = sql(
                'WITH v(nome, uf) AS (VALUES ' . implode(', ', $pairs) . ')
                 SELECT v.nome, v.uf, c.seq_cidade
                   FROM v
                   LEFT JOIN cidade c
                     ON regexp_replace(UPPER(c.nome), \'\\s+\', \' \', \'g\') = regexp_replace(UPPER(v.nome), \'\\s+\', \' \', \'g\')
                    AND UPPER(c.uf) = UPPER(v.uf)',
                $params,
                $g_sql
            );
        }

        if ($resCid && pg_num_rows($resCid) > 0) {
            while ($r = pg_fetch_assoc($resCid)) {
                $nome = strtoupper(trim((string)($r['nome'] ?? '')));
                $uf   = strtoupper(trim((string)($r['uf'] ?? '')));
                $seq  = isset($r['seq_cidade']) ? (int)$r['seq_cidade'] : 0;
                if ($nome !== '' && $uf !== '' && $seq > 0) {
                    $cidadeSeqMap[$nome . '|' . $uf] = $seq;
                }
            }
        }

        $seqs = array_values(array_unique(array_values($cidadeSeqMap)));
        $seqUnidadeMap = [];
        if (!empty($seqs)) {
            $ph = [];
            $paramsSeq = [];
            $pi = 1;
            foreach ($seqs as $seqCidade) {
                $seqCidade = (int)$seqCidade;
                if ($seqCidade <= 0) continue;
                $ph[] = '$' . $pi;
                $paramsSeq[] = $seqCidade;
                $pi++;
            }
            $resParam = !empty($ph)
                ? sql("SELECT seq_cidade, unidade FROM {$domain}_cid_param WHERE seq_cidade IN (" . implode(',', $ph) . ")", $paramsSeq, $g_sql)
                : false;
            if ($resParam && pg_num_rows($resParam) > 0) {
                while ($r = pg_fetch_assoc($resParam)) {
                    $seq = isset($r['seq_cidade']) ? (int)$r['seq_cidade'] : 0;
                    $un  = strtoupper(trim((string)($r['unidade'] ?? '')));
                    if ($seq > 0 && $un !== '') $seqUnidadeMap[$seq] = $un;
                }
            }
        }

        foreach ($coletas as $i => $c) {
            $nome = strtoupper(trim((string)($c['cidadeDest'] ?? '')));
            $uf   = strtoupper(trim((string)($c['ufDest'] ?? '')));
            if ($nome === '' || $uf === '') continue;
            $seq = $cidadeSeqMap[$nome . '|' . $uf] ?? 0;
            if ($seq > 0) {
                $u = $seqUnidadeMap[$seq] ?? '';
                if ($u !== '') {
                    $coletas[$i]['unidadeDest'] = $u;
                    $coletas[$i]['paraEntrega'] = (strtoupper($u) === strtoupper($sigla));
                }
            }
        }
    }
}

if (!empty($coletas)) {
    $unidadesColeta = [];
    foreach ($coletas as $c) {
        $u = strtoupper(trim((string)($c['unidadeDest'] ?? '')));
        if ($u === '' || $u === '0') continue;
        if (!preg_match('/^[A-Z0-9]{2,5}$/', $u)) continue;
        $unidadesColeta[$u] = true;
    }
    $unidadesColeta = array_keys($unidadesColeta);

    $mapNomeUnidade = [];
    if (!empty($unidadesColeta)) {
        $ph = [];
        $paramsNome = [];
        $pi = 1;
        foreach ($unidadesColeta as $u) {
            $ph[] = '$' . $pi++;
            $paramsNome[] = $u;
        }
        $resNome = !empty($ph)
            ? sql(
                "SELECT UPPER(BTRIM(sigla)) AS sigla, nome
                 FROM {$tblUnidade}
                 WHERE UPPER(BTRIM(sigla)) IN (" . implode(',', $ph) . ")",
                $paramsNome,
                $g_sql
            )
            : false;
        if ($resNome && pg_num_rows($resNome) > 0) {
            while ($r = pg_fetch_assoc($resNome)) {
                $s = strtoupper(trim((string)($r['sigla'] ?? '')));
                $n = trim((string)($r['nome'] ?? ''));
                if ($s !== '' && $n !== '') $mapNomeUnidade[$s] = $n;
            }
        }
    }

    foreach ($coletas as $i => $c) {
        $u = strtoupper(trim((string)($c['unidadeDest'] ?? '')));
        if ($u === '' || $u === '0') continue;
        $coletas[$i]['nomeDest'] = $mapNomeUnidade[$u] ?? $u;
    }
}

$placaColetaMap = [];
$destNomeMap = [];
if (!empty($ctes)) {
    $tableCte = strtolower($domain) . '_cte';
    $tableOk = false;
    $check = sql("SELECT to_regclass('public.' || $1) AS reg", [$tableCte], $g_sql);
    if ($check && pg_num_rows($check) > 0) {
        $reg = pg_fetch_result($check, 0, 0);
        $tableOk = !empty($reg);
    }

    if ($tableOk) {
        $pares = [];
        foreach ($ctes as $c) {
            $ser = strtoupper(trim((string)($c['serCte'] ?? '')));
            $nro = (int)($c['nroCte'] ?? 0);
            if ($ser === '' || $nro <= 0) continue;
            $pares[$ser . '|' . $nro] = [$ser, $nro];
        }

        if (!empty($pares)) {
            $values = [];
            $params = [];
            $i = 1;
            foreach ($pares as $p) {
                $values[] = '($' . $i . ', $' . ($i + 1) . ')';
                $params[] = $p[0];
                $params[] = $p[1];
                $i += 2;
            }

            $q = "SELECT cte.ser_cte, cte.nro_cte, cte.placa_coleta, cte.nome_dest
                  FROM {$tableCte} cte
                  JOIN (VALUES " . implode(',', $values) . ") v(ser_cte, nro_cte)
                    ON v.ser_cte = cte.ser_cte AND v.nro_cte = (cte.nro_cte::text)";
            $resPc = sql($q, $params, $g_sql);
            if ($resPc && pg_num_rows($resPc) > 0) {
                while ($r = pg_fetch_assoc($resPc)) {
                    $ser = strtoupper(trim((string)($r['ser_cte'] ?? '')));
                    $nro = (int)($r['nro_cte'] ?? 0);
                    if ($ser === '' || $nro <= 0) continue;
                    $pc = trim((string)($r['placa_coleta'] ?? ''));
                    $placaColetaMap[$ser . '|' . $nro] = $pc;
                    $nd = trim((string)($r['nome_dest'] ?? ''));
                    if ($nd !== '') $destNomeMap[$ser . '|' . $nro] = $nd;
                }
            }
        }
    }

    foreach ($ctes as $i => $c) {
        $ser = strtoupper(trim((string)($c['serCte'] ?? '')));
        $nro = (int)($c['nroCte'] ?? 0);
        if ($ser === '' || $nro <= 0) continue;
        $ctes[$i]['placaColeta'] = $placaColetaMap[$ser . '|' . $nro] ?? '';
        $nd = $destNomeMap[$ser . '|' . $nro] ?? '';
        if ($nd !== '') $ctes[$i]['destinatario'] = $nd;
    }
}

$payload = [
    'success' => true,
    'data'    => [
        'ctes'           => $ctes,
        'coletas'        => $coletas,
        'sigla'          => $sigla,
        'geradoEm'       => date('d/m/Y H:i:s'),
    ],
];
@file_put_contents($cacheFile, json_encode($payload));
respondJson($payload);
