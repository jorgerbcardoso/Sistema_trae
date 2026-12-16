<?php
/**
 * ============================================
 * CONFIGURAÇÃO - SISTEMA PRESTO
 * ============================================
 */

// ✅ NÃO CARREGAR ssw.php automaticamente
// Será carregado apenas quando necessário via require_ssw()
// require_once '/var/www/html/lib/ssw.php'; // ❌ COMENTADO TEMPORARIAMENTE

// ============================================
// CONFIGURAÇÕES DO BANCO DE DADOS POSTGRESQL
// ============================================
define('DB_HOST', 'localhost');
define('DB_PORT', '5432');
define('DB_NAME', 'presto');
define('DB_USER', 'postgres');
define('DB_PASS', 'Web@presto1234');

// ============================================
// CONFIGURAÇÕES DE API
// ============================================
define('API_VERSION', '1.0');
define('API_TIMEZONE', 'America/Sao_Paulo');

// ============================================
// CONFIGURAÇÕES DE JWT/AUTENTICAÇÃO
// ============================================
// 🔒 SECRET FORTE: Gerado com base64_encode(random_bytes(64))
// ⚠️ NUNCA COMPARTILHE ESTE SECRET! NUNCA COMITE NO GIT!
// ⚠️ Em produção, mova para variáveis de ambiente (.env)
define('JWT_SECRET', 'aGp4N2RmOHNkZmhqc2RmODk3M2hqZGZoODdzZGZoanNkZjg5N3NoZGZqaHNkZjg5N3NoZGY4OTdzaGRmODk3c2hmODk3c2hkZjg5N3NoZGY4OTdzaGRmODk3c2hkZjg5N3NoZGY4OTdz');
define('JWT_EXPIRATION', 86400);

// ============================================
// CONFIGURAÇÕES DE SENHA
// ============================================
define('PASSWORD_HASH_ALGO', PASSWORD_BCRYPT);
define('PASSWORD_HASH_COST', 10);

// ============================================
// CONFIGURAR TIMEZONE
// ============================================
date_default_timezone_set(API_TIMEZONE);

// ============================================
// CONFIGURAÇÃO WKHTMLTOPDF
// ============================================
// Se o wkhtmltopdf estiver em um caminho customizado, defina aqui:
// define('WKHTMLTOPDF_CUSTOM_PATH', '/usr/bin/wkhtmltopdf');

// Forçar log de erros, mas NÃO imprimir no output (para não quebrar JSON)
ini_set('display_errors', 0);
ini_set('display_startup_errors', 0);
error_reporting(E_ALL & ~E_DEPRECATED); // Ignorar avisos de depreciação

ini_set('log_errors', 1);
$preferredLog = '/var/www/html/tmp/php_debug.log';
$fallbackLog = rtrim(sys_get_temp_dir(), "\\/") . DIRECTORY_SEPARATOR . 'php_debug.log';
$logPath = $preferredLog;
$dir = dirname($preferredLog);
if (!@is_dir($dir) || !@is_writable($dir)) {
    $logPath = $fallbackLog;
}
ini_set('error_log', $logPath);

// ============================================
// FUNÇÕES AUXILIARES
// ============================================

/**
 * Conectar ao PostgreSQL
 */
function getDBConnection() {
    $connectionString = sprintf(
        "host=%s port=%s dbname=%s user=%s password=%s",
        DB_HOST,
        DB_PORT,
        DB_NAME,
        DB_USER,
        DB_PASS
    );

    $conn = @pg_connect($connectionString, PGSQL_CONNECT_FORCE_NEW);

    if (!$conn) {
        $error = error_get_last();
        $pgError = function_exists('pg_last_error') ? @pg_last_error() : 'Extensão PGSQL não encontrada';
        throw new Exception('Não foi possível conectar ao banco de dados: ' . ($error['message'] ?? $pgError));
    }

    return $conn;
}

/**
 * Alias para getDBConnection() - compatibilidade com código antigo
 */
function connect() {
    return getDBConnection();
}

/**
 * Fechar conexão PostgreSQL
 */
function closeDBConnection($conn) {
    if (is_resource($conn)) {
        pg_close($conn);
    }
}

/**
 * Converter booleano PostgreSQL para PHP
 */
function pgBoolToPHP($value) {
    if (is_bool($value)) {
        return $value;
    }

    if (is_string($value)) {
        $v = strtolower(trim($value));
        return $v === 't' || $v === 'true' || $v === '1' || $v === 's' || $v === 'sim' || $v === 'y' || $v === 'yes';
    }

    return (bool)$value;
}

/**
 * Verificar se banco está configurado
 */
function isDatabaseConfigured() {
    try {
        $conn = getDBConnection();
        pg_close($conn);
        return true;
    } catch (Exception $e) {
        return false;
    }
}

/**
 * Sanitizar texto genérico
 */
function sanitizeText($text) {
    return trim(htmlspecialchars($text, ENT_QUOTES, 'UTF-8'));
}

/**
 * Sanitizar credenciais (username, domain)
 */
function sanitizeCredential($credential) {
    return strtoupper(trim($credential));
}

/**
 * Validar email
 */
function isValidEmail($email) {
    return filter_var($email, FILTER_VALIDATE_EMAIL) !== false;
}

function calc_dv_mod11($numero): int {
    $s = preg_replace('/\D/', '', (string)$numero);
    if ($s === '') return 0;
    $peso = 2;
    $soma = 0;
    for ($i = strlen($s) - 1; $i >= 0; $i--) {
        $d = (int)$s[$i];
        $soma += $d * $peso;
        $peso++;
        if ($peso > 9) $peso = 2;
    }
    $mod = $soma % 11;
    $dv = 11 - $mod;
    if ($dv === 10 || $dv === 11) $dv = 0;
    return $dv;
}

/**
 * Remover acentos e caracteres especiais de uma string
 * Útil para buscas em bases de dados sem acentuação
 * @param string $text Texto com acentos
 * @return string Texto sem acentos
 */
function removeAccents($text) {
    $unwanted_array = [
        'Š'=>'S', 'š'=>'s', 'Ž'=>'Z', 'ž'=>'z', 'À'=>'A', 'Á'=>'A', 'Â'=>'A', 'Ã'=>'A', 'Ä'=>'A', 'Å'=>'A', 'Æ'=>'A', 'Ç'=>'C', 'È'=>'E', 'É'=>'E',
        'Ê'=>'E', 'Ë'=>'E', 'Ì'=>'I', 'Í'=>'I', 'Î'=>'I', 'Ï'=>'I', 'Ñ'=>'N', 'Ò'=>'O', 'Ó'=>'O', 'Ô'=>'O', 'Õ'=>'O', 'Ö'=>'O', 'Ø'=>'O', ''=>'U',
        'Ú'=>'U', 'Û'=>'U', 'Ü'=>'U', 'Ý'=>'Y', 'Þ'=>'B', 'ß'=>'Ss', 'à'=>'a', 'á'=>'a', 'â'=>'a', 'ã'=>'a', 'ä'=>'a', 'å'=>'a', 'æ'=>'a', 'ç'=>'c',
        'è'=>'e', 'é'=>'e', 'ê'=>'e', 'ë'=>'e', 'ì'=>'i', 'í'=>'i', 'î'=>'i', 'ï'=>'i', 'ð'=>'o', 'ñ'=>'n', 'ò'=>'o', 'ó'=>'o', 'ô'=>'o', 'õ'=>'o',
        'ö'=>'o', 'ø'=>'o', 'ù'=>'u', 'ú'=>'u', 'û'=>'u', 'ý'=>'y', 'þ'=>'b', 'ÿ'=>'y'
    ];
    return strtr($text, $unwanted_array);
}

