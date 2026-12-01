<?php
/**
 * ============================================
 * API: COMERCIAL - BI COMERCIAL
 * ============================================
 * Consolida indicadores comerciais cruzando os CT-es ([dominio]_cte) com a
 * carteira de clientes por vendedor ([dominio]_vendedor_cliente).
 *
 * O "dono" do negócio é o CNPJ PAGADOR do CT-e (cte.cnpj_pag), que é cruzado
 * com o CNPJ do vínculo vendedor x cliente.
 *
 * GET (ação padrão → indicadores do painel)
 * - ini=YYYY-MM-DD   (início do período, padrão = 1º dia do mês atual)
 * - fim=YYYY-MM-DD   (fim do período,    padrão = último dia do mês atual)
 * - login=xxxx       (opcional: filtra por vendedor)
 * - tp_frete=C|F     (opcional: CIF / FOB)
 * - tv=S|N           (opcional: filtra vendedores de tele-vendas)
 * - groupBy=clientes|grupos
 *
 * GET action=comissao_ctes
 * - login=xxxx       (opcional: comissão de um vendedor específico)
 *   Devolve os CT-es que compõem a comissão (ordenados por cliente, depois CT-e).
 *
 * Estimativa de comissão:
 *   Aplica o percentual do período vigente (Conquista / Manutenção / Manutenção 2,
 *   conforme a data de emissão do CT-e) sobre o frete líquido. A base de cálculo é
 *   definida INDIVIDUALMENTE por vendedor ([dominio]_vendedor):
 *     - com_vend_desc_icms        → desconta vlr_icms
 *     - com_vend_desc_pis_cofins  → desconta vlr_pis_cofins
 *     - com_vend_apenas_liq       → só CT-es liquidados ([dominio]_cte_liq)
 *     - com_vend_apenas_entr      → só CT-es entregues (data_entrega não nula)
 *   As mesmas colunas em [dominio]_emp_param são apenas o padrão da empresa,
 *   usadas na importação de novos vendedores.
 * ============================================
 */

require_once __DIR__ . '/../config.php';

handleOptionsRequest();
validateRequestMethod('GET');

// Falhas de SQL deixam de virar HTTP 500 sem corpo: devolvemos JSON para o
// frontend exibir uma mensagem tratada em vez de quebrar a tela.
set_exception_handler(function ($e) {
    error_log('[bi_comercial] ' . $e->getMessage());
    respondJson([
        'success' => false,
        'message' => 'Não foi possível gerar os indicadores. Ajuste o período e tente novamente.',
        'detail'  => $e->getMessage(),
    ], 500);
});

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
$tblEmp = "{$domain}_emp_param";
$tblGc  = "{$domain}_grupo_cliente";

function biSql($query, $params = []) {
    global $conn;
    return sql($query, $params, $conn);
}

function biColunaExiste(string $tabela, string $coluna): bool {
    $r = biSql(
        "SELECT 1 FROM information_schema.columns WHERE table_name = $1 AND column_name = $2 LIMIT 1",
        [$tabela, $coluna]
    );
    return $r && pg_num_rows($r) > 0;
}

// ============================================
// PERÍODO
// ============================================
$ini   = trim((string)($_GET['ini'] ?? ''));
$fim   = trim((string)($_GET['fim'] ?? ''));
$login = trim((string)($_GET['login'] ?? ''));
$tpFreteIn = strtoupper(trim((string)($_GET['tp_frete'] ?? '')));
$tvIn = strtoupper(trim((string)($_GET['tv'] ?? '')));

$isDate = function (string $s): bool {
    return (bool)preg_match('/^\d{4}-\d{2}-\d{2}$/', $s);
};

if (!$isDate($ini) || !$isDate($fim)) {
    $ini = date('Y-m-01');
    $fim = date('Y-m-t');
}
if ($ini > $fim) {
    $tmp = $ini; $ini = $fim; $fim = $tmp;
}

$dias = (int)((strtotime($fim) - strtotime($ini)) / 86400) + 1;
$granularidade = $dias <= 62 ? 'dia' : 'mes';

// ============================================
// PARÂMETROS DE COMISSÃO
// ============================================
// A base de cálculo é definida INDIVIDUALMENTE por vendedor ([dominio]_vendedor).
// As colunas de [dominio]_emp_param são tratadas apenas como padrão da empresa
// (usado na importação de novos vendedores) e devolvidas para exibição.
$empDescIcms   = false;
$empDescPis    = false;
$empApenasLiq  = false;
$empApenasEntr = false;

$empHasFlags = biColunaExiste($tblEmp, 'com_vend_desc_icms');
if (!$empHasFlags) {
    $resP = null;
} else {
    $resP = biSql(
        "SELECT
            COALESCE(com_vend_desc_icms, FALSE)       AS d_icms,
            COALESCE(com_vend_desc_pis_cofins, FALSE) AS d_pis,
            COALESCE(com_vend_apenas_liq, FALSE)      AS a_liq,
            COALESCE(com_vend_apenas_entr, FALSE)     AS a_entr
         FROM {$tblEmp} LIMIT 1",
        []
    );
}
if (!empty($resP) && ($rp = pg_fetch_assoc($resP))) {
    $empDescIcms   = pgBoolToPHP($rp['d_icms']);
    $empDescPis    = pgBoolToPHP($rp['d_pis']);
    $empApenasLiq  = pgBoolToPHP($rp['a_liq']);
    $empApenasEntr = pgBoolToPHP($rp['a_entr']);
}

// Colunas de regras por vendedor disponíveis neste domínio?
$vndHasFlags = biColunaExiste($tblVnd, 'com_vend_desc_icms');
$vndHasTele  = biColunaExiste($tblVnd, 'tele_vendas');
$liqHasData  = biColunaExiste($tblLiq, 'data_liquidacao');

// ============================================
// EXPRESSÕES DE APOIO
// ============================================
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

// Flags de comissionamento do VENDEDOR (alias `v` = [dominio]_vendedor).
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

// Base de cálculo efetiva: só compõe a comissão quando o CT-e é elegível às
// regras do vendedor E há percentual vigente para a data de emissão.
$baseCalcExpr = "(CASE WHEN ({$elig}) AND ({$percExpr}) IS NOT NULL THEN {$baseFrete} ELSE 0 END)";
$comExpr = "({$baseCalcExpr} * COALESCE({$percExpr}, 0) / 100.0)";

