<?php
  include '../lib/presto.php';
  include '../lib/ssw.php';

  header('Content-Type: application/json');
  header('Access-Control-Allow-Headers: Content-Type');

  function retorno ($data)
  {
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT);
    exit;
  }

  function erro ($message)
  {
    retorno(['status' => 'error', 'message' => $message]);
  }

  // Todos os parâmetros são recebidos via JSON no corpo da requisição
  $json_data = file_get_contents('php://input');
  $data = json_decode ($json_data, true);

  if ($data === null && json_last_error() !== JSON_ERROR_NONE)
    erro ('JSON inválido ou malformado na requisição.');

  $dominio = trim ($data['dominio']);
  $cnpj    = str_replace ('/','',str_replace ('.','',str_replace ('-','',$data['cnpj'])));

  ssw_login ($dominio);

  $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0054?act=E&cnpj_cliente=$cnpj&login_resp=presto&tipo=cliente&automatico=S&programa=ssw0054&fld=1");

  $seq_cliente = (int) get_var ($str, 'seq_cliente');

  if (($seq_cliente == 0) || (strpos ($str, "n&atilde;o cadastrado") !== false))
    erro ('Cliente não cadastrado. Por favor, fale com um atendente.');

  $inscr_est           = get_label ($str, 'IE:');
  $inscr_mun           = get_label ($str, 'IM:');
  $nome                = get_label ($str, 'Nome:');
  $endereco            = get_label ($str, 'End&nbsp;(logr,&nbsp;n&uacute;m,&nbsp;compl)');
  $cidade_cep          = get_label ($str, 'Cidade:&nbsp;CEP:');
  $cep                 = substr ($cidade_cep, 0, 9);
  $cidade              = substr ($cidade_cep, 10);
  $fone                = get_label ($str, 'Fone:');
  $celular             = get_label ($str, 'Celular:');
  $email               = get_label ($str, 'E-mail:');
  $site                = get_label ($str, 'Site:');
  $classificacao       = get_label ($str, 'Classifica&ccedil;&atilde;:');
  $unidade_responsaval = get_label ($str, 'Unidade&nbsp;respons&aacute;vel:');

  $nome = trim (substr ($nome, 0, strlen ($nome) -4));

  $message = "Confirme os dados do cliente remetente:\n\n" .
             "Nome: *$nome*\n" .
             "CNPJ: *$cnpj*\n" .
             "Endereço: *$endereco*\n" .
             "Cidade: *$cidade*\n";

  retorno([
    'status'  => 'success',
    'message' => $message,
    'cliente' => [
      'seq'              => $seq_cliente,
      'nome'            => $nome,
      'cnpj'            => $cnpj,
      'inscricao_est'   => $inscr_est,
      'inscricao_mun'   => $inscr_mun,
      'endereco'        => $endereco,
      'cidade'          => $cidade,
      'cep'             => $cep,
      'fone'            => $fone,
      'celular'         => $celular,
      'email'           => $email,
      'site'            => $site,
      'classificacao'   => $classificacao,
      'unidade_resp'    => $unidade_responsaval,
    ],
  ]);