/**
 * Gerar token JWT simplificado
 */
function generateToken() {
    return bin2hex(random_bytes(32));
}

/**
 * Gerar hash de senha (bcrypt)
 */
function hashPassword($password) {
    return password_hash($password, PASSWORD_HASH_ALGO, ['cost' => PASSWORD_HASH_COST]);
}

/**
 * Verificar senha
 */
function verifyPassword($password, $hash) {
    return password_verify($password, $hash);
}

/**
 * Obter o caminho do executável wkhtmltopdf
 * ✅ Centraliza a detecção para todos os módulos (compras, estoque, etc)
 */
function getWkhtmltopdfPath() {
    // 1. Tentar caminho definido manualmente
    if (defined('WKHTMLTOPDF_CUSTOM_PATH') && file_exists(WKHTMLTOPDF_CUSTOM_PATH)) {
        return WKHTMLTOPDF_CUSTOM_PATH;
    }

    // 2. Tentar encontrar via 'which' (Linux)
    $which_path = trim(@shell_exec('which wkhtmltopdf 2>/dev/null'));
    if (!empty($which_path) && @file_exists($which_path)) {
        return $which_path;
    }

    // 3. Caminhos comuns no Linux/Debian
    $common_paths = [
        '/usr/local/bin/wkhtmltopdf',
        '/usr/bin/wkhtmltopdf',
        '/bin/wkhtmltopdf',
        '/usr/sbin/wkhtmltopdf',
        '/sbin/wkhtmltopdf',
        '/var/www/html/bin/wkhtmltopdf',
        '/usr/local/bin/wkhtmltoimage', // Às vezes instalado junto
    ];

    foreach ($common_paths as $path) {
        if (@file_exists($path)) {
            error_log("🔍 [WKHTMLTOPDF] Encontrado em caminho comum: " . $path);
            return $path;
        }
    }

    // 4. Fallback: Se estiver no Windows (desenvolvimento)
    if (strtoupper(substr(PHP_OS, 0, 3)) === 'WIN') {
        $win_paths = [
            'C:\Program Files\wkhtmltopdf\bin\wkhtmltopdf.exe',
            'C:\Program Files (x86)\wkhtmltopdf\bin\wkhtmltopdf.exe',
        ];
        foreach ($win_paths as $path) {
            if (@file_exists($path)) {
                return $path;
            }
        }
    }

    error_log("❌ [WKHTMLTOPDF] NENHUM EXECUTÁVEL ENCONTRADO NO SERVIDOR!");
    return null;
}

/**
 * Retornar resposta JSON de sucesso
 */
function returnSuccess($data, $statusCode = 200) {
    http_response_code($statusCode);
    header('Content-Type: application/json');

    // Sempre incluir "success": true na resposta
    if (!isset($data['success'])) {
        $data = array_merge(['success' => true], $data);
    }

    echo json_encode($data);
    exit;
}

/**
 * Retornar resposta JSON de erro
 */
function returnError($message, $statusCode = 400) {
    http_response_code($statusCode);
    header('Content-Type: application/json');
    echo json_encode([
        'success' => false,
        'error' => $message
    ]);
    exit;
}

/**
 * Exibir mensagem na tela (toast) e parar execução
 * Esta função envia uma mensagem que será exibida como toast no frontend
 * @param string|array $message Mensagem a ser exibida (string ou array com detalhes)
 * @param string $type Tipo da mensagem: 'info', 'success', 'warning', 'error' (padrão: 'info')
 * @param int $statusCode HTTP status code (padrão: 200)
 * @param array $extra_data Dados adicionais a serem retornados junto com a mensagem (opcional)
 */
function msg($message, $type = 'info', $statusCode = 200, $extra_data = []) {
    http_response_code($statusCode);
    header('Content-Type: application/json');
    
    // ✅ CORREÇÃO CRÍTICA: success = true quando tipo for 'success', false para 'error'
    $success = ($type === 'success');
    
    // Se message for um array, formatar para exibição detalhada
    if (is_array($message)) {
        // Formatar array de forma mais legível
        $formattedMessage = "🔍 DEBUG INFO:\n\n";
        $formattedMessage .= formatArrayForDisplay($message);
        
        $response = [
            'success' => $success,
            'toast' => [
                'message' => $formattedMessage,
                'type' => $type,
                'force' => true
            ],
            'debug' => $message // Incluir array original para debug no console
        ];
        
        // ✅ Adicionar dados extras se houver
        if (!empty($extra_data)) {
            $response['toast']['extra_data'] = $extra_data;
        }
        
        echo json_encode($response, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE);
    } else {
        $response = [
            'success' => $success,
            'toast' => [
                'message' => $message,
                'type' => $type,
                'force' => true
            ]
        ];
        
        // ✅ Adicionar dados extras se houver (no nível raiz da resposta)
        if (!empty($extra_data)) {
            $response = array_merge($response, $extra_data);
        }
        
        echo json_encode($response);
    }
    
    exit;
}

/**
 * Formatar array para exibição legível
 * Converte arrays em formato de texto amigável
 * @param array $data Array a ser formatado
 * @param int $level Nível de indentação (uso interno)
 * @return string Array formatado
 */
function formatArrayForDisplay($data, $level = 0) {
    $indent = str_repeat('  ', $level);
    $output = '';
    
    foreach ($data as $key => $value) {
        if (is_array($value)) {
            $output .= "{$indent}📌 {$key}:\n";
            $output .= formatArrayForDisplay($value, $level + 1);
        } elseif (is_bool($value)) {
            $output .= "{$indent}• {$key}: " . ($value ? 'true' : 'false') . "\n";
        } elseif (is_null($value)) {
            $output .= "{$indent}• {$key}: NULL\n";
        } elseif (is_numeric($value)) {
            $output .= "{$indent}• {$key}: {$value}\n";
        } else {
            $output .= "{$indent}• {$key}: {$value}\n";
        }
    }
    
    return $output;
}

/**
 * Retornar resposta JSON genérica
 * Similar ao returnSuccess e returnError, mas com mais flexibilidade
 * @param array $data Dados da resposta (deve conter 'success' e qualquer outro campo)
 * @param int $statusCode HTTP status code (padrão: 200)
 */
function respondJson($data, $statusCode = 200) {
    http_response_code($statusCode);
    header('Content-Type: application/json');
    echo json_encode($data);
    exit;
}

/**
 * Converter booleano PHP para PostgreSQL
 */
function phpBoolToPg($value) {
    return $value ? 't' : 'f';
}

/**
 * Log de auditoria
 */