$statusCol = biColunaExiste($tblVc, 'status') ? "COALESCE(vc.status, 'D')" : "'D'";

// ============================================
// VISÃO: CLIENTES x GRUPOS
// ============================================
// Mesma chave do painel Faturamento de Clientes: em GRUPOS o CNPJ pagador é
// consolidado no CNPJ principal do grupo ([dominio]_grupo_cliente). Cliente sem
// grupo cadastrado continua sendo a própria chave (um "grupo" de 1 CNPJ).
$groupBy = strtolower(trim((string)($_GET['groupBy'] ?? '')));
$groupBy = $groupBy === 'clientes' ? 'clientes' : 'grupos';
$grupoOk = $groupBy === 'grupos' && biColunaExiste($tblGc, 'cnpj_principal');

$cnpjGc    = "regexp_replace(COALESCE(gc.cnpj::text, ''), '\\\\D', '', 'g')";
$cnpjPrin  = "regexp_replace(COALESCE(gc.cnpj_principal::text, ''), '\\\\D', '', 'g')";
$cnpjVcNrm = "regexp_replace(COALESCE(vcx.cnpj::text, ''), '\\\\D', '', 'g')";

// JOIN do grupo para consultas que usam o CT-e (alias cte) e para a carteira (alias vcx).
$joinGrupoDoc  = $grupoOk ? "LEFT JOIN {$tblGc} gc ON {$cnpjGc} = {$cnpjPag}" : "";
$joinGrupoCli  = $grupoOk ? "LEFT JOIN {$tblGc} gc ON {$cnpjGc} = {$cnpjVcNrm}" : "";
// Chave do agrupamento: CNPJ principal quando existir, senão o próprio CNPJ.
$grupoKeyDoc   = $grupoOk ? "(CASE WHEN {$cnpjPrin} <> '' THEN {$cnpjPrin} ELSE {$cnpjPag} END)" : "";
$grupoKeyCli   = $grupoOk ? "(CASE WHEN {$cnpjPrin} <> '' THEN {$cnpjPrin} ELSE {$cnpjVcNrm} END)" : "";
// Nome do grupo = razão social do CNPJ principal.
$joinGrupoPrin = $grupoOk
    ? "LEFT JOIN {$tblCli} cgp ON regexp_replace(COALESCE(cgp.cnpj::text, ''), '\\\\D', '', 'g') = {$grupoKeyDoc}"
    : "";

// Colunas extras do documento base (só existem em modo GRUPOS).
$selGrupoKey  = $grupoOk ? "{$grupoKeyDoc} AS grupo_key," : "";
$selGrupoNome = $grupoOk ? "COALESCE(cgp.nome, '') AS grupo_nome," : "";

// Expressões de agregação por cliente/grupo.
$chaveCliente = $grupoOk ? 'grupo_key' : 'cnpj_pag';
$nomeChaveCli = $grupoOk
    ? "COALESCE(NULLIF(MAX(grupo_nome), ''), MAX(cliente_nome), MAX(nome_pag), MAX(grupo_key))"
    : "COALESCE(MAX(cliente_nome), MAX(nome_pag), cnpj_pag)";
// Chave no nível de vínculo (CT-e x vendedor) e nome no nível de linha (JOIN LATERAL).
$chaveVinc  = $grupoOk ? "COALESCE(NULLIF(grupo_key, ''), cnpj_pag)" : "cnpj_pag";
$nomeRowCli = $grupoOk
    ? "COALESCE(NULLIF(d.grupo_nome, ''), NULLIF(d.cliente_nome, ''), NULLIF(d.nome_pag, ''), d.grupo_key)"
    : "COALESCE(NULLIF(d.cliente_nome, ''), NULLIF(d.nome_pag, ''), d.cnpj_pag)";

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
// Filtro de tele-vendas: aplica-se sobre o vendedor ([dominio]_vendedor).
if ($vndHasTele && ($tvIn === 'S' || $tvIn === 'N')) {
    $whereParts[] = $tvIn === 'S'
        ? "COALESCE(v.tele_vendas, FALSE) = TRUE"
        : "COALESCE(v.tele_vendas, FALSE) = FALSE";
}

$whereSql = implode("\n        AND ", $whereParts);

// ============================================
// COLUNAS OPCIONAIS DE ENTREGA / GEOLOCALIZAÇÃO NO _cte
// ============================================
$cteHasLat    = biColunaExiste($tblCte, 'latitude_entrega') && biColunaExiste($tblCte, 'longitude_entrega');
$cteHasEnd    = biColunaExiste($tblCte, 'cep_entrega') && biColunaExiste($tblCte, 'endereco_entrega') && biColunaExiste($tblCte, 'bairro_entrega');
$cteHasCidEnt = biColunaExiste($tblCte, 'seq_cidade_entr');

// A geolocalização usada neste painel vem exclusivamente do CT-e; o cadastro
// do cliente não é consultado (as colunas de geo podem nem existir no domínio).
$selLat = $cteHasLat ? "cte.latitude_entrega AS latitude_entrega" : "NULL AS latitude_entrega";
$selLng = $cteHasLat ? "cte.longitude_entrega AS longitude_entrega" : "NULL AS longitude_entrega";
$selCep      = $cteHasEnd ? "COALESCE(cte.cep_entrega::text, '') AS cep_entrega" : "'' AS cep_entrega";
$selEndereco = $cteHasEnd ? "COALESCE(cte.endereco_entrega::text, '') AS endereco_entrega" : "'' AS endereco_entrega";
$selBairro   = $cteHasEnd ? "COALESCE(cte.bairro_entrega::text, '') AS bairro_entrega" : "'' AS bairro_entrega";
$joinEntr    = $cteHasCidEnt ? "LEFT JOIN cidade ce ON ce.seq_cidade = cte.seq_cidade_entr" : "";
$selCidade   = $cteHasCidEnt ? "COALESCE(NULLIF(ce.nome, ''), cid.nome, '')" : "COALESCE(cid.nome, '')";
$selUf       = $cteHasCidEnt ? "COALESCE(NULLIF(ce.uf, ''), cid.uf, '')" : "COALESCE(cid.uf, '')";

