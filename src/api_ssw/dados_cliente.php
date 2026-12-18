<?php
  include '../lib/presto.php';
  include '../lib/ssw.php';

  function retorno ($str)
  {
    $data = ['message' => $str];
    echo json_encode( $data );
    exit;
  }

  header('Content-Type: application/json');
  header('Access-Control-Allow-Headers: Content-Type');

  $json_data = file_get_contents('php://input');

  $data = json_decode ($json_data, true);

  if ($data === null && json_last_error() !== JSON_ERROR_NONE)
    retorno ('JSON inválido ou malformado na requisição.');

  $dominio = trim ($data['dominio']);
  $cnpj    = str_replace ('/','',str_replace ('.','',str_replace ('-','',$data['cnpj'])));

  ssw_login ($dominio);

  // Le os dados do remetente
  $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0054?act=E&cnpj_cliente=$cnpj&login_resp=presto&tipo=cliente&automatico=S&programa=ssw0054&fld=1");

  if (strpos ($str, 'n&atilde;o cadastrado') !== false)
    retorno ('Cliente não cadastro.');

  $unid_resp = get_label ($str, 'Unidade&nbsp;respons&aacute;vel:');

  retorno ($unid_resp);
