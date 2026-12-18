<?php
  include '../lib/presto.php';
  include '../lib/ssw.php';
  include '../lib/extenso.php';

  header('Content-Type: application/json');
  header('Access-Control-Allow-Headers: Content-Type');

  function retorno ($str)
  {
    $data = ['message' => $str];
    echo json_encode( $data );
    exit;
  }

  $json_data = file_get_contents('php://input');
    
  $data = json_decode ($json_data, true);

  if ($data === null && json_last_error() !== JSON_ERROR_NONE)
    retorno ('JSON inválido ou malformado na requisição.');

  $dominio = trim ($data['dominio']);

  ssw_login ($dominio);

  $cnpj                = str_replace ('/','',str_replace ('.','',str_replace ('-','',$data['cnpj'])));
  $contato             = trim ($data['contato']);
  $ddd                 = trim ($data['ddd']);
  $telefone            = trim ($data['telefone']);
  $tp_frete            = trim ($data['tpfrete']);
  $coletar             = trim ($data['coletar']);
  $cep_origem          = trim ($data['ceporigem']);
  $cep_destino         = trim ($data['cepdestino']);
  $cnpj_destinatario   = trim ($data['cnpjdestinatario']);
  $cnpj_remetente      = trim ($data['cnpjremetente']);
  $vlr_merc            = trim ($data['vlrmerc']);
  $qtde_vol            = trim ($data['qtdevol']);
  $peso_real           = trim ($data['pesoreal']);
  $cubagem             = trim ($data['cubagem']);
  $obs                 = trim ($data['obs']);
  $vlr_frete           = $data['vlrfrete'];
  $seq_cotacao         = (int) trim ($data['seqcotacao']);

  // Exemplo de INCLUSAO DE NOVA COTACAO:
  // https://webpresto.com.br/api2/cnpj=05418187910&contato=TESTE&ddd=41&telefone=41414141$tpfrete=1&coletar=S&ceporigem=82200120&cepdestino=01000001&vlrmerc=5&qtdevol=5&pesoreal=5

  if ($tp_frete == 'CIF') $tp_frete = '1'; else $tp_frete = '2';

  // Descobre os seq_cidade origem e destino no SSW
  $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0416?cep=$cep_origem&chamador=1601&cep_dest=N");
  $str = substr ($str, strpos ($str,'<cidade>'));
  $xml = simplexml_load_string($str);
  $seq_cidade_origem = (int) $xml->xpath('seq_cidade')[0];
  $cidade_ori        = $xml->xpath('nomeuf')[0];
  $unidade_ori       = $xml->xpath('nomef')[0] . 'P';

  if ($seq_cidade_origem == 0)
    retorno ("Cidade de origem não encontrada.");

  $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0416?cep=$cep_destino&chamador=1601&cep_dest=S");
  $str = substr ($str, strpos ($str,'<cidade>'));
  $xml = simplexml_load_string($str);
  $seq_cidade_destino = (int) $xml->xpath('seq_cidade')[0];
  $cidade_dest        = $xml->xpath('nomeuf')[0];

  $cidade_nome_dest   = explode (' / ', $cidade_dest)[0];
  $cidade_uf_dest     = explode (' / ', $cidade_dest)[1];

  if ($seq_cidade_destino == 0)
    retorno ("Cidade de destino não encontrada.");

  // Chama a 109 do SSW para descobrir o prazo total da operacao
  $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0272?act=ENV1&f2=$unidade_ori&f3=" . date ('dmy') . "&f6=" . str_replace (' ', '%20', $cidade_nome_dest));

  $prazo_total = 0;

  if (strpos ($str, 'Nenhuma cidade encontrada') === false)
  {
    // Encontra a cidade certa na lista
    $str = substr ($str, strpos($str,'<xml'), strlen($str));
    $str = substr ($str, 0, strpos($str,'</xml>')) . '</xml>';
    $xml = simplexml_load_string($str);
    $count = count ($xml->xpath('rs/r'));

    // Procura nos 50 primeiros registros
    for ($i = 0; $i < ($count -1); $i++)
    {
      $uf   = $xml->xpath('rs/r/f0')[$i];
      $nome = $xml->xpath('rs/r/f1')[$i];

      if (($nome != $cidade_nome_dest) || ($uf != $cidade_uf_dest)) continue;

      $prazo_total = $xml->xpath('rs/r/f6')[$i];

      break;
    }
  }

  $mercadoria      = '1';
  $contribuinte    = 'S';
  $entrega_dificil = 'N';

  // Verifica o cliente remetente (caso informado)
  if ((int) $cnpjremetente != 0)
  {
    // Le os dados do cliente
    $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0054?act=E&cnpj_cliente=$cnpjremetente&login_resp=presto&tipo=cliente&automatico=S&programa=ssw0054&fld=1");

    $seq_cliente = get_var ($str, 'seq_cliente');

    if ($seq_cliente == 0)
      retorno ('Remetente informado não cadastrado.');
  }

  // Verifica se o destinatario (caso informado) é entrega difícil e contribuinte
  if ((int) $cnpjdestinatario != 0)
  {
    // Le os dados do cliente
    $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0054?act=E&cnpj_cliente=$cnpjdestinatario&login_resp=presto&tipo=cliente&automatico=S&programa=ssw0054&fld=1");

    $seq_cliente = get_var ($str, 'seq_cliente');

    if ($seq_cliente == 0)
    {
      $contribuinte     = 'S';
      $entrega_dificil  = 'N';
      $cnpjdestinatario = '';
    }
    else
    {
      $contribuinte     = get_label ($str, 'CFOP:');
      $entrega_dificil  = get_label ($str, 'Entrega&nbsp;dif&iacute;cil:');

      if ($contribuinte != 'N') $contribuinte = 'S';
    }
  }

  // Exemplo de envio de EDIÇÃO de uma cotacao existente:
  //cgc_pag=00005418187910&nome_pag=JORGE%20ROBERTO%20BILESKI%20CARDOSO&contato=TESTE&ddd_fone=41&fone=41414141&ddd_fax=00&tp_merc=1&tp_frete=2&cep_origem=82200120&coletar=S&cep_destino=01000001&contribuinte=N&ent_dif=N&vlr_merc=5%2C00&qtde_vol=5&peso=5%2C000&cubagem=0%2C0000&vlr_frete_parc=0%2C00&vlr_frete=180%2C00&perc_desc=0%2C00&perc_acres=0%2C00&obs2=COTACAO%20EFETUADA%20VIA%20WHATSAPP.&t_outros=0%2C00&act=SIMU&seq_cidade=5351&seq_cidade_ori=3289&slv_frete=187,46&slv_desc=0,00&nome_pagador=JORGE%20ROBERTO%20BILESKI%20CARDOSO&seq_cotacao=1774419&avisa_volume=S&entregar=S&dummy=1773281484444

  // Efetua o lancamento da cotacao no SSW
  $param = "&act=SIMU" .
       "&cgc_pag=$cnpj" .
      "&nome_pag=" .
       "&contato=$contato" .
      "&ddd_fone=$ddd" .
          "&fone=$telefone" .
       "&tp_merc=$mercadoria" .
      "&tp_frete=$tp_frete" .
    "&cep_origem=$cep_origem" .
       "&coletar=S" .
   "&cep_destino=$cep_destino" .
      "&entregar=S" .
     "&cgc_remet=$cnpj_remetente" .
      "&cgc_dest=$cnpj_destinatario" .
  "&contribuinte=$contribuinte" .
       "&ent_dif=$entrega_dificil" .
      "&vlr_merc=$vlr_merc" .
      "&qtde_vol=$qtde_vol" .
          "&peso=$peso_real" .
       "&cubagem=$cubagem" .
          "&obs1=$obs" .
          "&obs2=COTACAO EFETUADA VIA WHATSAPP." .
    "&seq_cidade=$seq_cidade_destino" .