// ============================================
// AÇÃO: LISTA DE CT-es (drill-down dos indicadores)
// --------------------------------------------
// GET action=ctes
//   f=vendedor  v=<login>
//   f=cliente   v=<cnpj>
//   f=status    v=C|D|P|N|R
//   f=uf        v=SP
//   f=tp_frete  v=C|F
//   f=periodo   v=YYYY-MM | YYYY-MM-DD
//   f=geral
// ============================================
$action = strtolower(trim((string)($_GET['action'] ?? '')));
if ($action === 'ctes') {
    $filtro = strtolower(trim((string)($_GET['f'] ?? 'geral')));
    $valor  = trim((string)($_GET['v'] ?? ''));

    // Filtros base do drill-down. NÃO reutilizamos $whereParts porque ele
    // referencia o alias `vc` (vendedor_cliente), inexistente nesta consulta.
    $wParts = [
        "cte.status <> 'C'",
        "NOT (UPPER(BTRIM(COALESCE(cte.tp_documento, ''))) = 'PRES SERVICO'
              AND UPPER(BTRIM(COALESCE(cte.ser_cte, ''))) = '999')",
    ];
    $wParams = [];
    $pp      = 1;
    $wParts[] = "cte.data_emissao >= \${$pp}"; $wParams[] = $ini; $pp++;
    $wParts[] = "cte.data_emissao <= \${$pp}"; $wParams[] = $fim; $pp++;
    if ($tpFreteIn === 'C' || $tpFreteIn === 'F') {
        $wParts[] = "cte.tp_frete = \${$pp}"; $wParams[] = $tpFreteIn; $pp++;
    }
    if ($login !== '' && $login !== '__todos__') {
        $wParts[] = "EXISTS (SELECT 1 FROM {$tblVc} vcl
                            WHERE regexp_replace(COALESCE(vcl.cnpj::text, ''), '\\\\D', '', 'g') = {$cnpjPag}
                              AND LOWER(BTRIM(vcl.login)) = LOWER(\${$pp}))";
        $wParams[] = $login; $pp++;
    }
    // Filtro de tele-vendas (via vínculo vendedor_cliente → vendedor).
    if ($vndHasTele && ($tvIn === 'S' || $tvIn === 'N')) {
        $wParts[] = "EXISTS (SELECT 1 FROM {$tblVc} vct
                            INNER JOIN {$tblVnd} vt ON LOWER(vt.login) = LOWER(vct.login)
                            WHERE regexp_replace(COALESCE(vct.cnpj::text, ''), '\\\\D', '', 'g') = {$cnpjPag}
                              AND COALESCE(vt.tele_vendas, FALSE) = " . ($tvIn === 'S' ? 'TRUE' : 'FALSE') . ")";
    }

    $addFiltro = function (string $sqlTpl, $val) use (&$wParts, &$wParams, &$pp) {
        $wParts[]  = str_replace('{IDX}', '$' . $pp, $sqlTpl);
        $wParams[] = $val;
        $pp++;
    };

    switch ($filtro) {
        case 'vendedor':
            if ($valor !== '') {
                $addFiltro("EXISTS (SELECT 1 FROM {$tblVc} vcx
                                    WHERE regexp_replace(COALESCE(vcx.cnpj::text, ''), '\\\\D', '', 'g') = {$cnpjPag}
                                      AND LOWER(BTRIM(vcx.login)) = LOWER({IDX}))", $valor);
            }
            break;
        case 'cliente':
            if ($valor !== '') {
                $dig = preg_replace('/\D/', '', $valor);
                if ($grupoOk) {
                    // Em visão por GRUPOS o clique manda o CNPJ principal; traz
                    // também os CT-es dos demais CNPJs do grupo.
                    $addFiltro("({$cnpjPag} = {IDX} OR EXISTS (SELECT 1 FROM {$tblGc} gx
                                        WHERE regexp_replace(COALESCE(gx.cnpj::text, ''), '\\\\D', '', 'g') = {$cnpjPag}
                                          AND regexp_replace(COALESCE(gx.cnpj_principal::text, ''), '\\\\D', '', 'g') = {IDX}))", $dig);
                } else {
                    $addFiltro("{$cnpjPag} = {IDX}", $dig);
                }
            }
            break;
        case 'status':
            if ($valor !== '') {
                $addFiltro("EXISTS (SELECT 1 FROM {$tblVc} vcs
                                    WHERE regexp_replace(COALESCE(vcs.cnpj::text, ''), '\\\\D', '', 'g') = {$cnpjPag}
                                      AND COALESCE(NULLIF(UPPER(BTRIM(vcs.status)), ''), 'D') = {IDX})", strtoupper($valor));
            }
            break;
        case 'uf':
            if ($valor !== '') {
                if ($cteHasCidEnt) {
                    $addFiltro("UPPER(BTRIM(COALESCE(ce.uf, ''))) = {IDX}", strtoupper($valor));
                } else {
                    // Fallback: UF da cidade do cliente pagador (quando seq_cidade_entr não existe).
                    $addFiltro("UPPER(BTRIM(COALESCE((
                                    SELECT ci.uf
                                    FROM {$tblCli} cc
                                    LEFT JOIN cidade ci ON ci.seq_cidade = cc.seq_cidade
                                    WHERE regexp_replace(COALESCE(cc.cnpj::text, ''), '\\\\D', '', 'g') = {$cnpjPag}
                                    LIMIT 1), ''))) = {IDX}", strtoupper($valor));
                }
            }
            break;
        case 'tp_frete':
            if ($valor !== '') {
                $addFiltro("UPPER(BTRIM(COALESCE(cte.tp_frete::text, ''))) = {IDX}", strtoupper($valor));
            }
            break;
        case 'periodo':
            if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $valor)) {
                $addFiltro("TO_CHAR(cte.data_emissao, 'YYYY-MM-DD') = {IDX}", $valor);
            } elseif (preg_match('/^\d{4}-\d{2}$/', $valor)) {
                $addFiltro("TO_CHAR(cte.data_emissao, 'YYYY-MM') = {IDX}", $valor);
            }
            break;
    }

    $wSql = implode("\n        AND ", $wParts);

    $qLista = "
        SELECT
            cte.seq_cte,
            cte.ser_cte,
            cte.nro_cte,
            cte.tp_documento,
            cte.tp_frete,
            cte.data_emissao,
            cte.data_chegada_unid,
            cte.data_prev_ent,
            cte.data_entrega,
            cte.sigla_emit,
            cte.sigla_dest,
            cte.unid_atual,
            cte.nome_pag,
            cte.nome_emit,
            cte.nome_dest,
            cte.cnpj_emit,
            cte.cnpj_dest,
            cte.cnpj_pag,
            COALESCE(cte.qtde_vol, 0) AS qtde_vol,
            COALESCE(cte.cubagem, 0)  AS cubagem,
            COALESCE(cte.peso_real, 0) AS peso_real,
            COALESCE(cte.peso_calc, 0) AS peso_calc,
            COALESCE(cte.vlr_frete, 0) AS vlr_frete,
            COALESCE(cte.vlr_merc, 0)  AS vlr_merc,
            cte.placa_coleta,
            cte.nfs,
            " . ($cteHasEnd ? "cte.cep_entrega, cte.endereco_entrega, cte.bairro_entrega" : "'' AS cep_entrega, '' AS endereco_entrega, '' AS bairro_entrega") . ",
            " . ($cteHasCidEnt ? "COALESCE(ce.nome, '') AS cidade_entrega, COALESCE(ce.uf, '') AS uf_entrega" : "'' AS cidade_entrega, '' AS uf_entrega") . ",
            COALESCE(ce_emit.nome, '') AS cidade_emit,
            COALESCE(ce_emit.uf, '')   AS uf_emit,
            COALESCE(cte.custo_seguro, 0) AS custo_seguro,
            COALESCE(cte.custo_icms, 0) AS custo_icms,
            COALESCE(cte.custo_pis_cofins, 0) AS custo_pis_cofins,
            COALESCE(cte.custo_gris, 0) AS custo_gris,
            COALESCE(cte.custo_pedagio, 0) AS custo_pedagio,
            COALESCE(cte.custo_expedicao, 0) AS custo_expedicao,
            COALESCE(cte.custo_transbordo, 0) AS custo_transbordo,
            COALESCE(cte.custo_vendedor, 0) AS custo_vendedor,
            COALESCE(cte.custo_recepcao, 0) AS custo_recepcao,
            COALESCE(cte.custo_desp_div, 0) AS custo_desp_div,
            COALESCE(cte.custo_transferencia_real, 0) AS custo_transferencia_real,
            EXISTS (SELECT 1 FROM {$tblLiq} liq WHERE liq.seq_cte = cte.seq_cte) AS liquidado
        FROM {$tblCte} cte
        LEFT JOIN {$tblCli} cli_emit
               ON regexp_replace(COALESCE(cli_emit.cnpj::text, ''), '\\\\D', '', 'g') =
                  regexp_replace(COALESCE(cte.cnpj_emit::text, ''), '\\\\D', '', 'g')
        LEFT JOIN cidade ce_emit ON ce_emit.seq_cidade = cli_emit.seq_cidade
        " . ($cteHasCidEnt ? "LEFT JOIN cidade ce ON ce.seq_cidade = cte.seq_cidade_entr" : "") . "
        WHERE {$wSql}
        ORDER BY cte.data_emissao DESC, cte.nro_cte DESC
        LIMIT 3000
    ";

    $r = biSql($qLista, $wParams);
    $linhas = [];
    $tot = ['ctes' => 0, 'frete' => 0.0, 'merc' => 0.0, 'peso' => 0.0, 'volumes' => 0.0];
    if ($r) {
        while ($row = pg_fetch_assoc($r)) {
            $linhas[] = [
                'seq_cte'       => (int)($row['seq_cte'] ?? 0),
                'ser_cte'       => (string)($row['ser_cte'] ?? ''),
                'nro_cte'       => (int)($row['nro_cte'] ?? 0),
                'tp_documento'  => (string)($row['tp_documento'] ?? ''),
                'tp_frete'      => (string)($row['tp_frete'] ?? ''),
                'data_emissao'  => (string)($row['data_emissao'] ?? ''),
                'data_chegada_unid' => (string)($row['data_chegada_unid'] ?? ''),
                'data_prev_ent' => (string)($row['data_prev_ent'] ?? ''),
                'data_entrega'  => (string)($row['data_entrega'] ?? ''),
                'sigla_emit'    => (string)($row['sigla_emit'] ?? ''),
                'sigla_dest'    => (string)($row['sigla_dest'] ?? ''),
                'unid_atual'    => (string)($row['unid_atual'] ?? ''),
                'nome_pag'      => (string)($row['nome_pag'] ?? ''),
                'nome_emit'     => (string)($row['nome_emit'] ?? ''),
                'nome_dest'     => (string)($row['nome_dest'] ?? ''),
                'cnpj_emit'     => (string)($row['cnpj_emit'] ?? ''),
                'cnpj_dest'     => (string)($row['cnpj_dest'] ?? ''),
                'cnpj_pag'      => (string)($row['cnpj_pag'] ?? ''),
                'qtde_vol'      => (float)($row['qtde_vol'] ?? 0),
                'cubagem'       => (float)($row['cubagem'] ?? 0),
                'peso_real'     => (float)($row['peso_real'] ?? 0),
                'peso_calc'     => (float)($row['peso_calc'] ?? 0),
                'vlr_frete'     => (float)($row['vlr_frete'] ?? 0),
                'vlr_merc'      => (float)($row['vlr_merc'] ?? 0),
                'placa_coleta'  => (string)($row['placa_coleta'] ?? ''),
                'nfs'           => (string)($row['nfs'] ?? ''),
                'cep_entrega'   => (string)($row['cep_entrega'] ?? ''),
                'endereco_entrega' => (string)($row['endereco_entrega'] ?? ''),
                'bairro_entrega'   => (string)($row['bairro_entrega'] ?? ''),
                'cidade_entrega'   => (string)($row['cidade_entrega'] ?? ''),
                'uf_entrega'       => (string)($row['uf_entrega'] ?? ''),
                'cidade_emit'      => (string)($row['cidade_emit'] ?? ''),
                'uf_emit'          => (string)($row['uf_emit'] ?? ''),
                'custo_seguro'     => (float)($row['custo_seguro'] ?? 0),
                'custo_icms'       => (float)($row['custo_icms'] ?? 0),
                'custo_pis_cofins' => (float)($row['custo_pis_cofins'] ?? 0),
                'custo_gris'       => (float)($row['custo_gris'] ?? 0),
                'custo_pedagio'    => (float)($row['custo_pedagio'] ?? 0),
                'custo_expedicao'  => (float)($row['custo_expedicao'] ?? 0),
                'custo_transbordo' => (float)($row['custo_transbordo'] ?? 0),
                'custo_vendedor'   => (float)($row['custo_vendedor'] ?? 0),
                'custo_recepcao'   => (float)($row['custo_recepcao'] ?? 0),
                'custo_desp_div'   => (float)($row['custo_desp_div'] ?? 0),
                'custo_transferencia_real' => (float)($row['custo_transferencia_real'] ?? 0),
                'liquidado'        => pgBoolToPHP($row['liquidado'] ?? false),
            ];
            $tot['ctes']++;
            $tot['frete']   += (float)($row['vlr_frete'] ?? 0);
            $tot['merc']    += (float)($row['vlr_merc'] ?? 0);
            $tot['peso']    += (float)($row['peso_real'] ?? 0);
            $tot['volumes'] += (float)($row['qtde_vol'] ?? 0);
        }
    }

    respondJson([
        'success' => true,
        'filtro'  => $filtro,
        'valor'   => $valor,
        'total'   => $tot,
        'ctes'    => $linhas,
    ]);
}

