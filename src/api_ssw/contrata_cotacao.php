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

  $cnpj        = str_replace ('/','',str_replace ('.','',str_replace ('-','',$data['cnpj'])));
  $seq_cotacao = (int) trim ($data['seqcotacao']);

  // Le dados do pagador
  $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0054?act=E&cnpj_cliente=$cnpj&login_resp=presto&tipo=cliente&automatico=S&programa=ssw0054&fld=1");

  if (strpos ($str, 'n&atilde;o cadastrado') !== false)
    retorno ("O CNPJ informado ($cnpj) ainda n&atilde;o est&aacute; cadastrado em nossa base.");

  $nome      = get_label ($str, 'Nome:');
  $inscr     = get_label ($str, 'IE:');
  $endereco  = get_label ($str, 'End&nbsp;(logr,&nbsp;n&uacute;m,&nbsp;compl):');
  $arr       = explode (',', $endereco);
  $endereco  = $arr[0];
  $numero    = explode ('-', $arr[1])[0];
  $comple    = explode ('-', $arr[1])[1];
  $bairro    = get_label ($str, 'Bairro:');
  $cep       = substr (str_replace ('-', '', get_label ($str, 'Cidade:&nbsp;CEP:')), 0, 8);

  // Busca a cidade do pagador
  $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0416?cep=$cep&chamador=1601&cep_dest=S");
  $str = substr ($str, strpos ($str,'<cidade>'));
  $xml = simplexml_load_string($str);
  $seq_cidade_pag = (int) $xml->xpath('seq_cidade')[0];
  $cidade_pag     = $xml->xpath('nomeuf')[0];

  $param =    "act=CTR2" .
     "&seq_cotacao=$seq_cotacao" .
              "&f3=$cnpj" .
              "&f4=$nome" .
              "&f5=$inscr" .
              "&f7=$endereco" .
              "&f8=$numero" .
              "&f9=$comple" .
             "&f10=$bairro" .
             "&f12=$cep";
    "&seqcidadepag=$seq_cidade_pag" .
       "&cidadepag=$cidade_pag";

  $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw1601?$param");

  if (substr ($str, 0, 5) == '<foc ')
    retorno ("Mensagem do SSW: $str.");

  if (strpos ($str, 'Rota com origem na unidade') !== false)
    retorno ("Mensagem do SSW: $str.");

  retorno ("Cotação $seq_cotacao contratada com sucesso.");