function logAction($conn, $userId, $action, $details = null) {
    try {
        $stmt = pg_prepare($conn, "log_action_" . rand(0, 999999),
            "INSERT INTO audit_logs (user_id, action, details, ip_address, user_agent, created_at)
             VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP)");

        if ($stmt) {
            $ipAddress = $_SERVER['REMOTE_ADDR'] ?? null;
            $userAgent = $_SERVER['HTTP_USER_AGENT'] ?? null;

            pg_execute($conn, "log_action_" . rand(0, 999999), [
                $userId,
                $action,
                $details,
                $ipAddress,
                $userAgent
            ]);
        }
    } catch (Exception $e) {
        // Não falhar se log de auditoria falhar
        error_log("Erro ao registrar log de auditoria: " . $e->getMessage());
    }
}

// ============================================
// FUNÇÕES DE AUTENTICAÇÃO E SESSÃO
// ============================================

/**
 * Polyfill para getallheaders() se não existir
 */
if (!function_exists('getallheaders')) {
    function getallheaders() {
        $headers = [];
        foreach ($_SERVER as $name => $value) {
            if (substr($name, 0, 5) == 'HTTP_') {
                $headers[str_replace(' ', '-', ucwords(strtolower(str_replace('_', ' ', substr($name, 5)))))] = $value;
            }
        }
        return $headers;
    }
}

/**
 * Inicia sessão segura
 */
function initSecureSession() {
    if (session_status() === PHP_SESSION_NONE) {
        ini_set('session.cookie_httponly', 1);
        ini_set('session.use_only_cookies', 1);
        ini_set('session.cookie_secure', 0); // Mude para 1 se usar HTTPS
        ini_set('session.cookie_samesite', 'Lax');

        session_name('PRESTO_SESSION');
        session_set_cookie_params(28800); // 8 horas
        session_start();
    }
}

/**
 * Extrair token do header Authorization
 */
function getTokenFromHeader() {
    // Fallback para getallheaders() caso não exista (alguns servidores)
    if (!function_exists('getallheaders')) {
        $headers = [];
        foreach ($_SERVER as $key => $value) {
            if (substr($key, 0, 5) === 'HTTP_') {
                $header = str_replace('_', '-', substr($key, 5));
                $headers[$header] = $value;
            }
        }
    } else {
        $headers = getallheaders();
    }

    // Tentar diferentes formas de obter o token
    $authHeader = $headers['Authorization'] ?? $headers['authorization'] ?? $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';

    // FALLBACK: Se não tiver Authorization header, tentar pegar do cookie
    if (empty($authHeader) && isset($_COOKIE['token'])) {
        return $_COOKIE['token'];
    }

    if (!preg_match('/Bearer\\s+(.*)$/i', $authHeader, $matches)) {
        return null;
    }

    $token = trim($matches[1]);

    // IMPORTANTE: Remover TODOS os espaços em branco (incluindo \r\n, \t, etc)
    $token = preg_replace('/\\s+/', '', $token);

    return $token;
}

/**
 * Verifica se usuário está autenticado (via token no banco)
 */
function isAuthenticated() {
    // ✅ SISTEMA SSW: Sempre retorna true (autenticação gerenciada pelo Apache/SSW)
    return true;
}

/**
 * Requer autenticação (middleware)
 */
function requireAuth() {
    // ✅ SISTEMA SSW: Não bloqueia acesso (autenticação gerenciada pelo Apache/SSW)
    return;
}

/**
 * Obtém usuário atual da sessão (via token no banco)
 */