// ============================================
// AÇÃO: CT-es QUE COMPÕEM A COMISSÃO
// --------------------------------------------
// GET action=comissao_ctes
//   login=xxxx   (opcional — sem login, devolve o total de todos os vendedores)
// Lista ordenada por Cliente e, depois, pelo CT-e.
// ============================================
if ($action === 'comissao_ctes') {
    $compComissao = "({$elig}) AND ({$percExpr}) IS NOT NULL";
    $liqExpr = $liqHasData
        ? "(SELECT MAX(l.data_liquidacao) FROM {$tblLiq} l WHERE l.seq_cte = cte.seq_cte)"
        : "NULL";

    $qComissao = "
        SELECT
            cte.seq_cte,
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
            COALESCE(c.nome, cte.nome_pag) AS cliente_nome,
            LOWER(vc.login) AS login,
            {$percExpr}    AS perc_com,
            {$baseCalcExpr} AS base_calculo,
            {$comExpr}      AS comissao
        FROM {$tblCte} cte
        INNER JOIN {$tblVc} vc ON {$cnpjVc} = {$cnpjPag}
        LEFT  JOIN {$tblVnd} v ON LOWER(v.login) = LOWER(vc.login)
        LEFT  JOIN {$tblCli} c ON {$cnpjCli} = {$cnpjPag}
        WHERE {$whereSql}
          AND {$compComissao}
        ORDER BY cliente_nome, cte.ser_cte, cte.nro_cte";

    $r = biSql($qComissao, $params);
    $linhas = [];
    $tot = ['ctes' => 0, 'frete' => 0.0, 'base_calculo' => 0.0, 'comissao' => 0.0, 'peso' => 0.0, 'merc' => 0.0];
    if ($r) {
        while ($row = pg_fetch_assoc($r)) {
            $nfs = trim((string)($row['nfs'] ?? ''));
            $nf  = $nfs !== '' ? trim(explode(',', $nfs)[0]) : '';
            $frete = (float)($row['vlr_frete'] ?? 0);
            $base  = (float)($row['base_calculo'] ?? 0);
            $com   = (float)($row['comissao'] ?? 0);
            $peso  = (float)($row['peso_real'] ?? 0);
            $merc  = (float)($row['vlr_merc'] ?? 0);
            $linhas[] = [
                'seq_cte'        => (int)($row['seq_cte'] ?? 0),
                'ser_cte'        => (string)($row['ser_cte'] ?? ''),
                'nro_cte'        => (int)($row['nro_cte'] ?? 0),
                'tp_documento'   => (string)($row['tp_documento'] ?? ''),
                'login'          => (string)($row['login'] ?? ''),
                'cliente_nome'   => (string)($row['cliente_nome'] ?? ''),
                'nf'             => $nf,
                'data_emissao'   => (string)($row['data_emissao'] ?? ''),
                'data_entrega'   => (string)($row['data_entrega'] ?? ''),
                'data_liquidacao'=> (string)($row['data_liquidacao'] ?? ''),
                'peso_real'      => $peso,
                'vlr_merc'       => $merc,
                'vlr_frete'      => $frete,
                'base_calculo'   => $base,
                'perc_com'       => $row['perc_com'] !== null ? (float)$row['perc_com'] : null,
                'comissao'       => $com,
            ];
            $tot['ctes']++;
            $tot['frete']        += $frete;
            $tot['base_calculo'] += $base;
            $tot['comissao']     += $com;
            $tot['peso']         += $peso;
            $tot['merc']         += $merc;
        }
    }

    respondJson([
        'success' => true,
        'login'   => $login,
        'total'   => $tot,
        'ctes'    => $linhas,
    ]);
}

