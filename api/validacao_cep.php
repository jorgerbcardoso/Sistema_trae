<?php
// validacao_cep.php

include '../lib/presto.php';
include '../lib/ssw.php';
include '../lib/extenso.php';


header('Content-Type: application/json');
header('Access-Control-Allow-Headers: Content-Type');

function retorno($data) {
    echo json_encode($data);
    exit;
}


$json_data = file_get_contents('php://input');
$data = json_decode($json_data, true);

if ($data === null && json_last_error() !== JSON_ERROR_NONE) {
    retorno(['message' => 'JSON inválido ou malformado na requisição.']);
}

$dominio = trim($data['dominio']);

ssw_login ($dominio);

$cep = isset($data['cep']) ? trim($data['cep']) : '';
$cep_dest = isset($data['cep_dest']) ? $data['cep_dest'] : false;

if (!preg_match('/^\d{8}$/', $cep)) {
    retorno(['message' => 'CEP inválido.']);
}

$cep_dest_param = $cep_dest ? 'S' : 'N';

$str = ssw_go("https://tms.ssw.inf.br/bin/ssw0416?cep=$cep&chamador=ssw1601&cep_dest=$cep_dest_param");
$str = substr($str, strpos($str, '<cidade>'));

$xml = simplexml_load_string($str);

$xml_json = json_decode(json_encode($xml), true);

if (!$xml_json || empty($xml_json)) {
    retorno(['message' => 'Cidade não encontrada.']);
}

$seq_cidade = isset($xml_json['seq_cidade']) ? (string) $xml_json['seq_cidade'] : '';

if ($seq_cidade == '0' || $seq_cidade == '' || $seq_cidade == '-1') {
    retorno(['message' => 'Cidade de origem não encontrada.']);
}

// Monta o array com todos os campos do XML
$result = [
    'seq_cidade'         => isset($xml_json['seq_cidade']) ? (string) $xml_json['seq_cidade'] : '',
    'nomeuf'             => isset($xml_json['nomeuf']) ? (string) $xml_json['nomeuf'] : '',
    'nome'               => isset($xml_json['nome']) ? (string) $xml_json['nome'] : '',
    'uf'                 => isset($xml_json['uf']) ? (string) $xml_json['uf'] : '',
    'nomef'              => isset($xml_json['nomef']) ? (string) $xml_json['nomef'] : '',
    'obs'                => isset($xml_json['obs']) && !empty($xml_json['obs']) ? $xml_json['obs'] : (object)[],
    'valadic'            => isset($xml_json['valadic']) ? (string) $xml_json['valadic'] : '0,00',
    'prazo'              => isset($xml_json['prazo']) && !empty($xml_json['prazo']) ? $xml_json['prazo'] : (object)[],
    'aces_restr'         => isset($xml_json['aces_restr']) ? (string) $xml_json['aces_restr'] : '',
    'tp_frete'           => isset($xml_json['tp_frete']) ? (string) $xml_json['tp_frete'] : '',
    'fg_entrega'         => isset($xml_json['fg_entrega']) ? (string) $xml_json['fg_entrega'] : '',
    'fg_coleta'         => isset($xml_json['fg_coleta']) ? (string) $xml_json['fg_coleta'] : '',
    'ecommerce'         => isset($xml_json['ecommerce']) ? (string) $xml_json['ecommerce'] : '',
    'alter'             => isset($xml_json['alter']) ? (string) $xml_json['alter'] : '',
    'prac_comerc_sigla' => isset($xml_json['prac_comerc_sigla']) ? (string) $xml_json['prac_comerc_sigla'] : ''
];

retorno(['message' => $result]);