"&seq_cidade_ori=$seq_cidade_origem" .
     "&seqcidade=$seq_cidade_destino" .
  "&seqcidadeori=$seq_cidade_origem" .
     "&cidadeori=$cidade_ori" .
 "&cidadepagador=$cidade_ori" .
      "&unid_col=$unidade_ori" .
//   "&slv_frete=0" .
//    "&slv_desc=0" .
  "&nome_pagador=$nome" .
   "&seq_cotacao=" .
  "&avisa_volume=S";

  // Verifica se é uma inserção de cotacao, ou alteração
  if ($seq_cotacao != 0)
    $param .= "seq_cotacao=$seq_cotacao&vlr_frete=$vlr_frete";

//<calculo><pesocalculo>0,00</pesocalculo><fretepeso>0,00</fretepeso><fretevalor>0,00</fretevalor><despacho>0,00</despacho><cat>0,00</cat><itr>0,00</itr><gris>0,00</gris><coleta>0,00</coleta><entrega>0,00</entrega><pedagio>0,00</pedagio><outros>0,00</outros><impostos>0,00</impostos><ntc>0,00</ntc><descmax>0,00</descmax><freteinicial>0,00</freteinicial><descinicial>0,00</descinicial><rota>0,00</rota><tabelainicial></tabelainicial><tabela>0,00</tabela><prev_ent></prev_ent><msg>Entrega dif&iacute;CIL inv&amp;aacute;lida.&lt;br&gt;</msg><freteatual>0,00</freteatual><descatual>0,00</descatual><seq_cotacao></seq_cotacao><ok>1</ok><av></av><focus>42</focus><minrc>0,00</minrc><rcatual>0,00</rcatual><rcinicial>0,00</rcinicial><aces_restr>0,00</aces_restr><suframa>0,00</suframa><reembolso>0,00</reembolso><adic_local>0,00</adic_local><tas>0,00</tas><dev_canh>0,00</dev_canh><adic_frete>0,00</adic_frete><base_tribut>0,00</base_tribut><tributacao>0,00</tributacao><fil_inc>#fil_inc#</fil_inc><perc_desc_acre>#perc_desc_acre#</perc_desc_acre><vlrmin>0,00</vlrmin><percpropmax>0,00</percpropmax><percpropatual>0,00</percpropatual><tar>0,00</tar><pos>0,00</pos><tdc>0,00</tdc><agend_ent>0,00</agend_ent><htabelainicial>#htabelainicial#</htabelainicial><percfretepeso>0,00</percfretepeso><percfretemerc>0,00</percfretemerc><ent_geral>0,00</ent_geral><dias_atende></dias_atende><paletizacao>0,00</paletizacao><separacao>0,00</separacao><capatazia>0,00</capatazia><veic_dedic>0,00</veic_dedic><co2>0,00</co2><rdc>0,00</rdc></calculo>

  $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw1601?$param");

  $str = substr ($str, strpos ($str,'<calculo>'));
  $xml = simplexml_load_string($str);
  $msg = $xml->xpath('msg')[0];

  if (strpos ($msg, 'Rota com origem na unidade') !== false)
    retorno ('Desculpe! Rota n&atilde;o atendida.');

  if (strpos ($msg, 'Cidade origem n&atilde;o atendida') !== false)
    retorno ('Desculpe! Cidade origem n&atilde;o atendida.');

  if (strpos ($msg, 'Cidade destino n&atilde;o atendida') !== false)
    retorno ('Desculpe! Cidade destino n&atilde;o atendida.');

  if ($msg != '')
    retorno ($msg);

  $seq_cotacao = (int) $xml->xpath('seq_cotacao')[0];
  $freteatual  = $xml->xpath('freteatual')[0];

  if ($seq_cotacao == 0)
    retorno ('Algo deu errado. Entre em contato conosco.');

  $seq_cotacao = fmtnum ($seq_cotacao, 6);

  $str = '';

  if ($prazo_total > 0)
    $str = "O prazo de entrega é de $prazo_total dias úteis após a coleta.\n\n";

  retorno ("Cotação realizada com sucesso!\n" .
           "Anote o número da cotação: *$seq_cotacao*\n" .
           "Valor: *$freteatual*\n" .
           "\n" .
           "*Atenção:*\n O frete pode sofrer alterações de acordo com o peso real e a cubagem da mercadoria na Nota Fiscal.\n\n"  .
           $str .
           "Caso deseje contratar o frete, peça para falar com um atendente.");