// ============================================
// CTEs BASE
// ============================================
// Documento (1 linha por CT-e) — usado para volumes/fretes/geografia.
$baseDoc = "
    SELECT * FROM (
        SELECT DISTINCT ON (cte.seq_cte)
            cte.seq_cte,
            cte.data_emissao,
            cte.cnpj_pag::text AS cnpj_pag,
            COALESCE(NULLIF(cte.nome_pag, ''), 'SEM NOME') AS nome_pag,
            COALESCE(cte.sigla_emit, '') AS sigla_emit,
            COALESCE(cte.sigla_dest, '') AS sigla_dest,
            COALESCE(cte.tp_frete::text, '') AS tp_frete,
            {$statusCol} AS status_vc,
            COALESCE(c.nome, cte.nome_pag) AS cliente_nome,
            {$selGrupoKey}
            {$selGrupoNome}
            {$selCidade} AS cidade,
            {$selUf}   AS uf,
            {$selLat},
            {$selLng},
            {$selCep},
            {$selEndereco},
            {$selBairro},
            COALESCE(cte.vlr_frete, 0) AS vlr_frete,
            COALESCE(cte.vlr_merc, 0)  AS vlr_merc,
            COALESCE(cte.peso_real, 0) AS peso,
            COALESCE(cte.qtde_vol, 0)  AS volumes
        FROM {$tblCte} cte
        LEFT JOIN {$tblVc}  vc  ON {$cnpjVc}  = {$cnpjPag}
        LEFT JOIN {$tblVnd} v   ON LOWER(v.login) = LOWER(vc.login)
        LEFT JOIN {$tblCli} c   ON {$cnpjCli} = {$cnpjPag}
        LEFT JOIN cidade    cid ON cid.seq_cidade = c.seq_cidade
        {$joinGrupoDoc}
        {$joinGrupoPrin}
        {$joinEntr}
        WHERE {$whereSql}
        ORDER BY cte.seq_cte
    ) d";