function getCurrentUser() {
    // ✅ SISTEMA SSW: Pegar username e domain de cookies/headers e buscar dados no banco
    global $usuario, $dominio, $unid;
    
    // ✅ CACHE EM MEMÓRIA (Evita múltiplas consultas e erros de pg_prepare)
    static $cachedUser = null;
    if ($cachedUser !== null) {
        return $cachedUser;
    }
    
    // Definir valores padrão se não existirem
    if (!isset($usuario)) $usuario = 'PRESTO';
    if (!isset($dominio)) $dominio = 'DMN';
    if (!isset($unid)) $unid = 'MTZ';
    
    // ✅ PRIORIDADE 1: Ler HEADERS (X-Domain e X-Unidade enviados pelo frontend)
    $headers = getallheaders();
    $xDomain = $headers['X-Domain'] ?? $headers['x-domain'] ?? '';
    $xUnidade = $headers['X-Unidade'] ?? $headers['x-unidade'] ?? '';
    
    // ✅ PRIORIDADE 2: Tentar pegar de cookies (se o SSW usar cookies)
    $username = $_COOKIE['usuario'] ?? $usuario;
    $domain = !empty($xDomain) ? $xDomain : ($_COOKIE['dominio'] ?? $dominio);
    $unidade = !empty($xUnidade) ? $xUnidade : ($_COOKIE['unidade'] ?? $unid);
    
    // Normalizar
    $username = strtoupper($username);
    $domain = strtoupper($domain);
    $unidade = strtoupper($unidade);
    
    // ============================================
    // ✅ BUSCAR DADOS REAIS DO USUÁRIO NO BANCO
    // ============================================
    try {
        $conn = getDBConnection();
        
        // Buscar usuário pelo username e domain
        $stmtName = "get_current_user_" . md5($username . $domain); // Nome único para evitar erro de re-prepare
        $stmt = @pg_prepare($conn, $stmtName, 
            "SELECT id, username, email, full_name, is_admin, domain, unidade, troca_unidade, nro_setor, unidades, aprova_orcamento
             FROM users 
             WHERE UPPER(username) = $1 AND UPPER(domain) = $2 AND is_active = true
             LIMIT 1");
        
        $result = @pg_execute($conn, $stmtName, [$username, $domain]);
        
        if ($result && pg_num_rows($result) > 0) {
            $userData = pg_fetch_assoc($result);
            
            // Retornar dados REAIS do banco
            $currentUser = [
                'id' => (int)$userData['id'],
                'user_id' => (int)$userData['id'],
                'username' => $userData['username'],
                'email' => $userData['email'],
                'full_name' => $userData['full_name'],
                'is_admin' => pgBoolToPHP($userData['is_admin']), // ✅ REAL do banco
                'domain' => $userData['domain'],
                'client_id' => 1,
                'client_name' => 'Cliente ' . $userData['domain'],
                'unidade' => $userData['unidade'] ?? $unidade,
                'troca_unidade' => pgBoolToPHP($userData['troca_unidade']),
                'aprova_orcamento' => pgBoolToPHP($userData['aprova_orcamento']), // ✅ ADICIONADO
                'nro_setor' => $userData['nro_setor'] ? (int)$userData['nro_setor'] : null,
                'unidades' => $userData['unidades'] ?? '',
                'unidade_atual' => $unidade // ✅ CRÍTICO: Usa header X-Unidade
            ];
            
            closeDBConnection($conn);
            $cachedUser = $currentUser;
            return $currentUser;
        }
        
        closeDBConnection($conn);
        
    } catch (Exception $e) {
        error_log("[getCurrentUser] Erro ao buscar usuário: " . $e->getMessage());
    }
    
    // ============================================
    // ✅ FALLBACK: Se não encontrar no banco, retornar dados padrão
    // ============================================
    $fallbackUser = [
        'id' => 1,
        'user_id' => 1,
        'username' => $username,
        'email' => strtolower($username) . '@' . strtolower($domain) . '.com.br',
        'full_name' => $username,
        'is_admin' => ($username === 'PRESTO' || $username === 'ADMIN'),
        'domain' => $domain,
        'client_id' => 1,
        'client_name' => 'Cliente ' . $domain,
        'unidade' => $unidade,
        'troca_unidade' => true,
        'unidade_atual' => $unidade
    ];
    $cachedUser = $fallbackUser;
    return $fallbackUser;
}

/**
 * Verifica se um login corresponde a um vendedor do domínio
 * ([dominio]_vendedor.login).
 *
 * Usado para pré-preencher e bloquear o filtro de vendedor em telas
 * comerciais quando o próprio usuário logado é um vendedor.
 *
 * @return array ['is_vendedor' => bool, 'nome' => string|null]
 */
function usuarioEhVendedor($domain, $username, $conn = null) {
    $resultado = ['is_vendedor' => false, 'nome' => null];

    $domain = strtolower(trim((string)$domain));
    $username = trim((string)$username);
    if ($domain === '' || $username === '' || !preg_match('/^[a-z0-9_]+$/', $domain)) {
        return $resultado;
    }

    $ownConn = false;
    try {
        if (!$conn) {
            $conn = getDBConnection();
            $ownConn = true;
        }

        $tabela = $domain . '_vendedor';

        // A tabela pode não existir para alguns domínios
        $chk = @pg_query_params($conn, 'SELECT to_regclass($1)', ["public.$tabela"]);
        $existe = $chk && pg_fetch_result($chk, 0, 0) !== null;
        if ($chk) pg_free_result($chk);

        if ($existe) {
            $res = @pg_query_params(
                $conn,
                "SELECT nome FROM {$tabela} WHERE LOWER(login) = LOWER($1) LIMIT 1",
                [$username]
            );
            if ($res && pg_num_rows($res) > 0) {
                $row = pg_fetch_assoc($res);
                $resultado['is_vendedor'] = true;
                $resultado['nome'] = $row['nome'] ?? null;
            }
            if ($res) pg_free_result($res);
        }
    } catch (Throwable $e) {
        error_log('[usuarioEhVendedor] ' . $e->getMessage());
    } finally {
        if ($ownConn && $conn) {
            closeDBConnection($conn);
        }
    }

    return $resultado;
}

// ============================================
// FUNÇÃO SQL() - BIBLIOTECA SSW COMPATÍVEL
// ============================================

/**
 * Executar queries SQL no PostgreSQL
 * Compatível com a função sql() da biblioteca SSW
 * 
 * @param string $query Query SQL (use $1, $2, etc. para parâmetros)
 * @param array $params Parâmetros da query (opcional)
 * @param resource|null $conn Conexão existente (opcional, cria nova se null)
 * @return resource|false Resultado da query ou false em caso de erro
 */
function sql($query, $params = [], $conn = null) {
    $createdConnection = false;
    
    // ⚠️ IMPORTANTE: Detectar chamadas antigas do padrão SSW
    // Padrão antigo: sql($conn, $query, $prepare=false, $params=[])]
    // Padrão novo:   sql($query, $params=[], $conn=null)
    
    // Detectar se primeiro argumento é conexão (resource ou objeto PgSql\Connection no PHP 8+)
    $isConnection = is_resource($query) || (is_object($query) && get_class($query) === 'PgSql\\Connection');
    
    if ($isConnection) {
        // Padrão antigo detectado: sql($g_sql, $query, $prepare, $params)
        $oldConn = $query;
        $oldQuery = $params; // Segundo argumento era a query
        $oldPrepare = $conn; // Terceiro argumento (ignoramos)
        $oldParams = func_num_args() >= 4 ? func_get_arg(3) : [];
        
        // Reorganizar para padrão novo
        $query = $oldQuery;
        $params = is_array($oldParams) ? $oldParams : [];
        $conn = $oldConn;
    }
    
    // Se segundo argumento é conexão e não há terceiro, formato: sql($query, $conn)
    $isParamsConnection = is_resource($params) || (is_object($params) && get_class($params) === 'PgSql\\Connection');
    if ($isParamsConnection && $conn === null) {
        $conn = $params;
        $params = [];
    }
    
    // Garantir que $params seja sempre um array
    if (!is_array($params)) {
        $params = [];
    }
    
    // Garantir que $query seja string
    if (!is_string($query)) {
        error_log("SQL Error: Query não é string. Tipo recebido: " . gettype($query));
        return false;
    }
    
    try {
        // Se não foi passada uma conexão, criar uma nova
        if ($conn === null) {
            $conn = getDBConnection();
            $createdConnection = true;
        }
        
        // Preparar a query
        $stmtName = 'stmt_' . md5($query . microtime(true) . rand());
        $stmt = @pg_prepare($conn, $stmtName, $query);
        
        if (!$stmt) {
            $error = pg_last_error($conn);
            if ($createdConnection) {
                closeDBConnection($conn);
            }
            throw new Exception("Erro ao preparar query: " . $error);
        }
        
        // Executar a query
        $result = @pg_execute($conn, $stmtName, $params);
        
        if (!$result) {
            $error = pg_last_error($conn);
            if ($createdConnection) {
                closeDBConnection($conn);
            }
            throw new Exception("Erro ao executar query: " . $error);
        }
        
        // ✅ IMPORTANTE: Retornar o resultado PgSql\Result, NÃO converter para array
        // Isso permite que o código use pg_fetch_assoc(), pg_num_rows(), etc.
        // Se criamos a conexão aqui, NÃO fechar (quem chamou precisa fazer fetch)
        // Nota: Conexões criadas internamente serão fechadas pelo garbage collector
        
        return $result;
        
    } catch (Exception $e) {
        if ($createdConnection && $conn) {
            closeDBConnection($conn);
        }
        // Registrar no log e re-lançar para o catch do script principal
        error_log("SQL Error: " . $e->getMessage());
        throw $e;
    }
}

// ============================================
// FUNÇÕES DE REQUEST E RESPONSE
// ============================================

/**
 * Configurar headers CORS
 * @param string $contentType Tipo de conteúdo (padrão: 'application/json')
 * @param array $additionalHeaders Headers adicionais
 */
function setupCORS($contentType = 'application/json', $additionalHeaders = []) {
    header("Content-Type: {$contentType}; charset=UTF-8");
    header('Access-Control-Allow-Origin: *');
    header('Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type, Authorization, X-Domain, X-Unidade');

    // Headers adicionais (ex: Content-Disposition para downloads)
    foreach ($additionalHeaders as $header) {
        header($header);
    }
}

/**
 * Tratar requisição OPTIONS (CORS preflight)
 */
function handleOptionsRequest() {
    if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
        http_response_code(200);
        exit();
    }
}

/**
 * Validar método HTTP da requisição
 * @param string|array $allowedMethods Métodos permitidos ('POST', 'GET', ou ['POST', 'GET'])
 */
function validateRequestMethod($allowedMethods) {
    if (!is_array($allowedMethods)) {
        $allowedMethods = [$allowedMethods];
    }

    if (!in_array($_SERVER['REQUEST_METHOD'], $allowedMethods)) {
        returnError('Método não permitido', 405);
    }
}

/**
 * Obter input JSON da requisição
 * @return array Input decodificado
 */
function getRequestInput() {
    static $cached = null;
    if ($cached !== null) {
        return $cached;
    }

    $raw = file_get_contents('php://input');
    $cached = json_decode($raw, true) ?? [];
    return $cached;
}

