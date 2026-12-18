<?php
  include '../lib/presto.php';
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
  $cnpj    = str_replace ('/','',str_replace ('.','',str_replace ('-','',$data['cnpj'])));

  ssw_login ($dominio);

  // Le os dados do remetente
  $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0054?act=E&cnpj_cliente=$cnpj&login_resp=presto&tipo=cliente&automatico=S&programa=ssw0054&fld=1");

  if (strpos ($str, 'n&atilde;o cadastrado') !== false)
    retorno ("O CNPJ informado ($cnpj) ainda n&atilde;o est&aacute; cadastrado em nossa base.");

  $nome      = get_label ($str, 'Nome:');
  $endereco  = get_label ($str, 'End&nbsp;(logr,&nbsp;n&uacute;m,&nbsp;compl):');
  $arr       = explode (',', $endereco);
  $endereco  = $arr[0];
  $numero    = explode ('-', $arr[1])[0];
  $comple    = explode ('-', $arr[1])[1];
  $bairro    = get_label ($str, 'Bairro:');
  $cep       = get_label ($str, 'Cidade:&nbsp;CEP:');

  $str = "O endereço cadastrado em nossa base para este CPF/CNPJ é:\n\n" .
         "$endereco $numero $comple\n" .
         "$bairro" .
         "CEP: $cep\n\n" .
         "Confirma o endereço de coleta?";

  retorno ($str);