// Vínculo (1 linha por CT-e x vendedor) — usado para comissão e ranking.
$baseVinc = "
    SELECT
        cte.seq_cte,
        cte.data_emissao,
        cte.cnpj_pag,
        {$selGrupoKey}
        LOWER(vc.login) AS login,
        COALESCE(v.nome, vc.login) AS vendedor_nome,
        COALESCE(cte.vlr_frete, 0) AS vlr_frete,
        {$baseCalcExpr} AS base_calculo,
        {$comExpr} AS comissao,
        ({$elig}) AS elegivel,
        ({$percExpr}) AS perc_com
    FROM {$tblCte} cte
    INNER JOIN {$tblVc} vc ON {$cnpjVc} = {$cnpjPag}
    LEFT  JOIN {$tblVnd} v ON LOWER(v.login) = LOWER(vc.login)
    {$joinGrupoDoc}
    {$joinGrupoPrin}
    WHERE {$whereSql}";

// O mapa é consultado somente quando a respectiva aba é aberta.
if ($action === 'comissao_vendedores') {
    $q = "WITH vincs AS ({$baseVinc})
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
    $r = biSql($q, $params);
    $vendedores = [];
    if ($r) {
        while ($row = pg_fetch_assoc($r)) {
            $vendedores[] = [
                'login'        => $row['login'],
                'nome'         => $row['nome'],
                'ctes'         => (int)$row['ctes'],
                'frete'        => (float)$row['frete'],
                'base_calculo' => (float)$row['base_calculo'],
                'comissao'     => (float)$row['comissao'],
            ];
        }
    }
    respondJson(['success' => true, 'vendedores' => $vendedores]);
}

// ============================================
// QUERIES
// ============================================
$out = [
    'success'  => true,
    'visao'    => $grupoOk ? 'grupos' : 'clientes',
    'periodo'  => ['ini' => $ini, 'fim' => $fim, 'dias' => $dias, 'granularidade' => $granularidade],
    'parametros' => [
        'desc_icms'   => $empDescIcms,
        'desc_pis_cofins' => $empDescPis,
        'apenas_liq'  => $empApenasLiq,
        'apenas_entr' => $empApenasEntr,
    ],
];

// ---- KPIs (nível documento) ----
$q = "WITH docs AS ({$baseDoc})
      SELECT
        COUNT(*)::int AS total_ctes,
        COALESCE(SUM(vlr_frete), 0) AS total_frete,
        COALESCE(SUM(vlr_merc), 0)  AS total_merc,
        COALESCE(SUM(peso), 0)      AS total_peso,
        COALESCE(SUM(volumes), 0)   AS total_volumes,
        COUNT(DISTINCT {$chaveCliente})::int AS clientes_ativos
      FROM docs";
$r = biSql($q, $params);
$k = $r ? pg_fetch_assoc($r) : null;
$totalCtes   = (int)($k['total_ctes'] ?? 0);
$totalFrete  = (float)($k['total_frete'] ?? 0);
$totalMerc   = (float)($k['total_merc'] ?? 0);
$totalPeso   = (float)($k['total_peso'] ?? 0);
$totalVol    = (float)($k['total_volumes'] ?? 0);
$clientesAtivos = (int)($k['clientes_ativos'] ?? 0);

// ---- Comissão estimada (nível vínculo) ----
$q = "WITH vincs AS ({$baseVinc})
      SELECT COALESCE(SUM(comissao), 0) AS comissao FROM vincs";
$r = biSql($q, $params);
$comissaoTotal = $r ? (float)(pg_fetch_assoc($r)['comissao'] ?? 0) : 0.0;

// ---- Carteira (total de clientes/grupos vinculados) ----
$carteiraWhere = '';
$carteiraParams = [];
if ($login !== '' && $login !== '__todos__') {
    $carteiraWhere = "WHERE LOWER(vcx.login) = LOWER($1)";
    $carteiraParams = [$login];
}
$carteiraChave = $grupoOk ? $grupoKeyCli : "regexp_replace(COALESCE(vcx.cnpj::text, ''), '\\\\D', '', 'g')";
$q = "SELECT COUNT(DISTINCT {$carteiraChave})::int AS total
      FROM {$tblVc} vcx {$joinGrupoCli} {$carteiraWhere}";
$r = biSql($q, $carteiraParams);
$clientesCarteira = $r ? (int)(pg_fetch_assoc($r)['total'] ?? 0) : 0;

$out['kpis'] = [
    'total_frete'       => $totalFrete,
    'total_merc'        => $totalMerc,
    'total_ctes'        => $totalCtes,
    'total_peso'        => $totalPeso,
    'total_volumes'     => $totalVol,
    'ticket_medio'      => $totalCtes > 0 ? $totalFrete / $totalCtes : 0,
    'frete_por_kg'      => $totalPeso > 0 ? $totalFrete / $totalPeso : 0,
    'comissao'          => $comissaoTotal,
    'clientes_ativos'   => $clientesAtivos,
    'clientes_carteira' => $clientesCarteira,
];

// ---- Funil (contagem de clientes por status + frete por status) ----
$funilClientes = [];
$q = "SELECT COALESCE(status, 'D') AS s, COUNT(*)::int AS c FROM (
        SELECT DISTINCT ON ({$carteiraChave})
            COALESCE(vcx.status, 'D') AS status
        FROM {$tblVc} vcx {$joinGrupoCli} {$carteiraWhere}
        ORDER BY {$carteiraChave}
      ) t GROUP BY s";
$r = biSql($q, $carteiraParams);
if ($r) { while ($row = pg_fetch_assoc($r)) { $funilClientes[trim((string)$row['s'])] = (int)$row['c']; } }

$funilFrete = [];
$q = "WITH docs AS ({$baseDoc})
      SELECT status_vc AS s, COUNT(*)::int AS ctes, COALESCE(SUM(vlr_frete), 0) AS frete
      FROM docs GROUP BY status_vc";
