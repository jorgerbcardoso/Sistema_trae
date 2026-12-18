<?php
  include '../lib/presto.php';
  include '../lib/ssw.php';

  header('Content-Type: application/json');
  header('Access-Control-Allow-Headers: Content-Type');

  function retorno ($str)
  {
    $data = ['message' => $str];
    header('Content-type: application/json');
    echo json_encode( $data );
    exit;
  }

  function retorno_json ($data)
  {
    header('Content-type: application/json');
    echo json_encode ($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
  }

  function attrs_para_array ($str)
  {
    $attrs = [];

    preg_match_all ('/([a-zA-Z0-9_]+)\s*=\s*"([^"]*)"/', $str, $matches, PREG_SET_ORDER);

    foreach ($matches as $item)
      $attrs[$item[1]] = html_entity_decode ($item[2], ENT_QUOTES | ENT_HTML5, 'UTF-8');

    return $attrs;
  }

  function parse_ssw_retorno ($raw)
  {
    $msgx_raw = null;
    $decoded_1x = urldecode ($raw);
    $decoded_2x = urldecode ($decoded_1x);
    $payload = $decoded_2x;

    if (preg_match ('/name\s*=\s*["\']msgx["\'][^>]*value\s*=\s*["\']([^"\']*)["\']/i', $raw, $m))
    {
      $msgx_raw = html_entity_decode ($m[1], ENT_QUOTES | ENT_HTML5, 'UTF-8');
      $decoded_1x = urldecode ($msgx_raw);
      $decoded_2x = urldecode ($decoded_1x);
      $payload = $decoded_2x;
    }

    $conteudo = $payload;
    if (preg_match ('/<!--GoBack-->\s*(.*)$/is', $payload, $m))
      $conteudo = $m[1];

    $mensagem = preg_replace ('/<\s*br\s*\/?\s*>/i', "\n", $conteudo);
    $mensagem = preg_replace ('/<[^>]+>/', '', $mensagem);
    $mensagem = trim (html_entity_decode ($mensagem, ENT_QUOTES | ENT_HTML5, 'UTF-8'));

    $unidade = null;
    $coleta = null;
    if (preg_match ('/Coleta\s+([A-Z]{2,})\s*([0-9]+)/i', $mensagem, $m))
    {
      $unidade = trim ($m[1]);
      $coleta = trim ($m[2]);
    }

    return [
      'sucesso' => (stripos ($mensagem, 'sucesso') !== false),
      'unidade' => $unidade,
      'coleta' => $coleta,
      'mensagem' => $mensagem,
      'debug' => [
        'raw' => $raw,
        'msgx_raw' => $msgx_raw,
        'decoded_1x' => $decoded_1x,
        'decoded_2x' => $decoded_2x
      ]
    ];
  }

  // Todos os parâmetros são recebidos via JSON no corpo da requisição
  $json_data = file_get_contents('php://input');
  $data = json_decode ($json_data, true);

  if ($data === null && json_last_error() !== JSON_ERROR_NONE)
    retorno ('JSON inválido ou malformado na requisição.');

  $dominio = trim ($data['dominio']);

  ssw_login ($dominio);

  $cnpj = str_replace ('/','',str_replace ('.','',str_replace ('-','',$data['cnpj'])));

  $solicitante      = strtoupper (trim ($data['solicitante']));
  $cnpjremetente    = str_replace ('/','',str_replace ('.','',str_replace ('-','',$data['cnpjremetente'])));

  $cepdestino       = strtoupper (trim ($data['cepdestino']));
  $datacoleta       = strtoupper (trim ($data['datacoleta']));

  $horalimite       = strtoupper (trim ($data['horalimite']));
  $peso             = strtoupper (trim ($data['peso']));
  $qtdevol          = strtoupper (trim ($data['qtdevol']));
  $observacao       = strtoupper (trim ($data['observacao']));
  $cnpjdestinatario = str_replace ('/','',str_replace ('.','',str_replace ('-','',$data['cnpjdestinatario'])));
  $tp_frete         = strtoupper (trim ($data['tpfrete']));

  if ($tp_frete == '0') $tp_frete = 'C'; else $tp_frete = 'F';

  // Le os dados do remetente
  $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0054?act=E&cnpj_cliente=$cnpjremetente&login_resp=presto&tipo=cliente&automatico=S&programa=ssw0054&fld=1");

  if (strpos ($str, 'n&atilde;o cadastrado') !== false)
    retorno ("O CNPJ informado ($cnpjremetente) ainda n&atilde;o est&aacute; cadastrado em nossa base. Será necessário fazer o agendamento diretamente com um atendente.");

  $nome      = get_label ($str, 'Nome:');
  $endereco  = get_label ($str, 'End&nbsp;(logr,&nbsp;n&uacute;m,&nbsp;compl):');
  $arr       = explode (',', $endereco);
  $endereco  = $arr[0];
  $numero    = explode ('-', $arr[1])[0];
  $comple    = explode ('-', $arr[1])[1];
  $bairro    = get_label ($str, 'Bairro:');
  $ceporigem = str_replace ('-', '', substr (get_label ($str, 'Cidade:&nbsp;CEP:'), 0, 9));

  // Trata o destinatario
  $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0054?act=E&cnpj_cliente=$cnpjdestinatario&login_resp=presto&tipo=cliente&automatico=S&programa=ssw0054&fld=1");

  $seq_cliente = (int) get_var ($str, 'seq_cliente');

  if ($seq_cliente == 0)
  {
    $tp_frete          = 'C';
    $cnpj_destinatario = '';
  }

  // Descobre os seq_cidade origem e destino no SSW
  $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0416?cep=$ceporigem&chamador=1601&cep_dest=N");
  $str = substr ($str, strpos ($str,'<cidade>'));
  $xml = simplexml_load_string($str);
  $seq_cidade_origem  = (int) $xml->xpath('seq_cidade')[0];
  $nome_cidade_origem = $xml->xpath('nome')[0];
  $uf_cidade_origem   = $xml->xpath('uf')[0];
  $unidade_origem     = $xml->xpath('nomef')[0];

  if ($seq_cidade_origem <= 0) retorno ("CEP de origem inválido.");

  // A Cruzeiro só realiza coletas em Campo Grande
  if ($dominio == 'VCS')
  {
    $o = "$nome_cidade_origem/$uf_cidade_origem"; 

    if (($o != 'CAMPO GRANDE/MS')
    &&  ($o != 'DOURADOS/MS')
    &&  ($o != 'SAO PAULO/SP'))
      retorno ("As coletas via Whatsapp só estão disponíveis para Campo Grande/MS, Dourados/MS e São Paulo/SP. Por favor, fale com um atendente.");
  }

  $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0416?cep=$cepdestino&chamador=1601&cep_dest=S");
  $str = substr ($str, strpos ($str,'<cidade>'));
  $xml = simplexml_load_string($str);
  $seq_cidade_destino  = (int) $xml->xpath('seq_cidade')[0];
  $nome_cidade_destino = $xml->xpath('nome')[0];
  $uf_cidade_destino   = $xml->xpath('uf')[0];
  $prazo               = $xml->xpath('prazo')[0];

  if ($seq_cidade_destino <= 0) retorno ("CEP de destino inválido.");

  // Tratamento para a Cruzeiro
  if ($dominio == 'VCS')
    if (strtofloat ($peso) >= 100)
      retorno ("Para mercadorias acima de 100Kg, é necessário fazer o agendamento diretamente com um atendente.");

  // Efetua o lancamento da coleta no SSW
  $param =       "act=SAVECOL" .
                "&f30=$solicitante" .
                "&f31=$tp_frete" .
                "&f33=$nome" .
                "&f35=$cnpjremetente" .
         "&_nome_emit=$nome" .
                "&f39=$endereco" .
                "&f40=$numero" . "&comple_local_coleta=$comple" .
                "&f41=$bairro" .
                "&f44=$ceporigem" .
                "&f48=$cnpj_destinatario" .
            "&cid_col=$nome_cidade_origem/$uf_cidade_origem" .
            "&fil_col=$nomef" .
                "&f51=$cnpjremetente" .
          "&_nome_pag=$nome" .
  "&id_cidade_entrega=$nome_cidade_destino/$uf_cidade_destino" .
       "&id_data_prog=$datacoleta" .
     "&id_hora_limite=$horalimite" .
        "&id_qtde_vol=$qtdevol" .
            "&id_obs1=$observacao" .
            "&id_obs2=COLETA GRAVADA PELO WHATSAPP" .
             "&btn_10=S" .
            "&btn_546=S" .
          "&btn_99999=S" .
            "&id_peso=$peso";

  $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0017?$param");

  // Código anterior preservado conforme solicitado:
  // if (substr ($str, 0, 4) == '<foc')
  //   retorno (explode ('>', $str)[1]);
  //
  // $str = urldecode ($str);
  //
  // $str = substr ($str, strpos ($str, '>Coleta ') + 8);
  // $str = substr ($str, 0, 10);
  //
  // $str = "Coleta cadastrada com sucesso! Anote o número da coleta: $str.";
  //
  // retorno ($str);

  retorno_json (parse_ssw_retorno ($str));
