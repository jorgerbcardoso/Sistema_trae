<?php
  include '../lib/presto.php';
  include '../lib/ssw.php';

  header('Content-Type: application/json');
  header('Access-Control-Allow-Headers: Content-Type');

  // Todos os parâmetros são recebidos via JSON no corpo da requisição
  $json_data = file_get_contents('php://input');
  $data_in = json_decode ($json_data, true);

  if ($data_in === null && json_last_error() !== JSON_ERROR_NONE)
  {
    $data = ['message' => 'JSON inválido ou malformado na requisição.'];
    echo json_encode( $data );
    exit;
  }

  $dominio    = trim ($data_in['dominio']);
  $cnpj       = trim ($data_in['cnpj']);
  $tp_cliente = $data_in['tp_cliente'];
  $selecionar = isset ($data_in['selecionar']) ? $data_in['selecionar'] : '';

  ssw_login ($dominio);

  // Encontra o seq_cliente
  $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0054?act=E&cnpj_cliente=$cnpj&login_resp=presto&tipo=cliente&automatico=S&programa=ssw0054&fld=1");

  $seq_cliente = (int) get_var ($str, 'seq_cliente');

  if ($seq_cliente == 0)
  {
    $data = ['message' => "Desculpe! O CNPJ $cnpj não está cadastrado em nossa base.\nInforme corretamente."];
    header('Content-type: application/json');
    echo json_encode( $data );
    exit;
  }

  // Busca os CT-es na 102
  if ($tp_cliente == "0") $tp = "REM";
  if ($tp_cliente == "1") $tp = "DES";
  if ($tp_cliente == "2") $tp = "PAG";

  if ($selecionar == '') $selecionar = 'T';

  // Faz a busca na 102. pegando todos os ultimos conhecimentos do cliente
  $param = "?act=$tp&data_ini="  . date ('dmy', strtotime ('-30 days')) .
                   "&data_fin="  . date ('dmy') .
               "&c_selecionar="  . $selecionar .
                  "&c_entrega=T" .
                   "&c_listar=V" .
                     "&c_tipo=E" .
                "&cliente_cgc=$cnpj" .
                "&seq_cliente=$seq_cliente";

  $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0054$param");

  if (strpos ($str, "N&atilde;o h&aacute; movimento para per&iacute;odo informado.") !== false)
  {
    $data = ['message' => "Desculpe! N&atilde;o encontramos Notas Fiscais para o CNPJ $cnpj."];
    header('Content-type: application/json');
    echo json_encode( $data );
    exit;
  }

  $str = substr ($str, strpos($str,'<xml'), strlen($str));
  $str = substr ($str, 0, strpos($str,'</xml>')) . '</xml>';
  $xml = simplexml_load_string($str);

  $retorno = "Seguem NFs encontradas para este CNPJ, no último mês. Caso a NF que " .
             "você deseja rastrear não esteja na lista, entre em contato conosco:\n\n";

  for ($i = 0; $i < 50; $i++)
  {
    $ctrc                   = $xml->xpath('rs/r/f1')[$i];
    $emissao                = $xml->xpath('rs/r/f3')[$i];
    $remetente              = $xml->xpath('rs/r/f4')[$i];
    $destinatario           = $xml->xpath('rs/r/f5')[$i];
    $cidade_entr            = $xml->xpath('rs/r/f6')[$i];
    $nf = (int) explode (" ", $xml->xpath('rs/r/f9')[$i])[2];

    $retorno .= "CTRC: $ctrc ($emissao)" . "\n" .
           "Remetente: $remetente"       . "\n" .
        "Destinatário: $destinatario"    . "\n" .
        "Cidade Entr.: $cidade_entr"     . "\n" .
         "Nota Fiscal: *$nf*"            . "\n\n";
  }

  $data = ['message' => $retorno];
  header('Content-type: application/json');
  echo json_encode($data);
  exit;