$r = biSql($q, $params);
if ($r) { while ($row = pg_fetch_assoc($r)) { $funilFrete[trim((string)$row['s'])] = ['ctes' => (int)$row['ctes'], 'frete' => (float)$row['frete']]; } }

$statusLabels = [
    'D' => 'Cadastrado',
    'P' => 'Prospecção',
    'N' => 'Negociação',
    'C' => 'Conquista',
    'R' => 'Reconquista',
];
$funil = [];
foreach (['D', 'P', 'N', 'C', 'R'] as $st) {
    $funil[] = [
        'status'   => $st,
        'label'    => $statusLabels[$st],
        'clientes' => (int)($funilClientes[$st] ?? 0),
        'ctes'     => (int)($funilFrete[$st]['ctes'] ?? 0),
        'frete'    => (float)($funilFrete[$st]['frete'] ?? 0),
    ];
}
$out['funil'] = $funil;

// ---- Evolução (fretes no tempo + comissão) ----
$fmtPeriodo = $granularidade === 'dia' ? 'YYYY-MM-DD' : 'YYYY-MM';
$lblPeriodo = $granularidade === 'dia' ? 'DD/MM' : 'Mon/YY';

$q = "WITH docs AS ({$baseDoc})
      SELECT TO_CHAR(data_emissao, '{$fmtPeriodo}') AS periodo,
             TO_CHAR(data_emissao, '{$lblPeriodo}') AS label,
             COUNT(*)::int AS ctes,
             COALESCE(SUM(vlr_frete), 0) AS frete
      FROM docs GROUP BY periodo, label ORDER BY periodo";
$r = biSql($q, $params);
$evolucao = [];
$evolIdx = [];
if ($r) {
    while ($row = pg_fetch_assoc($r)) {
        $idx = count($evolucao);
        $evolIdx[$row['periodo']] = $idx;
        $evolucao[] = [
            'periodo' => $row['periodo'],
            'label'   => $row['label'],
            'ctes'    => (int)$row['ctes'],
            'frete'   => (float)$row['frete'],
            'comissao' => 0.0,
        ];
    }
}

$q = "WITH vincs AS ({$baseVinc})
      SELECT TO_CHAR(data_emissao, '{$fmtPeriodo}') AS periodo,
             COALESCE(SUM(comissao), 0) AS comissao
      FROM vincs GROUP BY periodo";
$r = biSql($q, $params);
if ($r) {
    while ($row = pg_fetch_assoc($r)) {
        $per = $row['periodo'];
        if (isset($evolIdx[$per])) {
            $evolucao[$evolIdx[$per]]['comissao'] = (float)$row['comissao'];
        }
    }
}