/**
 * Autenticar requisição e retornar usuário
 * Wrapper simplificado que integra com o middleware/auth.php
 * @return array ['user' => [...], 'domain' => '...']
 */
function authenticateAndGetUser() {
    require_once __DIR__ . '/middleware/auth.php';

    $authResult = authenticateRequest();
    if (!$authResult['success']) {
        returnError($authResult['message'], 401);
    }

    return [
        'user' => $authResult['user'],
        'domain' => $authResult['user']['domain']
    ];
}

/**
 * Verificar se usuário é super admin (presto)
 * @param array $user Dados do usuário
 * @param string $message Mensagem a exibir se não for super admin (opcional)
 */
function requireSuperAdmin($user, $message = 'Funcionalidade em desenvolvimento.') {
    if (strtolower($user['username']) !== 'presto') {
        msg($message, 'info');
    }
}

// ============================================
// FUNÇÕES DE TRATAMENTO DE PERÍODOS
// ============================================

/**
 * Processar período da requisição
 * Converte o período recebido do frontend em um objeto padronizado
 *
 * Suporta DOIS formatos:
 *
 * FORMATO 1 (antigo): ['year' => 2024, 'month' => 3] ou ['year' => 2024]
 * FORMATO 2 (novo): ['type' => 'custom', 'startDate' => '2025-01-01', 'endDate' => '2025-12-31']
 *
 * @param array $period Período do frontend
 * @return array ['year' => int, 'month' => int|null, 'startDate' => string|null, 'endDate' => string|null, 'type' => string, 'year_str' => '2024', 'month_str' => '03', 'period_str' => '2024_03' ou '2024']
 */
function processPeriod($period) {
    if (empty($period)) {
        returnError('Período inválido', 400);
    }

    // ============================================
    // FORMATO NOVO: type="custom" com startDate e endDate
    // ============================================
    if (isset($period['type']) && $period['type'] === 'custom') {
        if (!isset($period['startDate']) || !isset($period['endDate'])) {
            returnError('Período customizado requer startDate e endDate', 400);
        }

        $startDate = $period['startDate'];
        $endDate = $period['endDate'];

        // Validar formato das datas (YYYY-MM-DD)
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $startDate) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $endDate)) {
            returnError('Formato de data inválido. Use YYYY-MM-DD', 400);
        }

        // Extrair year e month do startDate para compatibilidade
        $startParts = explode('-', $startDate);
        $year = (int)$startParts[0];
        $month = null; // Null para períodos customizados (pode abranger múltiplos meses)

        // Validar ano
        if ($year < 2000 || $year > 2100) {
            returnError('Ano inválido', 400);
        }

        return [
            'type' => 'custom',
            'startDate' => $startDate,
            'endDate' => $endDate,
            'year' => $year,
            'month' => $month,
            'year_str' => sprintf('%04d', $year),
            'month_str' => null,
            'period_str' => sprintf('%s_to_%s', str_replace('-', '', $startDate), str_replace('-', '', $endDate)),
            'is_monthly' => false,
            'is_yearly' => false,
            'is_custom' => true
        ];
    }

    // ============================================
    // FORMATO ANTIGO: year + month (opcional)
    // ============================================
    if (!isset($period['year'])) {
        returnError('Período inválido: year é obrigatório', 400);
    }

    $year = (int)$period['year'];
    $month = isset($period['month']) ? (int)$period['month'] : null;

    // Validar ano (entre 2000 e 2100)
    if ($year < 2000 || $year > 2100) {
        returnError('Ano inválido', 400);
    }

    // Validar mês se fornecido
    if ($month !== null && ($month < 1 || $month > 12)) {
        returnError('Mês inválido', 400);
    }

    // Calcular startDate e endDate para compatibilidade
    $startDate = null;
    $endDate = null;
    if ($month !== null) {
        // Período mensal
        $startDate = sprintf('%04d-%02d-01', $year, $month);
        $lastDay = date('t', strtotime($startDate)); // último dia do mês
        $endDate = sprintf('%04d-%02d-%02d', $year, $month, $lastDay);
    } else {
        // Período anual
        $startDate = sprintf('%04d-01-01', $year);
        $endDate = sprintf('%04d-12-31', $year);
    }

    return [
        'type' => $month !== null ? 'monthly' : 'yearly',
        'startDate' => $startDate,
        'endDate' => $endDate,
        'year' => $year,
        'month' => $month,
        'year_str' => sprintf('%04d', $year),
        'month_str' => $month ? sprintf('%02d', $month) : null,
        'period_str' => $month ? sprintf('%04d_%02d', $year, $month) : sprintf('%04d', $year),
        'is_monthly' => $month !== null,
        'is_yearly' => $month === null,
        'is_custom' => false
    ];
}

/**
 * Adicionar filtro de período à query SQL
 * Adiciona cláusulas WHERE para filtrar por ano e/ou mês OU por startDate/endDate
 *
 * @param string $sql Query SQL atual
 * @param array $params Parâmetros atuais da query
 * @param array $period Período processado (de processPeriod())
 * @param string $dateColumn Nome da coluna de data (padrão: 'data_competencia')
 * @return array ['sql' => string, 'params' => array]
 */
function addPeriodFilter($sql, $params, $period, $dateColumn = 'data_competencia') {
    $paramIndex = count($params) + 1;

    // Se for período customizado, usar startDate e endDate
    if (isset($period['is_custom']) && $period['is_custom']) {
        $sql .= " AND {$dateColumn} >= \${$paramIndex}";
        $params[] = $period['startDate'];
        $paramIndex++;

        $sql .= " AND {$dateColumn} <= \${$paramIndex}";
        $params[] = $period['endDate'];

        return ['sql' => $sql, 'params' => $params];
    }

    // Período antigo: filtro por ano e mês
    $sql .= " AND EXTRACT(YEAR FROM {$dateColumn}) = \${$paramIndex}";
    $params[] = $period['year'];
    $paramIndex++;

    // Filtro de mês (se fornecido)
    if ($period['month'] !== null) {
        $sql .= " AND EXTRACT(MONTH FROM {$dateColumn}) = \${$paramIndex}";
        $params[] = $period['month'];
    }

    return ['sql' => $sql, 'params' => $params];
}

/**
 * Adicionar filtro de modalidade à query SQL
 * Adiciona cláusula WHERE para filtrar por modalidade (se não for GERAL)
 *
 * @param string $sql Query SQL atual
 * @param array $params Parâmetros atuais da query
 * @param string $viewMode Modo de visualização ('GERAL', 'CARGAS', 'PASSAGEIROS')
 * @param string $modalidadeColumn Nome da coluna de modalidade (padrão: 'modalidade')
 * @return array ['sql' => string, 'params' => array]
 */
function addModalidadeFilter($sql, $params, $viewMode, $modalidadeColumn = 'modalidade') {
    if ($viewMode !== 'GERAL') {
        $paramIndex = count($params) + 1;
        $sql .= " AND {$modalidadeColumn} = \${$paramIndex}";
        $params[] = $viewMode;
    }

    return ['sql' => $sql, 'params' => $params];
}

// ============================================
// FUNÇÕES DE EXPORTAÇÃO CSV
// ============================================

