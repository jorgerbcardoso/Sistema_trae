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
    $response = [
      'status' => 'error',
      'code' => 'invalid_json',
      'message' => 'JSON inválido ou malformado na requisição.',
      'data' => null
    ];
    http_response_code(400);
    echo json_encode($response, JSON_UNESCAPED_UNICODE);
    exit;
  }

  $dominio = trim ($data_in['dominio']);
  $cnpj    = str_replace ('/','',str_replace ('.','',str_replace ('-','',$data_in['cnpj'])));
  $nf      = (int) $data_in['nf'];

  ssw_login ($dominio);

  file_put_contents ('debug_rastreamento.log', date ('Y-m-d H:i:s') . "$dominio - $cnpj - $nf\n", FILE_APPEND);
  // Encontra o seq_cliente
  $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0054?act=E&cnpj_cliente=$cnpj&login_resp=presto&tipo=cliente&automatico=S&programa=ssw0054&fld=1");

  $seq_cliente = (int) get_var ($str, 'seq_cliente');

  if ($seq_cliente == 0)
  {
    $response = [
      'status' => 'error',
      'code' => 'cnpj_not_found',
      'message' => "Desculpe! O CNPJ $cnpj não está cadastrado em nossa base.\nInforme corretamente.",
      'data' => null
    ];
    header('Content-type: application/json');
    http_response_code(404);
    echo json_encode($response, JSON_UNESCAPED_UNICODE);
    exit;
  }

  if ((int)$nf == 1)
  {
    $response = [
      'status' => 'error',
      'code' => 'invalid_nf',
      'message' => "NF inválida.",
      'data' => null
    ];
    header('Content-type: application/json');
    http_response_code(400);
    echo json_encode($response, JSON_UNESCAPED_UNICODE);
    exit;
  }

  // Pesquisa o CT-e por nota na 101, com periodo de um mes para tras
  $param = "act=P2&t_nro_nf=$nf&t_data_ini=" . date ('dmy', strtotime ('-3 month')) . "&t_data_fin=" . date ('dmy');
  $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0053?$param");

  if (strpos ($str, 'Nenhum CTRC selecionado para dados e per&iacute;odo informados') !== false)
  {
    $response = [
      'status' => 'error',
      'code' => 'not_found',
      'message' => "Desculpe! Não encontramos nenhuma NF " . $nf . " com os parâmetros informados. Favor entrar em contato.",
      'data' => null
    ];
    header('Content-type: application/json');
    http_response_code(404);
    echo json_encode($response, JSON_UNESCAPED_UNICODE);
    exit;
  }

  $found = false;

  // Se veio a lista...
  if (strpos ($str, 'xmlsr') !== false)
  {
    $str = substr ($str, strpos($str,'<xml'), strlen($str));
    $str = substr ($str, 0, strpos($str,'</xml>')) . '</xml>';
    $xml = simplexml_load_string($str);
    $count = count ($xml->xpath('rs/r'));

    // Procura nos 50 primeiros registros
    for ($i = 0; $i < min(50, $count); $i++)
    {
      $sts = $xml->xpath('rs/r/f12')[$i]; // Status
      $act = $xml->xpath('rs/r/f13')[$i]; // Acao da lista, contendo o seq_ctrc

      if (strpos ($sts, 'Cancelado') !== false) // Destonsidera cancelados
        continue;

      $seq_ctrc = explode ('@', $act)[2];

      // Abre cada CT-e, e verifica se eh do cliente
      $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0053?act=$act");

      if (strpos ($str, $cnpj) !== false)
      {
        $found = true;
        break;
      }
    }

    // Se havia mais de um CT-e, coloca asterisco
    $cte .= "*";
  }
  else
  {
    $seq_ctrc = get_var ($str, 'seq_ctrc');
    $found = true;
  }

  if (!$found)
  {
    $response = [
      'status' => 'error',
      'code' => 'not_found',
      'message' => "Desculpe! Não encontrei a NF " . $nf . " para o CNPJ " . $cnpj . ".",
      'data' => null
    ];
    header('Content-type: application/json');
    http_response_code(404);
    echo json_encode($response, JSON_UNESCAPED_UNICODE);
    exit;
  }

  // 25/06/2025 - passaremos a consultar a lista de ocorrencias e verificar, uma a uma, se podemos mostrar

  // Antes de tudo, vamos criar uma base temporaria das ocorrencias da 405, e salvar a informação "INFORMA CLIENTE"
  sql ($g_sql, "CREATE TEMP TABLE tmp01 (codigo INT, informa_cliente VARCHAR)");

  $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0030?act=PES");

  // Lê a lista de ocorrrencias
  $str = substr ($str, strpos($str,'<xml'), strlen($str));
  $str = substr ($str, 0, strpos($str,'</xml>')) . '</xml>';
  $xml = simplexml_load_string($str);
  $count = count ($xml->xpath('rs/r'));

  for ($i = 0; $i < count ($xml->xpath('rs/r')); $i++)
  {
    $codigo          = $xml->xpath('rs/r/f0')[$i];
    $informa_cliente = $xml->xpath('rs/r/f11')[$i];

    sql ($g_sql, "INSERT INTO tmp01 VALUES ($codigo, '$informa_cliente')");
  }


  // Chama a tela de ocorrencias da 101
  $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0053?act=O&aviso_resgate=%23aviso_resgate%23&local=Q&data_ini_inf=25%2F6%2F25&data_fin_inf=25%2F6%2F25&seq_ctrc=$seq_ctrc");

  // Lê a lista de ocorrrencias
  $localizacao_atual = get_label ($str, 'Localiza&ccedil;&atilde;o&nbsp;&nbsp;atual:');

  $str = substr ($str, strpos($str,'<xml'), strlen($str));
  $str = substr ($str, 0, strpos($str,'</xml>')) . '</xml>';
  $xml = simplexml_load_string($str);
  $count = count ($xml->xpath('rs/r'));

  for ($i = 0; $i < count ($xml->xpath('rs/r')); $i++)
  {
    $data_hora    = $xml->xpath('rs/r/f0')[$i];
    $unidade      = $xml->xpath('rs/r/f2')[$i];
    $ocorrencia   = $xml->xpath('rs/r/f5')[$i];

    if (trim ($ocorrencia) == '')
      continue;

    $codigo = explode (" - ", $ocorrencia)[0];

    // Verifica ser o codido da ocorrencia pode ser informado ao cliente
    $query = "SELECT * FROM tmp01 WHERE codigo = $codigo AND informa_cliente = 'X'";
    $result = sql ($g_sql, $query);

    if (pg_num_rows ($result) == 0)
      continue;

    $ocorrencia = "$data_hora $unidade: $ocorrencia";

    break;
  }

  if (!isset($ocorrencia) || trim($ocorrencia) == '')
    $ocorrencia = null;

  if (!isset($localizacao_atual) || trim($localizacao_atual) == '')
    $localizacao_atual = null;

  $response = [
    'status' => 'ok',
    'code' => 'success',
    'message' => "Conhecimento de Transporte encontrado!",
    'data' => [
      'seq_ctrc' => isset($seq_ctrc) ? $seq_ctrc : null,
      'ultima_ocorrencia' => $ocorrencia,
      'localizacao_atual' => $localizacao_atual
    ]
  ];
  header('Content-type: application/json');
  http_response_code(200);
  echo json_encode($response, JSON_UNESCAPED_UNICODE);