// Mantém todo o intervalo selecionado no eixo, inclusive dias sem CT-es.
$evolucaoPorPeriodo = [];
foreach ($evolucao as $item) {
    $evolucaoPorPeriodo[$item['periodo']] = $item;
}
$evolucaoCompleta = [];
if ($granularidade === 'dia') {
    $cursor = new DateTimeImmutable($ini);
    $ultimoDia = new DateTimeImmutable($fim);
    while ($cursor <= $ultimoDia) {
        $periodo = $cursor->format('Y-m-d');
        $evolucaoCompleta[] = $evolucaoPorPeriodo[$periodo] ?? [
            'periodo' => $periodo,
            'label' => $cursor->format('d/m'),
            'ctes' => 0,
            'frete' => 0.0,
            'comissao' => 0.0,
        ];
        $cursor = $cursor->modify('+1 day');
    }
} else {
    $meses = [1 => 'jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
    $cursor = new DateTimeImmutable(substr($ini, 0, 7) . '-01');
    $ultimoMes = new DateTimeImmutable(substr($fim, 0, 7) . '-01');
    while ($cursor <= $ultimoMes) {
        $periodo = $cursor->format('Y-m');
        $item = $evolucaoPorPeriodo[$periodo] ?? [
            'periodo' => $periodo,
            'ctes' => 0,
            'frete' => 0.0,
            'comissao' => 0.0,
        ];
        $item['label'] = $meses[(int)$cursor->format('n')] . '/' . $cursor->format('y');
        $evolucaoCompleta[] = $item;
        $cursor = $cursor->modify('first day of next month');
    }
}
$evolucao = $evolucaoCompleta;
$out['evolucao'] = $evolucao;

// ---- Ranking de vendedores ----
$q = "WITH vincs AS ({$baseVinc})
      SELECT
        login,
        MAX(vendedor_nome) AS nome,
        COUNT(DISTINCT seq_cte)::int AS ctes,
        COUNT(DISTINCT {$chaveVinc})::int AS clientes_ativos,
        COALESCE(SUM(vlr_frete), 0) AS frete,
        COALESCE(SUM(base_calculo), 0) AS base_calculo,
        COALESCE(SUM(comissao), 0)  AS comissao
      FROM vincs
      WHERE login IS NOT NULL AND login <> ''
      GROUP BY login
      ORDER BY frete DESC";
$r = biSql($q, $params);
$ranking = [];
$mapFreteTotalRanking = 0.0;
if ($r) {
    while ($row = pg_fetch_assoc($r)) {
        $frete = (float)$row['frete'];
        $mapFreteTotalRanking += $frete;
        $ranking[] = [
            'login'   => $row['login'],
            'nome'    => $row['nome'],
            'ctes'    => (int)$row['ctes'],
            'clientes_ativos' => (int)$row['clientes_ativos'],
            'frete'   => $frete,
            'base_calculo' => (float)$row['base_calculo'],
            'comissao' => (float)$row['comissao'],
        ];
    }
}
foreach ($ranking as $i => $row) {
    $ranking[$i]['pct'] = $mapFreteTotalRanking > 0 ? ($row['frete'] / $mapFreteTotalRanking) * 100 : 0;
}
$out['ranking'] = $ranking;

// ---- Top clientes (ou top grupos, conforme a visão) ----
$q = "WITH docs AS ({$baseDoc})
      SELECT
        {$chaveCliente} AS cnpj,
        {$nomeChaveCli} AS nome,
        COALESCE(MAX(cidade), '') AS cidade,
        COALESCE(MAX(uf), '')     AS uf,
        COUNT(*)::int AS ctes,
        COALESCE(SUM(vlr_frete), 0) AS frete,
        COALESCE(SUM(peso), 0) AS peso
      FROM docs
      GROUP BY {$chaveCliente}
      ORDER BY frete DESC
      LIMIT 50";
$r = biSql($q, $params);
$topClientes = [];
if ($r) {
    while ($row = pg_fetch_assoc($r)) {
        $topClientes[] = [
            'cnpj'   => $row['cnpj'],
            'nome'   => $row['nome'],
            'cidade' => $row['cidade'],
            'uf'     => $row['uf'],
            'ctes'   => (int)$row['ctes'],
            'frete'  => (float)$row['frete'],
            'peso'   => (float)$row['peso'],
        ];
    }
}
$out['top_clientes'] = $topClientes;

// ---- Distribuição por UF de entrega ----
$q = "WITH docs AS ({$baseDoc})
      SELECT COALESCE(NULLIF(uf, ''), '??') AS uf,
             COUNT(*)::int AS ctes,
             COALESCE(SUM(vlr_frete), 0) AS frete
      FROM docs GROUP BY uf ORDER BY frete DESC";
$r = biSql($q, $params);
$porUf = [];
if ($r) {
    while ($row = pg_fetch_assoc($r)) {
        $porUf[] = ['uf' => $row['uf'], 'ctes' => (int)$row['ctes'], 'frete' => (float)$row['frete']];
    }
}
$out['por_uf'] = $porUf;

// Metadados das UFs vêm do cadastro local; o código de malha é derivado
// dos dois primeiros dígitos do código IBGE municipal já cadastrado.
$fretePorUf = [];
foreach ($porUf as $item) {
    $fretePorUf[strtoupper(trim((string)$item['uf']))] = $item;
}
$q = "SELECT UPPER(BTRIM(u.uf)) AS uf,
             COALESCE(u.nome, '') AS nome,
             COALESCE(u.regiao, '') AS regiao,
             MIN(LEFT(LPAD(c.codigo_ibge::text, 7, '0'), 2)) AS codigo_ibge_uf
      FROM uf u
      LEFT JOIN cidade c ON UPPER(BTRIM(c.uf)) = UPPER(BTRIM(u.uf))
      GROUP BY UPPER(BTRIM(u.uf)), u.nome, u.regiao
      ORDER BY UPPER(BTRIM(u.uf))";
$r = biSql($q);
$ufsMapa = [];
if ($r) {
    while ($row = pg_fetch_assoc($r)) {
        $sigla = strtoupper(trim((string)$row['uf']));
        $movimento = $fretePorUf[$sigla] ?? [];
        $ufsMapa[] = [
            'uf' => $sigla,
            'nome' => $row['nome'],
            'regiao' => $row['regiao'],
            'codigo_ibge_uf' => $row['codigo_ibge_uf'] !== null ? (string)$row['codigo_ibge_uf'] : '',
            'ctes' => (int)($movimento['ctes'] ?? 0),
            'frete' => (float)($movimento['frete'] ?? 0),
        ];
    }
}
$out['ufs_mapa'] = $ufsMapa;

// ---- Distribuição por tipo de frete ----
$q = "WITH docs AS ({$baseDoc})
      SELECT COALESCE(NULLIF(UPPER(tp_frete), ''), '?') AS tp,
             COUNT(*)::int AS ctes,
             COALESCE(SUM(vlr_frete), 0) AS frete
      FROM docs GROUP BY tp ORDER BY frete DESC";
$r = biSql($q, $params);
$porTp = [];
if ($r) {
    while ($row = pg_fetch_assoc($r)) {
        $tp = $row['tp'];
        $porTp[] = [
            'tp'    => $tp,
            'label' => $tp === 'C' ? 'CIF (C)' : ($tp === 'F' ? 'FOB (F)' : 'Outros'),
            'ctes'  => (int)$row['ctes'],
            'frete' => (float)$row['frete'],
        ];
    }
}
$out['por_tp_frete'] = $porTp;

// ---- Pontos do mapa (10 maiores clientes/grupos por frete) ----
// As coordenadas vêm do CT-e quando existirem; caso contrário, devolvemos o
// endereço de entrega para o front geocodificar via Mapbox (limitado a 10 pontos).
$q = "WITH docs AS ({$baseDoc}),
      top AS (
        SELECT {$chaveCliente} AS ck, COUNT(*)::int AS ctes, COALESCE(SUM(vlr_frete), 0) AS frete
        FROM docs
        GROUP BY {$chaveCliente}
        ORDER BY frete DESC
        LIMIT 10
      )
      SELECT
        t.ck AS cnpj,
        t.ctes,
        t.frete,
        {$nomeRowCli} AS nome,
        COALESCE(d.cidade, '')   AS cidade,
        COALESCE(d.uf, '')       AS uf,
        d.latitude_entrega  AS lat,
        d.longitude_entrega AS lng,
        COALESCE(d.cep_entrega, '')      AS cep,
        COALESCE(d.endereco_entrega, '') AS endereco,
        COALESCE(d.bairro_entrega, '')   AS bairro
      FROM top t
      JOIN LATERAL (
        SELECT * FROM docs dd
        WHERE {$chaveCliente} = t.ck
        ORDER BY dd.data_emissao DESC
        LIMIT 1
      ) d ON TRUE
      ORDER BY t.frete DESC";
$r = biSql($q, $params);
$pontos = [];
if ($r) {
    while ($row = pg_fetch_assoc($r)) {
        $pontos[] = [
            'cnpj'     => $row['cnpj'],
            'nome'     => $row['nome'],
            'cidade'   => $row['cidade'],
            'uf'       => $row['uf'],
            'lat'      => biParseCoord($row['lat']),
            'lng'      => biParseCoord($row['lng']),
            'cep'      => $row['cep'],
            'endereco' => $row['endereco'],
            'bairro'   => $row['bairro'],
            'ctes'     => (int)$row['ctes'],
            'frete'    => (float)$row['frete'],
        ];
    }
}
$out['pontos_mapa'] = $pontos;

$out['gerado_em'] = date('c');

respondJson($out);

/**
 * Converte coordenadas em texto (aceitando vírgula decimal) para float.
 */
function biParseCoord($valor): ?float {
    if ($valor === null) return null;
    $s = trim((string)$valor);
    if ($s === '') return null;
    $s = str_replace(',', '.', $s);
    if (!is_numeric($s)) return null;
    $f = (float)$s;
    if (!is_finite($f)) return null;
    return $f;
}