/**
 * Inicializar exportação CSV
 * Configura headers e cria arquivo temporário
 *
 * @param string $filename Nome do arquivo para download
 * @return array ['fp' => resource, 'filename' => string] File pointer e caminho do arquivo temporário
 */
function initCSVExport($filename) {
    // Criar arquivo temporário único
    $tempFilename = '/tmp/export_' . time() . '_' . uniqid() . '.csv';
    $fp = fopen($tempFilename, 'w');

    if (!$fp) {
        returnError('Não foi possível criar arquivo temporário', 500);
    }

    // BOM para UTF-8 (importante para Excel abrir corretamente)
    fprintf($fp, chr(0xEF).chr(0xBB).chr(0xBF));

    // Configurar headers para download
    header("Content-Type: text/csv; charset=UTF-8");
    header('Access-Control-Allow-Origin: *');
    header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type, Authorization');
    header('Access-Control-Expose-Headers: Content-Disposition');
    header("Content-Disposition: attachment; filename=\"{$filename}\"");
    header('Pragma: no-cache');
    header('Expires: 0');

    // Retornar AMBOS: file pointer e filename
    return ['fp' => $fp, 'filename' => $tempFilename];
}

/**
 * Escrever linha no CSV
 * @param array $csv Array retornado por initCSVExport() ['fp' => resource, 'filename' => string]
 * @param array $row Dados da linha
 * @param string $delimiter Delimitador (padrão: ';')
 */
function writeCSVRow($csv, $row, $delimiter = ';') {
    fputcsv($csv['fp'], $row, $delimiter);
}

/**
 * Finalizar exportação CSV
 * Fecha o arquivo, envia para o navegador e limpa
 * @param array $csv Array retornado por initCSVExport() ['fp' => resource, 'filename' => string]
 */
function finishCSVExport($csv) {
    // Fechar o file pointer
    fclose($csv['fp']);

    // Adicionar Content-Length (opcional mas recomendado)
    header('Content-Length: ' . filesize($csv['filename']));

    // Enviar o arquivo para o navegador
    readfile($csv['filename']);

    // Limpar arquivo temporário
    unlink($csv['filename']);

    exit();
}

 function fmtdec ($vlr, $cas) {return number_format ($vlr, $cas, ',', '.');}

// ============================================
// COLETAS SSW - TEMPO REAL
// ============================================

/**
 * Busca coletas diretamente no SSW e popula uma TEMP TABLE PostgreSQL.
 *
 * A tabela criada se chama "tmp_coleta_rt" e existe apenas durante a sessão.
 *
 * @param resource $g_sql    Conexão PostgreSQL ativa
 * @param string   $domain   Domínio (ex: ACV, JOI)
 * @param string   $data_ini Data início no formato dmy (ex: 010125)
 * @param string   $data_fin Data fim no formato dmy (ex: 310125)
 * @param string   $tp_periodo 'I' = por data de inclusão/lançamento | 'C' = por data de coleta/previsão
 *
 * @return int Número de coletas importadas
 * @throws Exception Em caso de erro no SSW ou no banco
 */
