<?php
  include '../lib/presto.php';
  include '../lib/cpf_cnpj.php';
  include '../lib/ssw.php';

  header('Content-Type: application/json');
  header('Access-Control-Allow-Headers: Content-Type');

  function retorno ($str)
  {
    $data = ['message' => $str];
    echo json_encode( $data );
    exit;
  }

  // Todos os parâmetros são recebidos via JSON no corpo da requisição
  $json_data = file_get_contents('php://input');
  $data = json_decode ($json_data, true);

  if ($data === null && json_last_error() !== JSON_ERROR_NONE)
    retorno ('JSON inválido ou malformado na requisição.');

  $dominio = trim ($data['dominio']);
  $cnpj    = fmtnum ((int) $data['cnpj'], 14);

  if ($dominio == '')
    retorno ("Domínio inválido.");

  // Loga no SSW
  ssw_login ($dominio);

  if (calcula_cpf_cnpj ($cnpj) == 3)
    retorno ("CPF ou CNPJ inválido.");

  // Busca a lista de mercadorias do SSW
  $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0022?act=PES");

  $str = substr ($str, strpos ($str,'<xml'), strlen ($str));
  $str = substr ($str, 0, strpos ($str,'</xml>')) . '</xml>';
  $xml = simplexml_load_string ($str);

  // Temporaria que guardará as mercadorias
  sql ($g_sql, "CREATE TEMP TABLE tmp01 (codigo INT, descricao VARCHAR)");

  // Temporaria que guardará as mercadorias DO CLIENTE
  sql ($g_sql, "CREATE TEMP TABLE tmp02 (codigo INT, descricao VARCHAR)");

  for ($i = 0; $i < count ($xml->xpath('rs/r')); $i++)
  {
    $codigo = (int) $xml->xpath('rs/r/f0')[$i];
    $descricao    = $xml->xpath('rs/r/f1')[$i];
    sql ($g_sql, "INSERT INTO tmp01 VALUES ($codigo, '$descricao')");
  }

  // Verifica se o cliente está cadastrado no SSW
  $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0054?act=E&cnpj_cliente=$cnpj&login_resp=presto&tipo=cliente&automatico=S&programa=ssw0054&fld=1");
  $seq_cliente = (int) get_var ($str, 'seq_cliente');

  // Se o cliente existe no SSW...
  if ($seq_cliente != 0)
  {
    // Faz a leitura na 483 pra saber quais mercadorias estão vinculadas ao cliente
    $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0054?act=RESTR&cliente_cgc=$cnpj&seq_cliente=$seq_cliente");

    $str = substr ($str, strpos ($str,'<xml'), strlen ($str));
    $str = substr ($str, 0, strpos ($str,'</xml>')) . '</xml>';
    $xml = simplexml_load_string ($str);

    for ($i = 0; $i < count ($xml->xpath('rs/r')); $i++)
    {
      $codigo = (int) $xml->xpath('rs/r/f0')[$i];
      $descricao    = $xml->xpath('rs/r/f1')[$i];
      sql ($g_sql, "INSERT INTO tmp02 VALUES ($codigo, '$descricao')");
    }
  }

  // Se o cliente nao tem mercadorias vinculadas, consideraremos todas
  if (pg_count ("tmp02") == 0)
    $query = "SELECT * FROM tmp01";
  else
    $query = "SELECT tmp01.* FROM tmp01, tmp02 WHERE tmp01.codigo = tmp02.codigo";

  $result = sql ($g_sql, $query);

  $str = '';

  while ($row = pg_fetch_array ($result))
  {
    $codigo    = pg_geti ($row, 'codigo');
    $descricao = pg_gets ($row, 'descricao');

    $str .= $codigo . "@" . $descricao . "|";
  }

  $str = substr ($str, 0, strlen ($str) -1);

  retorno ($str);
