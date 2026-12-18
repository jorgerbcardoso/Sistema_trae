<?php
  include '../lib/presto.php';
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
  $nf      = (int) $data_json['nf'];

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

//if ((int)$nf == 1)
//{
//  $data = ['message' => "NF inv&aacute;lida."];
//  header('Content-type: application/json');
//  echo json_encode( $data );
//  exit;
//}

  // Pesquisa o CT-e por nota na 101, com periodo de um mes para tras
  $param = "act=P2&t_nro_nf=$nf&t_data_ini=" . date ('dmy', strtotime ('-3 month')) . "&t_data_fin=" . date ('dmy');
  $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0053?$param");

  if (strpos ($str, 'Nenhum CTRC selecionado para dados e per&iacute;odo informados') !== false)
  {
    $data = ['message' => "Desculpe! Não encontramos nenhuma NF para rastreamento com os parâmetros informados. Favor entrar em contato."];
    header('Content-type: application/json');
    echo json_encode( $data );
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
    for ($i = 0; $i < 50; $i++)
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
    $data = ['message' => "Desculpe! Não encontramos nenhuma NF para rastreamento com os parâmetros informados. Favor entrar em contato."];
    header('Content-type: application/json');
    echo json_encode( $data );
    exit;
  }

  // Agora que temos o seq_ctrc, vamos buscar o comprovante
  $str = ssw_go ("https://tms.ssw.inf.br/bin/ssw0053?act=COM&seq_ctrc=$seq_ctrc&FAMILIA=$dominio");

  $str = substr ($str, strpos ($str, 'img '));
  $str = substr ($str, 10, 500);
  $url = substr ($str, 0, strpos ($str, '/>'));

  $jpg = ssw_go ($url);

  if (strpos ($jpg, 'Imagem n&atilde;o encontrada') !== false)
    $url = "https://sistema.webpresto.com.br/images/comprovante.jpg";
  else
  {
    $file = "$dominio" . "comprovante$seq_ctrc.jpg";
    $myfile = fopen("../rel/" . $file, "w") or msg ("Erro abrindo arquivo.");
    fwrite($myfile, $jpg);
    fclose($myfile);

    $url = "https://sistema.webpresto.com.br/rel/$file";
  }

  $data = ['url' => $url, 'filename' => "comprovante$seq_ctrc.jpg"];
  header('Content-type: application/json');
  echo json_encode($data);
  exit;