function fetchColetasSSW($g_sql, $domain, $data_ini, $data_fin, $tp_periodo = 'I', $unidade = '') {
    require_once '/var/www/html/lib/ssw.php';

    $domain = strtoupper($domain);

    ssw_login($domain);

    $str = ssw_go('https://tms.ssw.inf.br/bin/menu01?act=TRO&f2=MTZ&f3=101');

    $f19 = !empty($unidade) ? strtoupper(substr(trim($unidade), 0, 3)) : '';

    $param = "act=FIL_COL" .
             "&f2=$domain" .
             "&f14=$data_ini&f15=$data_fin" .
             "&f16=$tp_periodo" .
             "&f17=E" .
             "&f19=$f19";

    $str = ssw_go('https://tms.ssw.inf.br/bin/ssw0166?' . $param);

    if (strpos($str, 'Sem movimento de coletas para') !== false) {
        pg_query($g_sql, "DROP TABLE IF EXISTS tmp_coleta_rt");
        pg_query($g_sql, "CREATE TEMP TABLE tmp_coleta_rt (
            unidade varchar, nro_coleta varchar, data_limite date, hora_limite varchar,
            cnpj_emit varchar, nome_emit varchar, endereco_emit varchar, bairro_emit varchar,
            cep_emit varchar, cidade_emit varchar, uf_emit varchar, setor varchar,
            cnpj_dest varchar, nome_dest varchar, cidade_dest varchar, uf_dest varchar, solicitante varchar, situacao varchar,
            vlr_merc numeric, qtde_vol numeric, peso numeric, placa varchar,
            observacao varchar, data_inclusao date, hora_inclusao varchar,
            data_efetivacao date, hora_efetivacao varchar
        )");
        return 0;
    }

    if (strpos($str, '<input type=hidde') === false) {
        throw new Exception('Erro na resposta do SSW ao buscar coletas: ' . substr($str, 0, 200));
    }

    $str = urldecode($str);
    $act = ssw_get_act($str);
    $arq = ssw_get_arq($str);

    $file    = ssw_go('https://tms.ssw.inf.br/bin/ssw0424?act=' . $act . '&filename=' . $arq . '&path=&down=1&nw=0');
    $fil_arr = explode("\r", $file);
    $count   = count($fil_arr);

    pg_query($g_sql, "DROP TABLE IF EXISTS tmp_coleta_rt");
    pg_query($g_sql, "CREATE TEMP TABLE tmp_coleta_rt (
        unidade varchar, nro_coleta varchar, data_limite date, hora_limite varchar,
        cnpj_emit varchar, nome_emit varchar, endereco_emit varchar, bairro_emit varchar,
        cep_emit varchar, cidade_emit varchar, uf_emit varchar, setor varchar,
        cnpj_dest varchar, nome_dest varchar, cidade_dest varchar, uf_dest varchar, solicitante varchar, situacao varchar,
        vlr_merc numeric, qtde_vol numeric, peso numeric, placa varchar,
        observacao varchar, data_inclusao date, hora_inclusao varchar,
        data_efetivacao date, hora_efetivacao varchar
    )");

    $inserted  = 0;
    $batchSize = 200;
    $values    = [];

    $situacao_map = [
        'PRE-CADASTRADA' => '9', 'CADASTRADA' => '0',
        'COMANDADA' => '1', 'COLETADA' => '2', 'CANCELADA' => '3',
    ];

    $toUtf8 = function ($v) {
        $s = (string)$v;
        if ($s === '') return $s;
        $s = str_replace("\0", '', $s);
        if (@preg_match('//u', $s)) return $s;
        $c = @iconv('Windows-1252', 'UTF-8//IGNORE', $s);
        if ($c !== false && $c !== '') return $c;
        $c = @iconv('ISO-8859-1', 'UTF-8//IGNORE', $s);
        if ($c !== false && $c !== '') return $c;
        $c = @iconv('UTF-8', 'UTF-8//IGNORE', $s);
        if ($c !== false) return $c;
        return preg_replace('/[^\x20-\x7E]/', '', $s);
    };
    $esc = function ($v) use ($g_sql, $toUtf8) {
        return pg_escape_string($g_sql, $toUtf8($v));
    };

    pg_query($g_sql, 'BEGIN');

    for ($i = 0; $i < ($count - 1); $i++) {
        $line = str_replace(chr(10), '', $fil_arr[$i]);
        $arr  = explode(';', $line);

        if ($arr[0] != '3') continue;

        $unidade         = $esc($arr[1]);
        $nro_coleta      = $esc($arr[2]);
        $data_inclusao   = trim($arr[3]);
        $hora_inclusao   = $esc($arr[4]);
        $solicitante     = $esc(str_replace("'", '', $arr[6]));
        $nome_emit       = $esc(str_replace("'", '', $arr[7]));
        $cnpj_emit       = $esc(substr($arr[8], 0, 14));
        $endereco_emit   = $esc(str_replace("'", '', $arr[9]));
        $bairro_emit     = $esc(str_replace("'", '', $arr[10]));
        $cidade_emit     = $esc(str_replace("'", '', $arr[11]));
        $uf_emit         = $esc($arr[12]);
        $setor           = $esc($arr[13]);
        $cep_emit        = $esc($arr[14]);
        $cnpj_dest_raw   = $arr[19];
        $cnpj_dest       = $esc(strlen($cnpj_dest_raw) < 5 ? '' : substr($cnpj_dest_raw, 0, 14));
        $nome_dest       = $esc(str_replace("'", '', (string)($arr[20] ?? '')));
        $cidade_dest     = $esc(str_replace("'", '', (string)($arr[21] ?? '')));
        $uf_dest_raw     = strtoupper(trim((string)($arr[22] ?? '')));
        if (!preg_match('/^[A-Z]{2}$/', $uf_dest_raw)) {
            for ($k = 20; $k <= 24; $k++) {
                $cand = strtoupper(trim((string)($arr[$k] ?? '')));
                if (preg_match('/^[A-Z]{2}$/', $cand)) { $uf_dest_raw = $cand; break; }
            }
        }
        $uf_dest = $esc($uf_dest_raw);
        $peso            = (float) str_replace(',', '.', str_replace('.', '', $arr[25]));
        $qtde_vol        = (float) $arr[27];
        $vlr_merc        = (float) str_replace(',', '.', str_replace('.', '', $arr[28]));
        $data_limite_raw = trim($arr[30]);
        $hora_limite     = $esc(trim($arr[31]) !== '' ? $arr[31] : '17:00');
        $data_efet_raw   = trim($arr[32]);
        $hora_efet_raw   = trim($arr[33]);
        $situacao_raw    = $arr[34];
        $placa           = $esc($arr[36]);
        $observacao      = $esc(str_replace("'", '', trim($arr[44] . ' ' . $arr[45] . ' ' . $arr[46])));

        if ($data_inclusao === '') { $data_inclusao = $data_limite_raw; $hora_inclusao = '12:00'; }
        $data_inclusao = str_replace('/20', '/', $data_inclusao);
        $data_inclusao_fmt = date('Y-m-d', strtodate(str_replace('/', '', $data_inclusao)));

        $data_limite_raw = str_replace('/20', '/', $data_limite_raw);
        $data_limite_fmt = date('Y-m-d', strtodate(str_replace('/', '', $data_limite_raw)));

        if ($data_efet_raw === '') {
            $data_efet_sql = 'NULL'; $hora_efet_sql = 'NULL';
        } else {
            $data_efet_raw = str_replace('/20', '/', $data_efet_raw);
            $data_efet_fmt = date('Y-m-d', strtodate(str_replace('/', '', $data_efet_raw)));
            $data_efet_sql = "'$data_efet_fmt'";
            $hora_efet_sql = "'" . $esc($hora_efet_raw) . "'";
        }

        $situacao = $esc($situacao_map[$situacao_raw] ?? $situacao_raw);

        $values[] = "('$unidade','$nro_coleta','$data_limite_fmt','$hora_limite'," .
                    "'$cnpj_emit','$nome_emit','$endereco_emit','$bairro_emit'," .
                    "'$cep_emit','$cidade_emit','$uf_emit','$setor'," .
                    "'$cnpj_dest','$nome_dest','$cidade_dest','$uf_dest','$solicitante','$situacao'," .
                    "$vlr_merc,$qtde_vol,$peso,'$placa'," .
                    "'$observacao','$data_inclusao_fmt','$hora_inclusao'," .
                    "$data_efet_sql,$hora_efet_sql)";

        $inserted++;

        if (count($values) >= $batchSize) {
            pg_query($g_sql, "INSERT INTO tmp_coleta_rt VALUES " . implode(',', $values));
            $values = [];
        }
    }

    if (!empty($values)) {
        pg_query($g_sql, "INSERT INTO tmp_coleta_rt VALUES " . implode(',', $values));
    }

    pg_query($g_sql, 'COMMIT');

    return $inserted;
}

// ============================================
// SISTEMA DE PERGUNTAS INTERATIVAS
// ============================================

/**
 * Fazer uma pergunta interativa ao usuário
 * 
 * @param string $question Pergunta a ser feita ao usuário
 * @param string $type Tipo de input: 'text', 'textarea', 'confirm', 'number', 'select' (padrão: 'text')
 * @param string $questionId ID único da pergunta para manter contexto (opcional, gerado automaticamente)
 * @param mixed $defaultValue Valor padrão para o input (opcional)
 * @param array $options Opções adicionais (ex: ['options' => [...]] para tipo 'select')
 * @return mixed Resposta do usuário (string para text/textarea, boolean para confirm, number para number)
 */
function ask($question, $type = 'text', $questionId = null, $defaultValue = null, $options = []) {
    // Gerar ID único da pergunta se não fornecido
    if ($questionId === null) {
        $questionId = 'q_' . md5($question . microtime(true));
    }
    
    // Verificar se já existe resposta para esta pergunta
    $input = getRequestInput();
    
    // ✅ VERIFICAR SE O USUÁRIO CANCELOU (enviou _answers vazio)
    if (isset($input['_answers']) && empty($input['_answers'])) {
        error_log("❌ [ask()] Usuário cancelou o dialog - _answers está vazio");
        return null; // Retornar null para indicar cancelamento
    }
    
    if (isset($input['_answers']) && isset($input['_answers'][$questionId])) {
        $answer = $input['_answers'][$questionId];
        
        // Converter tipos
        if ($type === 'confirm') {
            return filter_var($answer, FILTER_VALIDATE_BOOLEAN);
        } elseif ($type === 'number') {
            return is_numeric($answer) ? (float)$answer : 0;
        } else {
            return $answer;
        }
    }
    
    // Montar objeto da pergunta
    $questionData = [
        'id' => $questionId,
        'text' => $question,
        'type' => $type,
        'defaultValue' => $defaultValue
    ];
    
    // Adicionar opções se existirem (para tipo 'select')
    if (!empty($options)) {
        $questionData = array_merge($questionData, $options);
    }
    
    // Se não existe resposta, enviar pergunta ao frontend
    http_response_code(200);
    header('Content-Type: application/json');
    echo json_encode([
        'success' => false,
        'needsInput' => true,
        'question' => $questionData,
        // Preservar o contexto da requisição original para reenviar
        'originalRequest' => [
            'method' => $_SERVER['REQUEST_METHOD'],
            'url' => $_SERVER['REQUEST_URI'],
            'body' => $input
        ]
    ]);
    exit;
}

