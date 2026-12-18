<?php
  include '../lib/presto.php';
  include '../lib/cpf_cnpj.php';
  include '../lib/ssw.php';

  header('Content-Type: application/json');
  header('Access-Control-Allow-Headers: Content-Type');

  // Todos os parâmetros são recebidos via JSON no corpo da requisição
  $json_data = file_get_contents('php://input');
  $data_json = json_decode ($json_data, true);

  if ($data_json === null && json_last_error() !== JSON_ERROR_NONE)
  {
    $data = ['message' => 'JSON inválido ou malformado na requisição.'];
    echo json_encode( $data );
    exit;
  }

  $dominio = trim ($data_json['dominio']);
  $cnpj    = str_replace ('/','',str_replace ('.','',str_replace ('-','',$data_json['cnpj'])));
  $fatura  = trim ($data_json['fatura']);

  ssw_login ($dominio);

  if (($cnpj != '') && ($fatura == ''))
  {
    $param = "act=PE1&t_cnpj_sacado=$cnpj&t_data_emi_ini1=010101&t_data_emi_fin1=" . date ('dmy') . "&t_nao_liqui1=X";
    $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0183?$param");

    if (strpos ($str, 'N&atilde;o selecionou faturas pendentes para dados informados') !== false)
    {
      $str = "0";
      $data = ['message' => "Nenhuma fatura encontrada para o CNPJ informado. Entre em contato conosco."];
      header('Content-type: application/json');
      echo json_encode( $data );
      exit;
    }
    else
    {
      if (strpos ($str, 'xml') !== false) // Mais de uma fatura
      {
        $str = substr ($str, strpos ($str,'<xml'), strlen ($str));
        $str = substr ($str, 0, strpos ($str,'</xml>')) . '</xml>';

        $xml = simplexml_load_string ($str);

        $str = "Financeiro\n\nHá " . count ($xml->xpath('rs/r')) . " fatura(s) pendentes para o seu CNPJ em nosso sistema:\n\n";

        for ($i = 0; $i < count ($xml->xpath('rs/r')); $i++)
        {
          $fatura   = $xml->xpath('rs/r/f0')[$i];
          $cobranca = $xml->xpath('rs/r/f1')[$i];
          $valor    = $xml->xpath('rs/r/f6')[$i];
          $vcto     = $xml->xpath('rs/r/f4')[$i];
          $status   = $xml->xpath('rs/r/f11')[$i];

          $str .= "Fatura: $fatura\n" .
                "Cobrança: $cobranca\n" .
                   "Valor: R$ $valor\n" .
              "Vencimento: $vcto\n" .
                  "Status: $status\n\n";
        }
      }
      else // Apenas 1 fatura
      {
        $fatura   = get_label ($str, 'N&uacute;mero&nbsp;da&nbsp;fatura:');
        $cobranca = get_label ($str, 'Tipo&nbsp;cobran&ccedil;a:');
        $valor    = get_label ($str, 'Valor&nbsp;final&nbsp;desta&nbsp;fatura:<');
        $vcto     = get_label ($str, 'Data&nbsp;de&nbsp;vencimento:');
        $vcto2    = get_label ($str, 'Nova&nbsp;data&nbsp;de&nbsp;venc:');
        $status   = get_label ($str, 'Situa&ccedil;&atilde;o&nbsp;atual:');

        if ($vcto2 != '') $vcto = $vcto2;

        $str = "Financeiro\n\nHá uma fatura pendente para o seu CNPJ em nosso sistema:\n\n";

        $str .= "Fatura: $fatura\n" .
              "Cobrança: $cobranca\n" .
                 "Valor: R$ $valor\n" .
            "Vencimento: $vcto\n" .
                "Status: $status\n\n";
      }

      $data = ['message' => $str];
      header('Content-type: application/json');
      echo json_encode( $data );
      exit;
    }
  }

  // Abrindo uma fatura
  if ($fatura != '')
  {
    // Gera e salva o PDF da fatura
    $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw2701?act=IMP&ler_morto=N&chamador=ssw0183&nro_fat_ini=$fatura");
    $str = urldecode ($str);
    $act = ssw_get_act ($str);
    $arq = ssw_get_arq ($str);

    // Abre o arquivo da fatura
    $pdf = ssw_go ('https://tms.ssw.inf.br/bin/ssw0424?act=' . $act . '&filename=' . $arq . '&path=binary&down=1&nw=1');

    $file = "$dominio" . "fatura_$fatura.pdf";
    $myfile = fopen("../rel/" . $file, "w") or msg ("Erro abrindo arquivo.");
    fwrite($myfile, $pdf);
    fclose($myfile);

    $data = ['url' => "https://sistema.webpresto.com.br/rel/$file", 'filename' => "Fatura_$fatura.pdf"];
    header('Content-type: application/json');
    echo json_encode( $data );
    exit;
  }