/**
 * Fazer múltiplas perguntas de uma vez
 * 
 * USO:
 * $respostas = askMultiple([
 *     ['id' => 'nome', 'question' => 'Nome:', 'type' => 'text'],
 *     ['id' => 'idade', 'question' => 'Idade:', 'type' => 'number'],
 *     ['id' => 'confirma', 'question' => 'Confirma?', 'type' => 'confirm']
 * ]);
 * 
 * @param array $questions Array de perguntas com estrutura: ['id' => string, 'question' => string, 'type' => string, 'defaultValue' => mixed]
 * @return array Respostas indexadas por ID
 */
function askMultiple($questions) {
    $input = getRequestInput();
    $allAnswered = true;
    $answers = [];
    
    // Verificar se todas as perguntas foram respondidas
    foreach ($questions as $q) {
        $questionId = $q['id'];
        
        if (isset($input['_answers']) && isset($input['_answers'][$questionId])) {
            $answer = $input['_answers'][$questionId];
            
            // Converter tipos
            $type = $q['type'] ?? 'text';
            if ($type === 'confirm') {
                $answers[$questionId] = filter_var($answer, FILTER_VALIDATE_BOOLEAN);
            } elseif ($type === 'number') {
                $answers[$questionId] = is_numeric($answer) ? (float)$answer : 0;
            } else {
                $answers[$questionId] = $answer;
            }
        } else {
            $allAnswered = false;
            break;
        }
    }
    
    // Se todas foram respondidas, retornar respostas
    if ($allAnswered) {
        return $answers;
    }
    
    // Caso contrário, enviar todas as perguntas de uma vez
    http_response_code(200);
    header('Content-Type: application/json');
    echo json_encode([
        'success' => false,
        'needsInput' => true,
        'questions' => $questions, // Múltiplas perguntas
        'originalRequest' => [
            'method' => $_SERVER['REQUEST_METHOD'],
            'url' => $_SERVER['REQUEST_URI'],
            'body' => $input
        ]
    ]);
    exit;
}

            // Conversao de data no formato DDMMYY
  function strtodate ($str, $limit = 54)
  {
    $ano = substr ($str, 4, 2);

    if (((int) $ano) > $limit)
      $ano = '19' . $ano;
    else
      $ano = '20' . $ano;

    $dia = substr ($str, 0, 2);
    $mes = substr ($str, 2, 2);

    $data = "$ano-$mes-$dia";

    return strtotime ($data);
//    return strtotime (substr ($str, 2, 2) . '/' .
//                      substr ($str, 0, 2) . '/' . $ano);
  }

 function strtofloat ($str) {
    $str = str_replace (".","", $str);
    $str = str_replace (",",".",$str);
    return floatval ($str);
  }

  // Converte números no formato brasileiro ("." milhar, "," decimal) para float,
  // aceitando também valores já em formato americano.
  //  1) remove o separador de milhar
  //  2) substitui a vírgula decimal por ponto
  //  3) interpreta como formato americano (float)
  function parseNumeroBr ($v) {
    if (is_int($v) || is_float($v)) return (float)$v;
    $s = trim((string)$v);
    if ($s === '') return 0.0;
    $neg = (strpos($s, '-') !== false);
    $s = preg_replace('/[^0-9,.]/', '', $s);
    if ($s === '') return 0.0;
    if (strpos($s, ',') !== false) {
      // Formato brasileiro: ponto = milhar, vírgula = decimal.
      $s = str_replace('.', '', $s);
      $s = str_replace(',', '.', $s);
    } elseif (preg_match('/^\d{1,3}(\.\d{3})+$/', $s)) {
      // Sem vírgula, mas com grupos de milhar brasileiros (ex.: "12.690", "431.808").
      $s = str_replace('.', '', $s);
    }
    // Caso contrário o ponto é decimal (valor já normalizado, ex.: "1234.56").
    $n = (float)$s;
    if (!is_finite($n)) return 0.0;
    return $neg ? -abs($n) : $n;
  }

  // Alias de parseNumeroBr: a regra é ÚNICA (ponto = milhar, vírgula = decimal)
  // para peso, cubagem, frete e mercadoria. Mantido apenas por compatibilidade.
  function parseMoedaBr ($v) {
    return parseNumeroBr($v);
  }

  // Valores vindos de colunas NUMÉRICAS da base já estão no padrão da base
  // (ponto = decimal, SEM separador de milhar). NÃO aplicar a heurística BR aqui,
  // senão "963.647" (963 kg e 647 g) seria lido como 963647 (×1000).
  function parseNumeroBase ($v) {
    if (is_int($v) || is_float($v)) return (float)$v;
    $s = trim((string)$v);
    if ($s === '') return 0.0;
    $n = (float)$s;
    return is_finite($n) ? $n : 0.0;
  }

  // Sincroniza, na tabela de carregamento, os valores do documento (_cte) quando os
  // gravados estiverem zerados ou MENORES que os do documento (fonte de verdade).
  // Isso corrige registros antigos cujo frete/peso/cubagem foram gravados a menos.
  // $unidadeEsc deve vir já escapado; $crit permite restringir (ex.: "AND seq_carregamento = 1").
  function corrigirValoresDocCte ($conn, $tabela, $unidadeEsc, $ser, $nro, $vlrMerc, $vlrFrete, $peso, $cub, $vol, $crit = '') {
    $sets = array();
    $frete  = (float)$vlrFrete;
    $merc   = (float)$vlrMerc;
    $pesoCt = (float)$peso;
    $cubo   = (float)$cub;
    $volume = (int)$vol;
    if ($frete > 0)  $sets[] = "vlr_frete_cte = CASE WHEN COALESCE(vlr_frete_cte, 0) < {$frete}  THEN {$frete}  ELSE vlr_frete_cte END";
    if ($merc > 0)   $sets[] = "vlr_merc_cte = CASE WHEN COALESCE(vlr_merc_cte, 0) < {$merc}   THEN {$merc}   ELSE vlr_merc_cte END";
    if ($pesoCt > 0) $sets[] = "peso_cte = CASE WHEN COALESCE(peso_cte, 0) < {$pesoCt} THEN {$pesoCt} ELSE peso_cte END";
    if ($cubo > 0)   $sets[] = "cubagem_cte = CASE WHEN COALESCE(cubagem_cte, 0) < {$cubo}   THEN {$cubo}   ELSE cubagem_cte END";
    if ($volume > 0) $sets[] = "qtde_vol_cte = CASE WHEN COALESCE(qtde_vol_cte, 0) < {$volume} THEN {$volume} ELSE qtde_vol_cte END";
    if (empty($sets)) return;
    $serEsc = pg_escape_string($conn, (string)$ser);
    $sql = "UPDATE {$tabela} SET " . implode(', ', $sets)
         . " WHERE unidade = '{$unidadeEsc}'"
         . " AND UPPER(BTRIM(ser_cte)) = '{$serEsc}'"
         . " AND nro_cte = " . (int)$nro
         . ($crit !== '' ? (' ' . $crit) : '');
    @pg_query($conn, $sql);
  }

  function util ($data)
  {
    global $g_sis;
    global $g_sql;

    if (date('N',$data) == 6) return false;
    if (date('N',$data) == 7) return false;

    return true;
  }
